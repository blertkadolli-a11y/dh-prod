import type { FC, ReactNode } from 'react'
import type { GetServerSideProps } from 'next'
import type { ForbiddenProps, StaffPageProps } from '@/lib/ticketing/auth'
import type { ScreeningRow, ScreeningStats } from '@/types/ticketing'

import { ArrowRight, Plus } from 'lucide-react'
import { useState } from 'react'
import Link from 'next/link'

import { AdminShell } from '@/components/ticketing/admin-shell'
import { Forbidden } from '@/components/ticketing/forbidden'
import { Notice } from '@/components/ticketing/notice'
import { useTicketingCopy } from '@/hooks/use-ticketing-copy'
import { requireStaffPage } from '@/lib/ticketing/auth'
import { supabaseAdmin } from '@/lib/ticketing/supabase'
import { formatDateTimeShort, formatMoney } from '@/lib/ticketing/format'
import { cn } from '@/lib/utils'

import { countryByCode } from '@/constants/ticketing'

interface Row {
    screening: ScreeningRow
    stats: ScreeningStats | null
}

interface AdminScreeningsProps {
    rows: Row[]
    now: string
}

type Props = (AdminScreeningsProps & StaffPageProps) | ForbiddenProps

export const getServerSideProps: GetServerSideProps<Props> = context =>
    requireStaffPage<AdminScreeningsProps>(context, ['admin'], async () => {
        const db = supabaseAdmin()

        const [{ data: screenings, error }, { data: stats, error: statsError }] = await Promise.all([
            db.from('screenings').select('*').order('starts_at'),
            db.rpc('screening_stats')
        ])

        if (error || statsError) throw new Error(error?.message ?? statsError?.message)

        const byId = new Map(((stats ?? []) as ScreeningStats[]).map(row => [row.screening_id, row]))

        return {
            props: {
                rows: ((screenings ?? []) as ScreeningRow[]).map(screening => ({
                    screening,
                    stats: byId.get(screening.id) ?? null
                })),
                // Server time, so "past" is decided the same way on every device.
                now: new Date().toISOString()
            }
        }
    })

const statusTone: Record<string, string> = {
    published: 'border-foreground/30 text-foreground',
    draft: 'border-border text-foreground/55',
    cancelled: 'border-primary/50 text-primary-bright'
}

const AdminScreenings: FC<AdminScreeningsProps & StaffPageProps> = ({ rows, now, staff }): ReactNode => {
    const { lang, tc } = useTicketingCopy()
    const [showPast, setShowPast] = useState(false)

    const visible = rows.filter(row => showPast || Date.parse(row.screening.starts_at) >= Date.parse(now))
    const columns = tc.admin.screenings.columns

    return (
        <AdminShell
            title={tc.admin.screenings.title}
            staff={staff}
            actions={(
                <Link
                    href='/admin/tickets/new'
                    className='flex min-h-12 items-center justify-center gap-2 rounded-full bg-primary px-6 py-4 text-primary-foreground transition-colors duration-300 hover:bg-primary-bright focus-visible:ring-2 focus-visible:ring-primary-bright focus-visible:ring-offset-2 focus-visible:ring-offset-background focus-visible:outline-none'
                >
                    <Plus aria-hidden='true' className='size-4' />
                    <span className='type-meta'>{tc.admin.screenings.create}</span>
                </Link>
            )}
        >
            <Notice>{tc.admin.refundNote}</Notice>

            <label className='type-meta flex min-h-11 w-fit cursor-pointer items-center gap-3 text-foreground/65'>
                <input
                    type='checkbox'
                    checked={showPast}
                    onChange={event => setShowPast(event.target.checked)}
                    className='size-5 accent-[var(--primary)]'
                />
                {tc.admin.screenings.showPast}
            </label>

            {visible.length === 0 ? (
                <p className='type-meta py-8 text-foreground/55'>{tc.admin.screenings.empty}</p>
            ) : (
                <ul className='flex flex-col gap-3'>
                    {visible.map(({ screening, stats }) => {
                        const past = Date.parse(screening.starts_at) < Date.parse(now)
                        const sold = stats?.sold ?? 0

                        return (
                            <li key={screening.id}>
                                <Link
                                    href={`/admin/tickets/${screening.id}`}
                                    className={cn(
                                        'group grid gap-4 rounded-2xl border border-border bg-card p-5 transition-colors duration-300 hover:border-primary/60 focus-visible:ring-2 focus-visible:ring-primary-bright focus-visible:outline-none lg:grid-cols-[1.4fr_repeat(4,minmax(0,1fr))_auto] lg:items-center lg:gap-6',
                                        past && 'opacity-60'
                                    )}
                                >
                                    <div className='flex flex-col gap-1.5'>
                                        <span className='type-meta text-foreground/55'>
                                            {formatDateTimeShort(screening.starts_at, screening.timezone, lang)}
                                        </span>
                                        <span className='type-title text-2xl text-foreground'>
                                            {screening.city} · {screening.venue}
                                        </span>
                                        <span className='flex flex-wrap items-center gap-2'>
                                            <span className='type-meta text-foreground/45'>
                                                {countryByCode(screening.country)?.name[lang]}
                                            </span>
                                            <span className={cn('type-meta rounded-full border px-2.5 py-1', statusTone[screening.status])}>
                                                {tc.admin.status[screening.status]}
                                            </span>
                                        </span>
                                    </div>

                                    <dl className='contents'>
                                        {[
                                            { label: columns.sold, value: `${sold} / ${screening.capacity}` },
                                            { label: columns.remaining, value: stats?.remaining ?? screening.capacity },
                                            { label: columns.revenue, value: formatMoney(stats?.revenue_minor ?? 0, screening.currency, lang) },
                                            { label: columns.checkedIn, value: `${stats?.checked_in ?? 0} / ${sold}` }
                                        ].map(item => (
                                            <div key={item.label} className='flex items-baseline justify-between gap-3 border-t border-border pt-3 lg:flex-col lg:items-start lg:border-0 lg:pt-0'>
                                                <dt className='type-meta text-foreground/50'>{item.label}</dt>
                                                <dd className='text-lg font-semibold text-foreground tabular-nums'>{item.value}</dd>
                                            </div>
                                        ))}
                                    </dl>

                                    <ArrowRight aria-hidden='true' className='hidden size-5 text-foreground/40 transition-transform duration-300 group-hover:translate-x-1 group-hover:text-foreground lg:block' />
                                </Link>
                            </li>
                        )
                    })}
                </ul>
            )}
        </AdminShell>
    )
}

const AdminScreeningsPage: FC<Props> = (props): ReactNode =>
    'forbidden' in props ? <Forbidden email={props.email} /> : <AdminScreenings {...props} />

export default AdminScreeningsPage
