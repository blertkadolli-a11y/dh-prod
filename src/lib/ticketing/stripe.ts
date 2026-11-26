import Stripe from 'stripe'

import { env } from '@/lib/ticketing/env'

let client: Stripe | null = null

/** Server-only Stripe client. The API version is the one this SDK release pins. */
export const stripe = (): Stripe => {
    if (client) return client

    const base = env.stripeApiBase()
    const local = base ? new URL(base) : null

    // The base override exists only for the local fake (scripts/ticketing).
    // A live key must never be sent anywhere but Stripe.
    if (local && env.stripeSecretKey().startsWith('sk_live_')) {
        throw new Error('[ticketing] STRIPE_API_BASE is set together with a LIVE key. Remove STRIPE_API_BASE.')
    }

    client = new Stripe(env.stripeSecretKey(), {
        maxNetworkRetries: 2,
        appInfo: { name: 'dh-production-tickets' },
        ...(local && {
            host: local.hostname,
            port: Number(local.port) || (local.protocol === 'https:' ? 443 : 80),
            protocol: local.protocol === 'https:' ? 'https' : 'http'
        })
    })

    return client
}
