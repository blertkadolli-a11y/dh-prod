import type { FC, ReactNode } from 'react'

import { LogOut } from 'lucide-react'
import { useState } from 'react'

import { useTicketingCopy } from '@/hooks/use-ticketing-copy'
import { supabaseBrowser } from '@/lib/ticketing/supabase-browser'
import { cn } from '@/lib/utils'

interface SignOutButtonProps {
    className?: string
}

export const SignOutButton: FC<SignOutButtonProps> = ({ className }): ReactNode => {
    const { tc } = useTicketingCopy()
    const [busy, setBusy] = useState(false)

    const signOut = async () => {
        setBusy(true)
        await supabaseBrowser()?.auth.signOut()
        // Full navigation so no staff data survives in client state.
        window.location.assign('/admin/login')
    }

    return (
        <button
            type='button'
            onClick={signOut}
            disabled={busy}
            className={cn(
                'type-meta flex min-h-11 cursor-pointer items-center gap-2 rounded-full border border-border px-4 py-3 text-foreground/65 transition-colors duration-300 hover:border-primary hover:text-foreground disabled:opacity-50 focus-visible:ring-2 focus-visible:ring-primary-bright focus-visible:outline-none',
                className
            )}
        >
            <LogOut aria-hidden='true' className='size-4' />
            {tc.common.signOut}
        </button>
    )
}
