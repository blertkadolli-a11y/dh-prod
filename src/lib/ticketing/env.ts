/**
 * Server-side environment access for ticketing.
 *
 * Read lazily, on first use, rather than at import: `next build` and the
 * marketing pages must keep working on a machine with no ticketing keys at
 * all. When a ticketing route does run without its key, it fails with a
 * message naming the missing variable instead of an opaque SDK error.
 *
 * Never import this file from a component — only from API routes and
 * getServerSideProps, which Next keeps out of the browser bundle.
 */

const required = (name: string): string => {
    const value = process.env[name]?.trim()

    if (!value) {
        throw new Error(`[ticketing] Missing environment variable ${name}. See .env.example.`)
    }

    return value
}

const optional = (name: string): string | undefined => process.env[name]?.trim() || undefined

export const env = {
    /** Public origin, no trailing slash. */
    siteUrl: () => required('SITE_URL').replace(/\/+$/, ''),

    supabaseUrl: () => required('NEXT_PUBLIC_SUPABASE_URL'),
    supabaseAnonKey: () => required('NEXT_PUBLIC_SUPABASE_ANON_KEY'),
    supabaseServiceKey: () => required('SUPABASE_SERVICE_ROLE_KEY'),

    stripeSecretKey: () => required('STRIPE_SECRET_KEY'),
    stripeWebhookSecret: () => required('STRIPE_WEBHOOK_SECRET'),

    resendApiKey: () => optional('RESEND_API_KEY'),
    emailFrom: () => optional('TICKETS_EMAIL_FROM') ?? 'D.H Production <onboarding@resend.dev>',
    emailReplyTo: () => optional('TICKETS_EMAIL_REPLY_TO'),

    /**
     * Offline test harness only (scripts/ticketing). Point the Stripe SDK and
     * the Resend call at local fakes. Leave both unset everywhere else.
     */
    stripeApiBase: () => optional('STRIPE_API_BASE'),
    resendApiBase: () => optional('RESEND_API_BASE') ?? 'https://api.resend.com'
}
