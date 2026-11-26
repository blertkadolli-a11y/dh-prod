import type { IncomingMessage } from 'http'

import { createHash } from 'crypto'

import { supabaseAdmin } from '@/lib/ticketing/supabase'

/**
 * Client IP. On Vercel `x-forwarded-for` is set by the edge and cannot be
 * spoofed by the client; its first entry is the visitor.
 */
export const clientIp = (req: IncomingMessage): string => {
    const forwarded = req.headers['x-forwarded-for']
    const first = (Array.isArray(forwarded) ? forwarded[0] : forwarded)?.split(',')[0]?.trim()

    return first || String(req.headers['x-real-ip'] ?? '') || req.socket.remoteAddress || 'unknown'
}

/** IPs are hashed before they reach the database; nothing personal is stored. */
export const hashKey = (value: string): string => createHash('sha256').update(value).digest('hex').slice(0, 24)

/**
 * Counts one hit against `key` and reports whether it is still allowed.
 *
 * Fails OPEN on a database error: if Postgres is unreachable the request is
 * about to fail anyway, and blocking every buyer because the limiter could not
 * be consulted would be worse than briefly not limiting.
 */
export const rateLimit = async (key: string, limit: number, windowSeconds: number): Promise<boolean> => {
    const { data, error } = await supabaseAdmin().rpc('hit_rate_limit', {
        p_key: key,
        p_limit: limit,
        p_window_seconds: windowSeconds
    })

    if (error) {
        console.error('[ticketing] rate limiter unavailable', error.message)

        return true
    }

    return data === true
}
