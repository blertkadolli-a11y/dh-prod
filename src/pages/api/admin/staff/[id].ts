import { z } from 'zod'

import { generatePassword } from '@/lib/ticketing/password'
import { supabaseAdmin } from '@/lib/ticketing/supabase'
import { withStaff } from '@/lib/ticketing/auth'

/**
 * PATCH  /api/admin/staff/:userId   → issue a new password (shown once)
 * DELETE /api/admin/staff/:userId   → remove access and delete the account
 *
 * Removal takes effect on the person's very next request: every page and API
 * route re-reads the role from the database.
 */
export default withStaff(['admin'], async (req, res, staff) => {
    const id = z.uuid().safeParse(req.query.id)
    if (!id.success) return res.status(404).json({ error: 'not_found' })

    const db = supabaseAdmin()

    const { data: member } = await db.from('staff_roles').select('email').eq('user_id', id.data).maybeSingle()
    if (!member) return res.status(404).json({ error: 'not_found' })

    if (req.method === 'PATCH') {
        const password = generatePassword()
        const { error } = await db.auth.admin.updateUserById(id.data, { password })
        if (error) return res.status(500).json({ error: 'failed' })

        return res.status(200).json({ email: member.email, password })
    }

    if (req.method === 'DELETE') {
        if (id.data === staff.id) return res.status(422).json({ error: 'self' })

        // Deleting the Auth user cascades to staff_roles and ends the session.
        const { error } = await db.auth.admin.deleteUser(id.data)
        if (error) {
            // Fall back to removing just the role, which revokes access anyway.
            await db.from('staff_roles').delete().eq('user_id', id.data)
        }

        return res.status(200).json({ ok: true })
    }

    res.setHeader('Allow', 'PATCH, DELETE')

    return res.status(405).end()
})
