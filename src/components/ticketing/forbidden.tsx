import type { FC, ReactNode } from 'react'

import Head from 'next/head'

import { SignOutButton } from '@/components/ticketing/sign-out-button'
import { LangToggle } from '@/components/film/lang-toggle'
import { useTicketingCopy } from '@/hooks/use-ticketing-copy'

import { fill } from '@/constants/ticketing-copy'

interface ForbiddenProps {
    email: string
}

/** 403 for a signed-in account without the needed role. */
export const Forbidden: FC<ForbiddenProps> = ({ email }): ReactNode => {
    const { tc } = useTicketingCopy()

    return (
        <>
            <Head>
                <title>{`403 — ${tc.login.forbiddenTitle}`}</title>
                <meta name='robots' content='noindex, nofollow' />
            </Head>

            <main className='flex min-h-svh flex-col items-start justify-center gap-6 bg-background px-6 py-12 lg:px-12'>
                <div className='absolute top-6 right-6'><LangToggle /></div>

                <span className='type-display text-[clamp(4rem,18vw,10rem)] text-foreground/15'>403</span>
                <h1 className='type-display text-[clamp(2.25rem,8vw,4rem)] text-foreground'>{tc.login.forbiddenTitle}</h1>
                <p className='max-w-[44ch] text-base leading-relaxed text-foreground/70'>
                    {fill(tc.login.forbiddenBody, { email })}
                </p>
                <SignOutButton />
            </main>
        </>
    )
}
