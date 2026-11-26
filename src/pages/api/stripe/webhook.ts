import type { NextApiRequest, NextApiResponse } from 'next'
import type Stripe from 'stripe'

import { sendTicketEmail } from '@/lib/ticketing/email'
import { supabaseAdmin } from '@/lib/ticketing/supabase'
import { stripe } from '@/lib/ticketing/stripe'
import { env } from '@/lib/ticketing/env'

/**
 * POST /api/stripe/webhook — the ONLY code path that issues tickets.
 *
 * Guarantees:
 *  - Authenticity: the Stripe-Signature header is verified against the raw,
 *    unparsed body. Anything that fails is rejected with 400 and touches
 *    nothing. (Next's body parser is disabled below; a re-serialised body
 *    would not match the signature.)
 *  - Idempotency: each Postgres handler claims `event.id` in the same
 *    transaction as its state change. A redelivered event is a no-op; a
 *    failed attempt rolls the claim back so Stripe's retry runs cleanly.
 *  - No payment, no QR: tickets are created only for a session whose
 *    payment_status is 'paid' (immediately, or later via
 *    async_payment_succeeded).
 *
 * Responses: 2xx tells Stripe to stop retrying. Database failures return 500
 * so Stripe retries (with backoff, for up to three days). A failed EMAIL does
 * not fail the webhook — the tickets exist, the failure is recorded on the
 * order, and the admin can resend.
 */

export const config = {
    api: { bodyParser: false }
}

const readRawBody = async (req: NextApiRequest): Promise<Buffer> => {
    const chunks: Buffer[] = []

    for await (const chunk of req) {
        chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk)
    }

    return Buffer.concat(chunks)
}

interface HandlerResult {
    result?: string
    order_id?: string
    late?: boolean
    oversold?: boolean
}

const rpc = async (fn: string, args: Record<string, unknown>): Promise<HandlerResult> => {
    const { data, error } = await supabaseAdmin().rpc(fn, args)

    // Thrown so the route answers 500 and Stripe redelivers.
    if (error) throw new Error(`${fn}: ${error.message}`)

    return (data ?? {}) as HandlerResult
}

const idOf = (value: string | { id: string } | null | undefined): string | null =>
    typeof value === 'string' ? value : value?.id ?? null

/** checkout.session.completed and checkout.session.async_payment_succeeded */
const handleSessionPaid = async (event: Stripe.Event, session: Stripe.Checkout.Session) => {
    const orderId = session.metadata?.order_id
    if (!orderId) {
        console.warn('[stripe webhook] session without order_id metadata — not ours', session.id)

        return
    }

    const result = await rpc('complete_order', {
        p_event_id: event.id,
        p_event_type: event.type,
        p_order_id: orderId,
        p_session_id: session.id,
        p_payment_intent: idOf(session.payment_intent),
        p_email: session.customer_details?.email ?? session.customer_email ?? null,
        p_name: session.customer_details?.name ?? null,
        // 'paid' for cards and PayPal. 'unpaid' means an async method is still
        // settling: the order moves to 'processing' and holds its seats.
        p_paid: session.payment_status === 'paid' || session.payment_status === 'no_payment_required'
    })

    if (result.result === 'issued') {
        if (result.late) console.warn('[stripe webhook] payment arrived after the hold expired', orderId)
        if (result.oversold) console.error('[stripe webhook] OVERSOLD — screening is over capacity after late payment', orderId)

        await sendTicketEmail(orderId, { idempotencyKey: `tickets-${orderId}` })
    } else if (result.result === 'order_not_found' || result.result === 'session_mismatch') {
        console.error('[stripe webhook]', result.result, { orderId, session: session.id, event: event.id })
    }
}

const handleSessionClosed = async (
    event: Stripe.Event,
    session: Stripe.Checkout.Session,
    status: 'expired' | 'failed'
) => {
    const orderId = session.metadata?.order_id
    if (!orderId) return

    await rpc('close_order', {
        p_event_id: event.id,
        p_event_type: event.type,
        p_order_id: orderId,
        p_session_id: session.id,
        p_status: status
    })
}

const handleChargeRefunded = async (event: Stripe.Event, charge: Stripe.Charge) => {
    const paymentIntent = idOf(charge.payment_intent)
    let orderId = charge.metadata?.order_id ?? null

    // Charges do not inherit PaymentIntent metadata. Our order stores the
    // PaymentIntent id, which is normally enough; if not (e.g. refund before
    // the completion webhook was processed), ask Stripe for the metadata.
    if (!orderId && paymentIntent) {
        const { data } = await supabaseAdmin()
            .from('orders')
            .select('id')
            .eq('stripe_payment_intent_id', paymentIntent)
            .maybeSingle()

        if (data) {
            orderId = data.id as string
        } else {
            const intent = await stripe().paymentIntents.retrieve(paymentIntent)
            orderId = intent.metadata?.order_id ?? null
        }
    }

    if (!orderId && !paymentIntent) return

    const result = await rpc('refund_order', {
        p_event_id: event.id,
        p_event_type: event.type,
        p_payment_intent: paymentIntent,
        p_order_id: orderId,
        p_amount_refunded: charge.amount_refunded,
        // `refunded` is true only once the whole charge has been refunded.
        p_full: charge.refunded === true || charge.amount_refunded >= charge.amount
    })

    if (result.result === 'order_not_found') {
        console.warn('[stripe webhook] refund for an unknown order', { paymentIntent, event: event.id })
    }
}

const handler = async (req: NextApiRequest, res: NextApiResponse) => {
    if (req.method !== 'POST') {
        res.setHeader('Allow', 'POST')

        return res.status(405).end()
    }

    const signature = req.headers['stripe-signature']
    if (typeof signature !== 'string') return res.status(400).json({ error: 'missing signature' })

    let event: Stripe.Event

    try {
        const body = await readRawBody(req)
        event = stripe().webhooks.constructEvent(body, signature, env.stripeWebhookSecret())
    } catch (error) {
        console.warn('[stripe webhook] signature verification failed', error instanceof Error ? error.message : error)

        return res.status(400).json({ error: 'invalid signature' })
    }

    try {
        switch (event.type) {
            case 'checkout.session.completed':
            case 'checkout.session.async_payment_succeeded':
                await handleSessionPaid(event, event.data.object)
                break

            case 'checkout.session.async_payment_failed':
                await handleSessionClosed(event, event.data.object, 'failed')
                break

            case 'checkout.session.expired':
                await handleSessionClosed(event, event.data.object, 'expired')
                break

            case 'charge.refunded':
                await handleChargeRefunded(event, event.data.object)
                break

            default:
                // Subscribed to something we do not handle: acknowledge so
                // Stripe stops sending it.
                break
        }
    } catch (error) {
        console.error('[stripe webhook] handler failed', event.type, event.id, error)

        return res.status(500).json({ error: 'handler failed' })
    }

    return res.status(200).json({ received: true })
}

export default handler
