import type { OrderRow, ScreeningRow, TicketRow } from '@/types/ticketing'

import { z } from 'zod'

import { supabaseAdmin } from '@/lib/ticketing/supabase'
import { withStaff } from '@/lib/ticketing/auth'
import { formatTicketCode, utcToZonedLocal } from '@/lib/ticketing/format'

/**
 * GET /api/admin/screenings/:id/guests — guest list CSV (admin).
 *
 * One row per ticket for paid and refunded orders, so a door team working
 * from paper still sees refunded tickets marked void. UTF-8 with a BOM so
 * Excel shows ë and ç correctly. Cells that a spreadsheet would execute as a
 * formula (=, +, -, @) are prefixed with an apostrophe.
 */

const cell = (value: unknown): string => {
    let text = value === null || value === undefined ? '' : String(value)
    if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`

    return `"${text.replace(/"/g, '""')}"`
}

export default withStaff(['admin'], async (req, res) => {
    if (req.method !== 'GET') {
        res.setHeader('Allow', 'GET')

        return res.status(405).end()
    }

    const id = z.uuid().safeParse(req.query.id)
    if (!id.success) return res.status(404).end()

    const db = supabaseAdmin()

    const [{ data: screening }, { data: orders, error: ordersError }, { data: tickets, error: ticketsError }] = await Promise.all([
        db.from('screenings').select('*').eq('id', id.data).maybeSingle<ScreeningRow>(),
        db.from('orders')
            .select('id, reference, name, email, quantity, amount_minor, currency, status, paid_at')
            .eq('screening_id', id.data)
            .in('status', ['paid', 'refunded'])
            .returns<Pick<OrderRow, 'id' | 'reference' | 'name' | 'email' | 'quantity' | 'amount_minor' | 'currency' | 'status' | 'paid_at'>[]>(),
        db.from('tickets')
            .select('order_id, seq, code, status, used_at')
            .eq('screening_id', id.data)
            .order('seq')
            .returns<Pick<TicketRow, 'order_id' | 'seq' | 'code' | 'status' | 'used_at'>[]>()
    ])

    if (!screening) return res.status(404).end()
    if (ordersError || ticketsError) return res.status(500).end()

    const local = (iso: string | null) => (iso ? utcToZonedLocal(iso, screening.timezone).replace('T', ' ') : '')

    const header = [
        'reference', 'name', 'email', 'ticket', 'code', 'ticket_status', 'checked_in_at',
        'order_status', 'order_tickets', 'order_amount', 'currency', 'paid_at'
    ]

    const byOrder = new Map((orders ?? []).map(order => [order.id, order]))

    const rows = (tickets ?? [])
        .filter(ticket => byOrder.has(ticket.order_id))
        .map(ticket => ({ ticket, order: byOrder.get(ticket.order_id)! }))
        .sort((a, b) =>
            (a.order.name ?? a.order.email ?? '').localeCompare(b.order.name ?? b.order.email ?? '') || a.ticket.seq - b.ticket.seq)
        .map(({ ticket, order }) => [
            order.reference,
            order.name,
            order.email,
            `${ticket.seq}/${order.quantity}`,
            formatTicketCode(ticket.code),
            ticket.status,
            local(ticket.used_at),
            order.status,
            order.quantity,
            (order.amount_minor / 100).toFixed(2),
            order.currency,
            local(order.paid_at)
        ].map(cell).join(','))

    const csv = '﻿' + [header.map(cell).join(','), ...rows].join('\r\n') + '\r\n'

    const slug = `${screening.city}-${utcToZonedLocal(screening.starts_at, screening.timezone).slice(0, 10)}`
        .normalize('NFD')
        .replace(/[̀-ͯ]/g, '')
        .replace(/[^A-Za-z0-9-]+/g, '-')
        .toLowerCase()

    res.setHeader('Content-Type', 'text/csv; charset=utf-8')
    res.setHeader('Content-Disposition', `attachment; filename="ego2-guests-${slug}.csv"`)

    return res.status(200).send(csv)
})
