import { useEffect, useState } from 'react'
import { useMediaQuery, usePhoneLayout } from '../../lib/viewport'
import { TooltipButton } from './Tooltip'
import { cx } from './cx'

interface SwitchProps {
  checked: boolean
  onCheckedChange: (checked: boolean) => void
  /** Required accessible name because switches contain no text. */
  label: string
  disabled?: boolean
}

/** Safari draws the system's own switch: its thumb follows the finger, and an iPhone ticks under it. */
const NATIVE = typeof HTMLInputElement !== 'undefined' && 'switch' in HTMLInputElement.prototype
/** How long a flipped switch waits for the setting to follow, before showing it did not. */
const ANSWER_MS = 1_000

/**
 * Immediate two-state setting. Unlike Disable buttons, switches show both the action and current
 * state, allowing cross-row comparison. Reserve for immediate application; saved forms should use
 * checkboxes.
 */
export function Switch(props: SwitchProps) {
  const touch = useMediaQuery('(pointer: coarse)')
  return touch && NATIVE ? <SystemSwitch {...props} /> : <DrawnSwitch {...props} />
}

/**
 * Most settings are saved before they come back changed. The thumb has already moved: it stays
 * where the finger left it meanwhile, instead of going back and forth.
 */
function SystemSwitch({ checked, onCheckedChange, label, disabled = false }: SwitchProps) {
  const [asked, setAsked] = useState<boolean | null>(null)
  useEffect(() => {
    if (disabled) return
    setAsked(null)
  }, [checked, disabled])
  useEffect(() => {
    if (asked === null || disabled) return
    const timer = setTimeout(() => setAsked(null), ANSWER_MS)
    return () => clearTimeout(timer)
  }, [asked, disabled])
  return (
    <label className="flex h-11 min-w-11 shrink-0 items-center justify-center">
      <input
        type="checkbox"
        {...{ switch: '' }}
        aria-label={label}
        checked={asked ?? checked}
        disabled={disabled}
        onChange={(event) => {
          setAsked(event.target.checked)
          onCheckedChange(event.target.checked)
        }}
        // A size of its own, as iOS 26 draws a wider one, over the next column of a table. The delay:
        // a save shorter than that does not flicker.
        className="m-0 h-[31px] w-[51px] accent-accent transition-opacity disabled:opacity-45 disabled:delay-300"
      />
    </label>
  )
}

function DrawnSwitch({ checked, onCheckedChange, label, disabled = false }: SwitchProps) {
  const phone = usePhoneLayout()
  // 32 by 20 and nothing around it, so that it ends where the words of the line do; its target is wider.
  if (!phone) return (
    <TooltipButton type="button" role="switch" aria-checked={checked} aria-label={label} title={label} disabled={disabled} onClick={() => onCheckedChange(!checked)} className="desk-switch" />
  )
  return (
    <TooltipButton
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={() => onCheckedChange(!checked)}
      className={cx(
        // Same target as IconButton: 44px on touch, denser with mouse.
        'flex size-11 shrink-0 items-center justify-center rounded-md md:h-7 md:w-9 pointer-coarse:size-11',
        'focus-visible:outline-2 focus-visible:outline-accent',
        'disabled:pointer-events-none disabled:opacity-45',
      )}
    >
      <span
        aria-hidden
        className={cx(
          'flex h-5 w-8 items-center rounded-full p-0.5 transition-colors',
          checked ? 'justify-end bg-accent' : 'bg-line-strong',
        )}
      >
        <span className="size-4 rounded-full bg-surface shadow-sm" />
      </span>
    </TooltipButton>
  )
}
