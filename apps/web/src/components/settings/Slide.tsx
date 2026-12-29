import type { CSSProperties } from 'react'
import { cx } from '../ui'

/**
 * A setting one slides to its value, on larger screens: the track says how far, its value stands at
 * its end in a place of its own. Arrows move it by `step`. A phone keeps the slider of its system.
 */
export function Slide({ label, value, min, max, step, text, hue = false, disabled, onChange, className }: {
  label: string
  value: number
  min: number
  max: number
  step: number
  /** The value in words, read by a screen reader too: « 60 % », « Auto ». */
  text: string
  /** Its track is the wheel of hues. */
  hue?: boolean
  disabled?: boolean
  onChange: (value: number) => void
  className?: string
}) {
  return (
    <span className={cx('desk-slide', className)}>
      <input type="range" data-hue={hue ? '' : undefined} aria-label={label} aria-valuetext={text} min={min} max={max} step={step} value={value} disabled={disabled}
        onChange={(event) => onChange(Number(event.target.value))}
        style={{ '--desk-slide': `${((value - min) / (max - min)) * 100}%` } as CSSProperties} />
      <output className="tabular-nums">{text}</output>
    </span>
  )
}
