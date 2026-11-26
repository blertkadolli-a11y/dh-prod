import { z } from 'zod'

import { countryByCode, CURRENCIES } from '@/constants/ticketing'
import { decimalToMinor, zonedLocalToUtc } from '@/lib/ticketing/format'

/**
 * Request validation. Every API route parses its input through one of these
 * before anything touches the database; nothing from the client is trusted,
 * and nothing about price is accepted from it at all.
 */

const uuid = z.uuid()

export const checkoutSchema = z.object({
    screeningId: uuid,
    quantity: z.number().int().min(1).max(50),
    lang: z.enum(['sq', 'en']).default('sq'),
    // Only used for FREE screenings, which never reach Stripe — so the site
    // collects the address the tickets go to. Paid orders take it from Stripe.
    email: z.email().max(254).transform(value => value.trim().toLowerCase()).optional(),
    name: z.string().trim().max(120).optional()
})

export const lookupSchema = z.object({
    email: z.email().max(254).transform(value => value.trim().toLowerCase()),
    lang: z.enum(['sq', 'en']).default('sq')
})

export const accessTokenSchema = z.string().regex(/^[A-Za-z0-9_-]{40,64}$/)

/** A ticket token as it appears in a QR link (26 or 52 base32, or 43 base64url for the earliest tickets). */
export const ticketTokenSchema = z.string().regex(/^[A-Za-z0-9_-]{20,64}$/)

/**
 * The scanner may receive the QR's link (<site>/t/<token>), a bare token, or a
 * typed manual code. Links are reduced to their token; everything else passes
 * through for check_in_ticket() to match.
 */
export const tokenFromScan = (raw: string): string => {
    const match = /\/t\/([A-Za-z0-9_-]{20,64})\/?(?:[?#].*)?$/.exec(raw.trim())

    return match ? match[1] : raw.trim()
}

export const scanSchema = z.object({
    screeningId: uuid,
    code: z.string().trim().min(1).max(200)
})

export const staffCreateSchema = z.object({
    email: z.email().max(254).transform(value => value.trim().toLowerCase()),
    role: z.enum(['staff', 'admin'])
})

export const statusSchema = z.object({
    status: z.enum(['draft', 'published', 'cancelled'])
})

/** What the admin form posts. Times are venue-local "YYYY-MM-DDTHH:mm". */
export const screeningFormSchema = z.object({
    film: z.string().trim().min(1).max(120),
    country: z.enum(['XK', 'AL', 'DE', 'CH']),
    city: z.string().trim().min(1).max(120),
    venue: z.string().trim().min(1).max(160),
    address: z.string().trim().min(1).max(300),
    mapUrl: z.string().trim().max(500).default(''),
    startsAt: z.string(),
    capacity: z.coerce.number().int().min(1).max(100000),
    price: z.string(),
    currency: z.enum(CURRENCIES as [string, ...string[]]),
    maxPerOrder: z.coerce.number().int().min(1).max(50),
    // Free screenings only: tickets one email may hold in total (see 0006).
    maxPerEmail: z.coerce.number().int().min(1).max(50).default(4),
    salesOpen: z.string().default(''),
    salesClose: z.string().default(''),
    status: z.enum(['draft', 'published', 'cancelled'])
})

export type ScreeningForm = z.infer<typeof screeningFormSchema>

/** Field-level error codes; the admin UI maps them onto translated copy. */
export type ScreeningFieldError =
    | 'required'
    | 'invalid'
    | 'price'
    | 'startInPast'
    | 'closeBeforeOpen'
    | 'capacityBelowTaken'
    | 'currencyLocked'

export interface ScreeningRecord {
    film: string
    country: string
    city: string
    venue: string
    address: string
    map_url: string | null
    starts_at: string
    timezone: string
    capacity: number
    price_minor: number
    currency: string
    max_per_order: number
    max_per_email: number
    sales_open_at: string | null
    sales_close_at: string | null
    status: string
}

/**
 * Validates the admin form and converts it to a database row: venue-local
 * times become UTC instants in the country's timezone, the decimal price
 * becomes minor units. Checks that depend on existing orders (capacity,
 * currency) are done by the route, which knows them.
 */
export const parseScreeningForm = (
    body: unknown,
    { isNew }: { isNew: boolean }
): { ok: true; record: ScreeningRecord } | { ok: false; fields: Record<string, ScreeningFieldError> } => {
    const parsed = screeningFormSchema.safeParse(body)

    if (!parsed.success) {
        const fields: Record<string, ScreeningFieldError> = {}

        for (const issue of parsed.error.issues) {
            const key = String(issue.path[0] ?? 'form')
            fields[key] ??= issue.code === 'invalid_type' || issue.code === 'too_small' ? 'required' : 'invalid'
        }

        return { ok: false, fields }
    }

    const form = parsed.data
    const fields: Record<string, ScreeningFieldError> = {}
    const timezone = countryByCode(form.country)?.timezone ?? 'Europe/Berlin'

    const startsAt = zonedLocalToUtc(form.startsAt, timezone)
    if (!startsAt) fields.startsAt = form.startsAt ? 'invalid' : 'required'
    else if (isNew && startsAt.getTime() <= Date.now()) fields.startsAt = 'startInPast'

    // 0 = free screening (no Stripe). Paid prices keep Stripe's 0.50 minimum.
    const priceMinor = decimalToMinor(form.price)
    if (priceMinor === null || (priceMinor !== 0 && priceMinor < 50)) fields.price = 'price'

    const salesOpen = form.salesOpen ? zonedLocalToUtc(form.salesOpen, timezone) : null
    if (form.salesOpen && !salesOpen) fields.salesOpen = 'invalid'

    const salesClose = form.salesClose ? zonedLocalToUtc(form.salesClose, timezone) : null
    if (form.salesClose && !salesClose) fields.salesClose = 'invalid'

    if (salesOpen && salesClose && salesClose <= salesOpen) fields.salesClose = 'closeBeforeOpen'

    if (form.mapUrl && !/^https:\/\/\S+$/.test(form.mapUrl)) fields.mapUrl = 'invalid'

    if (Object.keys(fields).length > 0 || !startsAt || priceMinor === null) {
        return { ok: false, fields }
    }

    return {
        ok: true,
        record: {
            film: form.film,
            country: form.country,
            city: form.city,
            venue: form.venue,
            address: form.address,
            map_url: form.mapUrl || null,
            starts_at: startsAt.toISOString(),
            timezone,
            capacity: form.capacity,
            price_minor: priceMinor,
            currency: form.currency,
            max_per_order: form.maxPerOrder,
            max_per_email: form.maxPerEmail,
            sales_open_at: salesOpen?.toISOString() ?? null,
            sales_close_at: salesClose?.toISOString() ?? null,
            status: form.status
        }
    }
}
