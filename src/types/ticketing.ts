/**
 * Shapes shared by the ticketing pages, API routes and server helpers.
 * Database rows are snake_case (as Postgres returns them); everything the UI
 * builds for itself is camelCase.
 */

export type Lang = 'sq' | 'en'

export type CountryCode = 'XK' | 'AL' | 'DE' | 'CH'

export type Currency = 'EUR' | 'CHF'

export type ScreeningStatus = 'draft' | 'published' | 'cancelled'

/** What a buyer sees on a screening. Computed in `public_screenings()`. */
export type Availability =
    | 'available'
    | 'few_left'
    | 'sold_out'
    | 'sales_closed'
    | 'not_open'
    | 'cancelled'

export type OrderStatus = 'pending' | 'processing' | 'paid' | 'expired' | 'failed' | 'refunded'

export type TicketStatus = 'valid' | 'used' | 'void'

export type EmailStatus = 'pending' | 'sent' | 'failed'

export type StaffRole = 'staff' | 'admin'

/** A row of `public_screenings()` — the only screening data the public sees. */
export interface PublicScreening {
    id: string
    film: string
    country: CountryCode
    city: string
    venue: string
    address: string
    map_url: string | null
    starts_at: string
    timezone: string
    price_minor: number
    currency: Currency
    max_per_order: number
    sales_open_at: string | null
    sales_close_at: string | null
    /** Seats in the hall (published on purpose: "45 of 50 seats left"). */
    capacity: number
    seats_left: number
    availability: Availability
}

/** A full `screenings` row, admin only. */
export interface ScreeningRow {
    id: string
    film: string
    country: CountryCode
    city: string
    venue: string
    address: string
    map_url: string | null
    starts_at: string
    timezone: string
    capacity: number
    price_minor: number
    currency: Currency
    max_per_order: number
    /** Free screenings only: tickets one email may hold in total. */
    max_per_email: number
    sales_open_at: string | null
    sales_close_at: string | null
    status: ScreeningStatus
    created_at: string
    updated_at: string
}

export interface ScreeningStats {
    screening_id: string
    sold: number
    held: number
    remaining: number
    revenue_minor: number
    refunded_minor: number
    checked_in: number
    paid_orders: number
}

export interface OrderRow {
    id: string
    reference: string
    access_token: string
    screening_id: string
    email: string | null
    name: string | null
    quantity: number
    unit_amount_minor: number
    amount_minor: number
    currency: Currency
    lang: Lang
    status: OrderStatus
    stripe_session_id: string | null
    stripe_payment_intent_id: string | null
    expires_at: string
    paid_at: string | null
    refunded_amount_minor: number
    flag: string | null
    email_status: EmailStatus | null
    email_error: string | null
    email_sent_at: string | null
    created_at: string
}

export interface TicketRow {
    id: string
    order_id: string
    screening_id: string
    seq: number
    token: string
    code: string
    status: TicketStatus
    used_at: string | null
}

/** Order as the admin table shows it — no secrets (tokens) included. */
export type AdminOrder = Omit<OrderRow, 'access_token'>

export interface StaffMember {
    user_id: string
    email: string
    role: StaffRole
    created_at: string
}

/** Result of `reserve_seats()`. */
export type ReserveResult =
    | {
        ok: true
        order_id: string
        reference: string
        access_token: string
        amount_minor: number
        remaining: number
    }
    | {
        ok: false
        error: 'not_found' | 'sales_closed' | 'not_open' | 'invalid_quantity' | 'sold_out' | 'not_enough'
        remaining?: number
        max?: number
    }

/** Result of `check_in_ticket()`, as the scanner renders it. */
export type CheckInResult =
    | {
        result: 'valid'
        seq: number
        code: string
        used_at: string
        reference: string
        name: string | null
        email: string | null
        quantity: number
        checked_in: number
    }
    | { result: 'already_used'; used_at: string; reference: string; name: string | null; seq: number; quantity: number }
    | { result: 'wrong_screening'; city: string; venue: string; starts_at: string; timezone: string }
    | { result: 'refunded'; reference: string }
    | { result: 'invalid' }

/** Error codes the checkout API returns, mapped to copy on the client. */
export type CheckoutErrorCode =
    | 'not_found'
    | 'sales_closed'
    | 'not_open'
    | 'invalid_quantity'
    | 'sold_out'
    | 'not_enough'
    | 'rate_limited'
    | 'email_required'
    | 'email_limit'
    | 'invalid_request'
    | 'server_error'

export interface CheckoutResponse {
    url?: string
    error?: CheckoutErrorCode
    remaining?: number
}
