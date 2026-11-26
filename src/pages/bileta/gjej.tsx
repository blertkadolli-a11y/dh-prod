import type { FC, FormEvent, ReactNode } from 'react'
import type { LookupResponse } from '@/pages/api/tickets/lookup'

import { Loader2, Mail } from 'lucide-react'
import { useRef, useState } from 'react'

import { PageShell } from '@/components/ticketing/page-shell'
import { TextField } from '@/components/ui/field'
import { Notice } from '@/components/ticketing/notice'
import { Seo } from '@/components/generals/seo'
import { useTicketingReveal } from '@/hooks/use-ticketing-reveal'
import { useTicketingCopy } from '@/hooks/use-ticketing-copy'

import { fill } from '@/constants/ticketing-copy'

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

type Status = 'idle' | 'sending' | 'sent'

/**
 * /bileta/gjej — "Find my tickets".
 *
 * For a buyer who lost or deleted the ticket email: they enter the address
 * and the tickets for every upcoming screening are emailed to it again. No
 * account and no password — the inbox is the proof of ownership. The page
 * always says the same thing afterwards, whether or not tickets were found
 * (see /api/tickets/lookup).
 */
const FindTicketsPage: FC = (): ReactNode => {
    const { lang, tc } = useTicketingCopy()
    const scopeRef = useRef<HTMLDivElement>(null)

    const [email, setEmail] = useState('')
    const [sentTo, setSentTo] = useState('')
    const [status, setStatus] = useState<Status>('idle')
    const [error, setError] = useState<string | null>(null)

    useTicketingReveal(scopeRef, [lang, status])

    const submit = async (event: FormEvent) => {
        event.preventDefault()

        const value = email.trim()

        if (!EMAIL_PATTERN.test(value)) {
            setError(tc.lookup.invalid)

            return
        }

        setError(null)
        setStatus('sending')

        try {
            const response = await fetch('/api/tickets/lookup', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ email: value, lang })
            })

            const data: LookupResponse = await response.json().catch(() => ({}))

            if (response.ok && data.ok) {
                setSentTo(value)
                setStatus('sent')

                return
            }

            setError(response.status === 429
                ? tc.lookup.rateLimited
                : response.status === 400 ? tc.lookup.invalid : tc.common.genericError)
            setStatus('idle')
        } catch {
            setError(tc.common.genericError)
            setStatus('idle')
        }
    }

    const reset = () => {
        setEmail('')
        setSentTo('')
        setStatus('idle')
    }

    return (
        <>
            <Seo title={tc.lookup.seoTitle} description={tc.lookup.intro} />

            <PageShell scopeRef={scopeRef} back={{ href: '/bileta', label: tc.common.back }}>
                <div className='mx-auto flex max-w-xl flex-col gap-10'>
                    <div className='flex flex-col gap-6'>
                        <div className='tix-reveal flex items-center gap-4'>
                            <span aria-hidden='true' className='h-px w-12 bg-primary' />
                            <span className='type-meta text-foreground/55'>{tc.lookup.eyebrow}</span>
                        </div>

                        <h1 className='tix-reveal type-display text-[clamp(2.75rem,10vw,5.5rem)] text-foreground'>
                            {tc.lookup.title}
                        </h1>

                        <p className='tix-reveal max-w-[52ch] text-base leading-relaxed text-foreground/65'>
                            {tc.lookup.intro}
                        </p>
                    </div>

                    {status === 'sent' ? (
                        <div className='tix-reveal flex flex-col items-start gap-6'>
                            <Notice tone='success' title={tc.lookup.sentTitle}>
                                {fill(tc.lookup.sent, { email: sentTo })}
                            </Notice>

                            <button
                                type='button'
                                onClick={reset}
                                data-cursor-hover
                                className='type-meta flex min-h-12 cursor-pointer items-center justify-center rounded-full border border-border px-6 py-4 text-foreground/70 transition-colors duration-300 hover:border-primary hover:text-foreground focus-visible:ring-2 focus-visible:ring-primary-bright focus-visible:outline-none'
                            >
                                {tc.lookup.another}
                            </button>
                        </div>
                    ) : (
                        <form noValidate onSubmit={submit} className='tix-reveal flex flex-col gap-5 rounded-3xl border border-border bg-card p-6 sm:p-8'>
                            <TextField
                                id='email'
                                type='email'
                                label={tc.lookup.email}
                                value={email}
                                required
                                onChange={setEmail}
                            />

                            {error && <Notice tone='error'>{error}</Notice>}

                            <button
                                type='submit'
                                disabled={status === 'sending'}
                                aria-busy={status === 'sending'}
                                data-cursor-hover
                                className='flex min-h-14 w-full cursor-pointer items-center justify-center gap-2.5 rounded-full bg-primary px-7 py-5 text-primary-foreground transition-colors duration-300 hover:bg-primary-bright disabled:cursor-wait focus-visible:ring-2 focus-visible:ring-primary-bright focus-visible:ring-offset-2 focus-visible:ring-offset-card focus-visible:outline-none'
                            >
                                {status === 'sending'
                                    ? <Loader2 aria-hidden='true' className='size-4 animate-spin' />
                                    : <Mail aria-hidden='true' className='size-4' />}
                                <span className='type-meta'>{status === 'sending' ? tc.lookup.sending : tc.lookup.submit}</span>
                            </button>
                        </form>
                    )}
                </div>
            </PageShell>
        </>
    )
}

export default FindTicketsPage
