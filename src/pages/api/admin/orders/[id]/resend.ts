import { z } from 'zod'

import { sendTicketEmail } from '@/lib/ticketing/email'
import { withStaff } from '@/lib/ticketing/auth'

/** POST /api/admin/orders/:id/resend — send the ticket email again (admin). */
export default withStaff(['admin'], async (req, res) => {
    if (req.method !== 'POST') {
        res.setHeader('Allow', 'POST')

        return res.status(405).end()
    }

    const id = z.uuid().safeParse(req.query.id)
    if (!id.success) return res.status(404).json({ ok: false, error: 'not_found' })

    const result = await sendTicketEmail(id.data)

    return res.status(result.ok ? 200 : 502).json(result)
})
