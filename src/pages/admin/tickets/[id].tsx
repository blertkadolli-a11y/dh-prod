import type { FC, ReactNode } from 'react'
import type { GetServerSideProps } from 'next'
import type { ForbiddenProps, StaffPageProps } from '@/lib/ticketing/auth'
import type { AdminOrder, OrderStatus, ScreeningRow, ScreeningStats } from '@/types/ticketing'
import type { ScreeningFormState } from '@/components/ticketing/screening-form'

import { Ban, Download, ExternalLink, Loader2, Mail, Search, Undo2 } from 'lucide-react'
import { useMemo, useState } from 'react'
import { useRouter } from 'next/router'
import Link from 'next/link'

import { ScreeningForm } from '@/components/ticketing/screening-form'
import { AdminShell } from '@/components/ticketing/admin-shell'
import { StatTile } from '@/components/ticketing/stat-tile'
import { Forbidden } from '@/components/ticketing/forbidden'
import { Notice } from '@/components/ticketing/notice'
import { useTicketingCopy } from '@/hooks/use-ticketing-copy'
import { requireStaffPage } from '@/lib/ticketing/auth'
import { supabaseAdmin } from '@/lib/ticketing/supabase'
import { cn } from '@/lib/utils'

import {
    formatDateTimeShort,
    formatMoney,
    minorToDecimal,
    utcToZonedLocal
} from '@/lib/ticketing/format'

import { fill } from '@/constants/ticketing-copy'

interface AdminScreeningProps {
    screening: ScreeningRow
    stats: ScreeningStats
    orders: AdminOrder[]
    /** Checked-in tickets, so an admin can undo a mistaken scan. */
    usedTickets: { order_id: string; seq: number }[]
}

type Props = (AdminScreeningProps & StaffPageProps) | ForbiddenProps

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

// Everything except access_token: the admin never needs a buyer's ticket link.
const ORDER_COLUMNS =
    'id, reference, screening_id, email, name, quantity, unit_amount_minor, amount_minor, currency, lang, status, ' +
    'stripe_session_id, stripe_payment_intent_id, expires_at, paid_at, refunded_amount_minor, flag, ' +
    'email_status, email_error, email_sent_at, created_at'

export const getServerSideProps: GetServerSideProps<Props> = context =>
    requireStaffPage<AdminScreeningProps>(context, ['admin'], async () => {
        const id = String(context.params?.id ?? '')
        if (!UUID.test(id)) return { notFound: true }

        const db = supabaseAdmin()

        const [{ data: screening }, { data: stats }, { data: orders, error }, { data: used, error: usedError }] = await Promise.all([
            db.from('screenings').select('*').eq('id', id).maybeSingle<ScreeningRow>(),
            db.rpc('screening_stats', { p_screening_id: id }),
            db.from('orders').select(ORDER_COLUMNS).eq('screening_id', id).order('created_at', { ascending: false }).limit(2000),
            db.from('tickets').select('order_id, seq').eq('screening_id', id).eq('status', 'used').order('seq').limit(5000)
        ])

        if (!screening) return { notFound: true }
        if (error) throw new Error(error.message)
        if (usedError) throw new Error(usedError.message)

        return {
            props: {
                screening,
                stats: ((stats ?? []) as ScreeningStats[])[0],
                orders: (orders ?? []) as unknown as AdminOrder[],
                usedTickets: (used ?? []) as { order_id: string; seq: number }[]
            }
        }
    })

const STATUS_FILTERS: (OrderStatus | 'all')[] = ['all', 'paid', 'pending', 'processing', 'refunded', 'expired', 'failed']

const orderTone: Record<OrderStatus, string> = {
    paid: 'border-foreground/30 text-foreground',
    pending: 'border-border text-foreground/60',
    processing: 'border-border text-foreground/70',
    refunded: 'border-primary/50 text-primary-bright',
    expired: 'border-border text-foreground/40',
    failed: 'border-border text-foreground/40'
}

const toForm = (screening: ScreeningRow): ScreeningFormState => ({
    film: screening.film,
    country: screening.country,
    city: screening.city,
    venue: screening.venue,
    address: screening.address,
    mapUrl: screening.map_url ?? '',
    startsAt: utcToZonedLocal(screening.starts_at, screening.timezone),
    capacity: String(screening.capacity),
    price: minorToDecimal(screening.price_minor),
    currency: screening.currency,
    maxPerOrder: String(screening.max_per_order),
    maxPerEmail: String(screening.max_per_email),
    salesOpen: screening.sales_open_at ? utcToZonedLocal(screening.sales_open_at, screening.timezone) : '',
    salesClose: screening.sales_close_at ? utcToZonedLocal(screening.sales_close_at, screening.timezone) : '',
    status: screening.status
})

const AdminScreening: FC<AdminScreeningProps & StaffPageProps> = ({ screening, stats, orders, usedTickets, staff }): ReactNode => {
    const { lang, tc } = useTicketingCopy()
    const router = useRouter()
    const copy = tc.admin.detail

    const [query, setQuery] = useState('')
    const [filter, setFilter] = useState<OrderStatus | 'all'>('all')
    const [resend, setResend] = useState<Record<string, 'busy' | 'ok' | 'failed'>>({})
    const [cancelling, setCancelling] = useState(false)
    const [undoing, setUndoing] = useState<string | null>(null)

    const refresh = () => router.replace(router.asPath, undefined, { scroll: false })

    const visible = useMemo(() => {
        const needle = query.trim().toLowerCase()

        return orders.filter(order =>
            (filter === 'all' || order.status === filter) &&
            (!needle || [order.reference, order.email, order.name].some(value => value?.toLowerCase().includes(needle))))
    }, [orders, filter, query])

    const resendEmail = async (orderId: string) => {
        setResend(current => ({ ...current, [orderId]: 'busy' }))

        try {
            const response = await fetch(`/api/admin/orders/${orderId}/resend`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: '{}'
            })
            setResend(current => ({ ...current, [orderId]: response.ok ? 'ok' : 'failed' }))
        } catch {
            setResend(current => ({ ...current, [orderId]: 'failed' }))
        }

        void refresh()
    }

    const usedByOrder = useMemo(() => {
        const map = new Map<string, number[]>()
        for (const ticket of usedTickets) map.set(ticket.order_id, [...(map.get(ticket.order_id) ?? []), ticket.seq])

        return map
    }, [usedTickets])

    const undoCheckIn = async (order: AdminOrder, seq: number) => {
        const message = fill(copy.undoConfirm, { i: seq, n: order.quantity, name: order.name ?? order.reference })
        if (!window.confirm(message)) return

        setUndoing(`${order.id}:${seq}`)

        const response = await fetch('/api/admin/tickets/undo', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ orderId: order.id, seq })
        }).catch(() => null)

        setUndoing(null)
        if (!response?.ok) window.alert(copy.undoFailed)
        void refresh()
    }

    const cancelScreening = async () => {
        if (!window.confirm(tc.admin.form.confirmCancel)) return

        setCancelling(true)
        await fetch(`/api/admin/screenings/${screening.id}`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ status: 'cancelled' })
        }).catch(() => undefined)
        setCancelling(false)
        void refresh()
    }

    const money = (minor: number) => formatMoney(minor, screening.currency, lang)

    return (
        <AdminShell
            title={`${screening.city} · ${screening.venue}`}
            staff={staff}
            actions={(
                <div className='flex flex-wrap gap-2'>
                    {screening.status === 'published' && (
                        <Link
                            href={`/bileta/${screening.id}`}
                            target='_blank'
                            className='type-meta flex min-h-11 items-center gap-2 rounded-full border border-border px-4 py-3 text-foreground/75 transition-colors hover:border-primary hover:text-foreground focus-visible:ring-2 focus-visible:ring-primary-bright focus-visible:outline-none'
                        >
                            <ExternalLink aria-hidden='true' className='size-4' />
                            {copy.viewPublic}
                        </Link>
                    )}
                    <a
                        href={`/api/admin/screenings/${screening.id}/guests`}
                        className='type-meta flex min-h-11 items-center gap-2 rounded-full bg-primary px-4 py-3 text-primary-foreground transition-colors hover:bg-primary-bright focus-visible:ring-2 focus-visible:ring-primary-bright focus-visible:ring-offset-2 focus-visible:ring-offset-background focus-visible:outline-none'
                    >
                        <Download aria-hidden='true' className='size-4' />
                        {copy.exportCsv}
                    </a>
                </div>
            )}
        >
            <div className='flex flex-wrap items-center gap-3'>
                <span className='type-meta text-foreground/60'>
                    {formatDateTimeShort(screening.starts_at, screening.timezone, lang)} · {screening.timezone}
                </span>
                <span className='type-meta rounded-full border border-border px-2.5 py-1 text-foreground/75'>
                    {tc.admin.status[screening.status]}
                </span>
            </div>

            {/* Numbers */}
            <div className='flex flex-col gap-2'>
                <div className='grid grid-cols-2 gap-px overflow-hidden rounded-2xl border border-border bg-border lg:grid-cols-5'>
                    <StatTile emphasis label={copy.stats.sold} value={stats.sold} hint={fill(copy.stats.capacity, { n: screening.capacity })} />
                    <StatTile label={copy.stats.remaining} value={stats.remaining} />
                    <StatTile label={copy.stats.held} value={stats.held} />
                    <StatTile emphasis label={copy.stats.revenue} value={money(stats.revenue_minor)} />
                    <StatTile label={copy.stats.checkedIn} value={stats.checked_in} hint={fill(copy.stats.capacity, { n: stats.sold })} />
                </div>
                <span className='type-meta text-foreground/45'>
                    {copy.revenueNote}
                    {stats.refunded_minor > 0 && ` · ${fill(copy.refunded, { amount: money(stats.refunded_minor) })}`}
                </span>
            </div>

            <Notice>{tc.admin.refundNote}</Notice>

            {/* Orders */}
            <section aria-labelledby='orders-title' className='flex flex-col gap-5'>
                <h2 id='orders-title' className='type-title text-3xl text-foreground'>{copy.orders}</h2>

                <div className='flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between'>
                    <label className='relative flex w-full items-center lg:max-w-sm'>
                        <span className='sr-only'>{copy.search}</span>
                        <Search aria-hidden='true' className='absolute left-4 size-4 text-foreground/40' />
                        <input
                            type='search'
                            value={query}
                            onChange={event => setQuery(event.target.value)}
                            placeholder={copy.search}
                            className='w-full rounded-full border border-border bg-background py-3.5 pr-5 pl-11 text-base text-foreground placeholder:text-foreground/35 focus-visible:border-primary focus-visible:outline-none'
                        />
                    </label>

                    <div role='group' aria-label={tc.admin.screenings.columns.status} className='flex flex-wrap gap-1.5'>
                        {STATUS_FILTERS.map(value => (
                            <button
                                key={value}
                                type='button'
                                aria-pressed={filter === value}
                                onClick={() => setFilter(value)}
                                className={cn(
                                    'type-meta min-h-10 cursor-pointer rounded-full border px-3 py-2 transition-colors focus-visible:ring-2 focus-visible:ring-primary-bright focus-visible:outline-none',
                                    filter === value ? 'border-primary bg-primary text-primary-foreground' : 'border-border text-foreground/60 hover:text-foreground'
                                )}
                            >
                                {value === 'all' ? copy.all : tc.admin.orderStatus[value]}
                                {' '}({value === 'all' ? orders.length : orders.filter(order => order.status === value).length})
                            </button>
                        ))}
                    </div>
                </div>

                {orders.length === 0 ? (
                    <p className='type-meta py-6 text-foreground/55'>{copy.empty}</p>
                ) : visible.length === 0 ? (
                    <p className='type-meta py-6 text-foreground/55'>{copy.noMatch}</p>
                ) : (
                    <ul className='flex flex-col gap-2'>
                        {visible.map(order => {
                            const sending = resend[order.id]
                            const used = usedByOrder.get(order.id) ?? []

                            return (
                                <li
                                    key={order.id}
                                    className='grid gap-3 rounded-2xl border border-border bg-card p-4 lg:grid-cols-[9rem_1.6fr_4rem_7rem_8rem_auto] lg:items-center lg:gap-5'
                                >
                                    <div className='flex flex-col gap-1'>
                                        <span className='font-mono text-sm text-foreground'>{order.reference}</span>
                                        <span className='type-meta text-foreground/45'>{formatDateTimeShort(order.created_at, screening.timezone, lang)}</span>
                                    </div>

                                    <div className='flex min-w-0 flex-col gap-1'>
                                        <span className='truncate text-base text-foreground'>{order.name ?? '—'}</span>
                                        <span className='truncate text-sm text-foreground/60'>{order.email ?? '—'}</span>
                                        {order.flag && (
                                            <span className='type-meta text-primary-bright'>{copy.flags[order.flag] ?? order.flag}</span>
                                        )}
                                    </div>

                                    <span className='text-base text-foreground tabular-nums'>
                                        <span className='type-meta mr-2 text-foreground/45 lg:hidden'>{copy.columns.quantity}</span>
                                        {order.quantity}
                                    </span>

                                    <span className='text-base text-foreground tabular-nums'>
                                        {money(order.amount_minor)}
                                        {order.refunded_amount_minor > 0 && order.status !== 'refunded' && (
                                            <span className='block text-xs text-primary-bright'>−{money(order.refunded_amount_minor)}</span>
                                        )}
                                    </span>

                                    <div className='flex flex-wrap items-center gap-2'>
                                        <span className={cn('type-meta rounded-full border px-2.5 py-1', orderTone[order.status])}>
                                            {tc.admin.orderStatus[order.status]}
                                        </span>
                                        {order.status === 'paid' && order.email_status && (
                                            <span
                                                title={order.email_error ?? undefined}
                                                className={cn('type-meta flex items-center gap-1', order.email_status === 'failed' ? 'text-primary-bright' : 'text-foreground/50')}
                                            >
                                                <Mail aria-hidden='true' className='size-3.5' />
                                                {tc.admin.emailStatus[order.email_status]}
                                            </span>
                                        )}
                                    </div>

                                    <div className='flex justify-end'>
                                        {order.status === 'paid' && (
                                            <button
                                                type='button'
                                                onClick={() => resendEmail(order.id)}
                                                disabled={sending === 'busy'}
                                                className='type-meta flex min-h-11 cursor-pointer items-center gap-2 rounded-full border border-border px-4 py-2.5 text-foreground/75 transition-colors hover:border-primary hover:text-foreground disabled:cursor-wait disabled:opacity-60 focus-visible:ring-2 focus-visible:ring-primary-bright focus-visible:outline-none'
                                            >
                                                {sending === 'busy' && <Loader2 aria-hidden='true' className='size-3.5 animate-spin' />}
                                                {sending === 'busy' ? copy.resending
                                                    : sending === 'ok' ? copy.resent
                                                        : sending === 'failed' ? copy.resendFailed
                                                            : copy.resend}
                                            </button>
                                        )}
                                    </div>

                                    {used.length > 0 && (
                                        <div className='flex flex-wrap gap-2 lg:col-span-full'>
                                            {used.map(seq => (
                                                <button
                                                    key={seq}
                                                    type='button'
                                                    onClick={() => undoCheckIn(order, seq)}
                                                    disabled={undoing === `${order.id}:${seq}`}
                                                    className='type-meta flex min-h-11 cursor-pointer items-center gap-2 rounded-full border border-border px-4 py-2.5 text-foreground/65 transition-colors hover:border-primary hover:text-foreground disabled:cursor-wait disabled:opacity-60 focus-visible:ring-2 focus-visible:ring-primary-bright focus-visible:outline-none'
                                                >
                                                    <Undo2 aria-hidden='true' className='size-3.5' />
                                                    {fill(copy.undoCheckIn, { i: seq })}
                                                </button>
                                            ))}
                                        </div>
                                    )}
                                </li>
                            )
                        })}
                    </ul>
                )}
            </section>

            {/* Edit */}
            <section aria-labelledby='edit-title' className='flex flex-col gap-5'>
                <h2 id='edit-title' className='type-title text-3xl text-foreground'>{tc.admin.form.editTitle}</h2>

                <ScreeningForm
                    key={screening.updated_at}
                    initial={toForm(screening)}
                    screeningId={screening.id}
                    onSaved={() => void refresh()}
                />

                {screening.status !== 'cancelled' && (
                    <button
                        type='button'
                        onClick={cancelScreening}
                        disabled={cancelling}
                        className='type-meta flex min-h-12 w-fit cursor-pointer items-center gap-2 rounded-full border border-primary/60 px-6 py-3.5 text-primary-bright transition-colors hover:bg-primary hover:text-primary-foreground disabled:opacity-60 focus-visible:ring-2 focus-visible:ring-primary-bright focus-visible:outline-none'
                    >
                        <Ban aria-hidden='true' className='size-4' />
                        {tc.admin.form.cancelScreening}
                    </button>
                )}
            </section>
        </AdminShell>
    )
}

const AdminScreeningPage: FC<Props> = (props): ReactNode =>
    'forbidden' in props ? <Forbidden email={props.email} /> : <AdminScreening {...props} />

export default AdminScreeningPage
