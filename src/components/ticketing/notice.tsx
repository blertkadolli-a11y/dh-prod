import type { FC, ReactNode } from 'react'

import { AlertTriangle, Check, Info } from 'lucide-react'

import { cn } from '@/lib/utils'

interface NoticeProps {
    tone?: 'info' | 'error' | 'success'
    title?: string
    children: ReactNode
    className?: string
}

/** Inline status message. Errors are announced (role=alert); the rest politely. */
export const Notice: FC<NoticeProps> = ({ tone = 'info', title, children, className }): ReactNode => {
    const Icon = tone === 'error' ? AlertTriangle : tone === 'success' ? Check : Info

    return (
        <div
            role={tone === 'error' ? 'alert' : 'status'}
            className={cn(
                'flex gap-4 rounded-2xl border px-5 py-4',
                tone === 'error' ? 'border-primary/60 bg-primary/10' : 'border-border bg-card',
                className
            )}
        >
            <Icon
                aria-hidden='true'
                className={cn('mt-0.5 size-5 shrink-0', tone === 'error' ? 'text-primary-bright' : 'text-foreground/60')}
            />

            <div className='flex flex-col gap-1.5'>
                {title && <span className='type-meta text-foreground'>{title}</span>}
                <div className='text-sm leading-relaxed text-foreground/70'>{children}</div>
            </div>
        </div>
    )
}
