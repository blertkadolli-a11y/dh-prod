import type { FC, ReactNode } from 'react'
import type { StaffRole } from '@/types/ticketing'

import { useRouter } from 'next/router'
import Head from 'next/head'
import Link from 'next/link'

import { SignOutButton } from '@/components/ticketing/sign-out-button'
import { LangToggle } from '@/components/film/lang-toggle'
import { useTicketingCopy } from '@/hooks/use-ticketing-copy'
import { cn } from '@/lib/utils'

import { brand } from '@/constants/site'

interface AdminShellProps {
    title: string
    staff: { email: string; role: StaffRole }
    children: ReactNode
    actions?: ReactNode
}

/**
 * Frame for the staff tools. Same tokens and type as the public site, but no
 * grain or vignette: this is a work surface and has to stay crisp.
 */
export const AdminShell: FC<AdminShellProps> = ({ title, staff, children, actions }): ReactNode => {
    const { tc } = useTicketingCopy()
    const router = useRouter()

    const links = [
        ...(staff.role === 'admin'
            ? [
                { href: '/admin/tickets', label: tc.admin.nav.screenings },
                { href: '/admin/staff', label: tc.admin.nav.staff }
            ]
            : []),
        { href: '/scan', label: tc.admin.nav.scanner }
    ]

    return (
        <>
            <Head>
                <title>{`${title} — ${brand.company}`}</title>
                <meta name='robots' content='noindex, nofollow' />
            </Head>

            <div className='min-h-svh bg-background'>
                <header className='sticky top-0 z-40 border-b border-border bg-background/90 backdrop-blur-md'>
                    <div className='flex flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6 lg:px-10'>
                        <Link href='/' aria-label={brand.company} className='flex min-h-11 items-center focus-visible:ring-2 focus-visible:ring-primary-bright focus-visible:outline-none'>
                            <img src='/logo.png' alt={brand.company} width={700} height={311} className='h-8 w-auto' />
                        </Link>

                        <div className='flex items-center gap-2'>
                            <LangToggle />
                            <SignOutButton />
                        </div>

                        <nav aria-label='Admin' className='-mx-1 flex w-full gap-1 overflow-x-auto sm:w-auto sm:order-none'>
                            {links.map(link => {
                                const active = router.pathname.startsWith(link.href)

                                return (
                                    <Link
                                        key={link.href}
                                        href={link.href}
                                        aria-current={active ? 'page' : undefined}
                                        className={cn(
                                            'type-meta flex min-h-11 shrink-0 items-center rounded-full px-4 py-3 transition-colors duration-200 focus-visible:ring-2 focus-visible:ring-primary-bright focus-visible:outline-none',
                                            active ? 'bg-foreground/10 text-foreground' : 'text-foreground/60 hover:text-foreground'
                                        )}
                                    >
                                        {link.label}
                                    </Link>
                                )
                            })}
                        </nav>
                    </div>
                </header>

                <main className='px-4 py-8 sm:px-6 lg:px-10 lg:py-12'>
                    <div className='mx-auto flex max-w-6xl flex-col gap-8'>
                        <div className='flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between'>
                            <div className='flex flex-col gap-2'>
                                <span className='type-meta text-foreground/50'>{staff.email}</span>
                                <h1 className='type-display text-[clamp(2.5rem,8vw,4.5rem)] text-foreground'>{title}</h1>
                            </div>
                            {actions}
                        </div>

                        {children}
                    </div>
                </main>
            </div>
        </>
    )
}
