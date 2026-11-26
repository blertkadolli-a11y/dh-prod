import type { FC, ReactNode } from 'react'

import { cn } from '@/lib/utils'

interface StatTileProps {
    label: string
    value: string | number
    hint?: string
    emphasis?: boolean
}

export const StatTile: FC<StatTileProps> = ({ label, value, hint, emphasis }): ReactNode => (
    <div className='flex flex-col gap-1.5 bg-card p-5'>
        <span className='type-meta text-foreground/55'>{label}</span>
        <span className={cn('type-display text-[clamp(2rem,6vw,3rem)] tabular-nums', emphasis ? 'text-foreground' : 'text-foreground/85')}>
            {value}
        </span>
        {hint && <span className='type-meta text-foreground/45'>{hint}</span>}
    </div>
)
