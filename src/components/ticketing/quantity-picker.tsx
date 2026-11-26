import type { FC, ReactNode } from 'react'

import { Minus, Plus } from 'lucide-react'

import { useTicketingCopy } from '@/hooks/use-ticketing-copy'
import { fill } from '@/constants/ticketing-copy'

interface QuantityPickerProps {
    value: number
    /** Highest selectable value: the order limit or the seats left, whichever is lower. */
    max: number
    /** The screening's per-order limit, for the hint (seats left are shown separately). */
    perOrder: number
    onChange: (value: number) => void
    disabled?: boolean
}

const stepButton =
    'flex size-12 cursor-pointer items-center justify-center rounded-full border border-border text-foreground ' +
    'transition-[border-color,transform] duration-200 ease-out hover:border-primary active:scale-95 ' +
    'disabled:cursor-not-allowed disabled:opacity-30 focus-visible:ring-2 focus-visible:ring-primary-bright focus-visible:outline-none'

/** − 2 + stepper, the same control as the original checkout modal. */
export const QuantityPicker: FC<QuantityPickerProps> = ({ value, max, perOrder, onChange, disabled }): ReactNode => {
    const { tc } = useTicketingCopy()

    return (
        <div className='flex flex-col gap-3'>
            <span id='quantity-label' className='type-meta text-foreground/55'>{tc.detail.quantity}</span>

            <div
                role='group'
                aria-labelledby='quantity-label'
                className='flex items-center justify-between gap-4 rounded-2xl border border-border bg-background px-4 py-3'
            >
                <button
                    type='button'
                    onClick={() => onChange(Math.max(1, value - 1))}
                    disabled={disabled || value <= 1}
                    aria-label={tc.detail.decrease}
                    className={stepButton}
                >
                    <Minus className='size-4' />
                </button>

                <output aria-live='polite' className='type-display text-4xl text-foreground tabular-nums'>
                    {value}
                </output>

                <button
                    type='button'
                    onClick={() => onChange(Math.min(max, value + 1))}
                    disabled={disabled || value >= max}
                    aria-label={tc.detail.increase}
                    className={stepButton}
                >
                    <Plus className='size-4' />
                </button>
            </div>

            <span className='type-meta text-foreground/45'>{fill(tc.detail.maxPerOrder, { n: perOrder })}</span>
        </div>
    )
}
