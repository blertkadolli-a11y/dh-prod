/**
 * Sets a new password for a staff or admin account, for when the password is
 * forgotten and no other admin is around to use "New password" on the Staff
 * page.
 *
 *   npm run admin:password -- someone@example.com
 *
 * Runs on this computer with the service role key from .env.local, against
 * the Supabase project configured there. The password is typed into the
 * terminal (not shown, not stored, not logged) and goes straight to Supabase.
 */

import { createClient } from '@supabase/supabase-js'
import { existsSync } from 'fs'

for (const file of ['.env.local', '.env']) {
    if (existsSync(file)) process.loadEnvFile(file)
}

const MIN_LENGTH = 10

const need = (name: string): string => {
    const value = process.env[name]
    if (!value) throw new Error(`Missing ${name} in .env.local`)

    return value
}

/** Reads a line from the terminal without echoing it. */
const askHidden = (prompt: string): Promise<string> => new Promise(resolve => {
    const stdin = process.stdin
    if (!stdin.isTTY) throw new Error('Run this in a terminal, so the password can be typed in privately.')

    process.stdout.write(prompt)
    stdin.setRawMode(true)
    stdin.resume()
    stdin.setEncoding('utf8')

    let value = ''

    const onData = (chunk: string) => {
        for (const char of chunk) {
            if (char === '\r' || char === '\n') {
                stdin.setRawMode(false)
                stdin.pause()
                stdin.off('data', onData)
                process.stdout.write('\n')
                resolve(value)

                return
            }

            if (char === '\u0003') {
                process.stdout.write('\n')
                process.exit(130)
            }

            if (char === '\u007f' || char === '\b') value = value.slice(0, -1)
            else value += char
        }
    }

    stdin.on('data', onData)
})

const main = async () => {
    const email = (process.argv[2] ?? '').trim().toLowerCase()

    if (!email.includes('@')) {
        console.log('Usage: npm run admin:password -- your@email.com')
        process.exit(1)
    }

    const admin = createClient(need('NEXT_PUBLIC_SUPABASE_URL'), need('SUPABASE_SERVICE_ROLE_KEY'), {
        auth: { persistSession: false }
    })

    // Find the account (listUsers is paginated).
    let userId: string | null = null

    for (let page = 1; page <= 50 && !userId; page++) {
        const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 200 })
        if (error) throw new Error(error.message)

        userId = data.users.find(user => user.email?.toLowerCase() === email)?.id ?? null
        if (data.users.length < 200) break
    }

    if (!userId) {
        console.log(`No account found for ${email}.`)
        process.exit(1)
    }

    const { data: role } = await admin.from('staff_roles').select('role').eq('user_id', userId).maybeSingle()
    console.log(`Account: ${email}  (role: ${role?.role ?? 'none — this account cannot open the admin'})`)

    const password = await askHidden(`New password (at least ${MIN_LENGTH} characters, not shown): `)

    if (password.length < MIN_LENGTH) {
        console.log(`Too short: use at least ${MIN_LENGTH} characters. Nothing was changed.`)
        process.exit(1)
    }

    const again = await askHidden('Type it again: ')

    if (again !== password) {
        console.log('The two passwords do not match. Nothing was changed.')
        process.exit(1)
    }

    const { error } = await admin.auth.admin.updateUserById(userId, { password })
    if (error) throw new Error(error.message)

    console.log(`Done. Sign in with ${email} and the new password.`)
}

main().catch(error => {
    console.error('Failed:', error instanceof Error ? error.message : error)
    process.exit(1)
})
