import type { NextApiRequest, NextApiResponse } from 'next'

import { accessTokenSchema } from '@/lib/ticketing/schemas'
import { clientIp, hashKey, rateLimit } from '@/lib/ticketing/rate-limit'
import { supabaseAdmin } from '@/lib/ticketing/supabase'

import { RATE_LIMITS } from '@/constants/ticketing'

/**
 * GET /api/tickets/status?order=<access token>
 *
 * Read-only order status for the success page to poll while the webhook
 * lands. Returns the status and reference only — no tickets, no email.
 */
const handler = async (req: NextApiRequest, res: NextApiResponse) => {
    res.setHeader('Cache-Control', 'no-store')

    if (req.method !== 'GET') {
        res.setHeader('Allow', 'GET')

        return res.status(405).end()
    }

    const token = accessTokenSchema.safeParse(req.query.order)
    if (!token.success) return res.status(400).json({ error: 'invalid' })

    const allowed = await rateLimit(
        `ticket-page:${hashKey(clientIp(req))}`,
        RATE_LIMITS.ticketPage.limit,
        RATE_LIMITS.ticketPage.windowSeconds
    )
    if (!allowed) return res.status(429).json({ error: 'rate_limited' })

    const { data, error } = await supabaseAdmin()
        .from('orders')
        .select('status, reference')
        .eq('access_token', token.data)
        .maybeSingle()

    if (error) return res.status(500).json({ error: 'server_error' })
    if (!data) return res.status(404).json({ error: 'not_found' })

    return res.status(200).json({ status: data.status, reference: data.reference })
}

export default handler
