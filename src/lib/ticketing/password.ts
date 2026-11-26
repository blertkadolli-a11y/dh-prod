import { randomInt } from 'crypto'

// No look-alikes (0/O, 1/l/I), so it can be read out loud or copied by hand.
const LOWER = 'abcdefghjkmnpqrstuvwxyz'
const UPPER = 'ABCDEFGHJKLMNPQRSTUVWXYZ'
const DIGITS = '23456789'
const ALL = LOWER + UPPER + DIGITS

/**
 * A temporary staff password like "x7Kd-Mq4p-Rt9w-Hn3c": 16 random characters
 * (~92 bits), always containing a lower case letter, an upper case letter and
 * a digit so it passes any Supabase password policy.
 */
export const generatePassword = (): string => {
    for (;;) {
        const chars = Array.from({ length: 16 }, () => ALL[randomInt(ALL.length)]).join('')

        if (/[a-z]/.test(chars) && /[A-Z]/.test(chars) && /[2-9]/.test(chars)) {
            return chars.match(/.{4}/g)!.join('-')
        }
    }
}
