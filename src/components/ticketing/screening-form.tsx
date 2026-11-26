import type { FC, FormEvent, ReactNode } from 'react'
import type { ScreeningFieldError, ScreeningForm as ScreeningFormValues } from '@/lib/ticketing/schemas'

import { Check, Loader2 } from 'lucide-react'
import { useState } from 'react'

import { SelectField, TextField } from '@/components/ui/field'
import { Notice } from '@/components/ticketing/notice'
import { useTicketingCopy } from '@/hooks/use-ticketing-copy'

import { COUNTRIES, CURRENCIES, TICKETING, countryByCode } from '@/constants/ticketing'
import { decimalToMinor } from '@/lib/ticketing/format'
import { fill } from '@/constants/ticketing-copy'

/** Every value as the inputs hold it (strings), converted on the server. */
export type ScreeningFormState = Omit<ScreeningFormValues, 'capacity' | 'maxPerOrder' | 'maxPerEmail'> & {
    capacity: string
    maxPerOrder: string
    maxPerEmail: string
}

export const EMPTY_SCREENING: ScreeningFormState = {
    film: 'Ego 2',
    country: 'XK',
    city: '',
    venue: '',
    address: '',
    mapUrl: '',
    startsAt: '',
    capacity: '200',
    price: '',
    currency: 'EUR',
    maxPerOrder: String(TICKETING.defaultMaxPerOrder),
    maxPerEmail: String(TICKETING.defaultMaxPerEmail),
    salesOpen: '',
    salesClose: '',
    status: 'draft'
}

interface ScreeningFormProps {
    initial: ScreeningFormState
    /** Present when editing. */
    screeningId?: string
    onSaved: (id: string) => void
}

export const ScreeningForm: FC<ScreeningFormProps> = ({ initial, screeningId, onSaved }): ReactNode => {
    const { lang, tc } = useTicketingCopy()
    const copy = tc.admin.form

    const [form, setForm] = useState<ScreeningFormState>(initial)
    const [errors, setErrors] = useState<Record<string, string>>({})
    const [status, setStatus] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle')

    const zone = countryByCode(form.country)?.timezone ?? 'Europe/Berlin'
    // The per-email cap only applies to free screenings, so only ask then.
    const free = decimalToMinor(form.price) === 0

    const set = (key: keyof ScreeningFormState) => (value: string) => {
        setForm(current => {
            const next = { ...current, [key]: value }

            // A new Swiss screening defaults to francs, the others to euros.
            if (key === 'country' && !screeningId) next.currency = countryByCode(value)?.currency ?? current.currency

            return next
        })
        setErrors(current => (current[key] ? { ...current, [key]: '' } : current))
        if (status === 'saved') setStatus('idle')
    }

    const message = (code: ScreeningFieldError, taken?: number): string => {
        if (code === 'capacityBelowTaken') return fill(copy.errors.capacityBelowTaken, { n: taken ?? 0 })

        return copy.errors[code] ?? copy.errors.invalid
    }

    const submit = async (event: FormEvent) => {
        event.preventDefault()
        setStatus('saving')
        setErrors({})

        try {
            const response = await fetch(screeningId ? `/api/admin/screenings/${screeningId}` : '/api/admin/screenings', {
                method: screeningId ? 'PUT' : 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(form)
            })

            const data = await response.json().catch(() => ({})) as {
                id?: string
                fields?: Record<string, ScreeningFieldError>
                taken?: number
            }

            if (response.status === 422 && data.fields) {
                setErrors(Object.fromEntries(
                    Object.entries(data.fields).map(([key, code]) => [key, message(code, data.taken)])
                ))
                setStatus('idle')

                return
            }

            if (!response.ok) throw new Error(String(response.status))

            setStatus('saved')
            onSaved(data.id ?? screeningId ?? '')
        } catch {
            setStatus('error')
        }
    }

    return (
        <form onSubmit={submit} noValidate className='flex flex-col gap-6 rounded-3xl border border-border bg-card p-6 sm:p-8'>
            <div className='grid gap-6 sm:grid-cols-2'>
                <TextField id='film' label={copy.film} value={form.film} error={errors.film} required onChange={set('film')} />
                <SelectField
                    id='country'
                    label={copy.country}
                    value={form.country}
                    error={errors.country}
                    options={COUNTRIES.map(country => ({ value: country.code, label: country.name[lang] }))}
                    onChange={set('country')}
                />
                <TextField id='city' label={copy.city} value={form.city} error={errors.city} required onChange={set('city')} />
                <TextField id='venue' label={copy.venue} value={form.venue} error={errors.venue} required onChange={set('venue')} />
            </div>

            <TextField id='address' label={copy.address} value={form.address} error={errors.address} required onChange={set('address')} />

            <div className='flex flex-col gap-2'>
                <TextField id='mapUrl' type='url' label={copy.mapUrl} value={form.mapUrl} error={errors.mapUrl} placeholder='https://maps.app.goo.gl/…' onChange={set('mapUrl')} />
                <span className='type-meta text-foreground/45'>{copy.mapUrlHint}</span>
            </div>

            <div className='flex flex-col gap-2'>
                <TextField id='startsAt' type='datetime-local' label={copy.startsAt} value={form.startsAt} error={errors.startsAt} required onChange={set('startsAt')} />
                <span className='type-meta text-foreground/45'>{fill(copy.zoneHint, { zone })}</span>
            </div>

            <div className='grid gap-6 sm:grid-cols-2 lg:grid-cols-4'>
                <TextField id='capacity' type='number' label={copy.capacity} value={form.capacity} error={errors.capacity} required onChange={set('capacity')} />
                <TextField id='price' label={copy.price} value={form.price} error={errors.price} placeholder='12.00' required onChange={set('price')} />
                <SelectField
                    id='currency'
                    label={copy.currency}
                    value={form.currency}
                    error={errors.currency}
                    options={CURRENCIES.map(currency => ({ value: currency, label: currency }))}
                    onChange={set('currency')}
                />
                <TextField id='maxPerOrder' type='number' label={copy.maxPerOrder} value={form.maxPerOrder} error={errors.maxPerOrder} required onChange={set('maxPerOrder')} />
            </div>

            <span className='type-meta -mt-3 text-foreground/45'>{copy.priceHint}</span>

            {free && (
                <div className='flex flex-col gap-2 sm:max-w-xs'>
                    <TextField id='maxPerEmail' type='number' label={copy.maxPerEmail} value={form.maxPerEmail} error={errors.maxPerEmail} required onChange={set('maxPerEmail')} />
                    <span className='type-meta text-foreground/45'>{copy.maxPerEmailHint}</span>
                </div>
            )}

            <div className='grid gap-6 sm:grid-cols-2'>
                <div className='flex flex-col gap-2'>
                    <TextField id='salesOpen' type='datetime-local' label={copy.salesOpen} value={form.salesOpen} error={errors.salesOpen} onChange={set('salesOpen')} />
                    <span className='type-meta text-foreground/45'>{copy.salesOpenHint}</span>
                </div>
                <div className='flex flex-col gap-2'>
                    <TextField id='salesClose' type='datetime-local' label={copy.salesClose} value={form.salesClose} error={errors.salesClose} onChange={set('salesClose')} />
                    <span className='type-meta text-foreground/45'>{copy.salesCloseHint}</span>
                </div>
            </div>

            <SelectField
                id='status'
                label={copy.status}
                value={form.status}
                options={(['draft', 'published', 'cancelled'] as const)
                    .filter(value => value !== 'cancelled' || form.status === 'cancelled')
                    .map(value => ({ value, label: tc.admin.status[value] }))}
                onChange={set('status')}
            />

            {status === 'error' && <Notice tone='error'>{copy.errors.failed}</Notice>}

            <div className='flex flex-wrap items-center gap-4'>
                <button
                    type='submit'
                    disabled={status === 'saving'}
                    className='flex min-h-12 cursor-pointer items-center justify-center gap-2 rounded-full bg-primary px-7 py-4 text-primary-foreground transition-colors duration-300 hover:bg-primary-bright disabled:cursor-wait focus-visible:ring-2 focus-visible:ring-primary-bright focus-visible:ring-offset-2 focus-visible:ring-offset-card focus-visible:outline-none'
                >
                    {status === 'saving' && <Loader2 aria-hidden='true' className='size-4 animate-spin' />}
                    <span className='type-meta'>{status === 'saving' ? copy.saving : copy.save}</span>
                </button>

                {status === 'saved' && (
                    <span role='status' className='type-meta flex items-center gap-2 text-foreground/70'>
                        <Check aria-hidden='true' className='size-4' />
                        {copy.saved}
                    </span>
                )}
            </div>
        </form>
    )
}
