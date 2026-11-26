import type { SupabaseClient, User } from '@supabase/supabase-js'

import { staffCreateSchema } from '@/lib/ticketing/schemas'
import { generatePassword } from '@/lib/ticketing/password'
import { supabaseAdmin } from '@/lib/ticketing/supabase'
import { withStaff } from '@/lib/ticketing/auth'

/**
 * POST /api/admin/staff  { email, role }  (admin)
 *
 * Creates a Supabase Auth user with a generated password and grants the role.
 * Accounts are created directly rather than by invite email, because
 * Supabase's built-in mailer only delivers to project members until custom
 * SMTP is configured — invites would silently never arrive.
 *
 * The password is returned ONCE in the response and never stored by us.
 */

const findUserByEmail = async (db: SupabaseClient, email: string): Promise<User | null> => {
    for (let page = 1; page <= 20; page++) {
        const { data, error } = await db.auth.admin.listUsers({ page, perPage: 200 })
        if (error) throw error

        const match = data.users.find(user => user.email?.toLowerCase() === email)
        if (match) return match
        if (data.users.length < 200) return null
    }

    return null
}

export default withStaff(['admin'], async (req, res) => {
    if (req.method !== 'POST') {
        res.setHeader('Allow', 'POST')

        return res.status(405).end()
    }

    const parsed = staffCreateSchema.safeParse(req.body)
    if (!parsed.success) return res.status(422).json({ error: 'invalid' })

    const { email, role } = parsed.data
    const db = supabaseAdmin()
    const password = generatePassword()

    try {
        let userId: string

        const { data: created, error: createError } = await db.auth.admin.createUser({
            email,
            password,
            email_confirm: true
        })

        if (createError) {
            // Already an Auth user (e.g. removed from staff earlier): reuse it
            // with a fresh password, unless it still has a role.
            const existing = await findUserByEmail(db, email)
            if (!existing) throw createError

            const { data: role } = await db.from('staff_roles').select('role').eq('user_id', existing.id).maybeSingle()
            if (role) return res.status(409).json({ error: 'exists' })

            const { error: updateError } = await db.auth.admin.updateUserById(existing.id, { password })
            if (updateError) throw updateError

            userId = existing.id
        } else {
            userId = created.user.id
        }

        const { error: roleError } = await db.from('staff_roles').insert({ user_id: userId, email, role })
        if (roleError) throw roleError

        return res.status(201).json({ userId, email, password })
    } catch (error) {
        console.error('[ticketing] create staff failed', error)

        return res.status(500).json({ error: 'failed' })
    }
})
