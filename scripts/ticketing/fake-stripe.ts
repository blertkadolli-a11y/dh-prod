/**
 * LOCAL FAKE of Stripe Checkout + the Resend email API — for trying the whole
 * ticketing flow on your machine before real Stripe keys exist.
 *
 *   npm run stripe:fake        (with the three FAKE lines in .env.local)
 *
 * What it does:
 *  - Answers the Stripe API calls the app makes (create / retrieve / expire a
 *    Checkout Session, retrieve a PaymentIntent).
 *  - Serves a stand-in "checkout page" with Pay / Decline / Pay later / Cancel.
 *  - Sends webhooks to the app SIGNED with STRIPE_WEBHOOK_SECRET, exactly as
 *    Stripe does — so the app's real webhook code, signature check included,
 *    is what issues the tickets.
 *  - A small dashboard (http://localhost:4242) to refund, expire or settle.
 *  - Catches ticket emails instead of sending them (http://localhost:4242/emails),
 *    with the QR codes rendered.
 *
 * Nothing here is used in production. The app only talks to it while
 * STRIPE_API_BASE / RESEND_API_BASE point at it; delete those lines (and set
 * the real keys) to switch to real Stripe and Resend.
 */

import type { IncomingMessage, ServerResponse } from 'http'

import { createServer } from 'http'
import { randomBytes } from 'crypto'
import { existsSync } from 'fs'
import Stripe from 'stripe'

for (const file of ['.env.local', '.env']) {
    if (existsSync(file)) process.loadEnvFile(file)
}

const PORT = Number(process.env.FAKE_STRIPE_PORT ?? 4242)
const SITE = (process.env.SITE_URL ?? 'http://localhost:3000').replace(/\/$/, '')
const SECRET = process.env.STRIPE_WEBHOOK_SECRET ?? ''
const KEY = process.env.STRIPE_SECRET_KEY ?? ''

if (KEY.startsWith('sk_live_')) throw new Error('Refusing to run the fake with a LIVE Stripe key.')
if (!SECRET) throw new Error('Set STRIPE_WEBHOOK_SECRET in .env.local (any whsec_… value works for the fake).')

const signer = new Stripe(KEY || 'sk_test_fake')
const id = (prefix: string) => `${prefix}_fake_${randomBytes(10).toString('hex')}`

interface Session {
    id: string
    object: 'checkout.session'
    status: 'open' | 'complete' | 'expired'
    payment_status: 'unpaid' | 'paid'
    url: string
    expires_at: number
    amount_total: number
    currency: string
    metadata: Record<string, string>
    payment_intent: string | null
    customer_details: { email: string; name: string } | null
    success_url: string
    cancel_url: string
    label: string
    quantity: number
    refunded: number
    log: string[]
}

const sessions = new Map<string, Session>()
const emails: { at: string; to: string[]; subject: string; html: string; attachments: { filename: string; content: string; content_type: string; content_id?: string }[] }[] = []

const escape = (value: unknown) => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)
const money = (minor: number, currency: string) => `${(minor / 100).toFixed(2)} ${currency.toUpperCase()}`

const readBody = (req: IncomingMessage) => new Promise<string>(resolve => {
    let data = ''
    req.on('data', chunk => (data += chunk))
    req.on('end', () => resolve(data))
})

const json = (res: ServerResponse, status: number, body: unknown) => {
    res.writeHead(status, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify(body))
}

const html = (res: ServerResponse, body: string, status = 200) => {
    res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8' })
    res.end(`<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Fake Stripe (local)</title>
<style>
body{font:15px/1.5 system-ui,sans-serif;background:#f6f9fc;color:#1a1f36;margin:0;padding:24px}
.card{max-width:520px;margin:0 auto 20px;background:#fff;border-radius:12px;padding:24px;box-shadow:0 2px 10px #0001}
.wide{max-width:960px}
.warn{background:#fff4e5;border:1px solid #f5a623;color:#7a4b00;padding:10px 14px;border-radius:8px;margin-bottom:16px;font-size:13px}
.err{background:#fde8e8;border:1px solid #e25950;color:#8a1c14;padding:10px 14px;border-radius:8px;margin-bottom:16px}
button{font:inherit;padding:11px 16px;border-radius:8px;border:0;cursor:pointer;margin:4px 4px 4px 0}
.pay{background:#635bff;color:#fff;width:100%;font-weight:600;padding:14px}
.alt{background:#e3e8ee;color:#1a1f36}
input{font:inherit;width:100%;box-sizing:border-box;padding:10px;border:1px solid #cfd7df;border-radius:8px;margin:4px 0 12px}
table{width:100%;border-collapse:collapse;font-size:13px}td,th{padding:8px;border-bottom:1px solid #e3e8ee;text-align:left;vertical-align:top}
code{font-size:12px}a{color:#635bff}
</style></head><body>${body}</body></html>`)
}

/** Builds a Stripe event, signs it with the endpoint secret, and delivers it to the app. */
const deliver = async (session: Session, type: string, object: Record<string, unknown>) => {
    const payload = JSON.stringify({
        id: id('evt'),
        object: 'event',
        api_version: '2026-10-28.endive',
        created: Math.floor(Date.now() / 1000),
        livemode: false,
        pending_webhooks: 1,
        request: { id: null, idempotency_key: null },
        type,
        data: { object }
    })

    try {
        const response = await fetch(`${SITE}/api/stripe/webhook`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Stripe-Signature': signer.webhooks.generateTestHeaderString({ payload, secret: SECRET })
            },
            body: payload
        })
        session.log.push(`${new Date().toLocaleTimeString()} ${type} → ${response.status}`)
    } catch (error) {
        session.log.push(`${new Date().toLocaleTimeString()} ${type} → FAILED (${error instanceof Error ? error.message : error})`)
    }
}

const sessionPayload = (session: Session) => ({
    id: session.id,
    object: 'checkout.session',
    status: session.status,
    payment_status: session.payment_status,
    url: session.url,
    expires_at: session.expires_at,
    amount_total: session.amount_total,
    currency: session.currency,
    metadata: session.metadata,
    payment_intent: session.payment_intent,
    customer_details: session.customer_details,
    livemode: false
})

const refund = async (session: Session, amount: number) => {
    session.refunded = Math.min(session.amount_total, session.refunded + amount)
    await deliver(session, 'charge.refunded', {
        id: id('ch'),
        object: 'charge',
        payment_intent: session.payment_intent,
        amount: session.amount_total,
        amount_refunded: session.refunded,
        refunded: session.refunded >= session.amount_total,
        metadata: {}
    })
}

const checkoutPage = (session: Session, error?: string) => `
<div class="card">
  <div class="warn">LOCAL FAKE of Stripe Checkout — no real payment. Remove STRIPE_API_BASE from .env.local to use real Stripe.</div>
  <div style="color:#697386;font-size:13px">D.H Production</div>
  <h2 style="margin:4px 0 2px">${money(session.amount_total, session.currency)}</h2>
  <div>${escape(session.label)} × ${session.quantity}</div>
  <div style="color:#697386;font-size:13px;margin-bottom:16px">Session ${escape(session.id)} · ${session.status}</div>
  ${error ? `<div class="err">${escape(error)}</div>` : ''}
  ${session.status !== 'open' ? `<p>This checkout is <b>${session.status}</b>.</p>` : `
  <form method="post" action="/pay/${session.id}/paid">
    <label>Email<input name="email" value="buyer@example.com" required></label>
    <label>Name on card<input name="name" value="Test Buyer"></label>
    <button class="pay">Pay ${money(session.amount_total, session.currency)}</button>
  </form>
  <form method="post" action="/pay/${session.id}/decline" style="display:inline"><button class="alt">Use a declined card</button></form>
  <form method="post" action="/pay/${session.id}/async" style="display:inline"><button class="alt">Pay with a slow (async) method</button></form>
  <form method="post" action="/pay/${session.id}/cancel" style="display:inline"><button class="alt">← Back to site (cancel)</button></form>`}
</div>`

const dashboard = () => `
<div class="card wide">
  <div class="warn">LOCAL FAKE Stripe dashboard — test sessions only. <a href="/emails">Caught emails (${emails.length})</a></div>
  <h2>Checkout sessions</h2>
  <table><tr><th>Session</th><th>Order</th><th>Amount</th><th>Status</th><th>Actions</th><th>Webhooks sent</th></tr>
  ${[...sessions.values()].reverse().map(session => `<tr>
    <td><a href="/pay/${session.id}">${escape(session.id.slice(0, 22))}…</a><br>${escape(session.label)}</td>
    <td><code>${escape(session.metadata.order_id ?? '')}</code></td>
    <td>${money(session.amount_total, session.currency)}${session.refunded ? `<br>refunded ${money(session.refunded, session.currency)}` : ''}</td>
    <td>${session.status} / ${session.payment_status}</td>
    <td>
      ${session.status === 'open' ? `<form method="post" action="/admin/${session.id}/expire"><button class="alt">Expire now</button></form>` : ''}
      ${session.status === 'complete' && session.payment_status === 'unpaid' ? `
        <form method="post" action="/admin/${session.id}/settle"><button class="alt">Async payment succeeded</button></form>
        <form method="post" action="/admin/${session.id}/fail"><button class="alt">Async payment failed</button></form>` : ''}
      ${session.payment_status === 'paid' && session.refunded < session.amount_total ? `
        <form method="post" action="/admin/${session.id}/refund"><button class="alt">Full refund</button></form>
        <form method="post" action="/admin/${session.id}/partial"><button class="alt">Refund one ticket</button></form>` : ''}
    </td>
    <td style="font-size:12px">${session.log.map(escape).join('<br>')}</td></tr>`).join('') || '<tr><td colspan="6">No sessions yet — buy a ticket on the site.</td></tr>'}
  </table>
</div>`

const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', `http://localhost:${PORT}`)
    const parts = url.pathname.split('/').filter(Boolean)

    // ── Stripe API (called by the app's Stripe SDK) ────────────────────────
    if (req.method === 'POST' && url.pathname === '/v1/checkout/sessions') {
        const form = new URLSearchParams(await readBody(req))
        const quantity = Number(form.get('line_items[0][quantity]') ?? 1)
        const unit = Number(form.get('line_items[0][price_data][unit_amount]') ?? 0)
        const expiresAt = Number(form.get('expires_at'))
        const now = Math.floor(Date.now() / 1000)

        // Same rule Stripe enforces, so a wrong value fails here too.
        if (expiresAt && (expiresAt < now + 30 * 60 || expiresAt > now + 24 * 3600)) {
            return json(res, 400, { error: { type: 'invalid_request_error', message: 'expires_at must be 30 minutes to 24 hours from now' } })
        }

        const metadata: Record<string, string> = {}
        for (const [key, value] of form) {
            const match = /^metadata\[(.+)\]$/.exec(key)
            if (match) metadata[match[1]] = value
        }

        const sessionId = id('cs_test')
        const session: Session = {
            id: sessionId,
            object: 'checkout.session',
            status: 'open',
            payment_status: 'unpaid',
            url: `http://localhost:${PORT}/pay/${sessionId}`,
            expires_at: expiresAt || now + 1800,
            amount_total: unit * quantity,
            currency: form.get('line_items[0][price_data][currency]') ?? 'eur',
            metadata,
            payment_intent: null,
            customer_details: null,
            success_url: form.get('success_url') ?? SITE,
            cancel_url: form.get('cancel_url') ?? SITE,
            label: form.get('line_items[0][price_data][product_data][name]') ?? 'Tickets',
            quantity,
            refunded: 0,
            log: []
        }

        sessions.set(sessionId, session)

        return json(res, 200, sessionPayload(session))
    }

    if (parts[0] === 'v1' && parts[1] === 'checkout' && parts[2] === 'sessions' && parts[3]) {
        const session = sessions.get(parts[3])
        if (!session) return json(res, 404, { error: { type: 'invalid_request_error', message: 'No such checkout session' } })

        if (req.method === 'GET') return json(res, 200, sessionPayload(session))

        if (req.method === 'POST' && parts[4] === 'expire') {
            if (session.status !== 'open') {
                return json(res, 400, { error: { type: 'invalid_request_error', message: `Session is ${session.status}` } })
            }

            session.status = 'expired'
            void deliver(session, 'checkout.session.expired', sessionPayload(session))

            return json(res, 200, sessionPayload(session))
        }
    }

    if (req.method === 'GET' && parts[0] === 'v1' && parts[1] === 'payment_intents' && parts[2]) {
        const session = [...sessions.values()].find(item => item.payment_intent === parts[2])

        return session
            ? json(res, 200, { id: parts[2], object: 'payment_intent', metadata: session.metadata })
            : json(res, 404, { error: { type: 'invalid_request_error', message: 'No such payment_intent' } })
    }

    // ── Resend API (called by the app's email code) ───────────────────────
    if (req.method === 'POST' && url.pathname === '/emails') {
        const body = JSON.parse(await readBody(req))
        emails.push({ at: new Date().toLocaleString(), to: body.to, subject: body.subject, html: body.html, attachments: body.attachments ?? [] })

        return json(res, 200, { id: `email_fake_${emails.length}` })
    }

    if (req.method === 'GET' && parts[0] === 'emails') {
        if (parts[1] === undefined) {
            return html(res, `<div class="card wide"><div class="warn">Emails the app tried to send (caught locally, not delivered). <a href="/">← Dashboard</a></div>
            <table><tr><th>When</th><th>To</th><th>Subject</th><th></th></tr>${emails.map((email, index) => `<tr><td>${escape(email.at)}</td><td>${escape(email.to)}</td><td>${escape(email.subject)}</td>
            <td><a href="/emails/${index}">Open</a> · <a href="/emails/${index}/pdf">PDF</a></td></tr>`).reverse().join('') || '<tr><td colspan="4">None yet.</td></tr>'}</table></div>`)
        }

        const email = emails[Number(parts[1])]
        if (!email) return html(res, 'Not found', 404)

        if (parts[2] === 'pdf') {
            const pdf = email.attachments.find(attachment => attachment.content_type === 'application/pdf')
            if (!pdf) return html(res, 'No PDF', 404)
            res.writeHead(200, { 'Content-Type': 'application/pdf' })

            return res.end(Buffer.from(pdf.content, 'base64'))
        }

        // Inline the cid: images so the browser can show what a mail client would.
        const rendered = email.html.replace(/cid:([\w-]+)/g, (match, cid: string) => {
            const image = email.attachments.find(attachment => attachment.content_id === cid)

            return image ? `data:${image.content_type};base64,${image.content}` : match
        })
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })

        return res.end(rendered)
    }

    // ── Fake checkout page ────────────────────────────────────────────────
    if (parts[0] === 'pay' && parts[1]) {
        const session = sessions.get(parts[1])
        if (!session) return html(res, '<div class="card">Unknown session.</div>', 404)

        if (req.method === 'GET') return html(res, checkoutPage(session))

        const form = new URLSearchParams(await readBody(req))
        const redirect = (to: string) => { res.writeHead(303, { Location: to }); res.end() }

        if (session.status !== 'open') return html(res, checkoutPage(session, 'This session is no longer open.'))

        switch (parts[2]) {
            case 'paid':
                session.status = 'complete'
                session.payment_status = 'paid'
                session.payment_intent = id('pi')
                session.customer_details = { email: form.get('email') ?? 'buyer@example.com', name: form.get('name') ?? '' }
                await deliver(session, 'checkout.session.completed', sessionPayload(session))

                return redirect(session.success_url)
            case 'async':
                session.status = 'complete'
                session.payment_intent = id('pi')
                session.customer_details = { email: 'buyer@example.com', name: 'Async Buyer' }
                await deliver(session, 'checkout.session.completed', sessionPayload(session))

                return redirect(session.success_url)
            case 'decline':
                // Real Checkout keeps the buyer on the page; no event is sent.
                return html(res, checkoutPage(session, 'Your card was declined. (Fake decline — no webhook sent, no tickets.)'))
            case 'cancel':
                return redirect(session.cancel_url)
        }
    }

    // ── Dashboard actions ─────────────────────────────────────────────────
    if (req.method === 'POST' && parts[0] === 'admin' && parts[1]) {
        const session = sessions.get(parts[1])

        if (session) {
            switch (parts[2]) {
                case 'expire':
                    if (session.status === 'open') {
                        session.status = 'expired'
                        await deliver(session, 'checkout.session.expired', sessionPayload(session))
                    }
                    break
                case 'settle':
                    session.payment_status = 'paid'
                    await deliver(session, 'checkout.session.async_payment_succeeded', sessionPayload(session))
                    break
                case 'fail':
                    await deliver(session, 'checkout.session.async_payment_failed', sessionPayload(session))
                    break
                case 'refund':
                    await refund(session, session.amount_total - session.refunded)
                    break
                case 'partial':
                    await refund(session, Math.round(session.amount_total / session.quantity))
                    break
            }
        }

        res.writeHead(303, { Location: '/' })

        return res.end()
    }

    if (req.method === 'GET' && url.pathname === '/') return html(res, dashboard())

    return json(res, 404, { error: { type: 'invalid_request_error', message: `Fake Stripe: ${req.method} ${url.pathname} not implemented` } })
})

server.listen(PORT, '127.0.0.1', () => {
    console.log(`Fake Stripe + email inbox on http://localhost:${PORT}  (webhooks → ${SITE}/api/stripe/webhook)`)
})
