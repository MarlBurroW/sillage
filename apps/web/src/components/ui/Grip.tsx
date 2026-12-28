import type { ComponentPropsWithRef, KeyboardEvent } from 'react'
import { RESIZE_HANDLE, resizeHandle } from '../../lib/resize-handle'
import { cx } from './cx'

/**
 * The edge of a column or of a panel, taken to change its width: a line shows under the pointer or
 * with the focus. ← → move it by 16 px, Home and End go to its limits, a double click or Enter gives
 * the first width back. Its place is the caller's.
 */
export function Grip({ label, value, min, max, reset, widthAt, onChange, className, ...props }: Omit<ComponentPropsWithRef<'div'>, 'onChange'> & {
  label: string
  value: number
  min: number
  max: number
  /** The width it had at first. */
  reset: number
  /** The width the pointer asks for, at this place of the window. */
  widthAt: (clientX: number) => number
  /** `settled` once the gesture ends: only then is it worth keeping. */
  onChange: (width: number, settled: boolean) => void
}) {
  const within = (width: number) => Math.round(Math.min(max, Math.max(min, width)))
  const handle = resizeHandle({ widthAt, current: () => value, apply: (width, persist) => onChange(within(width), persist) })
  const keys = (event: KeyboardEvent<HTMLDivElement>) => {
    const width = event.key === 'Home' ? min : event.key === 'End' ? max : event.key === 'Enter' ? reset : null
    if (width === null) return handle.onKeyDown(event)
    event.preventDefault()
    onChange(within(width), true)
  }
  return (
    <div {...props} role="separator" aria-orientation="vertical" aria-label={label} aria-valuenow={Math.round(value)} aria-valuemin={min} aria-valuemax={max} tabIndex={0}
      onPointerDown={handle.onPointerDown} onKeyDown={keys} onDoubleClick={() => onChange(within(reset), true)} className={cx('absolute inset-y-0 z-5', RESIZE_HANDLE, className)} />
  )
}
