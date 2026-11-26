import { z } from 'zod'

import { supabaseAdmin } from '@/lib/ticketing/supabase'
import { withStaff } from '@/lib/ticketing/auth'

const undoSchema = z.object({
    orderId: z.uuid(),
    seq: z.number().int().min(1).max(50)
})

/**
 * POST /api/admin/tickets/undo  { orderId, seq }  (admin)
 *
 * Puts one checked-in ticket back to valid, for when the wrong person was
 * admitted first. `undo_check_in()` only touches a ticket that is currently
 * `used`, so it can never revive a refunded (void) one.
 */
export default withStaff(['admin'], async (req, res) => {
    if (req.method !== 'POST') {
        res.setHeader('Allow', 'POST')

        return res.status(405).end()
    }

    const parsed = undoSchema.safeParse(req.body)
    if (!parsed.success) return res.status(400).json({ result: 'invalid' })

    const { data, error } = await supabaseAdmin().rpc('undo_check_in', {
        p_order_id: parsed.data.orderId,
        p_seq: parsed.data.seq
    })

    if (error) {
        console.error('[ticketing] undo_check_in failed', error.message)

        return res.status(500).json({ result: 'server_error' })
    }

    const result = (data as { result?: string } | null)?.result

    return res.status(result === 'undone' ? 200 : 409).json(data)
})
