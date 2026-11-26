import type { ScreeningStats } from '@/types/ticketing'

import { z } from 'zod'

import { supabaseAdmin } from '@/lib/ticketing/supabase'
import { withStaff } from '@/lib/ticketing/auth'

/** GET /api/scan/stats?screeningId=…  (staff or admin) — the live door counter. */
export default withStaff(['staff', 'admin'], async (req, res) => {
    if (req.method !== 'GET') {
        res.setHeader('Allow', 'GET')

        return res.status(405).end()
    }

    const id = z.uuid().safeParse(req.query.screeningId)
    if (!id.success) return res.status(400).json({ error: 'invalid' })

    const { data, error } = await supabaseAdmin().rpc('screening_stats', { p_screening_id: id.data })
    if (error) return res.status(500).json({ error: 'server_error' })

    const row = (data as ScreeningStats[] | null)?.[0]
    if (!row) return res.status(404).json({ error: 'not_found' })

    return res.status(200).json({ sold: row.sold, checkedIn: row.checked_in })
})
