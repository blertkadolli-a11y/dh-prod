import type { FC, ReactNode } from 'react'
import type { GetServerSideProps } from 'next'
import type { Lang, OrderStatus, TicketStatus } from '@/types/ticketing'

import { Download, MapPin, ShieldAlert } from 'lucide-react'
import { useRef } from 'react'
import Head from 'next/head'

import { PageShell } from '@/components/ticketing/page-shell'
import { Notice } from '@/components/ticketing/notice'
import { Seo } from '@/components/generals/seo'
import { useTicketingReveal } from '@/hooks/use-ticketing-reveal'
import { useTicketingCopy } from '@/hooks/use-ticketing-copy'
import { clientIp, hashKey, rateLimit } from '@/lib/ticketing/rate-limit'
import { accessTokenSchema } from '@/lib/ticketing/schemas'
import { loadOrderBundle } from '@/lib/ticketing/orders'
import { qrSvg } from '@/lib/ticketing/qr'
import { env } from '@/lib/ticketing/env'
import { cn } from '@/lib/utils'

import {
    formatDateLong,
    formatDateTimeShort,
    formatTicketCode,
    formatTime,
    mapLink
} from '@/lib/ticketing/format'

import { RATE_LIMITS } from '@/constants/ticketing'
import { fill } from '@/constants/ticketing-copy'

/**
 * /bileta/porosia/<access token> — "My tickets".
 *
 * The URL is the credential: a 256-bit token, matched exactly, rate limited
 * per IP, never cached, never indexed, and the referrer is suppressed so the
 * token does not leak to the maps link. QR codes are rendered as inline SVG
 * on the server, so they show without any client JavaScript or image request.
 */

interface OrderTicket {
    seq: number
    code: string
    status: TicketStatus
    usedAt: string | null
    svg: string | null
}

interface OrderPageProps {
    state: 'ok' | 'not_found' | 'rate_limited'
    token?: string
    order?: {
        reference: string
        status: OrderStatus
        quantity: number
        name: string | null
        lang: Lang
    }
    screening?: {
        film: string
        city: string
        venue: string
        address: string
        map_url: string | null
        starts_at: string
        timezone: string
    }
    tickets?: OrderTicket[]
}

export const getServerSideProps: GetServerSideProps<OrderPageProps> = async ({ params, req, res }) => {
    res.setHeader('Cache-Control', 'private, no-store')
    res.setHeader('X-Robots-Tag', 'noindex, nofollow')
    res.setHeader('Referrer-Policy', 'no-referrer')

    const token = accessTokenSchema.safeParse(params?.token)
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

    const bundle = await loadOrderBundle({ accessToken: token.data })
    if (!bundle) {
        res.statusCode = 404

        return { props: { state: 'not_found' } }
    }

    const { order, screening, tickets } = bundle
    const paid = order.status === 'paid'

    return {
        props: {
            state: 'ok',
            token: token.data,
            order: {
                reference: order.reference,
                status: order.status,
                quantity: order.quantity,
                name: order.name,
                lang: order.lang
            },
            screening: {
                film: screening.film,
                city: screening.city,
                venue: screening.venue,
                address: screening.address,
                map_url: screening.map_url,
                starts_at: screening.starts_at,
                timezone: screening.timezone
            },
            // QR only for tickets that can still get someone in.
            tickets: await Promise.all(tickets.map(async ticket => ({
                seq: ticket.seq,
                code: ticket.code,
                status: ticket.status,
                usedAt: ticket.used_at,
                svg: paid && ticket.status === 'valid' ? await qrSvg(env.siteUrl(), ticket.token) : null
            })))
        }
    }
}

const OrderPage: FC<OrderPageProps> = ({ state, token, order, screening, tickets = [] }): ReactNode => {
    const { lang, tc } = useTicketingCopy()
    const scopeRef = useRef<HTMLDivElement>(null)

    useTicketingReveal(scopeRef, [lang])

    const head = (
        <>
            <Seo title={tc.order.seoTitle} />
            <Head>
                <meta name='robots' content='noindex, nofollow' />
                <meta name='referrer' content='no-referrer' />
            </Head>
        </>
    )

    if (state !== 'ok' || !order || !screening) {
        return (
            <>
                {head}
                <PageShell scopeRef={scopeRef} back={{ href: '/bileta', label: tc.common.backToScreenings }}>
                    <div className='mx-auto flex max-w-2xl flex-col gap-6 py-10'>
                        <h1 className='tix-reveal type-display text-[clamp(2.5rem,9vw,5rem)] text-foreground'>
                            {state === 'rate_limited' ? tc.common.retry : tc.order.notFoundTitle}
                        </h1>
                        <p className='tix-reveal text-base text-foreground/65'>
                            {state === 'rate_limited' ? tc.order.rateLimited : tc.order.notFoundBody}
                        </p>
                    </div>
                </PageShell>
            </>
        )
    }

    const statusNotice =
        order.status === 'refunded' ? tc.order.refunded
            : order.status === 'pending' || order.status === 'processing' ? tc.order.pending
                : order.status === 'expired' || order.status === 'failed' ? tc.order.unpaid
                    : null

    return (
        <>
            {head}

            <PageShell scopeRef={scopeRef} back={{ href: '/bileta', label: tc.common.backToScreenings }} grain={false}>
                <div className='mx-auto flex max-w-3xl flex-col gap-10'>
                    <div className='flex flex-col gap-5'>
                        <div className='tix-reveal flex items-center gap-4'>
                            <span aria-hidden='true' className='h-px w-12 bg-primary' />
                            <span className='type-meta text-foreground/55'>{tc.order.eyebrow} · {order.reference}</span>
                        </div>

                        <h1 className='tix-reveal type-display text-[clamp(3rem,12vw,7rem)] text-foreground'>
                            {screening.film}
                        </h1>

                        <div className='tix-reveal flex flex-col gap-2'>
                            <span className='type-title text-[clamp(1.5rem,5vw,2.25rem)] text-foreground'>
                                {screening.city} · {screening.venue}
                            </span>
                            <span className='text-lg text-foreground/75'>
                                {formatDateLong(screening.starts_at, screening.timezone, lang)} · {formatTime(screening.starts_at, screening.timezone)}
                            </span>
                            <a
                                href={mapLink(screening)}
                                target='_blank'
                                rel='noopener noreferrer'
                                className='flex min-h-11 w-fit items-center gap-2 text-base text-foreground/60 underline-offset-4 hover:text-foreground hover:underline focus-visible:ring-2 focus-visible:ring-primary-bright focus-visible:outline-none'
                            >
                                <MapPin aria-hidden='true' className='size-4 shrink-0' />
                                {screening.address}
                            </a>
                        </div>
                    </div>

                    {statusNotice && (
                        <Notice className='tix-reveal' tone={order.status === 'refunded' ? 'error' : 'info'}>{statusNotice}</Notice>
                    )}

                    {order.status === 'paid' && (
                        <>
                            <div className='tix-reveal flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between'>
                                <p className='max-w-[44ch] text-base leading-relaxed text-foreground/70'>{tc.order.showAtDoor}</p>

                                <a
                                    href={`/api/tickets/${token}/pdf`}
                                    data-cursor-hover
                                    className='type-meta flex min-h-12 shrink-0 items-center justify-center gap-2.5 rounded-full border border-border px-6 py-4 text-foreground transition-colors duration-300 hover:border-primary focus-visible:ring-2 focus-visible:ring-primary-bright focus-visible:outline-none'
                                >
                                    <Download aria-hidden='true' className='size-4' />
                                    {tc.order.downloadPdf}
                                </a>
                            </div>

                            <ol className='grid gap-5 sm:grid-cols-2'>
                                {tickets.map(ticket => (
                                    <li
                                        key={ticket.seq}
                                        className={cn(
                                            'tix-stagger flex flex-col items-center gap-5 rounded-3xl border bg-card p-6',
                                            ticket.status === 'valid' ? 'border-border' : 'border-border opacity-60'
                                        )}
                                    >
                                        <span className='type-meta text-foreground'>
                                            {fill(tc.order.ticketOf, { i: ticket.seq, n: order.quantity })}
                                        </span>

                                        {ticket.svg ? (
                                            <div
                                                role='img'
                                                aria-label={`QR — ${fill(tc.order.ticketOf, { i: ticket.seq, n: order.quantity })}`}
                                                // Generated by the `qrcode` library from our own token: no user input.
                                                dangerouslySetInnerHTML={{ __html: ticket.svg }}
                                                className='aspect-square w-full max-w-[18rem] overflow-hidden rounded-2xl bg-white p-2 [&>svg]:h-full [&>svg]:w-full'
                                            />
                                        ) : (
                                            <div className='flex aspect-square w-full max-w-[18rem] flex-col items-center justify-center gap-2 rounded-2xl border border-dashed border-border text-center'>
                                                <span className='type-title text-2xl text-foreground/70'>
                                                    {ticket.status === 'used' ? tc.order.used : tc.order.void}
                                                </span>
                                                {ticket.usedAt && (
                                                    <span className='type-meta text-foreground/50'>
                                                        {formatDateTimeShort(ticket.usedAt, screening.timezone, lang)}
                                                    </span>
                                                )}
                                            </div>
                                        )}

                                        <div className='flex flex-col items-center gap-1'>
                                            <span className='type-meta text-foreground/50'>{tc.order.code}</span>
                                            <span className='font-mono text-sm tracking-widest text-foreground/85'>
                                                {formatTicketCode(ticket.code)}
                                            </span>
                                        </div>
                                    </li>
                                ))}
                            </ol>

                            <p className='tix-reveal type-meta flex items-start gap-3 text-foreground/50'>
                                <ShieldAlert aria-hidden='true' className='size-4 shrink-0' />
                                {tc.order.private}
                            </p>
                        </>
                    )}
                </div>
            </PageShell>
        </>
    )
}

export default OrderPage
