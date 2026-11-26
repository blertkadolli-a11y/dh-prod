import type { FC, ReactNode } from 'react'
import type { GetServerSideProps } from 'next'
import type { CountryCode, PublicScreening } from '@/types/ticketing'

import { Mail } from 'lucide-react'
import { useMemo, useRef, useState } from 'react'
import { useRouter } from 'next/router'
import Link from 'next/link'

import { ScreeningCard } from '@/components/ticketing/screening-card'
import { PageShell } from '@/components/ticketing/page-shell'
import { SelectField } from '@/components/ui/field'
import { Notice } from '@/components/ticketing/notice'
import { Seo } from '@/components/generals/seo'
import { useTicketingReveal } from '@/hooks/use-ticketing-reveal'
import { useTicketingCopy } from '@/hooks/use-ticketing-copy'
import { supabasePublic } from '@/lib/ticketing/supabase'
import { cn } from '@/lib/utils'

import { COUNTRIES } from '@/constants/ticketing'
import { fill } from '@/constants/ticketing-copy'

interface TicketsPageProps {
    screenings: PublicScreening[]
    failed: boolean
}

/**
 * /bileta — upcoming Ego 2 screenings.
 *
 * Read with the ANON key through `public_screenings()`: RLS, not this page,
 * is what guarantees only published, future screenings come back. Cached at
 * the edge for 15 seconds so a launch-day rush does not hit the database on
 * every view; seat counts are re-checked atomically at checkout anyway.
 */
export const getServerSideProps: GetServerSideProps<TicketsPageProps> = async ({ res }) => {
    res.setHeader('Cache-Control', 'public, s-maxage=15, stale-while-revalidate=60')

    try {
        const { data, error } = await supabasePublic().rpc('public_screenings')
        if (error) throw new Error(error.message)

        const screenings = ((data ?? []) as PublicScreening[]).filter(item => item.availability !== 'cancelled')

        return { props: { screenings, failed: false } }
    } catch (error) {
        console.error('[ticketing] could not load screenings', error)
        res.setHeader('Cache-Control', 'no-store')

        return { props: { screenings: [], failed: true } }
    }
}

const chip =
    'type-meta flex min-h-11 cursor-pointer items-center rounded-full border px-4 py-3 transition-colors duration-300 ' +
    'focus-visible:ring-2 focus-visible:ring-primary-bright focus-visible:outline-none'

const TicketsPage: FC<TicketsPageProps> = ({ screenings, failed }): ReactNode => {
    const { lang, tc } = useTicketingCopy()
    const router = useRouter()
    const scopeRef = useRef<HTMLDivElement>(null)

    const initialCountry = typeof router.query.country === 'string' ? router.query.country : ''
    const initialCity = typeof router.query.city === 'string' ? router.query.city : ''

    const [country, setCountry] = useState<string>(initialCountry)
    const [city, setCity] = useState<string>(initialCity)

    // Only offer countries and cities that actually have screenings.
    const countries = useMemo(
        () => COUNTRIES.filter(item => screenings.some(screening => screening.country === item.code)),
        [screenings]
    )

    const cities = useMemo(() => {
        const names = screenings
            .filter(screening => !country || screening.country === country)
            .map(screening => screening.city)

        return Array.from(new Set(names)).sort((a, b) => a.localeCompare(b))
    }, [screenings, country])

    const visible = screenings.filter(screening =>
        (!country || screening.country === country) && (!city || screening.city === city))

    // Keep filters in the URL so a filtered list can be shared ("Zürich only").
    const applyFilters = (nextCountry: string, nextCity: string) => {
        setCountry(nextCountry)
        setCity(nextCity)

        const query: Record<string, string> = {}
        if (nextCountry) query.country = nextCountry
        if (nextCity) query.city = nextCity

        void router.replace({ pathname: '/bileta', query }, undefined, { shallow: true, scroll: false })
    }

    useTicketingReveal(scopeRef, [lang, country, city])

    return (
        <>
            <Seo title={tc.list.seoTitle} description={tc.list.intro} />

            <PageShell scopeRef={scopeRef} back={{ href: '/', label: tc.common.back }}>
                <div className='mx-auto flex max-w-5xl flex-col gap-10'>
                    <div className='flex flex-col gap-6'>
                        <div className='tix-reveal flex items-center gap-4'>
                            <span aria-hidden='true' className='h-px w-12 bg-primary' />
                            <span className='type-meta text-foreground/55'>{tc.list.eyebrow}</span>
                        </div>

                        <h1 className='tix-reveal type-display text-[clamp(3rem,11vw,7rem)] text-foreground'>
                            {tc.list.title}
                        </h1>

                        <p className='tix-reveal max-w-[52ch] text-base leading-relaxed text-foreground/65'>
                            {tc.list.intro}
                        </p>

                        <Link
                            href='/bileta/gjej'
                            data-cursor-hover
                            className='tix-reveal type-meta inline-flex min-h-11 w-fit items-center gap-2.5 text-foreground/60 underline decoration-primary underline-offset-8 transition-colors duration-300 hover:text-foreground focus-visible:ring-2 focus-visible:ring-primary-bright focus-visible:outline-none'
                        >
                            <Mail aria-hidden='true' className='size-4' />
                            {tc.list.lost}
                        </Link>
                    </div>

                    {failed && <Notice tone='error' className='tix-reveal'>{tc.common.genericError}</Notice>}

                    {(countries.length > 1 || cities.length > 1) && (
                        <div className='tix-reveal flex flex-col gap-5 border-y border-border py-6 lg:flex-row lg:items-end lg:justify-between'>
                            {countries.length > 1 && (
                                <div className='flex flex-col gap-3'>
                                    <span id='country-filter' className='type-meta text-foreground/55'>{tc.list.country}</span>

                                    <div role='group' aria-labelledby='country-filter' className='flex flex-wrap gap-2'>
                                        {[{ code: '', label: tc.list.allCountries }, ...countries.map(item => ({ code: item.code, label: item.name[lang] }))]
                                            .map(option => {
                                                const active = country === option.code

                                                return (
                                                    <button
                                                        key={option.code || 'all'}
                                                        type='button'
                                                        data-cursor-hover
                                                        aria-pressed={active}
                                                        onClick={() => applyFilters(option.code as CountryCode | '', '')}
                                                        className={cn(
                                                            chip,
                                                            active
                                                                ? 'border-primary bg-primary text-primary-foreground'
                                                                : 'border-border text-foreground/65 hover:border-foreground/40 hover:text-foreground'
                                                        )}
                                                    >
                                                        {option.label}
                                                    </button>
                                                )
                                            })}
                                    </div>
                                </div>
                            )}

                            {cities.length > 1 && (
                                <div className='w-full lg:w-72'>
                                    <SelectField
                                        id='city'
                                        label={tc.list.city}
                                        value={city}
                                        options={[{ value: '', label: tc.list.allCities }, ...cities.map(name => ({ value: name, label: name }))]}
                                        onChange={value => applyFilters(country, value)}
                                    />
                                </div>
                            )}
                        </div>
                    )}

                    {!failed && screenings.length === 0 && (
                        <p className='tix-reveal type-meta py-10 text-foreground/55'>{tc.list.empty}</p>
                    )}

                    {screenings.length > 0 && (
                        <section aria-label={tc.list.eyebrow} className='flex flex-col gap-4'>
                            <span className='type-meta text-foreground/45' aria-live='polite'>
                                {visible.length === 1 ? tc.list.countOne : fill(tc.list.count, { n: visible.length })}
                            </span>

                            {visible.map(screening => (
                                <ScreeningCard key={screening.id} screening={screening} />
                            ))}

                            {visible.length === 0 && (
                                <div className='flex flex-col items-start gap-4 py-8'>
                                    <p className='type-meta text-foreground/55'>{tc.list.emptyFiltered}</p>
                                    <button
                                        type='button'
                                        onClick={() => applyFilters('', '')}
                                        className={cn(chip, 'border-border text-foreground/70 hover:border-primary hover:text-foreground')}
                                    >
                                        {tc.list.clearFilters}
                                    </button>
                                </div>
                            )}
                        </section>
                    )}
                </div>
            </PageShell>
        </>
    )
}

export default TicketsPage
