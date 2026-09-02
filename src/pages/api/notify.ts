import type { NextApiRequest, NextApiResponse } from 'next'

import { brand } from '@/constants/site'
import { upcoming } from '@/constants/films'

/**
 * Ego 2 release notifications.
 *
 * Unlike `api/partner.ts`, the delivery block here is live rather than
 * commented out. A partnership enquiry that only reaches the server console is
 * still salvageable — the sender knows they wrote and will chase it. A
 * one-tap "notify me" address is not: the visitor never hears back and there
 * is nothing to follow up on. So this forwards the moment `RESEND_API_KEY`
 * exists, with no second code change needed.
 *
 * WHERE THE LIST LIVES: there is no database in this project — no `pg`, no
 * DATABASE_URL — and Vercel's filesystem is ephemeral, so nothing written to
 * disk survives the request. The inbox at `brand.email` is therefore the list.
 * That is fine for a launch announcement and bad for anything larger; move to
 * a real store before this outgrows an inbox.
 *
 * Until the key is set every address is logged and nothing is delivered.
 */

export interface NotifyResponse {
    ok?: boolean
    error?: string
    /** 'invalid' when the address itself failed validation. */
    field?: string
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

/** Longest address the RFC allows; anything beyond is junk or an attack. */
const MAX_EMAIL = 254

const handler = async (req: NextApiRequest, res: NextApiResponse<NotifyResponse>) => {
    if (req.method !== 'POST') {
        res.setHeader('Allow', 'POST')

        return res.status(405).json({ error: 'Method not allowed' })
    }

    const email = String(req.body?.email ?? '').trim().toLowerCase()

    // The client validates too, but a client can be bypassed and this is the
    // only check that actually counts.
    if (!EMAIL_PATTERN.test(email) || email.length > MAX_EMAIL) {
        return res.status(422).json({ error: 'Validation failed', field: 'invalid' })
    }

    const payload = {
        email,
        film: upcoming.title,
        lang: String(req.body?.lang ?? '').trim(),
        receivedAt: new Date().toISOString()
    }

    // Always logged, so an address is never lost to a delivery outage.
    console.info('[ego2 notify]', payload)

    if (process.env.RESEND_API_KEY) {
        // Delivery failure must not fail the visitor's request: they have
        // already handed over the address and it is in the log above. Log it
        // loudly instead of showing them an error they cannot act on.
        try {
            const response = await fetch('https://api.resend.com/emails', {
                method: 'POST',
                headers: {
                    Authorization: `Bearer ${process.env.RESEND_API_KEY}`,
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify({
                    from: 'web@drilonhoxha.com',
                    to: brand.email,
                    reply_to: payload.email,
                    subject: `${upcoming.title} — njoftim: ${payload.email}`,
                    text: Object.entries(payload).map(([key, value]) => `${key}: ${value}`).join('\n')
                })
            })

            if (!response.ok) {
                console.error('[ego2 notify] delivery failed', response.status, await response.text())
            }
        } catch (error) {
            console.error('[ego2 notify] delivery threw', error)
        }
    }

    return res.status(200).json({ ok: true })
}

export default handler
