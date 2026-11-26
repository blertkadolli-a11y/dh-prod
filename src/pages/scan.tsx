import type { FC, FormEvent, ReactNode } from 'react'
import type { GetServerSideProps } from 'next'
import type { ForbiddenProps, StaffPageProps } from '@/lib/ticketing/auth'
import type { CheckInResult, StaffRole } from '@/types/ticketing'

import { Camera, CameraOff, Loader2, ScanLine } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'

import { AdminShell } from '@/components/ticketing/admin-shell'
import { ScanResult } from '@/components/ticketing/scan-result'
import { Forbidden } from '@/components/ticketing/forbidden'
import { SelectField } from '@/components/ui/field'
import { Notice } from '@/components/ticketing/notice'
import { useTicketingCopy } from '@/hooks/use-ticketing-copy'
import { requireStaffPage } from '@/lib/ticketing/auth'
import { supabaseAdmin } from '@/lib/ticketing/supabase'
import { formatDateTimeShort } from '@/lib/ticketing/format'

import { TICKETING } from '@/constants/ticketing'

/**
 * /scan — door check-in for staff and admins.
 *
 * Camera decoding runs in the browser (@zxing/browser); the verdict comes from
 * one POST to /api/scan/check-in, which performs the atomic check-in. The
 * screen then turns fully green or red. The same QR is ignored for a few
 * seconds after a verdict, so a phone still pointed at a ticket that just went
 * green does not immediately rescan it and flash "already used".
 */

interface ScanScreening {
    id: string
    city: string
    venue: string
    starts_at: string
    timezone: string
}

interface ScanPageProps {
    screenings: ScanScreening[]
}

type Props = (ScanPageProps & StaffPageProps) | ForbiddenProps

const STORAGE_KEY = 'dh-scan-screening'
const SAME_CODE_COOLDOWN_MS = 6000
const NATIVE_SCAN_INTERVAL_MS = 120

/** Whatever is decoding the camera feed; stopping it also releases the camera. */
interface CameraControls {
    stop: () => void
}

/** The browser's built-in Shape Detection API (Chrome on Android, Edge, …). */
interface NativeBarcodeDetector {
    detect: (source: HTMLVideoElement) => Promise<{ rawValue: string }[]>
}

interface NativeBarcodeDetectorClass {
    new (options: { formats: string[] }): NativeBarcodeDetector
    getSupportedFormats?: () => Promise<string[]>
}

const CAMERA = { video: { facingMode: { ideal: 'environment' } }, audio: false } as const

/**
 * Decodes QR codes from the rear camera.
 *
 * Prefers the platform's native BarcodeDetector where it exists: it is the
 * OS's own (ML-based) decoder and copes far better with glare, low light and
 * angled phone screens. Elsewhere — notably iOS Safari — falls back to zxing
 * with TRY_HARDER, which raised the per-frame decode rate of noisy
 * camera-like frames from ~88% to ~95% in testing.
 */
const startDecoder = async (video: HTMLVideoElement, onCode: (text: string) => void): Promise<CameraControls> => {
    const Native = (window as unknown as { BarcodeDetector?: NativeBarcodeDetectorClass }).BarcodeDetector
    const nativeQr = Native && (await Native.getSupportedFormats?.().catch((): string[] => []))?.includes('qr_code')

    if (Native && nativeQr) {
        const stream = await navigator.mediaDevices.getUserMedia(CAMERA)
        video.srcObject = stream
        await video.play()

        const detector = new Native({ formats: ['qr_code'] })
        let active = true

        const tick = async () => {
            if (!active) return

            try {
                const [code] = await detector.detect(video)
                if (code?.rawValue) onCode(code.rawValue)
            } catch {
                // A frame that fails to decode is normal; try the next one.
            }

            if (active) setTimeout(tick, NATIVE_SCAN_INTERVAL_MS)
        }

        void tick()

        return {
            stop: () => {
                active = false
                stream.getTracks().forEach(track => track.stop())
                video.srcObject = null
            }
        }
    }

    const [{ BrowserQRCodeReader }, { DecodeHintType }] = await Promise.all([
        import('@zxing/browser'),
        import('@zxing/library')
    ])

    const reader = new BrowserQRCodeReader(
        new Map([[DecodeHintType.TRY_HARDER, true]]),
        { delayBetweenScanAttempts: 80, delayBetweenScanSuccess: 300 }
    )

    return reader.decodeFromConstraints(CAMERA, video, decoded => {
        if (decoded) onCode(decoded.getText())
    })
}

export const getServerSideProps: GetServerSideProps<Props> = context =>
    requireStaffPage<ScanPageProps>(context, ['staff', 'admin'], async () => {
        // From six hours ago (late arrivals) onwards.
        const since = new Date(Date.now() - 6 * 60 * 60 * 1000).toISOString()

        const { data, error } = await supabaseAdmin()
            .from('screenings')
            .select('id, city, venue, starts_at, timezone')
            .eq('status', 'published')
            .gte('starts_at', since)
            .order('starts_at')
            .limit(50)

        if (error) throw new Error(error.message)

        return { props: { screenings: (data ?? []) as ScanScreening[] } }
    })

/** Short confirmation tones; the door is loud, the phone may be in a pocket. */
const beep = (context: AudioContext | null, ok: boolean) => {
    if (!context) return

    const tones = ok ? [880] : [220, 180]

    tones.forEach((frequency, index) => {
        const oscillator = context.createOscillator()
        const gain = context.createGain()
        const start = context.currentTime + index * 0.18

        oscillator.frequency.value = frequency
        oscillator.type = ok ? 'sine' : 'square'
        gain.gain.setValueAtTime(0.18, start)
        gain.gain.exponentialRampToValueAtTime(0.001, start + (ok ? 0.15 : 0.16))
        oscillator.connect(gain).connect(context.destination)
        oscillator.start(start)
        oscillator.stop(start + 0.2)
    })
}

const Scanner: FC<ScanPageProps & { staff: { email: string; role: StaffRole } }> = ({ screenings, staff }): ReactNode => {
    const { lang, tc } = useTicketingCopy()

    const videoRef = useRef<HTMLVideoElement>(null)
    const controlsRef = useRef<CameraControls | null>(null)
    const audioRef = useRef<AudioContext | null>(null)
    const busyRef = useRef(false)
    const lastRef = useRef<{ code: string; at: number }>({ code: '', at: 0 })
    const dismissTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

    const [screeningId, setScreeningId] = useState('')
    const [cameraOn, setCameraOn] = useState(false)
    const [cameraError, setCameraError] = useState(false)
    const [manual, setManual] = useState('')
    const [checking, setChecking] = useState(false)
    const [result, setResult] = useState<CheckInResult | null>(null)
    const [message, setMessage] = useState<string | null>(null)
    const [counts, setCounts] = useState<{ sold: number; checkedIn: number } | null>(null)

    const screening = screenings.find(item => item.id === screeningId)

    // Remember the screening across reloads on this phone.
    useEffect(() => {
        try {
            const stored = window.localStorage.getItem(STORAGE_KEY)
            if (stored && screenings.some(item => item.id === stored)) setScreeningId(stored)
            else if (screenings.length === 1) setScreeningId(screenings[0].id)
        } catch {
            // Private mode: just pick nothing.
        }
    }, [screenings])

    const chooseScreening = (id: string) => {
        setScreeningId(id)
        setCounts(null)

        try {
            window.localStorage.setItem(STORAGE_KEY, id)
        } catch {
            // Not persisting is fine.
        }
    }

    const refreshCounts = useCallback(async () => {
        if (!screeningId) return

        try {
            const response = await fetch(`/api/scan/stats?screeningId=${screeningId}`)
            if (response.ok) setCounts(await response.json())
        } catch {
            // The counter is informational; the next poll will catch up.
        }
    }, [screeningId])

    useEffect(() => {
        void refreshCounts()
        const timer = setInterval(refreshCounts, TICKETING.scanStatsPollMs)

        return () => clearInterval(timer)
    }, [refreshCounts])

    const dismiss = useCallback(() => {
        if (dismissTimer.current) clearTimeout(dismissTimer.current)
        lastRef.current.at = Date.now()
        setResult(null)
        busyRef.current = false
    }, [])

    const check = useCallback(async (raw: string) => {
        const code = raw.trim()
        if (!code || !screeningId || busyRef.current) return

        const now = Date.now()
        if (code === lastRef.current.code && now - lastRef.current.at < SAME_CODE_COOLDOWN_MS) return

        busyRef.current = true
        lastRef.current = { code, at: now }
        setChecking(true)
        setMessage(null)

        try {
            const response = await fetch('/api/scan/check-in', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ screeningId, code })
            })

            if (response.status === 401) {
                window.location.assign('/admin/login?next=/scan')

                return
            }

            if (response.status === 429) {
                setMessage(tc.scan.rateLimited)
                busyRef.current = false

                return
            }

            if (!response.ok) throw new Error(String(response.status))

            const verdict = await response.json() as CheckInResult
            const ok = verdict.result === 'valid'

            setResult(verdict)
            setManual('')
            beep(audioRef.current, ok)
            navigator.vibrate?.(ok ? 80 : [120, 80, 120])

            dismissTimer.current = setTimeout(dismiss, ok ? TICKETING.scanResultMs : TICKETING.scanResultMs * 2)
            void refreshCounts()
        } catch {
            setMessage(tc.scan.networkError)
            busyRef.current = false
            // Let the same code be retried immediately after a network error.
            lastRef.current = { code: '', at: 0 }
        } finally {
            setChecking(false)
        }
    }, [screeningId, tc, dismiss, refreshCounts])

    // The decoder callback is created once; route it to the latest `check`.
    const checkRef = useRef(check)
    checkRef.current = check

    const stopCamera = useCallback(() => {
        controlsRef.current?.stop()
        controlsRef.current = null
        setCameraOn(false)
    }, [])

    const startCamera = async () => {
        setCameraError(false)

        // Audio may only start from a user gesture — this click is it.
        if (!audioRef.current && typeof AudioContext !== 'undefined') audioRef.current = new AudioContext()

        try {
            if (!videoRef.current) return

            controlsRef.current = await startDecoder(videoRef.current, text => void checkRef.current(text))
            setCameraOn(true)
        } catch (error) {
            console.warn('[scan] camera failed', error)
            setCameraError(true)
            setCameraOn(false)
        }
    }

    useEffect(() => stopCamera, [stopCamera])

    const submitManual = (event: FormEvent) => {
        event.preventDefault()
        lastRef.current = { code: '', at: 0 }
        void check(manual)
    }

    return (
        <AdminShell title={tc.scan.title} staff={staff}>
            <div className='grid gap-6 lg:grid-cols-[1fr_22rem] lg:gap-10'>
                <div className='flex flex-col gap-5'>
                    {screenings.length === 0 ? (
                        <Notice>{tc.scan.noScreenings}</Notice>
                    ) : (
                        <SelectField
                            id='screening'
                            label={tc.scan.chooseScreening}
                            value={screeningId}
                            options={[
                                { value: '', label: '—' },
                                ...screenings.map(item => ({
                                    value: item.id,
                                    label: `${item.city} · ${item.venue} · ${formatDateTimeShort(item.starts_at, item.timezone, lang)}`
                                }))
                            ]}
                            onChange={chooseScreening}
                        />
                    )}

                    {/* Live counter */}
                    {screening && (
                        <div aria-live='polite' className='grid grid-cols-2 gap-px overflow-hidden rounded-2xl border border-border bg-border'>
                            <div className='flex flex-col gap-1 bg-card p-5'>
                                <span className='type-meta text-foreground/55'>{tc.scan.checkedIn}</span>
                                <span className='type-display text-5xl text-foreground tabular-nums'>{counts?.checkedIn ?? '–'}</span>
                            </div>
                            <div className='flex flex-col gap-1 bg-card p-5'>
                                <span className='type-meta text-foreground/55'>{tc.scan.sold}</span>
                                <span className='type-display text-5xl text-foreground/60 tabular-nums'>{counts?.sold ?? '–'}</span>
                            </div>
                        </div>
                    )}

                    {/* Camera */}
                    <div className='relative aspect-square w-full overflow-hidden rounded-3xl border border-border bg-black sm:aspect-video'>
                        <video
                            ref={videoRef}
                            muted
                            playsInline
                            aria-label={tc.scan.aim}
                            className={cameraOn ? 'h-full w-full object-cover' : 'hidden'}
                        />

                        {cameraOn ? (
                            <div aria-hidden='true' className='pointer-events-none absolute inset-0 flex items-center justify-center'>
                                <div className='aspect-square w-3/5 max-w-72 rounded-3xl border-2 border-white/80 shadow-[0_0_0_9999px_rgba(0,0,0,0.35)]' />
                            </div>
                        ) : (
                            <div className='absolute inset-0 flex flex-col items-center justify-center gap-4 p-6 text-center'>
                                <ScanLine aria-hidden='true' className='size-12 text-foreground/40' />
                                <span className='type-meta text-foreground/55'>{tc.scan.aim}</span>
                            </div>
                        )}

                        {checking && (
                            <div className='absolute inset-x-0 bottom-0 flex items-center justify-center gap-2 bg-black/70 py-3'>
                                <Loader2 aria-hidden='true' className='size-4 animate-spin text-white' />
                                <span className='type-meta text-white'>{tc.scan.checking}</span>
                            </div>
                        )}
                    </div>

                    <button
                        type='button'
                        onClick={cameraOn ? stopCamera : startCamera}
                        disabled={!screeningId}
                        className='flex min-h-14 w-full cursor-pointer items-center justify-center gap-2.5 rounded-full bg-primary px-7 py-5 text-primary-foreground transition-colors duration-300 hover:bg-primary-bright disabled:cursor-not-allowed disabled:opacity-40 focus-visible:ring-2 focus-visible:ring-primary-bright focus-visible:ring-offset-2 focus-visible:ring-offset-background focus-visible:outline-none'
                    >
                        {cameraOn ? <CameraOff aria-hidden='true' className='size-5' /> : <Camera aria-hidden='true' className='size-5' />}
                        <span className='type-meta'>{cameraOn ? tc.scan.stopCamera : tc.scan.startCamera}</span>
                    </button>

                    {cameraError && <Notice tone='error'>{tc.scan.cameraError}</Notice>}
                    {message && <Notice tone='error'>{message}</Notice>}
                </div>

                {/* Manual fallback */}
                <form onSubmit={submitManual} className='flex flex-col gap-4 self-start rounded-3xl border border-border bg-card p-6'>
                    <label htmlFor='manual-code' className='type-meta text-foreground/55'>{tc.scan.manual}</label>
                    <input
                        id='manual-code'
                        value={manual}
                        onChange={event => setManual(event.target.value)}
                        placeholder={tc.scan.manualPlaceholder}
                        autoComplete='off'
                        autoCapitalize='characters'
                        spellCheck={false}
                        inputMode='text'
                        className='w-full rounded-2xl border border-border bg-background px-5 py-4 font-mono text-lg tracking-widest text-foreground uppercase placeholder:text-foreground/25 focus-visible:border-primary focus-visible:outline-none'
                    />
                    <button
                        type='submit'
                        disabled={!screeningId || !manual.trim() || checking}
                        className='type-meta flex min-h-12 cursor-pointer items-center justify-center rounded-full border border-border px-6 py-4 text-foreground transition-colors duration-300 hover:border-primary disabled:cursor-not-allowed disabled:opacity-40 focus-visible:ring-2 focus-visible:ring-primary-bright focus-visible:outline-none'
                    >
                        {tc.scan.check}
                    </button>
                </form>
            </div>

            {result && screening && <ScanResult result={result} timezone={screening.timezone} onDismiss={dismiss} />}
        </AdminShell>
    )
}

const ScanPage: FC<Props> = (props): ReactNode =>
    'forbidden' in props ? <Forbidden email={props.email} /> : <Scanner screenings={props.screenings} staff={props.staff} />

export default ScanPage
