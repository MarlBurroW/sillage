import { useEffect, useRef, useState } from 'react'
import { formatClock } from '../../lib/format'
import { useTranslate } from '../../lib/i18n'
import { useSpokenLanguage } from '../../lib/user-settings'
import { PHRASES } from '../../lib/voice/phrases'
import type { DictationState } from '../../lib/voice/dictation'
import { cx } from '../ui'

const BAR_COUNT = 64
const BAR_INTERVAL_MS = 90
/** Any voice is above this; an open microphone in a quiet room stays under 0.1. */
const HEARD = 0.27
const SILENCE_WARNING_MS = 3_000

/**
 * The microphone during a dictation, in the toolbar: elapsed time and real sound levels. A meter
 * rather than decoration: flat bars while speaking reveal a wrong device, and a warning says so.
 * The words themselves are in the field.
 */
export function DictationStrip({ state, metered, takeLevel, className }: {
  state: DictationState
  /** Off when the sound levels are unknown: flat bars would tell of a dead microphone. */
  metered: boolean
  /** Loudest sound since the last call. */
  takeLevel: () => number
  className?: string
}) {
  const t = useTranslate()
  const language = useSpokenLanguage()
  const [bars, setBars] = useState<number[]>(() => Array<number>(BAR_COUNT).fill(0))
  const [elapsed, setElapsed] = useState(0)
  const heard = useRef(false)
  const recording = state === 'recording'

  useEffect(() => {
    if (!recording) return
    const started = performance.now()
    const timer = setInterval(() => {
      const level = takeLevel()
      if (level >= HEARD) heard.current = true
      setBars((current) => [...current.slice(1), level])
      setElapsed(performance.now() - started)
    }, BAR_INTERVAL_MS)
    return () => clearInterval(timer)
  }, [recording, takeLevel])

  return (
    <div data-holds-page role="status" aria-label={t('composer.dictate.recording')} className={cx('flex items-center gap-2 px-1', className)}>
      <span className={cx('size-2 shrink-0 rounded-full bg-critical', recording ? 'animate-pulse' : 'opacity-40')} />
      <span className="shrink-0 text-xs text-ink-soft tabular-nums">
        {formatClock(elapsed)}
      </span>
      {!recording ? (
        // Late: the last words usually come before anyone could read it.
        <span className="min-w-0 animate-[sg-voice-in_200ms_ease-out_400ms_both] truncate text-xs text-ink-soft">
          {t(state === 'correcting' ? 'composer.dictate.correcting' : 'composer.dictate.transcribing')}
        </span>
      ) : !metered ? (
        <span className="min-w-0 truncate text-xs text-ink-soft">{t('composer.dictate.listening', { language: PHRASES[language].name })}</span>
      ) : !heard.current && elapsed >= SILENCE_WARNING_MS ? (
        <span className="min-w-0 truncate text-xs text-caution">{t('composer.dictate.silent')}</span>
      ) : (
        // The newest ones stay in sight, however narrow.
        <span aria-hidden className="flex h-6 max-w-96 min-w-0 flex-1 items-center justify-end gap-[3px] overflow-hidden">
          {bars.map((level, index) => (
            <span
              key={index}
              className={cx('w-[3px] shrink-0 rounded-full transition-[height] duration-75', level > 0.1 ? 'bg-accent' : 'bg-line-strong')}
              style={{ height: `${Math.max(12, level * 100)}%` }}
            />
          ))}
        </span>
      )}
    </div>
  )
}
