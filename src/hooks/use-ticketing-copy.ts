import type { Lang } from '@/types/ticketing'
import type { TicketingCopy } from '@/constants/ticketing-copy'

import { useLanguage } from '@/context/language'

import { ticketingCopy } from '@/constants/ticketing-copy'

/** Ticketing strings in the visitor's current language (the site-wide toggle). */
export const useTicketingCopy = (): { lang: Lang; tc: TicketingCopy } => {
    const { lang } = useLanguage()

    return { lang, tc: ticketingCopy[lang] }
}
