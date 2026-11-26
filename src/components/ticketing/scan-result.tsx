import type { FC, ReactNode } from 'react'
import type { CheckInResult } from '@/types/ticketing'

import { CircleCheck, CircleX, History, MapPinOff, Undo2 } from 'lucide-react'
import { useEffect, useRef } from 'react'

import { useTicketingCopy } from '@/hooks/use-ticketing-copy'
import { gsap, useGSAP } from '@/lib/gsap'
import { cn } from '@/lib/utils'

import { formatDateTimeShort, formatTime } from '@/lib/ticketing/format'
import { fill } from '@/constants/ticketing-copy'
import { DURATION, EASE } from '@/constants/motion'

interface ScanResultProps {
    result: CheckInResult
    /** Zone of the screening being worked, for "used at" times. */
    timezone: string
    onDismiss: () => void
}

/**
 * Full-screen verdict. Green or red fills the whole display so it reads at a
 * glance from arm's length in a dark lobby; the word, an icon and the detail
 * line say the same thing for anyone who cannot rely on colour.
 *
 * Contrast: white on #15803D is 5.0:1, white on the brand crimson 6.2:1.
 */
export const ScanResult: FC<ScanResultProps> = ({ result, timezone, onDismiss }): ReactNode => {
    const { lang, tc } = useTicketingCopy()
    const ref = useRef<HTMLButtonElement>(null)
    const valid = result.result === 'valid'

    useEffect(() => {
        ref.current?.focus()
    }, [])

    useGSAP(() => {
        if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return

        gsap.fromTo('.scan-verdict', { scale: 0.92, autoAlpha: 0 }, { scale: 1, autoAlpha: 1, duration: DURATION.exit, ease: EASE.reveal })
    }, { scope: ref })

    const Icon = {
        valid: CircleCheck,
        already_used: History,
        wrong_screening: MapPinOff,
        refunded: Undo2,
        invalid: CircleX
    }[result.result]

    let detail: ReactNode = null

    switch (result.result) {
        case 'valid':
            detail = (
                <>
                    <span className='type-title text-[clamp(1.75rem,7vw,3rem)]'>
                        {fill(tc.scan.ticketOf, { i: result.seq, n: result.quantity })}
                    </span>
                    {result.name && <span className='text-2xl font-semibold'>{result.name}</span>}
                    {result.email && <span className='text-lg opacity-90 break-all'>{result.email}</span>}
                    {result.quantity > 1 && (
                        <span className='type-meta opacity-90'>
                            {fill(tc.scan.orderProgress, { c: result.checked_in, n: result.quantity })}
                        </span>
                    )}
                </>
            )
            break
        case 'already_used':
            detail = (
                <>
                    <span className='type-title text-[clamp(1.5rem,6vw,2.5rem)]'>
                        {fill(tc.scan.usedAt, { time: formatTime(result.used_at, timezone) })}
                    </span>
                    {/* Whose ticket it is, so staff can tell a shared copy from the real holder. */}
                    {result.name && <span className='text-2xl font-semibold'>{fill(tc.scan.belongsTo, { name: result.name })}</span>}
                    <span className='type-meta opacity-90'>
                        {result.reference} · {fill(tc.scan.ticketOf, { i: result.seq, n: result.quantity })}
                    </span>
                </>
            )
            break
        case 'wrong_screening':
            detail = (
                <span className='text-xl leading-snug'>
                    {fill(tc.scan.wrongDetail, {
                        venue: result.venue,
                        city: result.city,
                        date: formatDateTimeShort(result.starts_at, result.timezone, lang)
                    })}
                </span>
            )
            break
        case 'refunded':
            detail = <span className='text-xl leading-snug'>{tc.scan.refundedDetail} ({result.reference})</span>
            break
        default:
            detail = <span className='text-xl leading-snug'>{tc.scan.invalidDetail}</span>
    }

    return (
        <button
            ref={ref}
            type='button'
            onClick={onDismiss}
            aria-live='assertive'
            className={cn(
                'fixed inset-0 z-[200] flex cursor-pointer flex-col items-center justify-center gap-6 px-6 text-center text-white focus-visible:outline-none',
                valid ? 'bg-[#15803D]' : 'bg-primary'
            )}
        >
            <span className='scan-verdict flex flex-col items-center gap-6'>
                <Icon aria-hidden='true' className='size-28 sm:size-36' strokeWidth={1.75} />

                <span className='type-display text-[clamp(3.5rem,17vw,9rem)]'>
                    {tc.scan.results[result.result]}
                </span>

                <span className='flex max-w-xl flex-col items-center gap-3'>{detail}</span>
            </span>

            <span className='type-meta absolute bottom-10 opacity-80'>{tc.scan.continue}</span>
        </button>
    )
}
