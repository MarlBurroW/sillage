import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { haptic } from '../../lib/haptics'
import { useTranslate } from '../../lib/i18n'
import { cx } from '../ui'

const HOLD_MS = 900
/** How long a touch leaves the instructions visible. */
const HINT_MS = 2_500

/**
 * A phone in a pocket must stay unlocked for the browser to keep the microphone. This covers
 * everything in black, which costs an OLED screen almost nothing, and ignores touches until a
 * finger stays down.
 */
export function PocketLock({ onUnlock }: { onUnlock: () => void }) {
  const t = useTranslate()
  const root = useRef<HTMLDivElement>(null)
  // The conversation re-renders this while a finger is down: its timer must not start over.
  const unlock = useRef(onUnlock)
  unlock.current = onUnlock
  const [holding, setHolding] = useState(false)
  const [hint, setHint] = useState(true)

  useEffect(() => {
    // Also hides the status and navigation bars where the browser can (not on iPhone).
    root.current?.requestFullscreen?.({ navigationUI: 'hide' }).catch(() => {})
    return () => { if (document.fullscreenElement) void document.exitFullscreen().catch(() => {}) }
  }, [])

  useEffect(() => {
    if (!hint || holding) return
    const timer = setTimeout(() => setHint(false), HINT_MS)
    return () => clearTimeout(timer)
  }, [hint, holding])

  useEffect(() => {
    if (!holding) return
    const timer = setTimeout(() => {
      haptic('unlock')
      unlock.current()
    }, HOLD_MS)
    return () => clearTimeout(timer)
  }, [holding])

  return createPortal(
    <div
      ref={root}
      data-voice="pocket"
      // Dimmed under the finger like a button, the cover would let the page through.
      data-press="none"
      role="button"
      tabIndex={0}
      aria-label={t('voice.pocket.unlock')}
      className="fixed inset-0 z-[90] flex touch-none flex-col items-center justify-center gap-4 bg-black text-white/45 outline-none select-none [-webkit-touch-callout:none]"
      onPointerDown={() => { setHolding(true); setHint(true) }}
      onPointerUp={() => setHolding(false)}
      onPointerCancel={() => setHolding(false)}
      onKeyDown={(event) => {
        // React carries the event up to the mode behind, where Escape means something else.
        event.stopPropagation()
        if (event.key === 'Enter' || event.key === 'Escape') onUnlock()
      }}
      onContextMenu={(event) => event.preventDefault()}
    >
      <svg viewBox="0 0 64 64" className={cx('size-16 -rotate-90 transition-opacity duration-500', hint ? 'opacity-100' : 'opacity-0')} aria-hidden>
        <circle cx="32" cy="32" r="28" fill="none" stroke="currentColor" strokeWidth="2" opacity="0.35" />
        <circle
          cx="32" cy="32" r="28" fill="none" stroke="currentColor" strokeWidth="3" pathLength="1" strokeDasharray="1"
          style={{ strokeDashoffset: holding ? 0 : 1, transition: `stroke-dashoffset ${holding ? HOLD_MS : 150}ms linear` }}
        />
      </svg>
      <p className={cx('px-8 text-center text-sm transition-opacity duration-500', hint ? 'opacity-100' : 'opacity-0')}>{t('voice.pocket.unlock')}</p>
    </div>,
    document.body,
  )
}
