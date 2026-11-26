import type { FC, ReactNode } from 'react'
import type { GetServerSideProps } from 'next'
import type { CheckInResult, OrderStatus, TicketStatus } from '@/types/ticketing'

import { CircleCheck, CircleX, History, Loader2, ScanLine } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/router'
import Head from 'next/head'
import Link from 'next/link'

import { PageShell } from '@/components/ticketing/page-shell'
import { ScanResult } from '@/components/ticketing/scan-result'
import { Seo } from '@/components/generals/seo'
import { useTicketingReveal } from '@/hooks/use-ticketing-reveal'
import { useTicketingCopy } from '@/hooks/use-ticketing-copy'
import { clientIp, hashKey, rateLimit } from '@/lib/ticketing/rate-limit'
import { ticketTokenSchema } from '@/lib/ticketing/schemas'
import { supabaseAdmin } from '@/lib/ticketing/supabase'
import { getStaffUser } from '@/lib/ticketing/auth'
import { cn } from '@/lib/utils'

import { formatDateLong, formatTime } from '@/lib/ticketing/format'
import { RATE_LIMITS } from '@/constants/ticketing'
import { fill } from '@/constants/ticketing-copy'

/**
 * /t/<ticket token> — what a ticket's QR code opens.
 *
 * Anyone with the code sees the ticket's status and the screening — never the
 * buyer's name or email. Nothing here changes the ticket: looking is not
 * checking in.
 *
 * A signed-in staff member additionally gets a "Check in" button, so a door
 * can run on the phone's ordinary camera app (which opens this link) as well
 * as on /scan. It checks in against the screening the steward selected on
 * /scan (remembered on the phone), through the same atomic API, so a ticket
 * for another screening still turns red.
 */

const SCAN_SCREENING_KEY = 'dh-scan-screening'

interface TicketPageProps {
    state: 'ok' | 'not_found' | 'rate_limited'
    token?: string
    isStaff?: boolean
    ticket?: {
        seq: number
        quantity: number
        status: TicketStatus
        usedAt: string | null
        orderStatus: OrderStatus
    }
    screening?: {
        id: string
        film: string
        city: string
        venue: string
        startsAt: string
        timezone: string
    }
}

interface TicketQueryRow {
    seq: number
    status: TicketStatus
    used_at: string | null
    orders: { quantity: number; status: OrderStatus } | null
    screenings: { id: string; film: string; city: string; venue: string; starts_at: string; timezone: string } | null
}

export const getServerSideProps: GetServerSideProps<TicketPageProps> = async ({ params, req, res }) => {
    res.setHeader('Cache-Control', 'private, no-store')
    res.setHeader('X-Robots-Tag', 'noindex, nofollow')
    res.setHeader('Referrer-Policy', 'no-referrer')

    const token = ticketTokenSchema.safeParse(params?.token)
    if (!token.success) {
        res.statusCode = 404

        return { props: { state: 'not_found' } }
    }

    const allowed = await rateLimit(
        `ticket-page:${hashKey(clientIp(req))}`,
        RATE_LIMITS.ticketPage.limit,
        RATE_LIMITS.ticketPage.windowSeconds
    )
    if (!allowed) {
        res.statusCode = 429

        return { props: { state: 'rate_limited' } }
    }

    const [{ data, error }, staff] = await Promise.all([
        supabaseAdmin()
            .from('tickets')
            .select('seq, status, used_at, orders(quantity, status), screenings(id, film, city, venue, starts_at, timezone)')
            .eq('token', token.data)
            .maybeSingle<TicketQueryRow>(),
        getStaffUser(req, res).catch(() => null)
    ])

    if (error) throw new Error(`[ticketing] ticket lookup: ${error.message}`)

    if (!data || !data.orders || !data.screenings) {
        res.statusCode = 404

        return { props: { state: 'not_found' } }
    }

    return {
        props: {
            state: 'ok',
            token: token.data,
            isStaff: Boolean(staff?.role),
            ticket: {
                seq: data.seq,
                quantity: data.orders.quantity,
                status: data.status,
                usedAt: data.used_at,
                orderStatus: data.orders.status
            },
            screening: {
                id: data.screenings.id,
                film: data.screenings.film,
                city: data.screenings.city,
                venue: data.screenings.venue,
                startsAt: data.screenings.starts_at,
                timezone: data.screenings.timezone
            }
        }
    }
}

const TicketPage: FC<TicketPageProps> = ({ state, token, isStaff, ticket, screening }): ReactNode => {
    const { lang, tc } = useTicketingCopy()
    const router = useRouter()
    const scopeRef = useRef<HTMLDivElement>(null)

    const [workingScreening, setWorkingScreening] = useState<string | null>(null)
    const [checking, setChecking] = useState(false)
    const [result, setResult] = useState<CheckInResult | null>(null)

    useTicketingReveal(scopeRef, [lang])

    useEffect(() => {
        try {
            setWorkingScreening(window.localStorage.getItem(SCAN_SCREENING_KEY))
        } catch {
            setWorkingScreening(null)
        }
    }, [])

    const head = (
        <>
            <Seo title={tc.ticket.seoTitle} />
            <Head>
                <meta name='robots' content='noindex, nofollow' />
                <meta name='referrer' content='no-referrer' />
            </Head>
        </>
    )

    if (state !== 'ok' || !ticket || !screening || !token) {
        return (
            <>
                {head}
                <PageShell scopeRef={scopeRef} back={{ href: '/bileta', label: tc.common.backToScreenings }} grain={false}>
                    <div className='mx-auto flex max-w-2xl flex-col gap-6 py-10'>
                        <h1 className='tix-reveal type-display text-[clamp(2.5rem,9vw,5rem)] text-foreground'>
                            {state === 'rate_limited' ? tc.common.retry : tc.ticket.notFoundTitle}
                        </h1>
                        <p className='tix-reveal text-base text-foreground/65'>
                            {state === 'rate_limited' ? tc.order.rateLimited : tc.ticket.notFoundBody}
                        </p>
                    </div>
                </PageShell>
            </>
        )
    }

    const voided = ticket.status === 'void' || ticket.orderStatus === 'refunded'
    const unpaid = !voided && ticket.orderStatus !== 'paid'
    const used = !voided && !unpaid && ticket.status === 'used'
    const valid = !voided && !unpaid && !used

    const Icon = valid ? CircleCheck : used ? History : CircleX
    const title = valid ? tc.ticket.valid : used ? tc.ticket.used : voided ? tc.ticket.void : tc.ticket.unpaid
    const body = valid
        ? tc.ticket.validBody
        : used && ticket.usedAt
            ? fill(tc.ticket.usedBody, { time: formatTime(ticket.usedAt, screening.timezone) })
            : voided ? tc.ticket.voidBody : ''

    const checkIn = async () => {
        if (!workingScreening) return

        setChecking(true)

        try {
            const response = await fetch('/api/scan/check-in', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ screeningId: workingScreening, code: token })
            })

            if (response.ok) {
                const verdict = await response.json() as CheckInResult
                setResult(verdict)
                navigator.vibrate?.(verdict.result === 'valid' ? 80 : [120, 80, 120])
            }
        } finally {
            setChecking(false)
        }
    }

    return (
        <>
            {head}

            <PageShell scopeRef={scopeRef} back={{ href: '/bileta', label: tc.common.backToScreenings }} grain={false}>
                <div className='mx-auto flex max-w-2xl flex-col gap-8'>
                    <div
                        className={cn(
                            'tix-reveal flex flex-col items-start gap-5 rounded-3xl p-7 sm:p-9',
                            valid ? 'bg-[#15803D] text-white' : used ? 'border border-border bg-card text-foreground' : 'bg-primary text-white'
                        )}
                    >
                        <Icon aria-hidden='true' className='size-14' strokeWidth={1.75} />
                        <h1 className='type-display text-[clamp(2.5rem,10vw,4.5rem)]'>{title}</h1>
                        {body && <p className='text-lg leading-relaxed opacity-90'>{body}</p>}
                        <span className='type-meta opacity-80'>
                            {fill(tc.ticket.ticketOf, { i: ticket.seq, n: ticket.quantity })}
                        </span>
                    </div>

                    <div className='tix-reveal flex flex-col gap-2'>
                        <span className='type-meta text-foreground/55'>{screening.film}</span>
                        <span className='type-title text-[clamp(1.75rem,6vw,2.5rem)] text-foreground'>
                            {screening.city} · {screening.venue}
                        </span>
                        <span className='text-lg text-foreground/75'>
                            {formatDateLong(screening.startsAt, screening.timezone, lang)} · {formatTime(screening.startsAt, screening.timezone)}
                        </span>
                    </div>

                    {isStaff && (
                        <section aria-label={tc.ticket.staffTitle} className='tix-reveal flex flex-col gap-4 rounded-3xl border border-border bg-card p-6'>
                            <span className='type-meta text-foreground/55'>{tc.ticket.staffTitle}</span>

                            {workingScreening ? (
                                <button
                                    type='button'
                                    onClick={checkIn}
                                    disabled={checking}
                                    className='flex min-h-14 w-full cursor-pointer items-center justify-center gap-2.5 rounded-full bg-primary px-7 py-5 text-primary-foreground transition-colors duration-300 hover:bg-primary-bright disabled:cursor-wait focus-visible:ring-2 focus-visible:ring-primary-bright focus-visible:ring-offset-2 focus-visible:ring-offset-card focus-visible:outline-none'
                                >
                                    {checking
                                        ? <Loader2 aria-hidden='true' className='size-5 animate-spin' />
                                        : <ScanLine aria-hidden='true' className='size-5' />}
                                    <span className='type-meta'>{checking ? tc.ticket.staffChecking : tc.ticket.staffCheckIn}</span>
                                </button>
                            ) : (
                                <>
                                    <p className='text-base text-foreground/70'>{tc.ticket.staffNoScreening}</p>
                                    <Link
                                        href='/scan'
                                        className='type-meta flex min-h-12 items-center justify-center rounded-full border border-border px-6 py-4 text-foreground transition-colors hover:border-primary focus-visible:ring-2 focus-visible:ring-primary-bright focus-visible:outline-none'
                                    >
                                        {tc.ticket.staffOpenScanner}
                                    </Link>
                                </>
                            )}
                        </section>
                    )}
                </div>
            </PageShell>

            {result && (
                <ScanResult
                    result={result}
                    timezone={screening.timezone}
                    onDismiss={() => {
                        setResult(null)
                        void router.replace(router.asPath, undefined, { scroll: false })
                    }}
                />
            )}
        </>
    )
}

export default TicketPage
