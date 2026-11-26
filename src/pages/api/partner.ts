import type { NextApiRequest, NextApiResponse } from 'next'

import { clientIp, hashKey, rateLimit } from '@/lib/ticketing/rate-limit'
import { env } from '@/lib/ticketing/env'

import { brand } from '@/constants/site'

/**
 * Partnership enquiries.
 *
 * Validated here, then emailed to `brand.email` through Resend (the same
 * account and sender as the ticket emails), with Reply-To set to the visitor
 * so the owner can answer straight from the inbox. Also logged, so an enquiry
 * survives a delivery outage in the server logs.
 *
 * If delivery fails the visitor is told (502 → "write to us directly"),
 * rather than shown a success for a message nobody will read. Limited per IP
 * so the form cannot flood the inbox or use up the email quota that the
 * ticket emails depend on.
 */

/** Enquiries per IP per hour. */
const PARTNER_LIMIT = { limit: 5, windowSeconds: 3600 }

/** Longest accepted value per field; anything beyond is junk or abuse. */
const MAX_LENGTH: Record<string, number> = {
    name: 120,
    company: 160,
    email: 254,
    phone: 40,
    type: 80,
    budget: 80,
    message: 5000
}

export interface PartnerResponse {
    ok?: boolean
    error?: string
    /** Field-level errors keyed by field name. */
    fields?: Record<string, string>
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

const handler = async (req: NextApiRequest, res: NextApiResponse<PartnerResponse>) => {
    if (req.method !== 'POST') {
        res.setHeader('Allow', 'POST')

        return res.status(405).json({ error: 'Method not allowed' })
    }

    const { name, company, email, phone, type, budget, message } = req.body ?? {}

    // Server-side validation: the client validates too, but a client can be
    // bypassed and this is the only check that actually counts.
    const fields: Record<string, string> = {}
    if (!String(name ?? '').trim()) fields.name = 'required'
    if (!String(company ?? '').trim()) fields.company = 'required'
    if (!EMAIL_PATTERN.test(String(email ?? '').trim())) fields.email = 'invalid'
    if (String(message ?? '').trim().length < 10) fields.message = 'required'

    for (const [field, value] of Object.entries({ name, company, email, phone, type, budget, message })) {
        if (String(value ?? '').length > MAX_LENGTH[field]) fields[field] = 'invalid'
    }

    if (Object.keys(fields).length > 0) {
        return res.status(422).json({ error: 'Validation failed', fields })
    }

    const payload = {
        name: String(name).trim(),
        company: String(company).trim(),
        email: String(email).trim(),
        phone: String(phone ?? '').trim(),
        type: String(type ?? '').trim(),
        budget: String(budget ?? '').trim(),
        message: String(message).trim(),
        receivedAt: new Date().toISOString()
    }

    const allowed = await rateLimit(`partner:${hashKey(clientIp(req))}`, PARTNER_LIMIT.limit, PARTNER_LIMIT.windowSeconds)
    if (!allowed) return res.status(429).json({ error: 'Too many requests' })

    // Always logged, so an enquiry is never lost to a delivery outage.
    console.info('[partner enquiry]', payload)

    const apiKey = env.resendApiKey()

    if (!apiKey) {
        console.error('[partner enquiry] not delivered: RESEND_API_KEY is not set')

        return res.status(502).json({ error: 'Delivery unavailable' })
    }

    try {
        const response = await fetch(`${env.resendApiBase()}/emails`, {
            method: 'POST',
            headers: {
                Authorization: `Bearer ${apiKey}`,
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({
                from: env.emailFrom(),
                to: [brand.email],
                reply_to: payload.email,
                subject: `Partneritet — ${payload.company}`.replace(/[\r\n]+/g, ' ').slice(0, 200),
                text: Object.entries(payload).map(([key, value]) => `${key}: ${value}`).join('\n')
            })
        })

        if (!response.ok) {
            console.error('[partner enquiry] delivery failed', response.status, (await response.text()).slice(0, 300))

            return res.status(502).json({ error: 'Delivery failed' })
        }
    } catch (error) {
        console.error('[partner enquiry] delivery threw', error)

        return res.status(502).json({ error: 'Delivery failed' })
    }

    return res.status(200).json({ ok: true })
}

export default handler
