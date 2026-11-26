import type { OrderRow, ScreeningRow, TicketRow } from '@/types/ticketing'

import { supabaseAdmin } from '@/lib/ticketing/supabase'

/** Everything needed to render tickets: the order, its screening and tickets. */
export interface OrderBundle {
    order: OrderRow
    screening: ScreeningRow
    tickets: TicketRow[]
}

const ORDER_COLUMNS =
    'id, reference, access_token, screening_id, email, name, quantity, unit_amount_minor, amount_minor, ' +
    'currency, lang, status, stripe_session_id, stripe_payment_intent_id, expires_at, paid_at, ' +
    'refunded_amount_minor, flag, email_status, email_error, email_sent_at, created_at'

/**
 * Loads an order with its screening and tickets (service role).
 * `by.accessToken` is how the public "My tickets" page finds an order; it is
 * an exact match on a 256-bit secret, so it cannot be enumerated.
 */
export const loadOrderBundle = async (by: { id: string } | { accessToken: string }): Promise<OrderBundle | null> => {
    const db = supabaseAdmin()

    const query = db.from('orders').select(ORDER_COLUMNS)
    const { data: order, error } = await ('id' in by
        ? query.eq('id', by.id)
        : query.eq('access_token', by.accessToken)
    ).maybeSingle<OrderRow>()

    if (error) throw new Error(`loadOrderBundle: ${error.message}`)
    if (!order) return null

    const [{ data: screening, error: screeningError }, { data: tickets, error: ticketsError }] = await Promise.all([
        db.from('screenings').select('*').eq('id', order.screening_id).single<ScreeningRow>(),
        db.from('tickets')
            .select('id, order_id, screening_id, seq, token, code, status, used_at')
            .eq('order_id', order.id)
            .order('seq')
            .returns<TicketRow[]>()
    ])

    if (screeningError || !screening) throw new Error(`loadOrderBundle: screening ${screeningError?.message}`)
    if (ticketsError) throw new Error(`loadOrderBundle: tickets ${ticketsError.message}`)

    return { order, screening, tickets: tickets ?? [] }
}

/** Human-readable name for the Stripe line item and emails. */
export const screeningLabel = (screening: Pick<ScreeningRow, 'film' | 'city' | 'venue'>): string =>
    `${screening.film} — ${screening.city}, ${screening.venue}`
