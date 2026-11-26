import type { GetServerSideProps } from 'next'

/** /admin → /admin/tickets, which does the role check. */
export const getServerSideProps: GetServerSideProps = async () => ({
    redirect: { destination: '/admin/tickets', permanent: false }
})

const AdminIndex = () => null

export default AdminIndex
