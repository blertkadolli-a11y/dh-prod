import type { NextApiRequest, NextApiResponse } from 'next'

import { lookupSchema } from '@/lib/ticketing/schemas'
import { sendTicketEmail } from '@/lib/ticketing/email'
import { clientIp, hashKey, rateLimit } from '@/lib/ticketing/rate-limit'
import { supabaseAdmin } from '@/lib/ticketing/supabase'

import { LOOKUP_MAX_ORDERS, RATE_LIMITS } from '@/constants/ticketing'

export interface LookupResponse {
    ok?: boolean
    error?: 'invalid_request' | 'rate_limited'
}

/** Screenings that started up to this long ago still count as "upcoming". */
const GRACE_MS = 6 * 60 * 60 * 1000

/** `%`, `_` and `\` are wildcards in ILIKE; an address must match literally. */
const literal = (value: string): string => value.replace(/[\\%_]/g, match => `\\${match}`)

/**
 * POST /api/tickets/lookup  { email, lang }
 *
 * "Find my tickets": re-sends the ticket email for every paid order on that
 * address whose screening has not happened yet (newest first, at most
 * LOOKUP_MAX_ORDERS).
 *
 * Privacy: the answer is the same whether or not the address has tickets, so
 * the form cannot be used to find out who bought what. Tickets only ever go
 * to the address stored on the order, never to anything else the client
 * sends. Limited per IP and per address, so it cannot be used to flood
 * someone's inbox or to burn through the email quota.
 */
const handler = async (req: NextApiRequest, res: NextApiResponse<LookupResponse>) => {
    res.setHeader('Cache-Control', 'no-store')

    if (req.method !== 'POST') {
        res.setHeader('Allow', 'POST')

        return res.status(405).json({ error: 'invalid_request' })
    }

    const parsed = lookupSchema.safeParse(req.body)
    if (!parsed.success) return res.status(400).json({ error: 'invalid_request' })

    const { email } = parsed.data

    const ipAllowed = await rateLimit(
        `lookup:${hashKey(clientIp(req))}`,
        RATE_LIMITS.lookup.limit,
        RATE_LIMITS.lookup.windowSeconds
    )
    if (!ipAllowed) return res.status(429).json({ error: 'rate_limited' })

    // Over the per-address limit: answer exactly as if the email went out, so
    // the limit itself reveals nothing about the address.
    const emailAllowed = await rateLimit(
        `lookup-email:${hashKey(email)}`,
        RATE_LIMITS.lookupEmail.limit,
        RATE_LIMITS.lookupEmail.windowSeconds
    )
    if (!emailAllowed) return res.status(200).json({ ok: true })

    const { data, error } = await supabaseAdmin()
        .from('orders')
        .select('id, screening:screenings!inner(starts_at)')
        .eq('status', 'paid')
        .ilike('email', literal(email))
        .gt('screening.starts_at', new Date(Date.now() - GRACE_MS).toISOString())
        .order('paid_at', { ascending: false })
        .limit(LOOKUP_MAX_ORDERS)

    if (error) {
        console.error('[ticketing] ticket lookup failed', error.message)

        // Still the neutral answer: the buyer can try again, and an error
        // here must not become a way to tell addresses apart.
        return res.status(200).json({ ok: true })
    }

    // One after another, not in parallel: each email renders QR codes and a
    // PDF, and a buyer has at most a handful of orders.
    for (const order of data ?? []) {
        await sendTicketEmail(order.id, { idempotencyKey: `lookup-${order.id}-${Math.floor(Date.now() / 600_000)}` })
    }

    return res.status(200).json({ ok: true })
}

export default handler
