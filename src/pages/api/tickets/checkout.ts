import type { NextApiRequest, NextApiResponse } from 'next'
import type { CheckoutResponse, ReserveResult, ScreeningRow } from '@/types/ticketing'

import { checkoutSchema } from '@/lib/ticketing/schemas'
import { sendTicketEmail } from '@/lib/ticketing/email'
import { clientIp, hashKey, rateLimit } from '@/lib/ticketing/rate-limit'
import { formatDateTimeShort } from '@/lib/ticketing/format'
import { screeningLabel } from '@/lib/ticketing/orders'
import { supabaseAdmin } from '@/lib/ticketing/supabase'
import { stripe } from '@/lib/ticketing/stripe'
import { env } from '@/lib/ticketing/env'

import { RATE_LIMITS, TICKETING } from '@/constants/ticketing'

/**
 * POST /api/tickets/checkout  { screeningId, quantity, lang }
 *
 * 1. `reserve_seats()` checks capacity and inserts a pending order in one
 *    locked transaction (see the migration). Price comes from the database.
 * 2. A Stripe Checkout Session is created for that order.
 * 3. The browser is sent to Stripe's hosted page.
 *
 * For PAID screenings nothing here issues tickets — only the Stripe webhook
 * does, after payment.
 *
 * FREE screenings (price 0) have nothing to pay, so they never reach Stripe:
 * after step 1 the order is completed here through the same
 * `complete_order()` the webhook uses (with a synthetic `free_<order>` event
 * id, so it is just as atomic and idempotent), the email is sent, and the
 * buyer goes straight to the success page. The buyer's email comes from the
 * form, since there is no Stripe page to collect it. `complete_order()` also
 * refuses a free order that would take one email over the screening's
 * `max_per_email` (answered here as 409 `email_limit`).
 */

const STATUS_FOR: Record<string, number> = {
    not_found: 404,
    invalid_quantity: 400,
    sold_out: 409,
    not_enough: 409,
    sales_closed: 409,
    not_open: 409
}

const handler = async (req: NextApiRequest, res: NextApiResponse<CheckoutResponse>) => {
    res.setHeader('Cache-Control', 'no-store')

    if (req.method !== 'POST') {
        res.setHeader('Allow', 'POST')

        return res.status(405).json({ error: 'invalid_request' })
    }

    const parsed = checkoutSchema.safeParse(req.body)
    if (!parsed.success) return res.status(400).json({ error: 'invalid_request' })

    const { screeningId, quantity, lang, email, name } = parsed.data

    const allowed = await rateLimit(
        `checkout:${hashKey(clientIp(req))}`,
        RATE_LIMITS.checkout.limit,
        RATE_LIMITS.checkout.windowSeconds
    )
    if (!allowed) return res.status(429).json({ error: 'rate_limited' })

    const db = supabaseAdmin()

    // Read before reserving: a free screening needs an email up front, and
    // there is no point holding seats for a request that cannot complete.
    const { data: screening, error: screeningError } = await db
        .from('screenings')
        .select('*')
        .eq('id', screeningId)
        .maybeSingle<ScreeningRow>()

    if (screeningError) {
        console.error('[ticketing] screening lookup failed', screeningError.message)

        return res.status(500).json({ error: 'server_error' })
    }

    if (!screening) return res.status(404).json({ error: 'not_found' })

    const free = screening.price_minor === 0
    if (free && !email) return res.status(400).json({ error: 'email_required' })

    const { data: reservation, error: reserveError } = await db.rpc('reserve_seats', {
        p_screening_id: screeningId,
        p_quantity: quantity,
        p_lang: lang,
        p_hold_minutes: TICKETING.holdMinutes
    })

    if (reserveError || !reservation) {
        console.error('[ticketing] reserve_seats failed', reserveError?.message)

        return res.status(500).json({ error: 'server_error' })
    }

    const reserved = reservation as ReserveResult

    if (!reserved.ok) {
        return res.status(STATUS_FOR[reserved.error] ?? 400).json({
            error: reserved.error,
            remaining: reserved.remaining ?? reserved.max
        })
    }

    // From here on the seats are held. Any failure must release them again,
    // or they stay blocked until the hold runs out.
    const release = async (reason: string) => {
        console.error('[ticketing] checkout aborted, releasing order', reserved.order_id, reason)
        await db.from('orders').update({ status: 'expired' }).eq('id', reserved.order_id).eq('status', 'pending')
    }

    const siteUrl = env.siteUrl()

    if (free) {
        const { data: completed, error: completeError } = await db.rpc('complete_order', {
            p_event_id: `free_${reserved.order_id}`,
            p_event_type: 'free_order',
            p_order_id: reserved.order_id,
            p_session_id: `free_${reserved.order_id}`,
            p_payment_intent: null,
            p_email: email,
            p_name: name || null,
            p_paid: true
        })

        const outcome = completed as { result?: string; max?: number } | null

        // One mailbox cannot hoard a free screening. This is a normal answer,
        // not a fault: free the held seats quietly and tell the buyer the limit.
        if (!completeError && outcome?.result === 'email_limit') {
            await db.from('orders').update({ status: 'expired' }).eq('id', reserved.order_id).eq('status', 'pending')

            return res.status(409).json({ error: 'email_limit', remaining: outcome.max })
        }

        if (completeError || outcome?.result !== 'issued') {
            await release(`free order: ${completeError?.message ?? JSON.stringify(completed)}`)

            return res.status(500).json({ error: 'server_error' })
        }

        // A failed email is recorded on the order for the admin to resend;
        // the tickets exist either way and the success page links to them.
        await sendTicketEmail(reserved.order_id, { idempotencyKey: `tickets-${reserved.order_id}` })

        return res.status(200).json({ url: `${siteUrl}/bileta/sukses?order=${reserved.access_token}&free=1` })
    }
    let sessionId: string | null = null

    try {
        const session = await stripe().checkout.sessions.create({
            mode: 'payment',
            line_items: [{
                quantity,
                price_data: {
                    currency: screening.currency.toLowerCase(),
                    // Unit price from the screening row (minor units).
                    unit_amount: screening.price_minor,
                    product_data: {
                        name: screeningLabel(screening),
                        description: `${formatDateTimeShort(screening.starts_at, screening.timezone, lang)} · ${screening.address}`
                    }
                }
            }],
            // Stripe's minimum is 30 minutes; see TICKETING.checkoutSessionMinutes.
            expires_at: Math.floor(Date.now() / 1000) + TICKETING.checkoutSessionMinutes * 60,
            client_reference_id: reserved.order_id,
            metadata: { order_id: reserved.order_id, screening_id: screening.id },
            payment_intent_data: {
                description: `${screeningLabel(screening)} — ${reserved.reference}`,
                metadata: { order_id: reserved.order_id, reference: reserved.reference }
            },
            // Stripe Checkout has no Albanian; 'auto' follows the browser.
            locale: lang === 'en' ? 'en' : 'auto',
            success_url: `${siteUrl}/bileta/sukses?order=${reserved.access_token}`,
            cancel_url: `${siteUrl}/bileta/${screening.id}?cancelled=1&order=${reserved.access_token}`
        }, {
            idempotencyKey: `checkout-session-${reserved.order_id}`
        })

        sessionId = session.id

        if (!session.url) throw new Error('Stripe returned a session without a URL')

        const { error: attachError } = await db
            .from('orders')
            .update({ stripe_session_id: session.id })
            .eq('id', reserved.order_id)

        if (attachError) throw new Error(`attach session: ${attachError.message}`)

        return res.status(200).json({ url: session.url })
    } catch (error) {
        await release(error instanceof Error ? error.message : String(error))

        // If a session was created but could not be linked, close it so it
        // cannot be paid without an order behind it.
        if (sessionId) {
            await stripe().checkout.sessions.expire(sessionId).catch(() => undefined)
        }

        return res.status(502).json({ error: 'server_error' })
    }
}

export default handler
