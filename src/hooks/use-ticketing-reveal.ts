import type { RefObject } from 'react'

import { gsap, useGSAP } from '@/lib/gsap'

import { DURATION, EASE, STAGGER } from '@/constants/motion'

/**
 * Entrance choreography shared by every ticketing page.
 *
 *  `.tix-reveal`  page furniture — headline, intro, panels — rises in with
 *                 the reveal ease (power4.out).
 *  `.tix-stagger` repeated items — screening cards, tickets — cascade with
 *                 the stagger ease (expo.out), slightly after the furniture.
 *
 * Transform and opacity only. Skipped entirely under reduced motion, so the
 * content is simply there.
 */
export const useTicketingReveal = (scope: RefObject<HTMLElement | null>, dependencies: unknown[] = []) => {
    useGSAP(() => {
        if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return

        const reveal = gsap.utils.toArray<HTMLElement>('.tix-reveal')
        const stagger = gsap.utils.toArray<HTMLElement>('.tix-stagger')

        if (reveal.length > 0) {
            gsap.fromTo(reveal,
                { y: 32, autoAlpha: 0 },
                { y: 0, autoAlpha: 1, duration: DURATION.text, ease: EASE.reveal, stagger: STAGGER.items }
            )
        }

        if (stagger.length > 0) {
            gsap.fromTo(stagger,
                { y: 40, autoAlpha: 0 },
                { y: 0, autoAlpha: 1, duration: DURATION.image, ease: EASE.stagger, stagger: STAGGER.images, delay: 0.15 }
            )
        }
    }, { scope, dependencies })
}
