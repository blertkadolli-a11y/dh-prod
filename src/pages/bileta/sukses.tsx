import type { FC, ReactNode } from 'react'
import type { OrderStatus } from '@/types/ticketing'

import { ArrowRight, Check, Loader2 } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/router'
import Head from 'next/head'
import Link from 'next/link'

import { PageShell } from '@/components/ticketing/page-shell'
import { Notice } from '@/components/ticketing/notice'
import { Seo } from '@/components/generals/seo'
import { useTicketingReveal } from '@/hooks/use-ticketing-reveal'
import { useTicketingCopy } from '@/hooks/use-ticketing-copy'
import { gsap, useGSAP } from '@/lib/gsap'

import { DURATION, EASE } from '@/constants/motion'

/**
 * /bileta/sukses?order=<access token> — Stripe's success_url.
 *
 * Says the payment was received. It does NOT create or confirm anything:
 * reaching this URL proves nothing (anyone can type it). Tickets come only
 * from the webhook. The page just polls the order's status, read-only, so it
 * can offer the "My tickets" link once the webhook has done its work.
 */

const POLL_MS = 2500
const POLL_LIMIT = 24

const SuccessPage: FC = (): ReactNode => {
    const { lang, tc } = useTicketingCopy()
    const router = useRouter()
    const scopeRef = useRef<HTMLDivElement>(null)

    const [status, setStatus] = useState<OrderStatus | 'missing' | null>(null)
    const [reference, setReference] = useState<string | null>(null)
    // Polling gave up: drop the spinner and let the "check your email" copy stand.
    const [gaveUp, setGaveUp] = useState(false)

    const token = typeof router.query.order === 'string' ? router.query.order : ''
    // Free orders arrive here straight from checkout, not from a payment.
    const free = router.query.free === '1'

    useTicketingReveal(scopeRef, [lang])

    useGSAP(() => {
        if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return

        gsap.fromTo('.success-tick', { scale: 0 }, { scale: 1, duration: DURATION.element, ease: EASE.reveal, delay: 0.2 })
    }, { scope: scopeRef })

    useEffect(() => {
        if (!router.isReady || !token) return

        let attempts = 0
        let timer: ReturnType<typeof setTimeout>
        let stopped = false

        const poll = async () => {
            attempts++

            try {
                const response = await fetch(`/api/tickets/status?order=${encodeURIComponent(token)}`)

                if (response.status === 404) {
                    setStatus('missing')

                    return
                }

                if (response.ok) {
                    const data = await response.json() as { status: OrderStatus; reference: string }
                    setStatus(data.status)
                    setReference(data.reference)

                    // Paid, or settled one way or the other: stop asking.
                    if (data.status !== 'pending' && data.status !== 'processing') return
                }
            } catch {
                // Network blip: keep polling.
            }

            if (stopped) return

            if (attempts < POLL_LIMIT) timer = setTimeout(poll, POLL_MS)
            else setGaveUp(true)
        }

        void poll()

        return () => {
            stopped = true
            clearTimeout(timer)
        }
    }, [router.isReady, token])

    return (
        <>
            <Seo title={free ? tc.success.freeSeoTitle : tc.success.seoTitle} />
            <Head>
                <meta name='robots' content='noindex' />
                <meta name='referrer' content='no-referrer' />
            </Head>

            <PageShell scopeRef={scopeRef} back={{ href: '/', label: tc.common.back }}>
                <div className='mx-auto flex max-w-2xl flex-col items-start gap-8 py-6'>
                    <span className='success-tick flex size-16 items-center justify-center rounded-full bg-primary text-primary-foreground'>
                        <Check aria-hidden='true' className='size-7' />
                    </span>

                    <h1 className='tix-reveal type-display text-[clamp(3rem,11vw,6.5rem)] text-foreground'>
                        {free ? tc.success.freeTitle : tc.success.title}
                    </h1>

                    <p className='tix-reveal max-w-[46ch] text-lg leading-relaxed text-foreground/70'>
                        {free ? tc.success.freeBody : tc.success.body}
                    </p>

                    {reference && (
                        <div className='tix-reveal flex flex-col gap-1.5 rounded-2xl border border-border px-6 py-4'>
                            <span className='type-meta text-foreground/50'>{tc.common.reference}</span>
                            <span className='type-title text-xl text-primary-bright'>{reference}</span>
                        </div>
                    )}

                    <div aria-live='polite' className='tix-reveal flex w-full flex-col gap-4'>
                        {status === 'paid' && (
                            <Link
                                href={`/bileta/porosia/${token}`}
                                data-cursor-hover
                                className='group flex min-h-14 w-full items-center justify-center gap-3 rounded-full bg-primary px-7 py-5 text-primary-foreground transition-colors duration-300 hover:bg-primary-bright focus-visible:ring-2 focus-visible:ring-primary-bright focus-visible:ring-offset-2 focus-visible:ring-offset-background focus-visible:outline-none sm:w-fit'
                            >
                                <span className='type-meta'>{tc.success.view}</span>
                                <ArrowRight aria-hidden='true' className='size-4 transition-transform duration-300 group-hover:translate-x-1' />
                            </Link>
                        )}

                        {(status === null || status === 'pending') && token && !gaveUp && (
                            <span className='type-meta flex items-center gap-2.5 text-foreground/50'>
                                <Loader2 aria-hidden='true' className='size-4 animate-spin' />
                                {tc.common.loading}
                            </span>
                        )}

                        {status === 'processing' && <Notice>{tc.success.processing}</Notice>}
                        {status === 'missing' && <Notice>{tc.success.missing}</Notice>}
                    </div>
                </div>
            </PageShell>
        </>
    )
}

export default SuccessPage
