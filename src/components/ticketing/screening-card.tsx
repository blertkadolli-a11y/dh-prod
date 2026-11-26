import type { FC, ReactNode } from 'react'
import type { PublicScreening } from '@/types/ticketing'

import { ArrowRight, MapPin } from 'lucide-react'
import Link from 'next/link'

import { AvailabilityBadge } from '@/components/ticketing/availability-badge'
import { SeatMeter } from '@/components/ticketing/seat-meter'
import { useTicketingCopy } from '@/hooks/use-ticketing-copy'
import { cn } from '@/lib/utils'

import {
    formatDateBlock,
    formatDateTimeShort,
    formatMoney,
    formatTime,
    mapLink
} from '@/lib/ticketing/format'

import { countryByCode } from '@/constants/ticketing'
import { fill } from '@/constants/ticketing-copy'

interface ScreeningCardProps {
    screening: PublicScreening
}

/**
 * One screening in the list. The whole card is the link (stretched ::after on
 * the heading link), except the map link, which sits above it so it stays
 * separately clickable — no nested anchors.
 */
export const ScreeningCard: FC<ScreeningCardProps> = ({ screening }): ReactNode => {
    const { lang, tc } = useTicketingCopy()

    const block = formatDateBlock(screening.starts_at, screening.timezone, lang)
    const time = formatTime(screening.starts_at, screening.timezone)
    const country = countryByCode(screening.country)?.name[lang] ?? screening.country
    const onSale = screening.availability === 'available' || screening.availability === 'few_left'
    const href = `/bileta/${screening.id}`

    return (
        <article
            className={cn(
                'tix-stagger group relative grid gap-6 rounded-3xl border border-border bg-card p-6 transition-[border-color,transform] duration-500 ease-out sm:grid-cols-[6.5rem_1fr_auto] sm:items-center sm:gap-8 lg:p-8',
                onSale ? 'hover:-translate-y-1 hover:border-primary/60' : 'opacity-80'
            )}
        >
            {/* Date block */}
            <div className='flex items-end gap-4 sm:flex-col sm:items-start sm:gap-2'>
                <span className='type-display text-[clamp(3.25rem,10vw,4.5rem)] text-foreground'>{block.day}</span>
                <span className='type-meta pb-1.5 text-foreground/55 sm:pb-0'>
                    {block.weekday} · {block.month} {block.year}
                </span>
            </div>

            {/* Place */}
            <div className='flex min-w-0 flex-col gap-2'>
                <span className='type-meta text-primary-bright'>{country}</span>

                <h2 className='type-title text-[clamp(1.875rem,5vw,2.75rem)] text-foreground'>
                    <Link
                        href={href}
                        data-cursor-hover
                        className='after:absolute after:inset-0 after:rounded-3xl focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-primary-bright'
                    >
                        {screening.city}
                    </Link>
                </h2>

                <p className='text-base text-foreground/75'>
                    {screening.venue} <span aria-hidden='true' className='text-foreground/30'>·</span> {time}
                </p>

                <a
                    href={mapLink(screening)}
                    target='_blank'
                    rel='noopener noreferrer'
                    data-cursor-hover
                    className='relative z-10 flex min-h-11 w-fit items-center gap-2 text-sm text-foreground/55 underline-offset-4 transition-colors duration-200 hover:text-foreground hover:underline focus-visible:ring-2 focus-visible:ring-primary-bright focus-visible:outline-none'
                >
                    <MapPin aria-hidden='true' className='size-4 shrink-0' />
                    <span className='truncate'>{screening.address}</span>
                </a>

                <SeatMeter
                    seatsLeft={screening.seats_left}
                    capacity={screening.capacity}
                    availability={screening.availability}
                    className='mt-1 max-w-sm'
                />
            </div>

            {/* Price + status */}
            {/* Wraps rather than squeezes: on a narrow phone the badge takes its
                own line and price + "buy" sit together below it. */}
            <div className='flex flex-wrap items-end justify-between gap-x-4 gap-y-4 border-t border-border pt-5 sm:flex-col sm:flex-nowrap sm:items-end sm:border-0 sm:pt-0'>
                <div className='flex flex-col gap-2 whitespace-nowrap sm:items-end'>
                    <AvailabilityBadge availability={screening.availability} />

                    {screening.availability === 'not_open' && screening.sales_open_at && (
                        <span className='type-meta text-foreground/50'>
                            {fill(tc.list.opensOn, { date: formatDateTimeShort(screening.sales_open_at, screening.timezone, lang) })}
                        </span>
                    )}
                </div>

                <div className='ml-auto flex shrink-0 flex-col items-end gap-1 whitespace-nowrap'>
                    <span className='type-display text-3xl text-foreground'>
                        {screening.price_minor === 0 ? tc.common.free : formatMoney(screening.price_minor, screening.currency, lang)}
                    </span>

                    {onSale && (
                        <span className='type-meta flex items-center gap-2 text-foreground/70 transition-colors duration-300 group-hover:text-primary-bright'>
                            {tc.list.buy}
                            <ArrowRight aria-hidden='true' className='size-4 transition-transform duration-300 ease-out group-hover:translate-x-1' />
                        </span>
                    )}
                </div>
            </div>
        </article>
    )
}
