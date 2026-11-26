import type { FC, ReactNode } from 'react'

import { Play } from 'lucide-react'
import { useRef, useState } from 'react'

import { gsap, useGSAP } from '@/lib/gsap'
import { Action } from '@/components/ui/action'
import { SectionHeader } from '@/components/generals/section-header'
import { TrailerModal } from '@/components/film/trailer-modal'
import { sectionIndex } from '@/constants/sections'
import { useParallax } from '@/hooks/use-parallax'
import { useLanguage } from '@/context/language'
import { upcoming } from '@/constants/films'

import { DURATION, EASE, STAGGER, TRIGGER_START } from '@/constants/motion'

export const Upcoming: FC = (): ReactNode => {
    const { lang, t } = useLanguage()
    const sectionRef = useRef<HTMLElement>(null)
    const titleRef = useRef<HTMLHeadingElement>(null)
    const [playing, setPlaying] = useState(false)

    useParallax(titleRef, { from: 8, to: -8 })

    useGSAP(() => {
        if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return

        gsap.fromTo('.upcoming-item',
            { y: 32, opacity: 0 },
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
                id='se-shpejti'
                className='bg-grain relative border-t border-border bg-background px-6 py-[clamp(4rem,12vh,9rem)] lg:px-12'
            >
                <SectionHeader index={sectionIndex('upcoming')} eyebrow={t.upcoming.eyebrow} className='upcoming-item' />

                <div className='mt-10 grid gap-12 lg:grid-cols-[1.35fr_1fr] lg:items-center lg:gap-20'>
                    <div className='flex flex-col gap-6'>
                        <span className='upcoming-item type-meta w-fit border border-primary px-3 py-1.5 text-primary-bright'>
                            {t.upcoming.tag}
                        </span>

                        <h2 ref={titleRef} className='upcoming-item type-display text-[clamp(3.5rem,13vw,11rem)] text-foreground'>
                            {upcoming.title}
                        </h2>

                        <p className='upcoming-item type-meta text-primary-bright'>
                            {t.upcoming.tagline}
                        </p>

                        <p className='upcoming-item max-w-[42ch] text-base leading-relaxed text-foreground/65'>
                            {t.upcoming.body}
                        </p>

                        <div className='upcoming-item'>
                            {upcoming.videoId && (
                                <Action
                                    as='button'
                                    variant='primary'
                                    icon={<Play className='size-3.5 fill-current' />}
                                    onClick={() => setPlaying(true)}
                                >
                                    {t.upcoming.cta}
                                </Action>
                            )}
                        </div>
                    </div>

                    {/* Official poster. Rendered at the artwork's own 4035:5949 rather
                        than a rounded 2:3 — the credit block runs to the very bottom
                        edge, so even a few per cent of crop would clip the names.
                        Intrinsic width/height keep the space reserved while it loads. */}
                    <figure className='upcoming-item m-0 flex flex-col items-start gap-3 lg:items-end'>
                        <div className='group relative w-full max-w-sm overflow-hidden rounded-2xl border border-border bg-card lg:max-w-none'>
                            <img
                                src={upcoming.poster}
                                alt={`${upcoming.title} — ${t.upcoming.poster}`}
                                loading='lazy'
                                width={4035}
                                height={5949}
                                decoding='async'
                                className='h-auto w-full transition-transform duration-[900ms] ease-out group-hover:scale-[1.03] motion-reduce:transition-none'
                            />

                            {/* Ties the poster to the page's own grade rather than
                                leaving it sitting on the background as a flat rectangle. */}
                            <div
                                aria-hidden='true'
                                className='pointer-events-none absolute inset-0 bg-gradient-to-t from-background/45 via-transparent to-transparent'
                            />
                        </div>

                        <figcaption className='type-meta text-foreground/40'>
                            {t.upcoming.poster}
                        </figcaption>
                    </figure>
                </div>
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
