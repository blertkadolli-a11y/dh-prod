import type { CountryCode, Currency, Lang } from '@/types/ticketing'

/**
 * Ticketing configuration. Timing values that interact with Stripe are
 * explained where they are set, because getting them wrong either oversells
 * or locks seats for too long.
 */
export const TICKETING = {
    /** Default for new screenings; each screening can override it. */
    defaultMaxPerOrder: 10,

    /** Default per-email cap for new FREE screenings (matches the column default). */
    defaultMaxPerEmail: 4,

    /**
     * Stripe Checkout session lifetime. Stripe's minimum is 30 minutes; one
     * extra minute keeps us clear of the "expires_at must be at least 30
     * minutes" error when clocks or latency are slightly off.
     */
    checkoutSessionMinutes: 31,

    /**
     * How long a pending order holds its seats. Deliberately LONGER than the
     * Stripe session: a buyer who pays in minute 30 must never find their seats
     * released before the completion webhook lands. Normally the seats come
     * back much sooner — at ~31 minutes, when Stripe sends
     * `checkout.session.expired` — and this is only the backstop if that
     * webhook never arrives.
     */
    holdMinutes: 60,

    /** Scanner counter refresh while idle. */
    scanStatsPollMs: 5000,

    /** Hold a scan result on screen this long before scanning resumes. */
    scanResultMs: 2200
} as const

/** Fixed-window rate limits: `limit` requests per `windowSeconds` per key. */
export const RATE_LIMITS = {
    // Generous per IP: mobile carriers in Kosovo and Albania put thousands of
    // phones behind a handful of addresses, and on launch day many of them buy
    // at once. Still stops a single script from cycling seat holds.
    checkout: { limit: 60, windowSeconds: 300 },
    // At the door everyone on the cinema Wi-Fi shares one address and opens
    // their tickets in the same few minutes. Tokens are 128-bit, so this is
    // about load, not guessing.
    ticketPage: { limit: 300, windowSeconds: 60 },
    // Per signed-in staff member. A busy door scans maybe one ticket a second.
    scan: { limit: 120, windowSeconds: 60 },
    // "Find my tickets": per IP, and separately per address, so nobody can
    // use the form to flood someone else's inbox with ticket emails.
    lookup: { limit: 5, windowSeconds: 600 },
    lookupEmail: { limit: 3, windowSeconds: 3600 }
} as const

/** "Find my tickets" re-sends at most this many orders per request. */
export const LOOKUP_MAX_ORDERS = 5

export const CURRENCIES: Currency[] = ['EUR', 'CHF']

export interface Country {
    code: CountryCode
    name: Record<Lang, string>
    /** IANA zone used to enter and display screening times. All are CET/CEST. */
    timezone: string
    currency: Currency
}

export const COUNTRIES: Country[] = [
    { code: 'XK', name: { sq: 'Kosovë', en: 'Kosovo' }, timezone: 'Europe/Belgrade', currency: 'EUR' },
    { code: 'AL', name: { sq: 'Shqipëri', en: 'Albania' }, timezone: 'Europe/Tirane', currency: 'EUR' },
    { code: 'DE', name: { sq: 'Gjermani', en: 'Germany' }, timezone: 'Europe/Berlin', currency: 'EUR' },
    { code: 'CH', name: { sq: 'Zvicër', en: 'Switzerland' }, timezone: 'Europe/Zurich', currency: 'CHF' }
]

export const countryByCode = (code: string): Country | undefined =>
    COUNTRIES.find(country => country.code === code)
