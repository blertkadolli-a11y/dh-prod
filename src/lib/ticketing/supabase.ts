import type { IncomingMessage, ServerResponse } from 'http'
import type { SupabaseClient } from '@supabase/supabase-js'

import { createClient } from '@supabase/supabase-js'
import { createServerClient, parseCookieHeader, serializeCookieHeader } from '@supabase/ssr'

import { env } from '@/lib/ticketing/env'

/**
 * Server-side Supabase clients. Never import from a component.
 *
 *  - `supabaseAdmin()`  service role: bypasses RLS. Every write goes through it.
 *  - `supabasePublic()` anon key: exactly what a browser could do. Public
 *    pages read through this so RLS is what guarantees they only ever see
 *    published screenings — not our own discipline.
 *  - `supabaseForRequest()` anon key + the visitor's auth cookies, to find
 *    out who a staff member is.
 */

let admin: SupabaseClient | null = null
let anon: SupabaseClient | null = null

const serverAuth = { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false }

export const supabaseAdmin = (): SupabaseClient => {
    admin ??= createClient(env.supabaseUrl(), env.supabaseServiceKey(), { auth: serverAuth })

    return admin
}

export const supabasePublic = (): SupabaseClient => {
    anon ??= createClient(env.supabaseUrl(), env.supabaseAnonKey(), { auth: serverAuth })

    return anon
}

export const supabaseForRequest = (req: IncomingMessage, res: ServerResponse): SupabaseClient =>
    createServerClient(env.supabaseUrl(), env.supabaseAnonKey(), {
        cookies: {
            getAll: () =>
                parseCookieHeader(req.headers.cookie ?? '').map(({ name, value }) => ({ name, value: value ?? '' })),
            setAll: cookies => {
                // Refreshed session tokens are written back on the response.
                // Appended, so cookies set earlier in the request survive.
                const existing = res.getHeader('Set-Cookie')
                const previous = Array.isArray(existing) ? existing : existing ? [String(existing)] : []

                if (res.headersSent) return

                res.setHeader('Set-Cookie', [
                    ...previous,
                    ...cookies.map(({ name, value, options }) => serializeCookieHeader(name, value, options))
                ])
            }
        }
    })
