import type { FC, FormEvent, ReactNode } from 'react'
import type { GetServerSideProps } from 'next'
import type { ForbiddenProps, StaffPageProps } from '@/lib/ticketing/auth'
import type { StaffMember, StaffRole } from '@/types/ticketing'

import { Copy, KeyRound, Loader2, UserMinus, UserPlus } from 'lucide-react'
import { useState } from 'react'
import { useRouter } from 'next/router'

import { SelectField, TextField } from '@/components/ui/field'
import { AdminShell } from '@/components/ticketing/admin-shell'
import { Forbidden } from '@/components/ticketing/forbidden'
import { Notice } from '@/components/ticketing/notice'
import { useTicketingCopy } from '@/hooks/use-ticketing-copy'
import { requireStaffPage } from '@/lib/ticketing/auth'
import { supabaseAdmin } from '@/lib/ticketing/supabase'

import { fill } from '@/constants/ticketing-copy'

interface StaffPageData {
    members: StaffMember[]
}

type Props = (StaffPageData & StaffPageProps) | ForbiddenProps

export const getServerSideProps: GetServerSideProps<Props> = context =>
    requireStaffPage<StaffPageData>(context, ['admin'], async () => {
        const { data, error } = await supabaseAdmin()
            .from('staff_roles')
            .select('user_id, email, role, created_at')
            .order('created_at')

        if (error) throw new Error(error.message)

        return { props: { members: (data ?? []) as StaffMember[] } }
    })

/** Shows a one-time password with a copy button. */
const Secret: FC<{ label: string; password: string; onDone: () => void }> = ({ label, password, onDone }) => {
    const { tc } = useTicketingCopy()
    const [copied, setCopied] = useState(false)

    return (
        <div role='status' className='flex flex-col gap-3 rounded-2xl border border-primary/60 bg-primary/10 p-5'>
            <span className='text-sm text-foreground/80'>{label}</span>
            <div className='flex flex-wrap items-center gap-3'>
                <code className='rounded-xl bg-background px-4 py-3 font-mono text-lg tracking-wider text-foreground select-all'>{password}</code>
                <button
                    type='button'
                    onClick={() => {
                        void navigator.clipboard?.writeText(password).then(() => setCopied(true))
                    }}
                    className='type-meta flex min-h-11 cursor-pointer items-center gap-2 rounded-full border border-border px-4 py-2.5 text-foreground/80 hover:border-primary focus-visible:ring-2 focus-visible:ring-primary-bright focus-visible:outline-none'
                >
                    <Copy aria-hidden='true' className='size-4' />
                    {copied ? tc.admin.staff.copied : tc.admin.staff.copy}
                </button>
                <button
                    type='button'
                    onClick={onDone}
                    className='type-meta flex min-h-11 cursor-pointer items-center rounded-full px-4 py-2.5 text-foreground/60 hover:text-foreground focus-visible:ring-2 focus-visible:ring-primary-bright focus-visible:outline-none'
                >
                    ✕
                </button>
            </div>
        </div>
    )
}

const StaffAdmin: FC<StaffPageData & StaffPageProps> = ({ members, staff }): ReactNode => {
    const { lang, tc } = useTicketingCopy()
    const router = useRouter()
    const copy = tc.admin.staff

    const [email, setEmail] = useState('')
    const [role, setRole] = useState<StaffRole>('staff')
    const [busy, setBusy] = useState<string | null>(null)
    const [error, setError] = useState<string | null>(null)
    const [secret, setSecret] = useState<{ label: string; password: string } | null>(null)

    const refresh = () => router.replace(router.asPath, undefined, { scroll: false })

    const errorFor = (code: unknown) =>
        code === 'exists' ? copy.errors.exists
            : code === 'invalid' ? copy.errors.invalid
                : code === 'self' ? copy.errors.self
                    : copy.errors.failed

    const create = async (event: FormEvent) => {
        event.preventDefault()
        setBusy('create')
        setError(null)
        setSecret(null)

        try {
            const response = await fetch('/api/admin/staff', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ email, role })
            })
            const data = await response.json().catch(() => ({}))

            if (!response.ok) {
                setError(errorFor(data.error))

                return
            }

            setSecret({ label: fill(copy.created, { email: data.email }), password: data.password })
            setEmail('')
            void refresh()
        } catch {
            setError(copy.errors.failed)
        } finally {
            setBusy(null)
        }
    }

    const resetPassword = async (member: StaffMember) => {
        setBusy(member.user_id)
        setError(null)

        try {
            const response = await fetch(`/api/admin/staff/${member.user_id}`, {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: '{}'
            })
            const data = await response.json().catch(() => ({}))

            if (!response.ok) setError(errorFor(data.error))
            else setSecret({ label: fill(copy.resetDone, { email: member.email }), password: data.password })
        } finally {
            setBusy(null)
        }
    }

    const remove = async (member: StaffMember) => {
        if (!window.confirm(fill(copy.confirmRemove, { email: member.email }))) return

        setBusy(member.user_id)
        setError(null)

        try {
            const response = await fetch(`/api/admin/staff/${member.user_id}`, { method: 'DELETE' })
            const data = await response.json().catch(() => ({}))

            if (!response.ok) setError(errorFor(data.error))
            void refresh()
        } finally {
            setBusy(null)
        }
    }

    const createdOn = (iso: string) => iso.slice(0, 10)

    return (
        <AdminShell title={copy.title} staff={staff}>
            <p className='max-w-[60ch] text-base leading-relaxed text-foreground/70'>{copy.intro}</p>

            <form onSubmit={create} noValidate className='grid gap-5 rounded-3xl border border-border bg-card p-6 sm:grid-cols-[1fr_16rem_auto] sm:items-end sm:p-8'>
                <TextField id='staff-email' type='email' label={copy.email} value={email} required onChange={setEmail} />
                <SelectField
                    id='staff-role'
                    label={copy.role}
                    value={role}
                    options={[
                        { value: 'staff', label: copy.roles.staff },
                        { value: 'admin', label: copy.roles.admin }
                    ]}
                    onChange={value => setRole(value as StaffRole)}
                />
                <button
                    type='submit'
                    disabled={busy === 'create' || !email.trim()}
                    className='flex min-h-14 cursor-pointer items-center justify-center gap-2 rounded-full bg-primary px-6 py-4 text-primary-foreground transition-colors hover:bg-primary-bright disabled:cursor-not-allowed disabled:opacity-50 focus-visible:ring-2 focus-visible:ring-primary-bright focus-visible:ring-offset-2 focus-visible:ring-offset-card focus-visible:outline-none'
                >
                    {busy === 'create' ? <Loader2 aria-hidden='true' className='size-4 animate-spin' /> : <UserPlus aria-hidden='true' className='size-4' />}
                    <span className='type-meta'>{busy === 'create' ? copy.adding : copy.add}</span>
                </button>
            </form>

            {error && <Notice tone='error'>{error}</Notice>}
            {secret && <Secret label={secret.label} password={secret.password} onDone={() => setSecret(null)} />}

            {members.length === 0 ? (
                <p className='type-meta py-6 text-foreground/55'>{copy.empty}</p>
            ) : (
                <ul className='flex flex-col gap-2'>
                    {members.map(member => {
                        const self = member.email === staff.email

                        return (
                            <li key={member.user_id} className='flex flex-col gap-4 rounded-2xl border border-border bg-card p-4 sm:flex-row sm:items-center sm:justify-between'>
                                <div className='flex min-w-0 flex-col gap-1'>
                                    <span className='truncate text-base text-foreground'>
                                        {member.email}
                                        {self && <span className='type-meta ml-2 text-foreground/45'>({copy.you})</span>}
                                    </span>
                                    <span className='type-meta text-foreground/50'>
                                        {copy.roles[member.role]} · {createdOn(member.created_at)}
                                    </span>
                                </div>

                                <div className='flex flex-wrap gap-2' lang={lang}>
                                    <button
                                        type='button'
                                        onClick={() => resetPassword(member)}
                                        disabled={busy === member.user_id}
                                        className='type-meta flex min-h-11 cursor-pointer items-center gap-2 rounded-full border border-border px-4 py-2.5 text-foreground/75 transition-colors hover:border-primary hover:text-foreground disabled:opacity-50 focus-visible:ring-2 focus-visible:ring-primary-bright focus-visible:outline-none'
                                    >
                                        <KeyRound aria-hidden='true' className='size-4' />
                                        {copy.reset}
                                    </button>
                                    {!self && (
                                        <button
                                            type='button'
                                            onClick={() => remove(member)}
                                            disabled={busy === member.user_id}
                                            className='type-meta flex min-h-11 cursor-pointer items-center gap-2 rounded-full border border-primary/50 px-4 py-2.5 text-primary-bright transition-colors hover:bg-primary hover:text-primary-foreground disabled:opacity-50 focus-visible:ring-2 focus-visible:ring-primary-bright focus-visible:outline-none'
                                        >
                                            <UserMinus aria-hidden='true' className='size-4' />
                                            {copy.remove}
                                        </button>
                                    )}
                                </div>
                            </li>
                        )
                    })}
                </ul>
            )}
        </AdminShell>
    )
}

const StaffAdminPage: FC<Props> = (props): ReactNode =>
    'forbidden' in props ? <Forbidden email={props.email} /> : <StaffAdmin {...props} />

export default StaffAdminPage
