import { useEffect, useRef } from 'react'
import { voiceEngine } from '../../lib/voice/engine'
import { cx } from '../ui'
import { runMark, type MarkMood } from './voice-mark'

/** The logo moving with the conversation's two voices. Decorative: the words beside it say the same. */
export function VoiceMark({ mood, small = false, className }: { mood: MarkMood; small?: boolean; className?: string }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const halo = useRef<HTMLDivElement>(null)
  const current = useRef(mood)
  current.current = mood

  useEffect(() => runMark(canvas.current!, {
    small,
    read: () => ({ mood: current.current, ...voiceEngine.levels() }),
    onLevel: (level) => {
      if (!halo.current) return
      halo.current.style.opacity = String(0.28 + level * 0.72)
      halo.current.style.transform = `translate(-50%, -50%) scale(${0.82 + level * 0.3})`
    },
  }), [small])

  return (
    <div aria-hidden className={cx('relative', className)}>
      {small ? null : (
        <div
          ref={halo}
          className="absolute top-1/2 left-1/2 aspect-square w-[min(140%,40rem)] rounded-full bg-[radial-gradient(closest-side,color-mix(in_oklab,var(--sg-accent)_22%,transparent),transparent)] opacity-30 will-change-transform"
        />
      )}
      {/* The outline colour is only a way to hand the canvas its second colour from the theme. */}
      <canvas ref={canvas} className="absolute inset-0 size-full text-accent outline-ink-faint" />
    </div>
  )
}
