import type { FC, ReactNode } from 'react'
import type { Availability } from '@/types/ticketing'

import { useTicketingCopy } from '@/hooks/use-ticketing-copy'
import { cn } from '@/lib/utils'

import { fill } from '@/constants/ticketing-copy'

interface SeatMeterProps {
    seatsLeft: number
    capacity: number
    availability: Availability
    className?: string
}

/**
 * "45 of 50 seats left" with a bar showing the share still free.
 *
 * While a screening is on sale (or sold out) it shows what is left; once sales
 * are closed, not yet open or cancelled, "left" would mislead, so it shows the
 * capacity only. The bar is drawn with scaleX (transform only, per the site's
 * motion rules) and turns crimson when few seats remain. The numbers are the
 * text; the bar is decoration and hidden from screen readers.
 */
export const SeatMeter: FC<SeatMeterProps> = ({ seatsLeft, capacity, availability, className }): ReactNode => {
    const { tc } = useTicketingCopy()

    const selling = availability === 'available' || availability === 'few_left' || availability === 'sold_out'
    const urgent = availability === 'few_left' || availability === 'sold_out'
    const share = capacity > 0 ? Math.min(1, Math.max(0, seatsLeft / capacity)) : 0

    if (!selling) {
        return (
            <span className={cn('type-meta text-foreground/50', className)}>
                {fill(tc.list.capacity, { total: capacity })}
            </span>
        )
    }

    return (
        <div className={cn('flex w-full flex-col gap-2', className)}>
            <span className={cn('type-meta', urgent ? 'text-primary-bright' : 'text-foreground/65')}>
                {fill(tc.list.seatsOf, { n: seatsLeft, total: capacity })}
            </span>

            <span aria-hidden='true' className='block h-1.5 w-full overflow-hidden rounded-full bg-foreground/10'>
                <span
                    className={cn('block h-full w-full origin-left rounded-full', urgent ? 'bg-primary-bright' : 'bg-foreground/60')}
                    style={{ transform: `scaleX(${share})` }}
                />
            </span>
        </div>
    )
}
