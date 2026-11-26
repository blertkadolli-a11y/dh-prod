import type { FC, ReactNode } from 'react'

import { Play, Ticket } from 'lucide-react'
import { useRef, useState } from 'react'

import { gsap, useGSAP } from '@/lib/gsap'
import { SectionHeader } from '@/components/generals/section-header'
import { TrailerModal } from '@/components/film/trailer-modal'
import { Action } from '@/components/ui/action'
import { sectionIndex } from '@/constants/sections'
import { useLanguage } from '@/context/language'
import { upcoming } from '@/constants/films'

import { DURATION, EASE, STAGGER, TRIGGER_START } from '@/constants/motion'

/**
 * Ego 2 — in cinemas.
 *
 * The entry point to ticketing: the "Bli bileta" button leads to /bileta,
 * where the screenings are listed and sold (see docs/ticketing.md). The
 * official trailer stays below it.
 */

export const Tickets: FC = (): ReactNode => {
    const { lang, t } = useLanguage()
    const sectionRef = useRef<HTMLElement>(null)
    const [playing, setPlaying] = useState(false)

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

    return (
        <>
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

                        <div className='tickets-item mt-1'>
                            <Action href='/bileta' icon={<Ticket className='size-4' />}>
                                {t.tickets.buy}
                            </Action>
                        </div>
                    </div>

                    <div className='tickets-item flex shrink-0 flex-col gap-2 lg:items-end lg:text-right'>
                        <span className='type-display text-[clamp(1.75rem,4vw,2.75rem)] text-foreground'>
                            {upcoming.title}
                        </span>
                        <span className='type-meta flex items-center gap-2.5 text-foreground/45'>
                            <Ticket className='size-4' />
                            {t.tickets.status}
                        </span>
                    </div>
                </div>

                {/* The trailer plate takes the place the sign-up card held, so the
                    section keeps its weight below the headline. The still is the
                    cached 16:9 frame the film's own card uses — no second asset. */}
                {upcoming.videoId && upcoming.still && (
                    <div className='tickets-item mt-12 max-w-2xl'>
                        <button
                            type='button'
                            data-cursor-hover
                            data-cursor-label={t.ui.watch}
                            onClick={() => setPlaying(true)}
                            aria-label={`${upcoming.title} — ${t.tickets.trailer}`}
                            className='group relative block w-full cursor-pointer overflow-hidden rounded-3xl border border-border bg-card transition-[border-color,transform] duration-500 ease-out hover:-translate-y-1.5 hover:border-primary/60 focus-visible:ring-2 focus-visible:ring-primary-bright focus-visible:ring-offset-2 focus-visible:ring-offset-background focus-visible:outline-none'
                        >
                            <span className='relative block aspect-video w-full overflow-hidden'>
                                <img
                                    src={upcoming.still}
                                    alt=''
                                    loading='lazy'
                                    decoding='async'
                                    width={1280}
                                    height={720}
                                    className='still-graded h-full w-full object-cover motion-safe:transition-transform motion-safe:duration-[900ms] motion-safe:ease-out motion-safe:group-hover:scale-[1.04]'
                                />

                                {/* Legibility scrim, and a crimson wash that lifts as
                                    the plate wakes up — same grade as the film cards. */}
                                <span
                                    aria-hidden='true'
                                    className='absolute inset-0 block bg-gradient-to-t from-black via-black/45 to-black/10'
                                />
                                <span
                                    aria-hidden='true'
                                    className='absolute inset-0 block bg-primary/[0.1] transition-opacity duration-700 ease-out group-hover:opacity-0'
                                />

                                <span
                                    aria-hidden='true'
                                    className='absolute inset-0 flex items-center justify-center'
                                >
                                    <span className='flex size-16 items-center justify-center rounded-full bg-primary text-primary-foreground transition-[transform,background-color] duration-500 ease-out group-hover:scale-110 group-hover:bg-primary-bright lg:size-20'>
                                        <Play className='size-6 fill-current lg:size-7' />
                                    </span>
                                </span>
                            </span>

                            <span className='flex flex-wrap items-center justify-between gap-4 px-6 py-5'>
                                <span className='type-meta text-foreground/55'>{t.tickets.cinema}</span>
                                <span className='type-meta text-primary-bright'>{t.tickets.trailer}</span>
                            </span>
                        </button>
                    </div>
                )}
            </section>

            {playing && upcoming.videoId && (
                <TrailerModal
                    videoId={upcoming.videoId}
                    title={upcoming.title}
                    onClose={() => setPlaying(false)}
                />
            )}
        </>
    )
}
