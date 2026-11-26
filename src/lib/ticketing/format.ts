import type { Currency, Lang } from '@/types/ticketing'

/**
 * Date, time and money formatting for ticketing. Runs on the server, in the
 * browser and inside emails, and must give byte-identical output in all of
 * them.
 *
 * Never ask
 * Intl for month or weekday NAMES, because Node and browsers ship different
 * locale data ("18 sht" vs "18 Sept") and React hydration breaks. Intl is only
 * used for the timezone maths, with numeric parts in en-US, which is the same
 * everywhere; names come from the fixed tables below.
 */

const MONTHS: Record<Lang, string[]> = {
    sq: ['janar', 'shkurt', 'mars', 'prill', 'maj', 'qershor', 'korrik', 'gusht', 'shtator', 'tetor', 'nëntor', 'dhjetor'],
    en: ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
}

const MONTHS_SHORT: Record<Lang, string[]> = {
    sq: ['jan', 'shk', 'mar', 'pri', 'maj', 'qer', 'korr', 'gush', 'sht', 'tet', 'nën', 'dhj'],
    en: ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
}

// Index 0 is Sunday, matching Date#getUTCDay.
const WEEKDAYS: Record<Lang, string[]> = {
    sq: ['e diel', 'e hënë', 'e martë', 'e mërkurë', 'e enjte', 'e premte', 'e shtunë'],
    en: ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
}

const WEEKDAYS_SHORT: Record<Lang, string[]> = {
    sq: ['Die', 'Hën', 'Mar', 'Mër', 'Enj', 'Pre', 'Sht'],
    en: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
}

export interface ZonedParts {
    year: number
    month: number
    day: number
    hour: number
    minute: number
    weekday: number
}

const partsFormatters = new Map<string, Intl.DateTimeFormat>()

const formatterFor = (timeZone: string): Intl.DateTimeFormat => {
    let formatter = partsFormatters.get(timeZone)

    if (!formatter) {
        formatter = new Intl.DateTimeFormat('en-US', {
            timeZone,
            hourCycle: 'h23',
            year: 'numeric',
            month: 'numeric',
            day: 'numeric',
            hour: 'numeric',
            minute: 'numeric',
            second: 'numeric'
        })
        partsFormatters.set(timeZone, formatter)
    }

    return formatter
}

/** Wall-clock parts of an instant in a given IANA zone. */
export const zonedParts = (instant: string | Date, timeZone: string): ZonedParts => {
    const date = typeof instant === 'string' ? new Date(instant) : instant
    const parts = formatterFor(timeZone).formatToParts(date)
    const get = (type: Intl.DateTimeFormatPartTypes) => Number(parts.find(part => part.type === type)?.value ?? 0)

    const year = get('year')
    const month = get('month')
    const day = get('day')

    return {
        year,
        month,
        day,
        hour: get('hour') % 24,
        minute: get('minute'),
        weekday: new Date(Date.UTC(year, month - 1, day)).getUTCDay()
    }
}

const pad = (value: number) => String(value).padStart(2, '0')

/** "20:00" in the venue's local time. */
export const formatTime = (instant: string, timeZone: string): string => {
    const { hour, minute } = zonedParts(instant, timeZone)

    return `${pad(hour)}:${pad(minute)}`
}

/** "E shtunë, 21 nëntor 2026" / "Saturday, 21 November 2026". */
export const formatDateLong = (instant: string, timeZone: string, lang: Lang): string => {
    const { year, month, day, weekday } = zonedParts(instant, timeZone)
    const name = WEEKDAYS[lang][weekday]

    return `${name.charAt(0).toUpperCase()}${name.slice(1)}, ${day} ${MONTHS[lang][month - 1]} ${year}`
}

/** Pieces for the big date block on a screening card. */
export const formatDateBlock = (instant: string, timeZone: string, lang: Lang) => {
    const { month, day, weekday, year } = zonedParts(instant, timeZone)

    return {
        day: pad(day),
        month: MONTHS_SHORT[lang][month - 1],
        weekday: WEEKDAYS_SHORT[lang][weekday],
        year: String(year)
    }
}

/** "21 nën 2026, 20:00" — compact form for tables and the scanner. */
export const formatDateTimeShort = (instant: string, timeZone: string, lang: Lang): string => {
    const { year, month, day } = zonedParts(instant, timeZone)

    return `${day} ${MONTHS_SHORT[lang][month - 1]} ${year}, ${formatTime(instant, timeZone)}`
}

/**
 * "12,50 €" (sq) / "€12.50" (en); Swiss francs are written "CHF 25.00".
 * Built by hand rather than with Intl.NumberFormat for the same determinism
 * reason as the dates.
 */
export const formatMoney = (minor: number, currency: Currency, lang: Lang): string => {
    const negative = minor < 0
    const absolute = Math.abs(Math.round(minor))
    const whole = Math.floor(absolute / 100)
    const cents = pad(absolute % 100)

    const groupSeparator = lang === 'sq' ? '.' : ','
    const decimalSeparator = lang === 'sq' ? ',' : '.'
    const grouped = String(whole).replace(/\B(?=(\d{3})+(?!\d))/g, groupSeparator)
    const amount = `${negative ? '-' : ''}${grouped}${decimalSeparator}${cents}`

    if (currency === 'CHF') return `CHF ${amount}`

    return lang === 'sq' ? `${amount} €` : `€${amount}`
}

/** "12.50" — the plain decimal an admin types into the price field. */
export const minorToDecimal = (minor: number): string => (minor / 100).toFixed(2)

/** Parses "12.5", "12,50" or "12" into minor units. Null when not a price. */
export const decimalToMinor = (value: string): number | null => {
    const normalised = value.trim().replace(',', '.')
    if (!/^\d{1,6}(\.\d{1,2})?$/.test(normalised)) return null

    return Math.round(Number(normalised) * 100)
}

/** Offset of `timeZone` from UTC at `instant`, in milliseconds. */
const zoneOffset = (instant: Date, timeZone: string): number => {
    const parts = formatterFor(timeZone).formatToParts(instant)
    const get = (type: Intl.DateTimeFormatPartTypes) => Number(parts.find(part => part.type === type)?.value ?? 0)
    const asUtc = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour') % 24, get('minute'), get('second'))

    return asUtc - Math.floor(instant.getTime() / 1000) * 1000
}

/**
 * Converts a wall-clock time typed by the admin ("2026-11-21T20:00", the
 * value of an <input type="datetime-local">) in the venue's zone into a UTC
 * instant. Handles the CET ↔ CEST switch: the offset is re-checked at the
 * candidate instant and corrected if the guess landed across a DST boundary.
 */
export const zonedLocalToUtc = (local: string, timeZone: string): Date | null => {
    const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(local)
    if (!match) return null

    const [, year, month, day, hour, minute] = match.map(Number)
    const guess = Date.UTC(year, month - 1, day, hour, minute)

    const firstOffset = zoneOffset(new Date(guess), timeZone)
    let utc = guess - firstOffset

    const secondOffset = zoneOffset(new Date(utc), timeZone)
    if (secondOffset !== firstOffset) utc = guess - secondOffset

    return new Date(utc)
}

/** The inverse, for pre-filling a datetime-local input. */
export const utcToZonedLocal = (instant: string, timeZone: string): string => {
    const { year, month, day, hour, minute } = zonedParts(instant, timeZone)

    return `${year}-${pad(month)}-${pad(day)}T${pad(hour)}:${pad(minute)}`
}

/** Google Maps link for a venue: the admin's override, or a search. */
export const mapLink = (screening: { map_url: string | null; venue: string; address: string; city: string }): string =>
    screening.map_url ??
    `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${screening.venue}, ${screening.address}, ${screening.city}`)}`

/** "ABCD-EFGH-JKLM-NPQR" — the manual check-in code as printed. */
export const formatTicketCode = (code: string): string => code.replace(/(.{4})(?=.)/g, '$1-')
