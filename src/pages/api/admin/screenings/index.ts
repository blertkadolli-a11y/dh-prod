import { parseScreeningForm } from '@/lib/ticketing/schemas'
import { supabaseAdmin } from '@/lib/ticketing/supabase'
import { withStaff } from '@/lib/ticketing/auth'

/** POST /api/admin/screenings — create a screening (admin). */
export default withStaff(['admin'], async (req, res) => {
    if (req.method !== 'POST') {
        res.setHeader('Allow', 'POST')

        return res.status(405).end()
    }

    const parsed = parseScreeningForm(req.body, { isNew: true })
    if (!parsed.ok) return res.status(422).json({ fields: parsed.fields })

    const { data, error } = await supabaseAdmin()
        .from('screenings')
        .insert(parsed.record)
        .select('id')
        .single()

    if (error) {
        console.error('[ticketing] create screening failed', error.message)

        return res.status(500).json({ error: 'server_error' })
    }

    return res.status(201).json({ id: data.id })
})
