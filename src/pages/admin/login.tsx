import type { FC, FormEvent, ReactNode } from 'react'

import { Loader2, LogIn } from 'lucide-react'
import { useState } from 'react'
import { useRouter } from 'next/router'
import Head from 'next/head'

import { LangToggle } from '@/components/film/lang-toggle'
import { TextField } from '@/components/ui/field'
import { Notice } from '@/components/ticketing/notice'
import { useTicketingCopy } from '@/hooks/use-ticketing-copy'
import { supabaseBrowser } from '@/lib/ticketing/supabase-browser'

import { brand } from '@/constants/site'

/**
 * /admin/login — staff sign-in (Supabase Auth, email + password).
 * The session lands in cookies; every staff page and API route then checks
 * the role on the server. This page itself grants nothing.
 */

/** Only same-site paths, so the login page cannot be used as an open redirect. */
const safeNext = (value: unknown): string =>
    typeof value === 'string' && value.startsWith('/') && !value.startsWith('//') && !value.startsWith('/\\')
        ? value
        : '/admin/tickets'

const LoginPage: FC = (): ReactNode => {
    const { tc } = useTicketingCopy()
    const router = useRouter()

    const [email, setEmail] = useState('')
    const [password, setPassword] = useState('')
    const [status, setStatus] = useState<'idle' | 'busy' | 'invalid' | 'error'>('idle')

    const client = supabaseBrowser()

    const submit = async (event: FormEvent) => {
        event.preventDefault()
        if (!client) return

        setStatus('busy')

        const { error } = await client.auth.signInWithPassword({ email: email.trim(), password })

        if (error) {
            setStatus(error.status === 400 ? 'invalid' : 'error')

            return
        }

        // Full navigation so the server sees the fresh auth cookies.
        window.location.assign(safeNext(router.query.next))
    }

    return (
        <>
            <Head>
                <title>{`${tc.login.seoTitle} — ${brand.company}`}</title>
                <meta name='robots' content='noindex, nofollow' />
            </Head>

            <main className='relative flex min-h-svh items-center justify-center bg-background px-4 py-12'>
                <div className='absolute top-5 right-5'><LangToggle /></div>

                <form
                    onSubmit={submit}
                    noValidate
                    className='flex w-full max-w-md flex-col gap-6 rounded-3xl border border-border bg-card p-7 sm:p-10'
                >
                    <img src='/logo.png' alt={brand.company} width={700} height={311} className='h-10 w-auto self-start' />

                    <h1 className='type-display text-[clamp(2.25rem,8vw,3.25rem)] text-foreground'>{tc.login.title}</h1>

                    {!client && <Notice tone='error'>{tc.login.notConfigured}</Notice>}

                    <TextField id='email' type='email' label={tc.login.email} value={email} required onChange={setEmail} />
                    <TextField id='password' type='password' label={tc.login.password} value={password} required onChange={setPassword} />

                    {status === 'invalid' && <Notice tone='error'>{tc.login.invalid}</Notice>}
                    {status === 'error' && <Notice tone='error'>{tc.common.genericError}</Notice>}

                    <button
                        type='submit'
                        disabled={!client || status === 'busy' || !email || !password}
                        className='flex min-h-14 w-full cursor-pointer items-center justify-center gap-2.5 rounded-full bg-primary px-7 py-5 text-primary-foreground transition-colors duration-300 hover:bg-primary-bright disabled:cursor-not-allowed disabled:opacity-50 focus-visible:ring-2 focus-visible:ring-primary-bright focus-visible:ring-offset-2 focus-visible:ring-offset-card focus-visible:outline-none'
                    >
                        {status === 'busy'
                            ? <Loader2 aria-hidden='true' className='size-4 animate-spin' />
                            : <LogIn aria-hidden='true' className='size-4' />}
                        <span className='type-meta'>{status === 'busy' ? tc.login.submitting : tc.login.submit}</span>
                    </button>
                </form>
            </main>
        </>
    )
}

export default LoginPage
