import type { OrderBundle } from '@/lib/ticketing/orders'

import { env } from '@/lib/ticketing/env'
import { loadOrderBundle } from '@/lib/ticketing/orders'
import { qrPng } from '@/lib/ticketing/qr'
import { renderTicketsPdf } from '@/lib/ticketing/pdf'
import { supabaseAdmin } from '@/lib/ticketing/supabase'

import {
    formatDateLong,
    formatDateTimeShort,
    formatMoney,
    formatTicketCode,
    formatTime,
    mapLink
} from '@/lib/ticketing/format'

import { brand } from '@/constants/site'
import { fill, ticketingCopy } from '@/constants/ticketing-copy'

/**
 * The ticket email.
 *
 * QR codes are sent as inline PNG attachments referenced by `cid:` — not
 * data: URIs (Gmail and Outlook strip those) and not hosted image URLs
 * (Outlook blocks remote images until the reader clicks "download pictures",
 * which nobody does in a queue at the door). The same tickets are attached as
 * a PDF, and the email links to the "My tickets" page as a third route.
 *
 * Layout is nested tables with inline styles: the only thing every client,
 * Outlook's Word engine included, renders the same way.
 */

const escape = (value: string): string =>
    value
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;')

const COLORS = {
    page: '#0F1112',
    card: '#16181A',
    line: '#2A2E32',
    bone: '#EDEAE4',
    muted: '#9A9FA4',
    crimson: '#C1121F'
}

const FONT = "Helvetica, Arial, sans-serif"
const DISPLAY = "'Arial Narrow', 'Helvetica Neue', Arial, sans-serif"
const MONO = "'Courier New', Courier, monospace"

export interface BuiltEmail {
    subject: string
    html: string
    text: string
    attachments: { filename: string; content: string; content_type: string; content_id?: string }[]
}

export const buildTicketEmail = async (bundle: OrderBundle, siteUrl: string): Promise<BuiltEmail> => {
    const { order, screening, tickets } = bundle
    const copy = ticketingCopy[order.lang]
    const lang = order.lang

    const date = formatDateLong(screening.starts_at, screening.timezone, lang)
    const time = formatTime(screening.starts_at, screening.timezone)
    const shortDate = formatDateTimeShort(screening.starts_at, screening.timezone, lang)
    const ordersUrl = `${siteUrl}/bileta/porosia/${order.access_token}`
    const valid = tickets.filter(ticket => ticket.status !== 'void')

    const subject = fill(copy.email.subject, { film: screening.film, city: screening.city, date: shortDate })
    const preheader = fill(copy.email.preheader, { n: order.quantity, venue: screening.venue, date: shortDate })
    const greeting = order.name
        ? fill(copy.email.greeting, { name: order.name.split(' ')[0] })
        : copy.email.greetingNoName

    const qrImages = await Promise.all(valid.map(ticket => qrPng(siteUrl, ticket.token)))
    const pdf = await renderTicketsPdf(bundle, siteUrl)

    const detailRow = (label: string, value: string) => `
        <tr>
            <td style="padding:10px 0;border-top:1px solid ${COLORS.line};font:11px ${MONO};letter-spacing:1px;text-transform:uppercase;color:${COLORS.muted};width:38%;vertical-align:top;">${escape(label)}</td>
            <td style="padding:10px 0;border-top:1px solid ${COLORS.line};font:15px ${FONT};color:${COLORS.bone};vertical-align:top;">${value}</td>
        </tr>`

    const ticketBlocks = valid.map((ticket, index) => `
        <tr>
            <td style="padding:0 0 28px 0;" align="center">
                <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="border:1px solid ${COLORS.line};border-radius:16px;">
                    <tr>
                        <td align="center" style="padding:22px 16px 6px 16px;font:bold 12px ${MONO};letter-spacing:2px;text-transform:uppercase;color:${COLORS.bone};">
                            ${escape(fill(copy.email.ticketOf, { i: ticket.seq, n: order.quantity }))}
                        </td>
                    </tr>
                    <tr>
                        <td align="center" style="padding:10px 16px;">
                            <img src="cid:ticket-${index + 1}" width="240" height="240" alt="QR ${escape(formatTicketCode(ticket.code))}" style="display:block;width:240px;height:240px;border:0;background:#FFFFFF;" />
                        </td>
                    </tr>
                    <tr>
                        <td align="center" style="padding:4px 16px 22px 16px;font:12px ${MONO};color:${COLORS.muted};">
                            ${escape(copy.email.code)}: <span style="color:${COLORS.bone};">${escape(formatTicketCode(ticket.code))}</span>
                        </td>
                    </tr>
                </table>
            </td>
        </tr>`).join('')

    const html = `<!doctype html>
<html lang="${lang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="dark">
<meta name="supported-color-schemes" content="dark">
<title>${escape(subject)}</title>
</head>
<body style="margin:0;padding:0;background:${COLORS.page};">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:${COLORS.page};">${escape(preheader)}</div>
<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="background:${COLORS.page};">
<tr><td align="center" style="padding:24px 12px;">
<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="max-width:560px;background:${COLORS.card};border-radius:20px;">
    <tr><td style="height:6px;background:${COLORS.crimson};border-radius:20px 20px 0 0;font-size:0;line-height:0;">&nbsp;</td></tr>
    <tr>
        <td style="padding:28px 28px 0 28px;">
            <img src="${siteUrl}/logo.png" width="110" alt="D.H Production" style="display:block;width:110px;height:auto;border:0;" />
        </td>
    </tr>
    <tr>
        <td style="padding:28px 28px 0 28px;">
            <div style="font:11px ${MONO};letter-spacing:2px;text-transform:uppercase;color:${COLORS.muted};">${escape(greeting)}</div>
            <div style="padding-top:10px;font:bold 52px/0.95 ${DISPLAY};letter-spacing:-1px;text-transform:uppercase;color:${COLORS.bone};">${escape(screening.film)}</div>
            <div style="padding-top:14px;font:15px/1.55 ${FONT};color:${COLORS.muted};">${escape(copy.email.intro)}</div>
        </td>
    </tr>
    <tr>
        <td style="padding:24px 28px 8px 28px;">
            <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%">
                ${detailRow(copy.common.date, escape(date))}
                ${detailRow(copy.common.time, escape(time))}
                ${detailRow(copy.common.venue, `${escape(screening.venue)}<br><span style="color:${COLORS.muted};">${escape(screening.city)}</span>`)}
                ${detailRow(copy.common.address, `<a href="${escape(mapLink(screening))}" style="color:${COLORS.bone};text-decoration:underline;">${escape(screening.address)}</a>`)}
                ${detailRow(copy.email.quantity, String(order.quantity))}
                ${detailRow(copy.email.total, escape(order.amount_minor === 0 ? copy.email.free : formatMoney(order.amount_minor, order.currency, lang)))}
                ${detailRow(copy.common.reference, `<span style="font-family:${MONO};">${escape(order.reference)}</span>`)}
            </table>
        </td>
    </tr>
    <tr>
        <td align="center" style="padding:20px 28px 28px 28px;">
            <table role="presentation" cellpadding="0" cellspacing="0" border="0">
                <tr>
                    <td align="center" bgcolor="${COLORS.crimson}" style="border-radius:999px;">
                        <a href="${ordersUrl}" style="display:inline-block;padding:16px 30px;font:bold 12px ${MONO};letter-spacing:2px;text-transform:uppercase;color:#FFFFFF;text-decoration:none;border-radius:999px;">${escape(copy.email.viewOnline)}</a>
                    </td>
                </tr>
            </table>
        </td>
    </tr>
    <tr>
        <td style="padding:0 28px;">
            <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%">
                ${ticketBlocks}
            </table>
        </td>
    </tr>
    <tr>
        <td style="padding:0 28px 28px 28px;font:13px/1.6 ${FONT};color:${COLORS.muted};">
            ${escape(copy.email.pdfNote)}<br>
            ${escape(copy.email.private)}<br><br>
            ${escape(copy.email.questions)}
        </td>
    </tr>
    <tr>
        <td style="padding:18px 28px;border-top:1px solid ${COLORS.line};font:11px ${MONO};letter-spacing:1px;text-transform:uppercase;color:${COLORS.muted};">
            © ${escape(brand.company)} · ${escape(brand.name)}
        </td>
    </tr>
</table>
</td></tr>
</table>
</body>
</html>`

    const text = [
        greeting,
        '',
        copy.email.intro,
        '',
        `${screening.film}`,
        `${copy.common.date}: ${date}`,
        `${copy.common.time}: ${time}`,
        `${copy.common.venue}: ${screening.venue}, ${screening.city}`,
        `${copy.common.address}: ${screening.address}`,
        `${copy.email.quantity}: ${order.quantity}`,
        `${copy.email.total}: ${order.amount_minor === 0 ? copy.email.free : formatMoney(order.amount_minor, order.currency, lang)}`,
        `${copy.common.reference}: ${order.reference}`,
        '',
        `${copy.email.viewOnline}: ${ordersUrl}`,
        '',
        ...valid.map(ticket =>
            `${fill(copy.email.ticketOf, { i: ticket.seq, n: order.quantity })} — ${copy.email.code}: ${formatTicketCode(ticket.code)}`),
        '',
        copy.email.pdfNote,
        copy.email.private,
        copy.email.questions
    ].join('\n')

    return {
        subject,
        html,
        text,
        attachments: [
            ...qrImages.map((png, index) => ({
                filename: `ego2-bileta-${index + 1}.png`,
                content: png.toString('base64'),
                content_type: 'image/png',
                content_id: `ticket-${index + 1}`
            })),
            {
                filename: `ego2-bileta-${order.reference}.pdf`,
                content: Buffer.from(pdf).toString('base64'),
                content_type: 'application/pdf'
            }
        ]
    }
}

export interface SendResult {
    ok: boolean
    error?: string
}

/**
 * Sends (or re-sends) the ticket email for a paid order and records the
 * outcome on the order, so a failure is visible in the admin with a Resend
 * button rather than lost in a log.
 *
 * `idempotencyKey` is passed by the webhook so that if the same order ever
 * reached this twice within 24h, Resend would deliver once. The admin's
 * Resend button omits it on purpose — re-sending is the point.
 */
export const sendTicketEmail = async (orderId: string, options: { idempotencyKey?: string } = {}): Promise<SendResult> => {
    const db = supabaseAdmin()

    const record = async (result: SendResult) => {
        await db.from('orders').update(result.ok
            ? { email_status: 'sent', email_error: null, email_sent_at: new Date().toISOString() }
            : { email_status: 'failed', email_error: result.error?.slice(0, 500) ?? 'unknown' }
        ).eq('id', orderId)

        if (!result.ok) console.error('[ticketing] ticket email failed', orderId, result.error)

        return result
    }

    try {
        const bundle = await loadOrderBundle({ id: orderId })
        if (!bundle) return { ok: false, error: 'order_not_found' }
        if (bundle.order.status !== 'paid') return { ok: false, error: `order_${bundle.order.status}` }
        if (!bundle.order.email) return record({ ok: false, error: 'no_email_on_order' })

        const apiKey = env.resendApiKey()
        if (!apiKey) return record({ ok: false, error: 'RESEND_API_KEY is not set' })

        const email = await buildTicketEmail(bundle, env.siteUrl())

        const response = await fetch(`${env.resendApiBase()}/emails`, {
            method: 'POST',
            headers: {
                Authorization: `Bearer ${apiKey}`,
                'Content-Type': 'application/json',
                ...(options.idempotencyKey && { 'Idempotency-Key': options.idempotencyKey })
            },
            body: JSON.stringify({
                from: env.emailFrom(),
                to: [bundle.order.email],
                reply_to: env.emailReplyTo() ?? brand.email,
                subject: email.subject,
                html: email.html,
                text: email.text,
                attachments: email.attachments
            })
        })

        if (!response.ok) {
            return record({ ok: false, error: `resend ${response.status}: ${(await response.text()).slice(0, 300)}` })
        }

        return record({ ok: true })
    } catch (error) {
        return record({ ok: false, error: error instanceof Error ? error.message : String(error) })
    }
}
