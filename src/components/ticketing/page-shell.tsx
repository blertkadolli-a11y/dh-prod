import type { FC, ReactNode, RefObject } from 'react'

import { ArrowLeft } from 'lucide-react'
import Link from 'next/link'

import { FilmGrain } from '@/components/generals/film-grain'
import { LangToggle } from '@/components/film/lang-toggle'
import { cn } from '@/lib/utils'

interface PageShellProps {
    back?: { href: string; label: string }
    children: ReactNode
    /** Scope for the page's GSAP reveal. */
    scopeRef?: RefObject<HTMLDivElement | null>
    className?: string
    /**
     * The full-screen grain + vignette. Off on pages that show QR codes: the
     * vignette darkens the screen edges by up to 55%, which greys the code's
     * quiet zone and slows the door scanner.
     */
    grain?: boolean
}

/**
 * Frame for the public ticket pages, in the same idiom as `/partneritet`:
 * grain, a pill back-link top left, the language toggle top right, content
 * on the charcoal base. No navbar — these are task pages, not the reel.
 */
export const PageShell: FC<PageShellProps> = ({ back, children, scopeRef, className, grain = true }): ReactNode => (
    <>
        {grain && <FilmGrain />}

        <div ref={scopeRef} className={cn('relative min-h-svh bg-background px-4 py-8 sm:px-6 lg:px-12 lg:py-14', grain && 'bg-grain', className)}>
            <header className='tix-reveal flex items-center justify-between gap-4'>
                {back ? (
                    <Link
                        href={back.href}
                        data-cursor-hover
                        className='type-meta inline-flex min-h-11 items-center gap-2.5 rounded-full border border-border px-5 py-3.5 text-foreground/60 transition-[color,border-color,transform] duration-300 ease-out hover:-translate-x-1 hover:border-primary hover:text-foreground focus-visible:ring-2 focus-visible:ring-primary-bright focus-visible:outline-none'
                    >
                        <ArrowLeft className='size-4' />
                        {back.label}
                    </Link>
                ) : <span />}

                <LangToggle />
            </header>

            <main className='relative mt-10 lg:mt-14'>{children}</main>
        </div>
    </>
)
