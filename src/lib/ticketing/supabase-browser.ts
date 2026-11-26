import type { SupabaseClient } from '@supabase/supabase-js'

import { createBrowserClient } from '@supabase/ssr'

/**
 * Browser Supabase client — used ONLY for staff sign-in / sign-out, which
 * stores the session in cookies the server can read. Holds the anon key
 * (public by design); it never reads ticketing data directly, everything goes
 * through the API routes.
 *
 * The env vars are referenced literally so Next inlines them at build time.
 */
export const supabaseBrowser = (): SupabaseClient | null => {
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL
    const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY

    if (!url || !key) return null

    return createBrowserClient(url, key)
}
