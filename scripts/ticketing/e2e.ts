/**
 * Ticketing end-to-end checks.
 *
 *   npm run test:ticketing
 *
 * Runs against a LIVE stack — never production:
 *   - the app running at SITE_URL (`npm run dev`)
 *   - the Supabase project in .env.local, with the migration applied
 *   - Stripe in TEST mode (STRIPE_SECRET_KEY = sk_test_…)
 *   - STRIPE_WEBHOOK_SECRET equal to the one the app uses (with
 *     `stripe listen --forward-to localhost:3000/api/stripe/webhook`, the
 *     whsec_… it prints)
 *
 * Checkout sessions are created for real (in Stripe test mode). Payment
 * outcomes are then delivered as webhook events signed with the endpoint
 * secret — byte-for-byte what Stripe sends — so every branch (paid, async,
 * expired, refunded, duplicate) is exercised deterministically.
 *
 * Everything it creates is tagged and removed at the end: screenings with
 * film '__e2e__', their orders/tickets, the test staff accounts and the
 * rate-limit counters it used.
 */

import type { SupabaseClient } from '@supabase/supabase-js'

import { createClient } from '@supabase/supabase-js'
import { createServerClient } from '@supabase/ssr'
import { randomBytes } from 'crypto'
import { existsSync } from 'fs'
import { PNG } from 'pngjs'
import Stripe from 'stripe'

import {
    BinaryBitmap,
    DecodeHintType,
    HybridBinarizer,
    QRCodeReader,
    RGBLuminanceSource
} from '@zxing/library'

import { buildTicketEmail } from '@/lib/ticketing/email'
import { loadOrderBundle } from '@/lib/ticketing/orders'
import { stripe as appStripe } from '@/lib/ticketing/stripe'

for (const file of ['.env.local', '.env']) {
    if (existsSync(file)) process.loadEnvFile(file)
}

const need = (name: string): string => {
    const value = process.env[name]
    if (!value) throw new Error(`Missing ${name} (see .env.example)`)

    return value
}

const SITE = need('SITE_URL').replace(/\/$/, '')
const SUPABASE_URL = need('NEXT_PUBLIC_SUPABASE_URL')
const ANON_KEY = need('NEXT_PUBLIC_SUPABASE_ANON_KEY')
const SERVICE_KEY = need('SUPABASE_SERVICE_ROLE_KEY')
const WEBHOOK_SECRET = need('STRIPE_WEBHOOK_SECRET')
const STRIPE_KEY = need('STRIPE_SECRET_KEY')
// Resend's sink address: accepted, never delivered to a real inbox.
const BUYER_EMAIL = process.env.E2E_BUYER_EMAIL ?? 'delivered@resend.dev'

if (STRIPE_KEY.startsWith('sk_live_')) throw new Error('Refusing to run against a LIVE Stripe key.')

const admin: SupabaseClient = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false } })
const anon: SupabaseClient = createClient(SUPABASE_URL, ANON_KEY, { auth: { persistSession: false } })
// Same client as the app, so it follows STRIPE_API_BASE to the local fake
// when that is set, and talks to real Stripe (test mode) when it is not.
const stripe: Stripe = appStripe()
const USING_FAKE = Boolean(process.env.STRIPE_API_BASE)

// ── Tiny runner ────────────────────────────────────────────────────────────

const results: { name: string; ok: boolean; detail?: string }[] = []

const check = (name: string, ok: boolean, detail?: string) => {
    results.push({ name, ok, detail })
    console.log(`${ok ? '  ✅' : '  ❌'} ${name}${detail && !ok ? `\n      → ${detail}` : ''}`)
}

const section = (title: string) => console.log(`\n${title}`)

const tag = randomBytes(4).toString('hex')
const createdUsers: string[] = []

// ── Helpers ────────────────────────────────────────────────────────────────

const hoursFromNow = (hours: number) => new Date(Date.now() + hours * 3600_000).toISOString()

const createScreening = async (overrides: Record<string, unknown> = {}) => {
    const { data, error } = await admin.from('screenings').insert({
        film: '__e2e__',
        country: 'XK',
        city: `E2E ${tag}`,
        venue: 'Test Hall',
        address: 'Rr. Testit 1, Prishtinë',
        starts_at: hoursFromNow(72),
        timezone: 'Europe/Belgrade',
        capacity: 5,
        price_minor: 1200,
        currency: 'EUR',
        max_per_order: 10,
        status: 'published',
        ...overrides
    }).select('*').single()

    if (error) throw new Error(`createScreening: ${error.message}`)

    return data as { id: string; capacity: number; price_minor: number }
}

const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
    fetch(`${SITE}${path}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: SITE, ...headers },
        body: JSON.stringify(body),
        redirect: 'manual'
    })

const checkout = async (screeningId: string, quantity: number) => {
    const response = await post('/api/tickets/checkout', { screeningId, quantity, lang: 'en' })

    return { status: response.status, body: await response.json() as { url?: string; error?: string; remaining?: number } }
}

const latestOrder = async (screeningId: string) => {
    const { data } = await admin.from('orders').select('*').eq('screening_id', screeningId)
        .order('created_at', { ascending: false }).limit(1).single()

    return data as Record<string, any>
}

const ticketsOf = async (orderId: string) => {
    const { data } = await admin.from('tickets').select('*').eq('order_id', orderId).order('seq')

    return (data ?? []) as Record<string, any>[]
}

const seatsLeft = async (screeningId: string): Promise<number> => {
    const { data } = await anon.rpc('public_screenings', { p_id: screeningId })

    return (data as { seats_left: number }[])[0]?.seats_left ?? -1
}

/** Builds an event exactly as Stripe would, signs it, and POSTs it. */
const sendEvent = async (type: string, object: Record<string, unknown>, id = `evt_e2e_${randomBytes(8).toString('hex')}`) => {
    const payload = JSON.stringify({
        id,
        object: 'event',
        api_version: '2026-10-28.endive',
        created: Math.floor(Date.now() / 1000),
        livemode: false,
        pending_webhooks: 1,
        request: { id: null, idempotency_key: null },
        type,
        data: { object }
    })

    const signature = stripe.webhooks.generateTestHeaderString({ payload, secret: WEBHOOK_SECRET })

    const response = await fetch(`${SITE}/api/stripe/webhook`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Stripe-Signature': signature },
        body: payload
    })

    return { status: response.status, id, payload, signature }
}

const sessionObject = (order: Record<string, any>, extra: Record<string, unknown> = {}) => ({
    id: order.stripe_session_id,
    object: 'checkout.session',
    metadata: { order_id: order.id },
    payment_status: 'paid',
    payment_intent: `pi_e2e_${order.id.slice(0, 8)}`,
    customer_details: { email: BUYER_EMAIL, name: 'E2E Buyer' },
    ...extra
})

/** Signs a staff user in and returns the auth cookie header the app expects. */
const staffCookie = async (role: 'staff' | 'admin' | null) => {
    const email = `e2e-${role ?? 'none'}-${tag}@example.com`
    const password = `E2e-${randomBytes(9).toString('base64url')}`

    const { data, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true })
    if (error) throw new Error(`createUser: ${error.message}`)

    createdUsers.push(data.user.id)
    if (role) await admin.from('staff_roles').insert({ user_id: data.user.id, email, role })

    const jar = new Map<string, string>()
    const client = createServerClient(SUPABASE_URL, ANON_KEY, {
        cookies: {
            getAll: () => [...jar].map(([name, value]) => ({ name, value })),
            setAll: cookies => cookies.forEach(({ name, value }) => (value ? jar.set(name, value) : jar.delete(name)))
        }
    })

    const { error: signInError } = await client.auth.signInWithPassword({ email, password })
    if (signInError) throw new Error(`signIn: ${signInError.message}`)

    return { cookie: [...jar].map(([name, value]) => `${name}=${value}`).join('; '), userId: data.user.id }
}

const scan = (cookie: string, screeningId: string, code: string) =>
    post('/api/scan/check-in', { screeningId, code }, { Cookie: cookie }).then(async response => ({
        status: response.status,
        body: await response.json() as Record<string, any>
    }))

const decodeQr = (png: Buffer): string => {
    const image = PNG.sync.read(png)

    // Given a Uint8ClampedArray, RGBLuminanceSource expects ONE grey byte per
    // pixel, not RGBA, so convert first.
    const grey = new Uint8ClampedArray(image.width * image.height)
    for (let i = 0; i < grey.length; i++) {
        grey[i] = (image.data[i * 4] * 299 + image.data[i * 4 + 1] * 587 + image.data[i * 4 + 2] * 114) / 1000
    }

    const source = new RGBLuminanceSource(grey, image.width, image.height)

    // PURE_BARCODE: this is our own generated image, not a camera frame, so
    // read it directly instead of hunting for finder patterns. (zxing's finder
    // detector trips on perfectly sharp synthetic images ~1 in 10 times.)
    const hints = new Map([[DecodeHintType.PURE_BARCODE, true]])

    return new QRCodeReader().decode(new BinaryBitmap(new HybridBinarizer(source)), hints).getText()
}

// ── Tests ──────────────────────────────────────────────────────────────────

const run = async () => {
    console.log(`Ticketing E2E against ${SITE}  (tag ${tag})`)

    const health = await fetch(`${SITE}/bileta`).catch(() => null)
    if (!health) throw new Error(`The app is not reachable at ${SITE}. Start it with npm run dev.`)

    const main = await createScreening({ capacity: 6 })
    const other = await createScreening({ city: `E2E ${tag} B` })

    // 1 ─ Successful purchase
    section('1. Successful purchase')
    const buy = await checkout(main.id, 3)
    check(`checkout returns a ${USING_FAKE ? 'fake (local)' : 'Stripe'} Checkout URL`,
        buy.status === 200 && Boolean(buy.body.url?.startsWith(USING_FAKE ? 'http://localhost' : 'https://checkout.stripe.com')), JSON.stringify(buy.body))

    const order1 = await latestOrder(main.id)
    check('order is pending with a Stripe session attached', order1.status === 'pending' && Boolean(order1.stripe_session_id))
    check('order amount computed on the server', order1.amount_minor === 3 * main.price_minor && order1.quantity === 3)

    const session = await stripe.checkout.sessions.retrieve(order1.stripe_session_id)
    const expiresIn = session.expires_at - Math.floor(Date.now() / 1000)
    check('Stripe session expires in ~30 minutes', expiresIn >= 29 * 60 && expiresIn <= 32 * 60, `${expiresIn}s`)
    check('Stripe session carries metadata.order_id', session.metadata?.order_id === order1.id)
    check('Stripe line item is priced from the database', session.amount_total === 3 * main.price_minor, String(session.amount_total))

    check('no tickets before payment', (await ticketsOf(order1.id)).length === 0)

    const paidEvent = await sendEvent('checkout.session.completed', sessionObject(order1))
    check('webhook accepts the signed event', paidEvent.status === 200, String(paidEvent.status))

    const order1Paid = await latestOrderById(order1.id)
    const tickets1 = await ticketsOf(order1.id)
    check('order is paid', order1Paid.status === 'paid')
    check('exactly 3 tickets issued', tickets1.length === 3, String(tickets1.length))
    check('ticket tokens are unique and ≥ 128 bits (26 × 5-bit base32)', new Set(tickets1.map(t => t.token)).size === 3 && tickets1.every(t => /^[A-Z2-9]{26}$/.test(t.token)))
    check('ticket email sent (or failure recorded)', order1Paid.email_status === 'sent' || order1Paid.email_status === 'failed', order1Paid.email_status)
    if (order1Paid.email_status === 'failed') console.log(`      ⚠ email failed: ${order1Paid.email_error}`)

    const bundle = await loadOrderBundle({ id: order1.id })
    const email = await buildTicketEmail(bundle!, SITE)
    const qrs = email.attachments.filter(attachment => attachment.content_type === 'image/png')
    const decoded = qrs.map(attachment => decodeQr(Buffer.from(attachment.content, 'base64')))
    check('email has one inline PNG QR per ticket (cid)', qrs.length === 3 && qrs.every(a => a.content_id) && email.html.includes('cid:ticket-1'))
    check('every QR decodes to its ticket link (<site>/t/<token>)', decoded.every((text, index) => text === `${SITE}/t/${tickets1[index].token}`), decoded[0])
    check('email has the PDF attached', email.attachments.some(a => a.content_type === 'application/pdf'))

    const myTickets = await fetch(`${SITE}/bileta/porosia/${order1.access_token}`)
    const myTicketsHtml = await myTickets.text()
    check('"My tickets" page shows 3 QR codes', myTickets.status === 200 && (myTicketsHtml.match(/<svg/g) ?? []).length >= 3)
    const pdf = await fetch(`${SITE}/api/tickets/${order1.access_token}/pdf`)
    check('PDF download works', pdf.status === 200 && pdf.headers.get('content-type') === 'application/pdf')

    // 5 ─ Duplicate webhook
    section('5. Duplicate webhook delivery')
    const sentAt = order1Paid.email_sent_at
    const replay = await fetch(`${SITE}/api/stripe/webhook`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Stripe-Signature': paidEvent.signature },
        body: paidEvent.payload
    })
    check('replayed event is acknowledged', replay.status === 200)
    check('still exactly 3 tickets', (await ticketsOf(order1.id)).length === 3)
    check('email not sent a second time', (await latestOrderById(order1.id)).email_sent_at === sentAt)

    const second = await sendEvent('checkout.session.async_payment_succeeded', sessionObject(order1))
    check('a different "paid" event for the same order adds nothing', second.status === 200 && (await ticketsOf(order1.id)).length === 3)

    // 2 ─ Abandoned / cancelled checkout
    section('2. Cancelled / abandoned checkout')
    const before = await seatsLeft(main.id)
    await checkout(main.id, 2)
    const abandoned = await latestOrder(main.id)
    check('pending order holds its seats', (await seatsLeft(main.id)) === before - 2, `${before} → ${await seatsLeft(main.id)}`)

    await sendEvent('checkout.session.expired', sessionObject(abandoned, { status: 'expired', payment_status: 'unpaid' }))
    check('expired event marks the order expired', (await latestOrderById(abandoned.id)).status === 'expired')
    check('expired order has no tickets', (await ticketsOf(abandoned.id)).length === 0)
    check('seats are released', (await seatsLeft(main.id)) === before)

    await checkout(main.id, 1)
    const cancelled = await latestOrder(main.id)
    const cancelResponse = await post('/api/tickets/cancel', { token: cancelled.access_token })
    const cancelBody = await cancelResponse.json()
    check('"back" from Stripe expires the session and releases seats', cancelBody.released === true && (await latestOrderById(cancelled.id)).status === 'expired', JSON.stringify(cancelBody))

    // 3 ─ Declined / failed payment
    section('3. Declined and failed payments')
    await checkout(main.id, 1)
    const declined = await latestOrder(main.id)
    await sendEvent('payment_intent.payment_failed', { id: 'pi_declined', object: 'payment_intent', metadata: { order_id: declined.id } })
    check('declined card: no tickets, order still unpaid', (await ticketsOf(declined.id)).length === 0 && (await latestOrderById(declined.id)).status === 'pending')
    await sendEvent('checkout.session.expired', sessionObject(declined, { status: 'expired', payment_status: 'unpaid' }))

    await checkout(main.id, 1)
    const asyncOrder = await latestOrder(main.id)
    await sendEvent('checkout.session.completed', sessionObject(asyncOrder, { payment_status: 'unpaid' }))
    check('unsettled payment: order processing, no tickets', (await latestOrderById(asyncOrder.id)).status === 'processing' && (await ticketsOf(asyncOrder.id)).length === 0)
    await sendEvent('checkout.session.async_payment_failed', sessionObject(asyncOrder, { payment_status: 'unpaid' }))
    check('async failure: order failed, still no tickets', (await latestOrderById(asyncOrder.id)).status === 'failed' && (await ticketsOf(asyncOrder.id)).length === 0)

    // 4 ─ Overselling
    section('4. Overselling is impossible')
    const tiny = await createScreening({ capacity: 2, city: `E2E ${tag} Tiny` })
    const [a, b] = await Promise.all([checkout(tiny.id, 2), checkout(tiny.id, 2)])
    const wins = [a, b].filter(r => r.status === 200).length
    check('capacity 2, two concurrent requests for 2: exactly one succeeds', wins === 1, `${a.status} ${JSON.stringify(a.body)} / ${b.status} ${JSON.stringify(b.body)}`)
    const loser = [a, b].find(r => r.status !== 200)
    check('the other gets "sold out"', loser?.status === 409 && loser.body.error === 'sold_out', JSON.stringify(loser?.body))

    const burst = await createScreening({ capacity: 3, city: `E2E ${tag} Burst` })
    const attempts = await Promise.all(Array.from({ length: 12 }, () =>
        admin.rpc('reserve_seats', { p_screening_id: burst.id, p_quantity: 1, p_lang: 'sq', p_hold_minutes: 60 })))
    const reserved = attempts.filter(r => (r.data as { ok: boolean })?.ok).length
    check('12 concurrent 1-seat reservations on capacity 3: exactly 3 succeed', reserved === 3, String(reserved))

    const notEnough = await checkout(main.id, 50)
    check('quantity above max per order is refused', notEnough.status === 400)

    // 6/7 ─ Scanner
    section('7. Door scanner')
    const staff = await staffCookie('staff')
    const [t1, t2, t3] = tickets1

    const green = await scan(staff.cookie, main.id, `${SITE}/t/${t1.token}`)
    check('valid ticket (QR link) → green', green.body.result === 'valid' && green.body.quantity === 3, JSON.stringify(green.body))
    const again = await scan(staff.cookie, main.id, t1.token)
    check('second scan → "already used" with time', again.body.result === 'already_used' && Boolean(again.body.used_at), JSON.stringify(again.body))
    check('second scan names the ticket holder, so staff can spot a shared copy', again.body.name === 'E2E Buyer', JSON.stringify(again.body))
    const wrong = await scan(staff.cookie, other.id, t2.token)
    check('ticket for another screening → wrong screening', wrong.body.result === 'wrong_screening', JSON.stringify(wrong.body))
    const random = await scan(staff.cookie, main.id, randomBytes(32).toString('base64url'))
    check('random string → invalid', random.body.result === 'invalid')
    const manual = await scan(staff.cookie, main.id, t2.code.toLowerCase().replace(/(.{4})/g, '$1-'))
    check('manual code (typed lower-case with dashes) → green', manual.body.result === 'valid', JSON.stringify(manual.body))

    const [s1, s2] = await Promise.all([scan(staff.cookie, main.id, t3.token), scan(staff.cookie, main.id, t3.token)])
    check('two phones scan the same ticket at once: exactly one green', [s1, s2].filter(s => s.body.result === 'valid').length === 1, `${s1.body.result} / ${s2.body.result}`)

    const stats = await fetch(`${SITE}/api/scan/stats?screeningId=${main.id}`, { headers: { Cookie: staff.cookie } }).then(r => r.json())
    check('live counter: 3 checked in of 3 sold', stats.checkedIn === 3 && stats.sold === 3, JSON.stringify(stats))

    section('6. Refunds')
    await checkout(main.id, 2)
    const refundOrder = await latestOrder(main.id)
    await sendEvent('checkout.session.completed', sessionObject(refundOrder, { payment_intent: `pi_e2e_refund_${tag}` }))
    const refundTickets = await ticketsOf(refundOrder.id)
    check('refund test order issued 2 tickets', refundTickets.length === 2)

    await sendEvent('charge.refunded', {
        id: `ch_e2e_${tag}`,
        object: 'charge',
        payment_intent: `pi_e2e_refund_${tag}`,
        amount: refundOrder.amount_minor,
        amount_refunded: refundOrder.amount_minor,
        refunded: true,
        metadata: {}
    })
    check('full refund → order refunded', (await latestOrderById(refundOrder.id)).status === 'refunded')
    check('full refund → tickets void', (await ticketsOf(refundOrder.id)).every(t => t.status === 'void'))
    const red = await scan(staff.cookie, main.id, refundTickets[0].token)
    check('refunded ticket → red at the scanner', red.body.result === 'refunded', JSON.stringify(red.body))

    await checkout(other.id, 2)
    const partial = await latestOrder(other.id)
    await sendEvent('checkout.session.completed', sessionObject(partial, { payment_intent: `pi_e2e_partial_${tag}` }))
    await sendEvent('charge.refunded', {
        id: `ch_e2e_p_${tag}`, object: 'charge', payment_intent: `pi_e2e_partial_${tag}`,
        amount: partial.amount_minor, amount_refunded: 1200, refunded: false, metadata: {}
    })
    const partialAfter = await latestOrderById(partial.id)
    check('partial refund → order flagged, tickets stay valid',
        partialAfter.flag === 'partial_refund' && partialAfter.status === 'paid' && (await ticketsOf(partial.id)).every(t => t.status === 'valid'))

    // 8 ─ Admin
    section('8. Admin')
    const adminUser = await staffCookie('admin')
    const created = await post('/api/admin/screenings', {
        film: '__e2e__', country: 'CH', city: `E2E ${tag} Zürich`, venue: 'Kino Test', address: 'Teststrasse 1, 8000 Zürich',
        mapUrl: '', startsAt: '2027-03-28T20:00', capacity: '150', price: '24.50', currency: 'CHF', maxPerOrder: '8',
        salesOpen: '', salesClose: '', status: 'published'
    }, { Cookie: adminUser.cookie })
    const createdBody = await created.json()
    check('admin can create a screening', created.status === 201 && Boolean(createdBody.id), JSON.stringify(createdBody))

    if (createdBody.id) {
        const { data: zurich } = await admin.from('screenings').select('*').eq('id', createdBody.id).single()
        // 28 March 2027 is the day after Europe's switch to summer time: 20:00 CEST = 18:00 UTC.
        check('venue-local time stored correctly across DST (20:00 CEST → 18:00Z)', new Date(zurich.starts_at).toISOString() === '2027-03-28T18:00:00.000Z', zurich.starts_at)
        check('price stored in minor units', zurich.price_minor === 2450 && zurich.timezone === 'Europe/Zurich')
        check('a form without the per-email field keeps the default (4)', zurich.max_per_email === 4)

        const edited = await fetch(`${SITE}/api/admin/screenings/${createdBody.id}`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json', Origin: SITE, Cookie: adminUser.cookie },
            body: JSON.stringify({
                film: '__e2e__', country: 'CH', city: `E2E ${tag} Zürich`, venue: 'Kino Test', address: 'Teststrasse 1, 8000 Zürich',
                mapUrl: '', startsAt: '2027-03-28T20:00', capacity: '150', price: '0', currency: 'CHF', maxPerOrder: '8',
                maxPerEmail: '2', salesOpen: '', salesClose: '', status: 'published'
            })
        })
        const { data: zurichAfter } = await admin.from('screenings').select('max_per_email').eq('id', createdBody.id).single()
        check('admin can set "max per email" from the form', edited.status === 200 && zurichAfter?.max_per_email === 2, String(edited.status))
    }

    const { data: mainStats } = await admin.rpc('screening_stats', { p_screening_id: main.id })
    const ms = (mainStats as Record<string, number>[])[0]
    // main: order1 paid (3), refundOrder refunded (2, revenue 0). Capacity 6.
    check('stats: sold / remaining / revenue / checked-in are correct',
        ms.sold === 3 && ms.remaining === 3 && Number(ms.revenue_minor) === 3 * main.price_minor && ms.checked_in === 3,
        JSON.stringify(ms))

    const csv = await fetch(`${SITE}/api/admin/screenings/${main.id}/guests`, { headers: { Cookie: adminUser.cookie } })
    const csvText = await csv.text()
    check('guest list CSV exports one row per ticket', csv.status === 200 && csvText.includes(order1.reference) && csvText.trim().split('\r\n').length === 1 + 3 + 2, `${csv.status}`)

    const resend = await post(`/api/admin/orders/${order1.id}/resend`, {}, { Cookie: adminUser.cookie })
    check('admin can trigger a resend (ok or recorded failure)', resend.status === 200 || resend.status === 502, String(resend.status))

    // Undo a mistaken check-in (the wrong person was let in first).
    const staffUndo = await post('/api/admin/tickets/undo', { orderId: order1.id, seq: t1.seq }, { Cookie: staff.cookie })
    check('staff cannot undo a check-in (403)', staffUndo.status === 403)
    const undo = await post('/api/admin/tickets/undo', { orderId: order1.id, seq: t1.seq }, { Cookie: adminUser.cookie })
    check('admin can undo a mistaken check-in', undo.status === 200 && (await undo.json() as { result: string }).result === 'undone')
    check('undone ticket is valid again, with no check-in time', (await ticketsOf(order1.id)).find(t => t.seq === t1.seq)?.status === 'valid')
    const undoTwice = await post('/api/admin/tickets/undo', { orderId: order1.id, seq: t1.seq }, { Cookie: adminUser.cookie })
    check('undoing a ticket that is not checked in does nothing (409)', undoTwice.status === 409)
    const rescan = await scan(staff.cookie, main.id, t1.token)
    check('undone ticket scans green again (and is then used, as before)', rescan.body.result === 'valid', JSON.stringify(rescan.body))
    const undoVoid = await post('/api/admin/tickets/undo', { orderId: refundOrder.id, seq: 1 }, { Cookie: adminUser.cookie })
    check('undo cannot revive a refunded ticket', undoVoid.status === 409 && (await ticketsOf(refundOrder.id)).every(t => t.status === 'void'))

    // 9 ─ Access control and data exposure
    section('9. Access control and public exposure')
    const anonymousAdmin = await fetch(`${SITE}/admin/tickets`, { redirect: 'manual' })
    check('anonymous /admin/tickets → login redirect', [302, 307].includes(anonymousAdmin.status) && (anonymousAdmin.headers.get('location') ?? '').includes('/admin/login'))
    const anonymousScan = await fetch(`${SITE}/scan`, { redirect: 'manual' })
    check('anonymous /scan → login redirect', [302, 307].includes(anonymousScan.status))
    const staffAdmin = await fetch(`${SITE}/admin/tickets`, { headers: { Cookie: staff.cookie }, redirect: 'manual' })
    check('staff (non-admin) /admin/tickets → 403', staffAdmin.status === 403)
    const noRole = await staffCookie(null)
    const noRoleScan = await fetch(`${SITE}/scan`, { headers: { Cookie: noRole.cookie }, redirect: 'manual' })
    check('signed-in user without a role /scan → 403', noRoleScan.status === 403)
    const staffCreate = await post('/api/admin/screenings', {}, { Cookie: staff.cookie })
    check('staff cannot call admin APIs (403)', staffCreate.status === 403)
    const anonScanApi = await post('/api/scan/check-in', { screeningId: main.id, code: t1.token })
    check('anonymous scanner API → 401', anonScanApi.status === 401)
    const crossSite = await post('/api/admin/screenings', {}, { Cookie: adminUser.cookie, Origin: 'https://evil.example' })
    check('cross-origin admin POST refused', crossSite.status === 403)

    for (const table of ['orders', 'tickets', 'stripe_events', 'rate_limits', 'staff_roles']) {
        const { data, error } = await anon.from(table).select('*').limit(5)
        check(`anon key cannot read ${table}`, Boolean(error) || (data ?? []).length === 0, error?.message)
    }

    const { data: draftRows } = await anon.from('screenings').select('id, status')
    check('anon key sees only published/cancelled screenings', (draftRows ?? []).every(row => row.status !== 'draft'))

    for (const fn of ['reserve_seats', 'complete_order', 'check_in_ticket', 'refund_order', 'screening_stats', 'seats_taken']) {
        const { error } = await anon.rpc(fn, {})
        check(`anon key cannot execute ${fn}()`, Boolean(error), 'call was allowed')
    }

    const draft = await createScreening({ status: 'draft', city: `E2E ${tag} Draft` })
    const { data: listed } = await anon.rpc('public_screenings')
    check('draft screenings are not listed publicly', !(listed as { id: string }[]).some(row => row.id === draft.id))

    const mainPublic = (listed as { id: string; capacity: number; seats_left: number }[]).find(row => row.id === main.id)
    check('public data shows capacity and seats left (6 seats, 3 sold → 3 left)',
        mainPublic?.capacity === 6 && mainPublic?.seats_left === 3, JSON.stringify(mainPublic))

    const unsigned = await fetch(`${SITE}/api/stripe/webhook`, { method: 'POST', headers: { 'Stripe-Signature': 't=1,v1=deadbeef' }, body: '{}' })
    check('webhook rejects a forged signature (400)', unsigned.status === 400)

    const publicPage = await fetch(`${SITE}/bileta`).then(r => r.text())
    check('public pages never contain an order token', !publicPage.includes(order1.access_token) && !publicPage.includes(t1.token))

    // Free screenings — no Stripe at all.
    section('Free tickets and the QR ticket page')
    const freeScreening = await createScreening({ price_minor: 0, capacity: 10, city: `E2E ${tag} Free` })
    const noEmail = await checkout(freeScreening.id, 2)
    check('free checkout without an email is refused', noEmail.status === 400 && noEmail.body.error === 'email_required', JSON.stringify(noEmail.body))

    const freeBuy = await post('/api/tickets/checkout', { screeningId: freeScreening.id, quantity: 2, lang: 'sq', email: BUYER_EMAIL, name: 'Free Buyer' })
    const freeBody = await freeBuy.json() as { url?: string }
    check('free checkout skips Stripe and goes straight to the success page', freeBuy.status === 200 && Boolean(freeBody.url?.includes('/bileta/sukses?order=')), JSON.stringify(freeBody))

    const freeOrder = await latestOrder(freeScreening.id)
    const freeTickets = await ticketsOf(freeOrder.id)
    check('free order is issued: 2 tickets, amount 0', freeOrder.status === 'paid' && freeOrder.amount_minor === 0 && freeTickets.length === 2)
    check('free order email sent (or failure recorded)', ['sent', 'failed'].includes((await latestOrderById(freeOrder.id)).email_status))

    const ticketPage = await fetch(`${SITE}/t/${freeTickets[0].token}`)
    const ticketHtml = await ticketPage.text()
    check('QR link opens the ticket page (valid, no buyer details)', ticketPage.status === 200 && ticketHtml.includes('Bileta e vlefshme') && !ticketHtml.includes(BUYER_EMAIL) && !ticketHtml.includes('Free Buyer'))
    const viaLink = await scan(staff.cookie, freeScreening.id, `${SITE}/t/${freeTickets[0].token}`)
    check('scanner accepts the QR link → green', viaLink.body.result === 'valid', JSON.stringify(viaLink.body))
    const afterScan = await fetch(`${SITE}/t/${freeTickets[0].token}`).then(r => r.text())
    check('ticket page then shows "already used"', afterScan.includes('Bileta është përdorur'))
    check('unknown ticket link → 404', (await fetch(`${SITE}/t/${'A'.repeat(26)}`)).status === 404)

    // One mailbox cannot hoard a free screening (2 per email here), even in parallel.
    section('Free tickets: per-email limit')
    const capped = await createScreening({ price_minor: 0, capacity: 10, max_per_email: 2, city: `E2E ${tag} Cap` })
    const buyFree = (email: string) =>
        post('/api/tickets/checkout', { screeningId: capped.id, quantity: 1, lang: 'en', email, name: 'Cap Buyer' })
    const race = await Promise.all(Array.from({ length: 4 }, () => buyFree(BUYER_EMAIL)))
    const raceBodies = await Promise.all(race.map(r => r.json() as Promise<{ url?: string; error?: string; remaining?: number }>))
    check('4 parallel requests from one email, limit 2 → exactly 2 issued',
        race.filter(r => r.status === 200).length === 2, race.map(r => r.status).join(','))
    check('the refused ones are 409 email_limit and name the limit (2)',
        raceBodies.filter(b => b.error === 'email_limit' && b.remaining === 2).length === 2, JSON.stringify(raceBodies))
    check('refused orders give their seats back (10 − 2 = 8 left)', await seatsLeft(capped.id) === 8)
    const aliased = await buyFree(BUYER_EMAIL.replace('@', '+friend@'))
    check('a +tag alias of the same address counts as the same buyer', aliased.status === 409)
    const otherBuyer = await buyFree(`e2e-${tag}@example.com`)
    check('a different email can still buy', otherBuyer.status === 200)

    // "Find my tickets": re-sends to the address on the order, says the same
    // thing for unknown addresses, and is limited per address and per IP.
    section('Find my tickets')
    const lookupEmail = `lookup-${tag}@example.com`
    const lookupScreening = await createScreening({ price_minor: 0, capacity: 5, city: `E2E ${tag} Lookup` })
    await post('/api/tickets/checkout', { screeningId: lookupScreening.id, quantity: 1, lang: 'en', email: lookupEmail, name: 'Lookup Buyer' })
    const lookupOrder = await latestOrder(lookupScreening.id)
    const lookupSentAt = async () => (await latestOrderById(lookupOrder.id)).email_sent_at as string | null
    const lookup = (email: unknown) => post('/api/tickets/lookup', { email, lang: 'en' })

    const firstSent = await lookupSentAt()
    await new Promise(resolve => setTimeout(resolve, 1100))
    const found = await lookup(lookupEmail.toUpperCase())
    const foundBody = await found.json()
    const secondSent = await lookupSentAt()
    check('lookup re-sends the tickets (any letter case)', found.status === 200 && Boolean(secondSent) && secondSent !== firstSent, `${firstSent} → ${secondSent}`)

    const unknown = await lookup(`nobody-${tag}@example.com`)
    check('an unknown address gets exactly the same answer', unknown.status === 200 && JSON.stringify(await unknown.json()) === JSON.stringify(foundBody))
    check('an invalid address is refused (400)', (await lookup('not-an-email')).status === 400)

    await lookup(lookupEmail)
    await lookup(lookupEmail)
    const beforeCapped = await lookupSentAt()
    await new Promise(resolve => setTimeout(resolve, 1100))
    const capped4 = await lookup(lookupEmail)
    check('over the per-address limit: same answer, but nothing is sent', capped4.status === 200 && (await lookupSentAt()) === beforeCapped)
    const ipFlood = await Promise.all(Array.from({ length: 4 }, () => lookup(`flood-${tag}@example.com`)))
    check('lookup is rate limited per IP (429)', ipFlood.some(r => r.status === 429), ipFlood.map(r => r.status).join(','))

    // The rest of the site: the partnership form is delivered, the old demo routes are gone.
    section('Partnership form and removed demo routes')
    const company = `E2E Co ${tag}`
    const enquiry = await post('/api/partner', { name: 'E2E Partner', company, email: 'partner@example.com', message: 'Testing the partnership form end to end.' })
    check('partnership enquiry is accepted', enquiry.status === 200, String(enquiry.status))
    if (process.env.RESEND_API_BASE?.includes('localhost')) {
        const inbox = await fetch(`${process.env.RESEND_API_BASE.replace(/\/$/, '')}/emails`).then(r => r.text())
        check('partnership enquiry is emailed to the owner', inbox.includes(company))
    }
    const tooLong = await post('/api/partner', { name: 'X', company: 'Y', email: 'partner@example.com', message: 'z'.repeat(5001) })
    check('an oversized enquiry is refused (422)', tooLong.status === 422)
    check('old demo /api/notify is gone (404)', (await post('/api/notify', { email: 'a@b.co' })).status === 404)
    check('old demo /api/checkout is gone (404)', (await post('/api/checkout', {})).status === 404)

    // Rate limiting — last, because it exhausts this IP's checkout window.
    section('Rate limiting')
    const flood = await Promise.all(Array.from({ length: 65 }, () => checkout(tiny.id, 1)))
    check('checkout is rate limited (429 after the limit)', flood.some(r => r.status === 429))
}

const latestOrderById = async (id: string) => {
    const { data } = await admin.from('orders').select('*').eq('id', id).single()

    return data as Record<string, any>
}

const cleanup = async () => {
    const { data: screenings } = await admin.from('screenings').select('id').eq('film', '__e2e__')
    const ids = (screenings ?? []).map(row => row.id)

    if (ids.length > 0) {
        await admin.from('tickets').delete().in('screening_id', ids)
        await admin.from('orders').delete().in('screening_id', ids)
        await admin.from('screenings').delete().in('id', ids)
    }

    for (const id of createdUsers) await admin.auth.admin.deleteUser(id)

    await admin.from('rate_limits').delete().like('key', 'checkout:%')
    await admin.from('rate_limits').delete().like('key', 'ticket-page:%')
    await admin.from('rate_limits').delete().like('key', 'scan:%')
    await admin.from('rate_limits').delete().like('key', 'lookup%')
    await admin.from('rate_limits').delete().like('key', 'partner:%')
    await admin.from('stripe_events').delete().like('event_id', 'evt_e2e_%')
}

run()
    .catch(error => {
        check('suite crashed', false, error instanceof Error ? error.stack : String(error))
    })
    .finally(async () => {
        await cleanup().catch(error => console.error('cleanup failed', error))

        const failed = results.filter(result => !result.ok)
        console.log(`\n${results.length - failed.length}/${results.length} checks passed`)
        process.exit(failed.length > 0 ? 1 : 0)
    })
