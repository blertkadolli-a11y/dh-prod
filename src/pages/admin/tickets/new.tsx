import type { FC, ReactNode } from 'react'
import type { GetServerSideProps } from 'next'
import type { ForbiddenProps, StaffPageProps } from '@/lib/ticketing/auth'

import { useRouter } from 'next/router'

import { EMPTY_SCREENING, ScreeningForm } from '@/components/ticketing/screening-form'
import { AdminShell } from '@/components/ticketing/admin-shell'
import { Forbidden } from '@/components/ticketing/forbidden'
import { useTicketingCopy } from '@/hooks/use-ticketing-copy'
import { requireStaffPage } from '@/lib/ticketing/auth'

type Props = StaffPageProps | ForbiddenProps

export const getServerSideProps: GetServerSideProps<Props> = context =>
    requireStaffPage<Record<string, never>>(context, ['admin'], async () => ({ props: {} }))

const NewScreening: FC<StaffPageProps> = ({ staff }): ReactNode => {
    const { tc } = useTicketingCopy()
    const router = useRouter()

    return (
        <AdminShell title={tc.admin.form.newTitle} staff={staff}>
            <ScreeningForm
                initial={EMPTY_SCREENING}
                onSaved={id => void router.push(`/admin/tickets/${id}`)}
            />
        </AdminShell>
    )
}

const NewScreeningPage: FC<Props> = (props): ReactNode =>
    'forbidden' in props ? <Forbidden email={props.email} /> : <NewScreening staff={props.staff} />

export default NewScreeningPage
