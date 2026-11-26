import type { NextApiRequest, NextApiResponse } from 'next'

import { accessTokenSchema } from '@/lib/ticketing/schemas'
import { clientIp, hashKey, rateLimit } from '@/lib/ticketing/rate-limit'
import { loadOrderBundle } from '@/lib/ticketing/orders'
import { renderTicketsPdf } from '@/lib/ticketing/pdf'
import { env } from '@/lib/ticketing/env'

import { RATE_LIMITS } from '@/constants/ticketing'

/** GET /api/tickets/<access token>/pdf — the order's tickets as a PDF. Paid orders only. */
const handler = async (req: NextApiRequest, res: NextApiResponse) => {
    res.setHeader('Cache-Control', 'private, no-store')
    res.setHeader('X-Robots-Tag', 'noindex')

    if (req.method !== 'GET') {
        res.setHeader('Allow', 'GET')

        return res.status(405).end()
    }

    const token = accessTokenSchema.safeParse(req.query.token)
    if (!token.success) return res.status(404).end()

    const allowed = await rateLimit(
        `ticket-page:${hashKey(clientIp(req))}`,
        RATE_LIMITS.ticketPage.limit,
        RATE_LIMITS.ticketPage.windowSeconds
    )
    if (!allowed) return res.status(429).end()

    const bundle = await loadOrderBundle({ accessToken: token.data })
    if (!bundle || bundle.order.status !== 'paid') return res.status(404).end()

    const pdf = await renderTicketsPdf(bundle, env.siteUrl())

    res.setHeader('Content-Type', 'application/pdf')
    res.setHeader('Content-Disposition', `attachment; filename="ego2-bileta-${bundle.order.reference}.pdf"`)

    return res.status(200).send(Buffer.from(pdf))
}

export default handler
