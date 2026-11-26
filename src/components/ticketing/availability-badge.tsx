import type { FC, ReactNode } from 'react'
import type { Availability } from '@/types/ticketing'

import { useTicketingCopy } from '@/hooks/use-ticketing-copy'
import { cn } from '@/lib/utils'

interface AvailabilityBadgeProps {
    availability: Availability
    className?: string
}

/**
 * Status pill. Crimson only for "few left" (urgency) — sold out and closed
 * states recede to muted so the eye skips them. Colour is never the only
 * signal: every state carries its label.
 */
export const AvailabilityBadge: FC<AvailabilityBadgeProps> = ({ availability, className }): ReactNode => {
    const { tc } = useTicketingCopy()

    const tone = {
        available: 'border-foreground/25 text-foreground/80',
        few_left: 'border-primary/50 text-primary-bright',
        sold_out: 'border-border text-foreground/45',
        sales_closed: 'border-border text-foreground/45',
        not_open: 'border-foreground/20 text-foreground/60',
        cancelled: 'border-border text-foreground/45 line-through'
    }[availability]

    const dot = {
        available: 'bg-foreground/80',
        few_left: 'bg-primary-bright motion-safe:animate-pulse',
        sold_out: 'bg-foreground/30',
        sales_closed: 'bg-foreground/30',
        not_open: 'bg-foreground/50',
        cancelled: 'bg-foreground/30'
    }[availability]

    return (
        <span className={cn('type-meta inline-flex w-fit items-center gap-2 rounded-full border px-3.5 py-2', tone, className)}>
            <span aria-hidden='true' className={cn('size-1.5 shrink-0 rounded-full', dot)} />
            {tc.availability[availability]}
        </span>
    )
}
