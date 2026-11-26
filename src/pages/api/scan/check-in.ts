import type { CheckInResult } from '@/types/ticketing'

import { scanSchema, tokenFromScan } from '@/lib/ticketing/schemas'
import { rateLimit } from '@/lib/ticketing/rate-limit'
import { supabaseAdmin } from '@/lib/ticketing/supabase'
import { withStaff } from '@/lib/ticketing/auth'

import { RATE_LIMITS } from '@/constants/ticketing'

/**
 * POST /api/scan/check-in  { screeningId, code }  (staff or admin)
 *
 * One round trip, one atomic UPDATE in `check_in_ticket()`. `code` is the QR
 * token or the manual code; the function tells them apart.
 */
export default withStaff(['staff', 'admin'], async (req, res, staff) => {
    if (req.method !== 'POST') {
        res.setHeader('Allow', 'POST')

        return res.status(405).end()
    }

    const parsed = scanSchema.safeParse(req.body)
    if (!parsed.success) return res.status(400).json({ result: 'invalid' } satisfies CheckInResult)

    const allowed = await rateLimit(`scan:${staff.id}`, RATE_LIMITS.scan.limit, RATE_LIMITS.scan.windowSeconds)
    if (!allowed) return res.status(429).json({ error: 'rate_limited' })

    const { data, error } = await supabaseAdmin().rpc('check_in_ticket', {
        // The QR holds <site>/t/<token>; manual entry is a code or bare token.
        p_code: tokenFromScan(parsed.data.code),
        p_screening_id: parsed.data.screeningId,
        p_staff: staff.id
    })

    if (error) {
        console.error('[ticketing] check_in_ticket failed', error.message)

        return res.status(500).json({ error: 'server_error' })
    }

    return res.status(200).json(data as CheckInResult)
})
