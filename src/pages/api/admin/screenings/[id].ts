import { z } from 'zod'

import { parseScreeningForm, statusSchema } from '@/lib/ticketing/schemas'
import { supabaseAdmin } from '@/lib/ticketing/supabase'
import { withStaff } from '@/lib/ticketing/auth'

/**
 * PUT   /api/admin/screenings/:id   full edit from the form (admin)
 * PATCH /api/admin/screenings/:id   { status } — publish / unpublish / cancel
 *
 * Screenings are never deleted: orders reference them. Cancelling stops sales
 * immediately and hides the screening from the list; refunds stay a
 * deliberate action in Stripe.
 */
export default withStaff(['admin'], async (req, res) => {
    const id = z.uuid().safeParse(req.query.id)
    if (!id.success) return res.status(404).json({ error: 'not_found' })

    const db = supabaseAdmin()

    const { data: existing } = await db
        .from('screenings')
        .select('id, currency, capacity')
        .eq('id', id.data)
        .maybeSingle()

    if (!existing) return res.status(404).json({ error: 'not_found' })

    if (req.method === 'PATCH') {
        const parsed = statusSchema.safeParse(req.body)
        if (!parsed.success) return res.status(400).json({ error: 'invalid' })

        const { error } = await db.from('screenings').update({ status: parsed.data.status }).eq('id', id.data)
        if (error) return res.status(500).json({ error: 'server_error' })

        return res.status(200).json({ ok: true })
    }

    if (req.method !== 'PUT') {
        res.setHeader('Allow', 'PUT, PATCH')

        return res.status(405).end()
    }

    const parsed = parseScreeningForm(req.body, { isNew: false })
    if (!parsed.ok) return res.status(422).json({ fields: parsed.fields })

    // Capacity can shrink, but never below what is already sold or held.
    const { data: taken, error: takenError } = await db.rpc('seats_taken', { p_screening_id: id.data })
    if (takenError) return res.status(500).json({ error: 'server_error' })

    if (parsed.record.capacity < Number(taken)) {
        return res.status(422).json({ fields: { capacity: 'capacityBelowTaken' }, taken: Number(taken) })
    }

    // Changing currency would make existing orders and revenue meaningless.
    if (parsed.record.currency !== existing.currency) {
        const { count } = await db
            .from('orders')
            .select('id', { count: 'exact', head: true })
            .eq('screening_id', id.data)

        if ((count ?? 0) > 0) return res.status(422).json({ fields: { currency: 'currencyLocked' } })
    }

    const { error } = await db.from('screenings').update(parsed.record).eq('id', id.data)

    if (error) {
        console.error('[ticketing] update screening failed', error.message)

        return res.status(500).json({ error: 'server_error' })
    }

    return res.status(200).json({ ok: true })
})
