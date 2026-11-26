import type { NextApiRequest, NextApiResponse } from 'next'

import { z } from 'zod'

import { accessTokenSchema } from '@/lib/ticketing/schemas'
import { clientIp, hashKey, rateLimit } from '@/lib/ticketing/rate-limit'
import { supabaseAdmin } from '@/lib/ticketing/supabase'
import { stripe } from '@/lib/ticketing/stripe'

import { RATE_LIMITS } from '@/constants/ticketing'

/**
 * POST /api/tickets/cancel  { token }
 *
 * Called when a buyer comes back from Stripe via "← back" (the cancel_url).
 * Expires the Checkout Session at Stripe so the seats come back now instead
 * of after 30 minutes. The order is only marked expired if Stripe confirms the
 * session is closed — if the buyer actually paid in another tab, Stripe
 * refuses to expire a completed session and nothing changes here.
 */

const bodySchema = z.object({ token: accessTokenSchema })

const handler = async (req: NextApiRequest, res: NextApiResponse) => {
    res.setHeader('Cache-Control', 'no-store')

    if (req.method !== 'POST') {
        res.setHeader('Allow', 'POST')

        return res.status(405).end()
    }

    const parsed = bodySchema.safeParse(req.body)
    if (!parsed.success) return res.status(400).json({ ok: false })

    const allowed = await rateLimit(
        `ticket-page:${hashKey(clientIp(req))}`,
        RATE_LIMITS.ticketPage.limit,
        RATE_LIMITS.ticketPage.windowSeconds
    )
    if (!allowed) return res.status(429).json({ ok: false })

    const db = supabaseAdmin()

    const { data: order } = await db
        .from('orders')
        .select('id, status, stripe_session_id')
        .eq('access_token', parsed.data.token)
        .maybeSingle()

    if (!order || order.status !== 'pending' || !order.stripe_session_id) {
        return res.status(200).json({ ok: true, released: false })
    }

    try {
        const session = await stripe().checkout.sessions.expire(order.stripe_session_id as string)
        if (session.status !== 'expired') return res.status(200).json({ ok: true, released: false })
    } catch {
        // Already completed or already expired; the webhook settles either way.
        return res.status(200).json({ ok: true, released: false })
    }

    await db.from('orders').update({ status: 'expired' }).eq('id', order.id).eq('status', 'pending')

    return res.status(200).json({ ok: true, released: true })
}

export default handler
