import type { FC, ReactNode } from 'react'

import { ArrowDown } from 'lucide-react'
import { useEffect, useRef } from 'react'

import { gsap, useGSAP } from '@/lib/gsap'
import { SplitChars } from '@/components/generals/split-chars'
import { useLanguage } from '@/context/language'
import { brand } from '@/constants/site'

import { DURATION, EASE, STAGGER } from '@/constants/motion'
import { HERO_START } from '@/constants/intro'

/** Official Ego 2 banner — the latest film, and the hero's visual. */
const HERO_STILL = '/ego2-banner.jpg'


export const Hero: FC = (): ReactNode => {
    const { lang, t } = useLanguage()
    const sectionRef = useRef<HTMLElement>(null)
    const plateRef = useRef<HTMLDivElement>(null)
    const plateInnerRef = useRef<HTMLDivElement>(null)
    const nameRef = useRef<HTMLHeadingElement>(null)

    const roles = t.hero.roles.split(' · ')

    /**
     * Pointer parallax lives in a plain effect, not in useGSAP.
     *
     * useGSAP discards whatever its callback returns — it reverts the GSAP
     * context, which kills tweens, but a window listener is not a GSAP object
     * and would never be removed. Since that hook re-runs on `lang`, every
     * language toggle stacked another live mousemove listener.
     */
    useEffect(() => {
        const plate = plateRef.current
        if (!plate) return
        if (!window.matchMedia('(pointer: fine)').matches) return
        if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return

        // quickTo keeps this off the render path: no tween is created per move.
        const plateX = gsap.quickTo(plate, 'xPercent', { duration: 1.1, ease: 'power3' })
        const plateY = gsap.quickTo(plate, 'yPercent', { duration: 1.1, ease: 'power3' })

        const handlePointer = (event: MouseEvent) => {
            const x = (event.clientX / window.innerWidth - 0.5) * 2
            const y = (event.clientY / window.innerHeight - 0.5) * 2
            plateX(x * 2.2)
            plateY(y * 1.6)
        }

        window.addEventListener('mousemove', handlePointer)

        return () => window.removeEventListener('mousemove', handlePointer)
    }, [])

    useGSAP(() => {
        const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches

        if (reduced) {
            gsap.set('.char, .hero-meta, .hero-rule, .hero-cue', { opacity: 1, y: 0, yPercent: 0, scaleX: 1 })
            gsap.set([plateRef.current, plateInnerRef.current], { opacity: 1, scale: 1 })

            return
        }

        const timeline = gsap.timeline({ delay: HERO_START })

        timeline
            // Plate pushes in from a slow zoom — the shot settling.
            .fromTo(plateRef.current,
                { scale: 1.18, opacity: 0 },
                { scale: 1, opacity: 1, duration: 1.8, ease: EASE.element },
                0
            )
            // Name resolves letter by letter.
            .fromTo('.char',
                { yPercent: 115, opacity: 0 },
                {
                    yPercent: 0,
                    opacity: 1,
                    duration: DURATION.text,
                    ease: EASE.reveal,
                    stagger: 0.028
                },
                0.15
            )
            .fromTo('.hero-rule',
                { scaleX: 0 },
                { scaleX: 1, duration: DURATION.element, ease: EASE.element },
                0.75
            )
            .fromTo('.hero-meta',
                { y: 22, opacity: 0 },
                { y: 0, opacity: 1, duration: DURATION.element, ease: EASE.element, stagger: STAGGER.items },
                0.85
            )
            .fromTo('.hero-cue',
                { opacity: 0 },
                { opacity: 1, duration: DURATION.element, ease: EASE.element },
                1.2
            )

        // Scroll cue breathes so the hero never sits completely still.
        gsap.to('.hero-cue-arrow', {
            y: 6,
            duration: 1.1,
            ease: 'sine.inOut',
            repeat: -1,
            yoyo: true,
            delay: HERO_START + 1.4
        })

        // Depth on exit: plate drifts down, name drifts up, at different rates.
        gsap.to(plateInnerRef.current, {
            yPercent: 14,
            ease: 'none',
            scrollTrigger: { trigger: sectionRef.current, start: 'top top', end: 'bottom top', scrub: true }
        })

        gsap.to(nameRef.current, {
            yPercent: -18,
            opacity: 0.35,
            ease: 'none',
            scrollTrigger: { trigger: sectionRef.current, start: 'top top', end: 'bottom top', scrub: true }
        })
    }, { scope: sectionRef, dependencies: [lang] })

    return (
        <section
            ref={sectionRef}
            id='hero'
            className='bg-grain relative flex h-svh flex-col overflow-hidden bg-background'
        >
            {/* The banner is white-background artwork on a dark page, so the type
                can never sit on top of it: measured at 1440x900, the role column
                straddled the artwork's bottom edge — half the list on white, half
                on black, unreadable in either colour.

                Two columns from lg — type left, banner right — is what keeps them
                apart now. The plate used to be sized off whatever height the type
                left over, which made the overlap impossible but traded it for a
                worse problem: on a short, wide window (measured 1440x699) only
                280px of height remained, the locked 1206:504 ratio pulled the
                width down to 671px, and 772px of the row sat empty beside it.
                Splitting the row instead means neither element is sized off the
                other's leftovers, and the dead space is gone at any height.

                Below lg this is still one stack — a full-bleed band under the
                fixed header (measured 85px tall), then the type — so the touch
                layout is unchanged. The plate stays first in the DOM for that
                order and is placed into the right-hand column from lg. */}
            <div className='grid min-h-0 flex-1 grid-rows-[minmax(0,1fr)_auto] gap-8 pb-8 pt-24 lg:grid-cols-2 lg:grid-rows-none lg:items-center lg:gap-16 lg:px-12 lg:pb-12 lg:pt-28'>
                {/* On a stacked layout the banner's row is the one that gives:
                    `minmax(0,1fr)` lets it shrink and be cropped by the section's
                    overflow on a short phone, while the type row stays `auto` and
                    is never cut. Both sit in a single row from lg. */}
                <div
                    ref={plateRef}
                    className='relative aspect-[1206/504] w-full self-start will-change-transform lg:col-start-2 lg:row-start-1 lg:self-center'
                >
                    {/* Bloom sits behind the artwork, so it reads as a halo around
                        the plate instead of tinting the white lockup red. */}
                    <div
                        aria-hidden='true'
                        className='absolute -left-1/4 top-1/4 h-[60vh] w-[60vh] rounded-full bg-primary/12 blur-[120px]'
                    />

                    <div ref={plateInnerRef} className='absolute inset-0 will-change-transform lg:overflow-hidden lg:rounded-2xl'>
                        {/* `contain`, not `cover`. The banner is a wide lockup — face
                            on the left, logo and tagline on the right — so any crop
                            loses part of it. */}
                        <img
                            src={HERO_STILL}
                            alt='Ego 2 — Dashuria ka një çmim!'
                            fetchPriority='high'
                            className='h-full w-full object-contain object-center'
                        />
                        {/* Touch only: the band runs straight into the headline, so it
                            needs the fade. From lg the plate is a bounded island and a
                            gradient to black over white artwork just reads as a smudge,
                            so the edge is left clean and rounded instead. */}
                        <div
                            aria-hidden='true'
                            className='absolute inset-x-0 bottom-0 h-1/4 bg-gradient-to-t from-background to-transparent lg:hidden'
                        />
                    </div>
                </div>

                {/* Gutter is on this column rather than the grid, so the banner
                    can still run edge to edge on touch. */}
                <div className='flex min-w-0 flex-col gap-6 px-6 lg:col-start-1 lg:row-start-1 lg:px-0'>
                    <h1
                        ref={nameRef}
                        className='type-display flex flex-col text-[clamp(3rem,min(7.5vw,10svh),7rem)] text-foreground will-change-transform'
                    >
                        <SplitChars text='Drilon' />
                        <SplitChars text='Hoxha' />
                    </h1>

                    <div className='hero-rule h-px w-full origin-left bg-primary' />

                    <p className='hero-meta max-w-[46ch] text-base leading-relaxed text-foreground/75'>
                        {t.hero.intro}
                    </p>

                    {/* Numbered roles — the production-sheet register, echoed from
                        the film cards. Left-aligned now that they sit under the
                        intro rather than in their own right-hand column. */}
                    <ul className='mt-2 flex flex-col gap-2.5'>
                        {roles.map((role, index) => (
                            <li key={role} className='hero-meta flex items-center gap-3'>
                                <span className='type-meta text-primary-bright'>
                                    {String(index + 1).padStart(2, '0')}
                                </span>
                                <span className='type-meta text-foreground'>{role}</span>
                            </li>
                        ))}

                        <li className='hero-meta mt-3 flex items-center gap-3 border-t border-border pt-4'>
                            <span className='type-meta text-foreground/55'>
                                {brand.company} — EST. {brand.companyFounded}
                            </span>
                        </li>
                    </ul>
                </div>
            </div>

            <div className='hero-cue relative flex items-center gap-3 px-6 pb-6 lg:px-12'>
                <span className='hero-cue-arrow flex size-9 items-center justify-center rounded-full border border-border text-foreground/70'>
                    <ArrowDown className='size-3.5' />
                </span>
                <span className='type-meta text-foreground/55'>{t.hero.scroll}</span>
            </div>
        </section>
    )
}
