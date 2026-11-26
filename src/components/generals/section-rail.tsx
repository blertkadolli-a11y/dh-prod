import type { FC, ReactNode } from 'react'

import { useEffect, useState } from 'react'

import { useLanguage } from '@/context/language'
import { navLinks } from '@/constants/navigation'
import { cn } from '@/lib/utils'

/**
 * Fixed reel rail. Shows where you are in the page and lets you jump.
 *
 * Uses IntersectionObserver rather than ScrollTrigger: this only needs to know
 * which section owns the middle of the viewport, and an observer does that
 * without adding another trigger to the scroll pipeline that the pinned
 * filmography already drives.
 */
export const SectionRail: FC = (): ReactNode => {
    const { t } = useLanguage()

    // `null` means no section owns the middle of the screen — see below.
    const [active, setActive] = useState<string | null>(null)

    useEffect(() => {
        const sections = navLinks
            .map(link => document.querySelector(link.href))
            .filter((el): el is Element => Boolean(el))

        if (sections.length === 0) return

        // Ratios are kept across callbacks because an observer only reports the
        // entries that changed, not every section's current state.
        const ratios = new Map<string, number>()

        const observer = new IntersectionObserver(
            entries => {
                entries.forEach(entry => {
                    const id = `#${entry.target.id}`

                    if (entry.isIntersecting) ratios.set(id, entry.intersectionRatio)
                    else ratios.delete(id)
                })

                const best = [...ratios.entries()].sort((a, b) => b[1] - a[1])[0]

                setActive(best ? best[0] : null)
            },
            // A band across the middle of the viewport, so the active item
            // changes when a section actually takes over the screen.
            { rootMargin: '-45% 0px -45% 0px', threshold: 0 }
        )

        sections.forEach(section => observer.observe(section))

        return () => observer.disconnect()
    }, [])

    return (
        // The hero is not one of the observed sections, so nothing owns the band
        // while it fills the screen and the rail hides instead of pointing at
        // Filmografia. It used to default to the first link and sit lit up over
        // the hero — which, once the Ego 2 banner was widened to the right
        // gutter, printed "Filmografia 01" straight across the artwork.
        <nav
            aria-label='Section navigation'
            aria-hidden={active ? undefined : 'true'}
            className={cn(
                'pointer-events-none fixed top-1/2 right-6 z-[85] hidden -translate-y-1/2 flex-col items-end gap-4 xl:flex',
                'transition-opacity duration-500 ease-out',
                active ? 'opacity-100' : 'opacity-0'
            )}
        >
            {navLinks.map((link, index) => {
                const current = active === link.href

                return (
                    <a
                        key={link.key}
                        href={link.href}
                        data-cursor-hover
                        tabIndex={active ? undefined : -1}
                        className={cn(
                            'group flex items-center gap-3 focus-visible:outline-none',
                            // Faded out over the hero, so it must not stay clickable.
                            active ? 'pointer-events-auto' : 'pointer-events-none'
                        )}
                    >
                        <span
                            className={cn(
                                'type-meta text-[0.6rem] transition-all duration-500',
                                current
                                    ? 'text-primary-bright opacity-100'
                                    : 'text-foreground/35 opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100'
                            )}
                        >
                            {t.nav[link.key]}
                        </span>

                        {/* The number is hidden at rest. Shown always, it read as a
                            second numbered list competing with the hero's role
                            column; as bare rules the rail reads as a scrubber. */}
                        <span
                            className={cn(
                                'type-meta text-[0.6rem] tabular-nums transition-all duration-500',
                                current
                                    ? 'text-primary-bright opacity-100'
                                    : 'text-foreground/30 opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100'
                            )}
                        >
                            {String(index + 1).padStart(2, '0')}
                        </span>

                        {/* The rule grows when its section owns the viewport. */}
                        <span
                            aria-hidden='true'
                            className={cn(
                                'h-px origin-right transition-all duration-500 ease-out',
                                current ? 'w-8 bg-primary' : 'w-3 bg-foreground/25 group-hover:w-6'
                            )}
                        />
                    </a>
                )
            })}
        </nav>
    )
}
