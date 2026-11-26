import type { OrderBundle } from '@/lib/ticketing/orders'

import { PDFDocument, StandardFonts, rgb } from 'pdf-lib'

import { qrPng } from '@/lib/ticketing/qr'
import { formatDateLong, formatTicketCode, formatTime } from '@/lib/ticketing/format'

import { fill, ticketingCopy } from '@/constants/ticketing-copy'

/**
 * Printable tickets: one page per ticket, sized like a phone screen so it also
 * reads well when opened on a phone at the door.
 *
 * pdf-lib's built-in Helvetica is WinAnsi-encoded. It covers Albanian (ë, ç)
 * and German/Swiss names (ü, ö, ä, ß), but not every character a buyer might
 * type, so anything outside the encoding is reduced to its base letter rather
 * than crashing the render.
 */

const WIDTH = 360
const HEIGHT = 640

const BACKGROUND = rgb(0x16 / 255, 0x18 / 255, 0x1a / 255)
const BONE = rgb(0xed / 255, 0xea / 255, 0xe4 / 255)
const MUTED = rgb(0x8a / 255, 0x8f / 255, 0x94 / 255)
const CRIMSON = rgb(0xc1 / 255, 0x12 / 255, 0x1f / 255)

const WIN_ANSI_EXTRA = '€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ'

const safe = (text: string): string =>
    Array.from(text)
        .map(char => {
            const code = char.charCodeAt(0)
            if ((code >= 0x20 && code <= 0x7e) || (code >= 0xa0 && code <= 0xff) || WIN_ANSI_EXTRA.includes(char)) {
                return char
            }

            return char.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^\x20-\x7e]/g, '?')
        })
        .join('')

export const renderTicketsPdf = async ({ order, screening, tickets }: OrderBundle, siteUrl: string): Promise<Uint8Array> => {
    const copy = ticketingCopy[order.lang]
    const pdf = await PDFDocument.create()

    pdf.setTitle(safe(`${screening.film} — ${order.reference}`))
    pdf.setAuthor('D.H Production')

    const regular = await pdf.embedFont(StandardFonts.Helvetica)
    const bold = await pdf.embedFont(StandardFonts.HelveticaBold)
    const mono = await pdf.embedFont(StandardFonts.Courier)

    const date = formatDateLong(screening.starts_at, screening.timezone, order.lang)
    const time = formatTime(screening.starts_at, screening.timezone)

    for (const ticket of tickets) {
        const page = pdf.addPage([WIDTH, HEIGHT])
        const margin = 28
        let y = HEIGHT - margin

        page.drawRectangle({ x: 0, y: 0, width: WIDTH, height: HEIGHT, color: BACKGROUND })
        page.drawRectangle({ x: 0, y: HEIGHT - 6, width: WIDTH, height: 6, color: CRIMSON })

        // Wraps by hand (pdf-lib's maxWidth wraps but does not tell us how many
        // lines it used), so a long address pushes the QR down instead of
        // running underneath it. Capped at two lines per field.
        const text = (value: string, size: number, font = regular, color = BONE) => {
            const words = safe(value).split(/\s+/)
            const lines: string[] = []
            let line = ''

            for (const word of words) {
                const next = line ? `${line} ${word}` : word
                if (font.widthOfTextAtSize(next, size) > WIDTH - margin * 2 && line) {
                    lines.push(line)
                    line = word
                } else {
                    line = next
                }
            }
            if (line) lines.push(line)

            for (const content of lines.slice(0, 2)) {
                y -= size + 6
                page.drawText(content, { x: margin, y, size, font, color })
            }
        }

        text('D.H PRODUCTION', 9, bold, MUTED)
        y -= 6
        text(screening.film.toUpperCase(), 34, bold)
        y -= 4
        text(`${screening.city} · ${screening.venue}`, 13, bold)
        text(screening.address, 10, regular, MUTED)
        y -= 4
        text(`${date} · ${time}`, 12, bold)

        // QR on a white plate with its own quiet zone.
        const qrSize = 220
        const plate = qrSize + 20
        const plateX = (WIDTH - plate) / 2
        const plateY = y - 24 - plate

        page.drawRectangle({ x: plateX, y: plateY, width: plate, height: plate, color: rgb(1, 1, 1) })

        const image = await pdf.embedPng(await qrPng(siteUrl, ticket.token))
        page.drawImage(image, { x: plateX + 10, y: plateY + 10, width: qrSize, height: qrSize })

        y = plateY - 8

        const ticketOf = fill(copy.order.ticketOf, { i: ticket.seq, n: order.quantity })
        text(ticketOf.toUpperCase(), 11, bold, ticket.status === 'void' ? CRIMSON : BONE)
        text(`${copy.order.code}: ${formatTicketCode(ticket.code)}`, 10, mono, MUTED)
        text(`${copy.common.reference}: ${order.reference}`, 10, mono, MUTED)
        if (order.name) text(order.name, 10, regular, MUTED)

        page.drawText(safe(copy.order.private), {
            x: margin,
            y: margin,
            size: 7.5,
            font: regular,
            color: MUTED,
            maxWidth: WIDTH - margin * 2,
            lineHeight: 10
        })
    }

    return pdf.save()
}
