import type { FC, FormEvent, ReactNode } from 'react'
import type { NotifyResponse } from '@/pages/api/notify'

import { BellRing, Check, Loader2 } from 'lucide-react'
import { useRef, useState } from 'react'

import { gsap, useGSAP } from '@/lib/gsap'
import { SectionHeader } from '@/components/generals/section-header'
import { sectionIndex } from '@/constants/sections'
import { useLanguage } from '@/context/language'
import { TextField } from '@/components/ui/field'
import { Action } from '@/components/ui/action'
import { upcoming } from '@/constants/films'

import { DURATION, EASE, STAGGER, TRIGGER_START } from '@/constants/motion'

/**
 * Ego 2 waiting list.
 *
 * This section used to be a cinema schedule with a live checkout. There is no
 * cinema run: the film will be sold and watched on this site instead, so the
 * only honest thing to show before it exists is that tickets are coming and a
 * way to be told when. `src/constants/screenings.ts`, `checkout-modal.tsx` and
 * `api/checkout.ts` are left in place for that sale — nothing references them
 * now, but they are the flow this section grows back into.
 */

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

type Status = 'idle' | 'sending' | 'sent' | 'error'

export const Tickets: FC = (): ReactNode => {
    const { lang, t } = useLanguage()
    const sectionRef = useRef<HTMLElement>(null)
    const successRef = useRef<HTMLDivElement>(null)

    const [email, setEmail] = useState('')
    const [sent, setSent] = useState('')
    const [error, setError] = useState<string | undefined>(undefined)
    const [status, setStatus] = useState<Status>('idle')

    useGSAP(() => {
        if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return

        gsap.fromTo('.tickets-item',
            { y: 28, opacity: 0 },
            {
                y: 0,
                opacity: 1,
                duration: DURATION.element,
                ease: EASE.element,
                stagger: STAGGER.items,
                scrollTrigger: { trigger: sectionRef.current, start: TRIGGER_START.standard }
            }
        )
    }, { scope: sectionRef, dependencies: [lang] })

    // Confirmation lands with its own beat rather than simply appearing.
    useGSAP(() => {
        if (status !== 'sent') return
        if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return

        gsap.fromTo('.success-tick',
            { scale: 0.6, opacity: 0 },
            { scale: 1, opacity: 1, duration: DURATION.element, ease: EASE.element }
        )
    }, { scope: successRef, dependencies: [status] })

    const submit = async (event: FormEvent) => {
        event.preventDefault()

        const value = email.trim()

        if (!EMAIL_PATTERN.test(value)) {
            setError(t.tickets.invalid)

            return
        }

        setError(undefined)
        setStatus('sending')

        try {
            const response = await fetch('/api/notify', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ email: value, lang })
            })

            const data: NotifyResponse = await response.json()

            if (!response.ok) {
                if (data.field === 'invalid') {
                    setError(t.tickets.invalid)
                    setStatus('idle')

                    return
                }

                setStatus('error')

                return
            }

            // Held separately from `email` so the confirmation still names the
            // address after the input is cleared for a second sign-up.
            setSent(value)
            setEmail('')
            setStatus('sent')
        } catch {
            setStatus('error')
        }
    }

    return (
        <section
            ref={sectionRef}
            id='bileta'
            className='relative border-t border-border bg-background px-6 py-[clamp(4rem,12vh,9rem)] lg:px-12'
        >
            <SectionHeader index={sectionIndex('tickets')} eyebrow={t.tickets.eyebrow} className='tickets-item' />

            <div className='mt-10 flex flex-col gap-6 lg:flex-row lg:items-end lg:justify-between lg:gap-16'>
                <div className='flex flex-col gap-5'>
                    <span className='tickets-item type-meta flex w-fit items-center gap-2.5 rounded-full border border-primary/40 px-4 py-2 text-primary-bright'>
                        <span aria-hidden='true' className='size-1.5 rounded-full bg-primary-bright' />
                        {t.tickets.tag}
                    </span>

                    <h2 className='tickets-item type-display text-[clamp(2.25rem,6vw,4.5rem)] text-foreground'>
                        {t.tickets.title}
                    </h2>

                    <p className='tickets-item max-w-[52ch] text-base leading-relaxed text-foreground/60'>
                        {t.tickets.body}
                    </p>
                </div>

                <div className='tickets-item flex shrink-0 flex-col gap-2 lg:items-end lg:text-right'>
                    <span className='type-display text-[clamp(1.75rem,4vw,2.75rem)] text-foreground'>
                        {upcoming.title}
                    </span>
                    <span className='type-meta flex items-center gap-2.5 text-foreground/45'>
                        <BellRing className='size-4' />
                        {t.tickets.status}
                    </span>
                </div>
            </div>

            <div className='tickets-item mt-12 max-w-2xl'>
                {status === 'sent' ? (
                    <div
                        ref={successRef}
                        className='flex flex-col items-start gap-5 rounded-3xl border border-border bg-card p-7 lg:p-9'
                    >
                        <span className='success-tick flex size-14 items-center justify-center rounded-full bg-primary text-primary-foreground'>
                            <Check className='size-6' />
                        </span>

                        <h3 className='type-display text-[clamp(1.5rem,3vw,2rem)] text-foreground'>
                            {t.tickets.sentTitle}
                        </h3>

                        <p className='max-w-[42ch] text-base leading-relaxed text-foreground/60'>
                            {t.tickets.sentBody.replace('{email}', sent)}
                        </p>

                        <Action as='button' variant='outline' onClick={() => setStatus('idle')}>
                            {t.tickets.another}
                        </Action>
                    </div>
                ) : (
                    <form
                        onSubmit={submit}
                        noValidate
                        className='flex flex-col gap-5 rounded-3xl border border-border bg-card p-7 lg:p-9'
                    >
                        <TextField
                            id='notify-email'
                            type='email'
                            label={t.tickets.emailLabel}
                            placeholder={t.tickets.emailPlaceholder}
                            value={email}
                            error={error}
                            required
                            onChange={value => {
                                setEmail(value)
                                if (error) setError(undefined)
                            }}
                        />

                        {status === 'error' && (
                            <p role='alert' className='type-meta text-primary-bright'>{t.tickets.failed}</p>
                        )}

                        <button
                            type='submit'
                            disabled={status === 'sending'}
                            data-cursor-hover
                            className='flex w-full cursor-pointer items-center justify-center gap-2.5 rounded-full bg-primary px-7 py-5 text-primary-foreground transition-colors duration-300 hover:bg-primary-bright disabled:cursor-wait focus-visible:ring-2 focus-visible:ring-primary-bright focus-visible:ring-offset-2 focus-visible:ring-offset-card focus-visible:outline-none'
                        >
                            {status === 'sending' ? (
                                <>
                                    <Loader2 className='size-4 animate-spin' />
                                    <span className='type-meta'>{t.tickets.sending}</span>
                                </>
                            ) : (
                                <>
                                    <BellRing className='size-3.5' />
                                    <span className='type-meta'>{t.tickets.notify}</span>
                                </>
                            )}
                        </button>

                        <p className='type-meta text-foreground/35'>{t.tickets.privacy}</p>
                    </form>
                )}
            </div>
        </section>
    )
}
