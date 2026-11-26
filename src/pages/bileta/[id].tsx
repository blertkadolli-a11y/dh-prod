import type { FC, ReactNode } from 'react'
import type { GetServerSideProps } from 'next'
import type { CheckoutErrorCode, CheckoutResponse, PublicScreening } from '@/types/ticketing'

import { CalendarDays, Clock, Loader2, Lock, MapPin, Ticket } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/router'
import Link from 'next/link'

import { AvailabilityBadge } from '@/components/ticketing/availability-badge'
import { QuantityPicker } from '@/components/ticketing/quantity-picker'
import { SeatMeter } from '@/components/ticketing/seat-meter'
import { PageShell } from '@/components/ticketing/page-shell'
import { Notice } from '@/components/ticketing/notice'
import { TextField } from '@/components/ui/field'
import { Seo } from '@/components/generals/seo'
import { useTicketingReveal } from '@/hooks/use-ticketing-reveal'
import { useTicketingCopy } from '@/hooks/use-ticketing-copy'
import { supabasePublic } from '@/lib/ticketing/supabase'

import {
    formatDateLong,
    formatMoney,
    formatTime,
    mapLink
} from '@/lib/ticketing/format'

import { countryByCode } from '@/constants/ticketing'
import { fill } from '@/constants/ticketing-copy'

interface ScreeningPageProps {
    screening: PublicScreening | null
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export const getServerSideProps: GetServerSideProps<ScreeningPageProps> = async ({ params, res }) => {
    // Short edge cache: seat counts move, and the checkout re-checks anyway.
    res.setHeader('Cache-Control', 'public, s-maxage=10, stale-while-revalidate=30')

    const id = String(params?.id ?? '')

    if (!UUID.test(id)) {
        res.statusCode = 404

        return { props: { screening: null } }
    }

    const { data, error } = await supabasePublic().rpc('public_screenings', { p_id: id })
    if (error) throw new Error(`[ticketing] public_screenings: ${error.message}`)

    const screening = ((data ?? []) as PublicScreening[])[0] ?? null
    if (!screening) res.statusCode = 404

    return { props: { screening } }
}

type ErrorState = { code: CheckoutErrorCode; remaining?: number } | null

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

const ScreeningPage: FC<ScreeningPageProps> = ({ screening }): ReactNode => {
    const { lang, tc } = useTicketingCopy()
    const router = useRouter()
    const scopeRef = useRef<HTMLDivElement>(null)

    const [quantity, setQuantity] = useState(1)
    // Only asked for on free screenings; paid ones collect it on Stripe.
    const [email, setEmail] = useState('')
    const [name, setName] = useState('')
    const [status, setStatus] = useState<'idle' | 'reserving'>('idle')
    const [error, setError] = useState<ErrorState>(null)
    const [cancelled, setCancelled] = useState(false)

    useTicketingReveal(scopeRef, [lang])

    // Back from Stripe via its "←" link: release the held seats right away
    // instead of after 30 minutes, then reload fresh availability.
    useEffect(() => {
        if (!router.isReady || router.query.cancelled !== '1') return

        const order = typeof router.query.order === 'string' ? router.query.order : ''
        setCancelled(true)

        const release = order
            ? fetch('/api/tickets/cancel', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ token: order })
            }).catch(() => undefined)
            : Promise.resolve()

        void release.then(() => router.replace(`/bileta/${router.query.id}`, undefined, { scroll: false }))
    }, [router])

    // The browser's back button from Stripe can restore this page from the
    // back/forward cache with the button still spinning.
    useEffect(() => {
        const reset = (event: PageTransitionEvent) => {
            if (event.persisted) setStatus('idle')
        }

        window.addEventListener('pageshow', reset)

        return () => window.removeEventListener('pageshow', reset)
    }, [])

    if (!screening) {
        return (
            <>
                <Seo title={tc.detail.notFoundTitle} />

                <PageShell scopeRef={scopeRef} back={{ href: '/bileta', label: tc.common.backToScreenings }}>
                    <div className='mx-auto flex max-w-3xl flex-col gap-6 py-10'>
                        <h1 className='tix-reveal type-display text-[clamp(2.5rem,9vw,5rem)] text-foreground'>
                            {tc.detail.notFoundTitle}
                        </h1>
                        <p className='tix-reveal text-base text-foreground/65'>{tc.detail.notFoundBody}</p>
                    </div>
                </PageShell>
            </>
        )
    }

    const country = countryByCode(screening.country)?.name[lang] ?? screening.country
    const onSale = screening.availability === 'available' || screening.availability === 'few_left'
    const max = Math.max(1, Math.min(screening.max_per_order, screening.seats_left))
    const date = formatDateLong(screening.starts_at, screening.timezone, lang)
    const time = formatTime(screening.starts_at, screening.timezone)
    const free = screening.price_minor === 0
    const price = (minor: number) => (free ? tc.common.free : formatMoney(minor, screening.currency, lang))

    const buy = async () => {
        if (free && !EMAIL_PATTERN.test(email.trim())) {
            setError({ code: 'email_required' })

            return
        }

        setStatus('reserving')
        setError(null)

        try {
            const response = await fetch('/api/tickets/checkout', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    screeningId: screening.id,
                    quantity,
                    lang,
                    ...(free && { email: email.trim(), name: name.trim() || undefined })
                })
            })

            const data: CheckoutResponse = await response.json().catch(() => ({ error: 'server_error' as const }))

            if (response.ok && data.url) {
                // Stays in the "reserving" state while the browser leaves.
                window.location.assign(data.url)

                return
            }

            setError({ code: data.error ?? 'server_error', remaining: data.remaining })
            setStatus('idle')

            if (data.error === 'not_enough' && data.remaining) setQuantity(Math.min(quantity, data.remaining))
        } catch {
            setError({ code: 'server_error' })
            setStatus('idle')
        }
    }

    const errorMessage = (state: NonNullable<ErrorState>): string => {
        const template = tc.detail.errors[state.code] ?? tc.common.genericError

        return fill(template, { n: state.code === 'invalid_quantity' ? screening.max_per_order : state.remaining ?? 0 })
    }

    const facts = [
        { icon: CalendarDays, label: tc.common.date, value: date },
        { icon: Clock, label: tc.common.time, value: time },
        { icon: Ticket, label: tc.common.venue, value: screening.venue }
    ]

    return (
        <>
            <Seo
                title={`${screening.film} — ${screening.city}`}
                description={`${screening.venue} · ${date} · ${time}`}
            />

            <PageShell scopeRef={scopeRef} back={{ href: '/bileta', label: tc.common.backToScreenings }}>
                <div className='mx-auto grid max-w-6xl gap-10 lg:grid-cols-[1.15fr_1fr] lg:gap-16'>
                    {/* Details */}
                    <div className='flex flex-col gap-8'>
                        <div className='flex flex-col gap-5'>
                            <div className='tix-reveal flex items-center gap-4'>
                                <span aria-hidden='true' className='h-px w-12 bg-primary' />
                                <span className='type-meta text-foreground/55'>{screening.film} · {country}</span>
                            </div>

                            <h1 className='tix-reveal type-display text-[clamp(3.25rem,13vw,8rem)] break-words text-foreground'>
                                {screening.city}
                            </h1>

                            <div className='tix-reveal'>
                                <AvailabilityBadge availability={screening.availability} />
                            </div>
                        </div>

                        {cancelled && (
                            <Notice className='tix-reveal' title={tc.detail.cancelledTitle}>{tc.detail.cancelledBody}</Notice>
                        )}

                        <dl className='tix-reveal flex flex-col border-t border-border'>
                            {facts.map(fact => (
                                <div key={fact.label} className='flex items-start gap-4 border-b border-border py-5'>
                                    <fact.icon aria-hidden='true' className='mt-0.5 size-5 shrink-0 text-foreground/45' />
                                    <dt className='sr-only'>{fact.label}</dt>
                                    <dd className='text-lg text-foreground'>{fact.value}</dd>
                                </div>
                            ))}

                            <div className='flex items-start gap-4 border-b border-border py-5'>
                                <MapPin aria-hidden='true' className='mt-0.5 size-5 shrink-0 text-foreground/45' />
                                <dt className='sr-only'>{tc.common.address}</dt>
                                <dd className='flex flex-col gap-2'>
                                    <span className='text-lg text-foreground'>{screening.address}</span>
                                    <a
                                        href={mapLink(screening)}
                                        target='_blank'
                                        rel='noopener noreferrer'
                                        data-cursor-hover
                                        className='type-meta flex min-h-11 w-fit items-center text-primary-bright underline-offset-4 hover:underline focus-visible:ring-2 focus-visible:ring-primary-bright focus-visible:outline-none'
                                    >
                                        {tc.common.openMap} ↗
                                    </a>
                                </dd>
                            </div>
                        </dl>

                        <p className='tix-reveal type-meta text-foreground/45'>{tc.detail.generalAdmission}</p>
                    </div>

                    {/* Purchase */}
                    <div className='tix-reveal lg:sticky lg:top-10 lg:self-start'>
                        <div className='flex flex-col gap-7 rounded-3xl border border-border bg-card p-6 sm:p-8 lg:p-9'>
                            <div className='flex items-end justify-between gap-4'>
                                <div className='flex flex-col gap-1.5'>
                                    <span className='type-meta text-foreground/55'>{tc.common.price}</span>
                                    <span className='type-display text-[clamp(2.5rem,8vw,3.5rem)] text-foreground'>
                                        {price(screening.price_minor)}
                                    </span>
                                </div>
                                {!free && <span className='type-meta pb-2 text-foreground/50'>{tc.common.perTicket}</span>}
                            </div>

                            <SeatMeter
                                seatsLeft={screening.seats_left}
                                capacity={screening.capacity}
                                availability={screening.availability}
                                className='-mt-2'
                            />

                            {onSale ? (
                                <>
                                    <QuantityPicker
                                        value={Math.min(quantity, max)}
                                        max={max}
                                        perOrder={screening.max_per_order}
                                        onChange={value => { setQuantity(value); setError(null) }}
                                        disabled={status === 'reserving'}
                                    />

                                    <div className='flex items-baseline justify-between border-t border-border pt-5'>
                                        <span className='type-meta text-foreground'>{tc.detail.total}</span>
                                        <span className='type-display text-4xl text-foreground tabular-nums'>
                                            {price(screening.price_minor * Math.min(quantity, max))}
                                        </span>
                                    </div>

                                    {free && (
                                        <div className='flex flex-col gap-5'>
                                            <TextField
                                                id='email'
                                                type='email'
                                                label={tc.detail.email}
                                                value={email}
                                                required
                                                onChange={value => { setEmail(value); setError(null) }}
                                            />
                                            <TextField id='name' label={tc.detail.name} value={name} onChange={setName} />
                                        </div>
                                    )}

                                    {error && <Notice tone='error'>{errorMessage(error)}</Notice>}

                                    <div className='flex flex-col gap-3'>
                                        <button
                                            type='button'
                                            onClick={buy}
                                            disabled={status === 'reserving'}
                                            aria-busy={status === 'reserving'}
                                            data-cursor-hover
                                            className='flex min-h-14 w-full cursor-pointer items-center justify-center gap-2.5 rounded-full bg-primary px-7 py-5 text-primary-foreground transition-colors duration-300 hover:bg-primary-bright disabled:cursor-wait focus-visible:ring-2 focus-visible:ring-primary-bright focus-visible:ring-offset-2 focus-visible:ring-offset-card focus-visible:outline-none'
                                        >
                                            {status === 'reserving' ? (
                                                <>
                                                    <Loader2 aria-hidden='true' className='size-4 animate-spin' />
                                                    <span className='type-meta'>{free ? tc.detail.issuing : tc.detail.reserving}</span>
                                                </>
                                            ) : (
                                                <>
                                                    {free
                                                        ? <Ticket aria-hidden='true' className='size-4' />
                                                        : <Lock aria-hidden='true' className='size-4' />}
                                                    <span className='type-meta'>{free ? tc.detail.getFree : tc.detail.pay}</span>
                                                </>
                                            )}
                                        </button>

                                        {free ? (
                                            <span className='text-center text-sm leading-relaxed text-foreground/60'>{tc.detail.freeNote}</span>
                                        ) : (
                                            <>
                                                <span className='type-meta text-center text-foreground/50'>{tc.detail.secure}</span>
                                                <span className='text-center text-xs leading-relaxed text-foreground/50'>{tc.detail.hold}</span>
                                            </>
                                        )}
                                    </div>
                                </>
                            ) : (
                                <div className='flex flex-col gap-4'>
                                    <p className='text-base leading-relaxed text-foreground/70'>
                                        {screening.availability === 'cancelled'
                                            ? tc.detail.screeningCancelled
                                            : screening.availability === 'sold_out'
                                                ? tc.detail.errors.sold_out
                                                : screening.availability === 'not_open'
                                                    ? tc.detail.errors.not_open
                                                    : tc.detail.errors.sales_closed}
                                    </p>

                                    <Link
                                        href='/bileta'
                                        data-cursor-hover
                                        className='type-meta flex min-h-12 items-center justify-center rounded-full border border-border px-6 py-4 text-foreground transition-colors duration-300 hover:border-primary focus-visible:ring-2 focus-visible:ring-primary-bright focus-visible:outline-none'
                                    >
                                        {tc.common.backToScreenings}
                                    </Link>
                                </div>
                            )}
                        </div>
                    </div>
                </div>
            </PageShell>
        </>
    )
}

export default ScreeningPage
