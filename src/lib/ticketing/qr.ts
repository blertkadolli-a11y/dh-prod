import QRCode from 'qrcode'

/**
 * QR codes for tickets.
 *
 * The payload is a link, `<site>/t/<token>`, not the bare token: a phone's
 * camera app only acts on links (iOS shows nothing at all for plain text), so
 * a buyer or a door steward pointing an ordinary camera at it lands on the
 * ticket's status page. The staff scanner reads the same link and extracts the
 * token (see `tokenFromScan`). The token is 26 characters, short enough that
 * the whole link still fits a version-4 (33×33) code.
 *
 * Always black on white with a quiet zone, whatever the page theme: inverted
 * or low-contrast codes are what make door scanners hesitate.
 */
const options = {
    errorCorrectionLevel: 'M' as const,
    margin: 2,
    color: { dark: '#000000', light: '#FFFFFF' }
}

/** The link a ticket's QR code opens. */
export const ticketLink = (siteUrl: string, token: string): string => `${siteUrl.replace(/\/+$/, '')}/t/${token}`

/** PNG for emails and the PDF. 512px stays sharp on retina phones. */
export const qrPng = (siteUrl: string, token: string): Promise<Buffer> =>
    QRCode.toBuffer(ticketLink(siteUrl, token), { ...options, type: 'png', width: 512 })

/** Inline SVG for the "My tickets" page — no image requests, scales cleanly. */
export const qrSvg = (siteUrl: string, token: string): Promise<string> =>
    QRCode.toString(ticketLink(siteUrl, token), { ...options, type: 'svg' })
