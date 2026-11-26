import type { GetServerSidePropsContext, GetServerSidePropsResult, NextApiRequest, NextApiResponse } from 'next'
import type { StaffRole } from '@/types/ticketing'

import { supabaseAdmin, supabaseForRequest } from '@/lib/ticketing/supabase'

/**
 * Staff authentication for /scan and /admin.
 *
 * Identity comes from Supabase Auth (`getUser()` validates the session with
 * the Auth server, it does not just decode the cookie). The role comes from
 * `staff_roles`, read with the service role. Both pages and API routes check
 * on the server; hiding a button is never the protection.
 */

export interface StaffUser {
    id: string
    email: string
    /** Null when signed in but not granted any role. */
    role: StaffRole | null
}

export const getStaffUser = async (
    req: GetServerSidePropsContext['req'] | NextApiRequest,
    res: GetServerSidePropsContext['res'] | NextApiResponse
): Promise<StaffUser | null> => {
    const { data, error } = await supabaseForRequest(req, res).auth.getUser()
    if (error || !data.user) return null

    const { data: row } = await supabaseAdmin()
        .from('staff_roles')
        .select('role')
        .eq('user_id', data.user.id)
        .maybeSingle()

    return {
        id: data.user.id,
        email: data.user.email ?? '',
        role: (row?.role as StaffRole | undefined) ?? null
    }
}

export interface StaffPageProps {
    staff: { email: string; role: StaffRole }
}

/** Props for a signed-in user who lacks the role: the page renders a 403. */
export interface ForbiddenProps {
    forbidden: true
    email: string
}

/**
 * getServerSideProps guard. Anonymous visitors are sent to the login page;
 * signed-in users without the role get a 403 page (not a redirect loop).
 */
export const requireStaffPage = async <P extends object>(
    context: GetServerSidePropsContext,
    roles: StaffRole[],
    load: (staff: StaffUser & { role: StaffRole }) => Promise<GetServerSidePropsResult<P>>
): Promise<GetServerSidePropsResult<(P & StaffPageProps) | ForbiddenProps>> => {
    // Staff pages are per-user and must never be cached by a CDN.
    context.res.setHeader('Cache-Control', 'private, no-store')

    const user = await getStaffUser(context.req, context.res)

    if (!user) {
        return {
            redirect: {
                destination: `/admin/login?next=${encodeURIComponent(context.resolvedUrl)}`,
                permanent: false
            }
        }
    }

    if (!user.role || !roles.includes(user.role)) {
        context.res.statusCode = 403

        return { props: { forbidden: true, email: user.email } }
    }

    const result = await load({ ...user, role: user.role })
    if (!('props' in result)) return result

    const props = await result.props

    return { props: { ...props, staff: { email: user.email, role: user.role } } }
}

type StaffHandler = (
    req: NextApiRequest,
    res: NextApiResponse,
    staff: StaffUser & { role: StaffRole }
) => Promise<unknown> | unknown

/**
 * API route guard. Also refuses state-changing requests that are not JSON
 * from this origin: the auth cookie is SameSite=Lax already, and requiring a
 * JSON body plus a same-origin Origin header closes cross-site form posts.
 */
export const withStaff = (roles: StaffRole[], handler: StaffHandler) =>
    async (req: NextApiRequest, res: NextApiResponse) => {
        res.setHeader('Cache-Control', 'private, no-store')

        if (req.method !== 'GET' && req.method !== 'HEAD') {
            const origin = req.headers.origin
            const host = String(req.headers['x-forwarded-host'] ?? req.headers.host ?? '').split(',')[0].trim()

            if (origin && host && new URL(origin).host !== host) {
                return res.status(403).json({ error: 'bad_origin' })
            }

            if (req.method !== 'DELETE' && !String(req.headers['content-type'] ?? '').includes('application/json')) {
                return res.status(415).json({ error: 'json_required' })
            }
        }

        const user = await getStaffUser(req, res)
        if (!user) return res.status(401).json({ error: 'unauthenticated' })
        if (!user.role || !roles.includes(user.role)) return res.status(403).json({ error: 'forbidden' })

        return handler(req, res, { ...user, role: user.role })
    }
