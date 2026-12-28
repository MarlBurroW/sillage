import { useContext, useEffect, useId, useState, type ComponentPropsWithRef, type KeyboardEvent } from 'react'
import { numberKeypad } from '../../lib/field-kind'
import { cx } from './cx'
import { fieldBox } from './Field'
import { FieldContext } from './field-place'

/** What is written, as a number: null for nothing, undefined for what is none yet (« - », « 1e »). */
const read = (text: string): number | null | undefined => {
  if (text.trim() === '') return null
  const number = Number(text.replace(',', '.'))
  return Number.isFinite(number) ? number : undefined
}

/**
 * A number to type, with its unit inside. ↑ and ↓ change it by `step`, ten times that with ⇧; there
 * are no − and + keys. `onChange` tells each number as it is typed, as any field does: the form
 * knows at once that there is something to save. One out of `min` and `max` may be on its way to
 * another: it only counts, brought back within them, once left or confirmed by Enter. `null` when
 * it is emptied, where `optional`.
 */
export function NumberField({ value, onChange, label, unit, min = 0, max, step = 1, optional = false, invalid, className, ...props }: Omit<ComponentPropsWithRef<'input'>, 'value' | 'onChange' | 'min' | 'max' | 'step' | 'type'> & {
  value: number | null
  onChange: (value: number | null) => void
  /** Its name, where no `FieldRow` gives it one. */
  label?: string
  /** « Go », « min », « $ » */
  unit?: string
  min?: number
  max?: number
  step?: number
  /** May be left empty: no limit. */
  optional?: boolean
  invalid?: boolean
}) {
  const unitId = useId()
  const row = useContext(FieldContext)
  const wrong = invalid ?? row?.invalid ?? false
  const [text, setText] = useState(value === null ? '' : String(value))
  // « 2, » is already 2, and somebody is writing what comes after.
  useEffect(() => { setText((now) => read(now) === value ? now : value === null ? '' : String(value)) }, [value])
  const within = (number: number) => Math.min(max ?? Number.POSITIVE_INFINITY, Math.max(min, number))
  const settle = (typed: string) => {
    const number = read(typed) ?? null
    const next = number !== null ? within(number) : optional && typed.trim() === '' ? null : value
    setText(next === null ? '' : String(next))
    if (next !== value) onChange(next)
  }
  const type = (typed: string) => {
    setText(typed)
    const number = read(typed)
    if (number === undefined || number === value || (number === null ? !optional : number !== within(number))) return
    onChange(number)
  }
  const keys = (event: KeyboardEvent<HTMLInputElement>) => {
    props.onKeyDown?.(event)
    if (event.defaultPrevented) return
    if (event.key === 'Enter') return settle(event.currentTarget.value)
    if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return
    event.preventDefault()
    const from = Number(event.currentTarget.value.replace(',', '.')) || 0
    const by = (event.shiftKey ? 10 : 1) * step * (event.key === 'ArrowUp' ? 1 : -1)
    // Steps of a tenth would otherwise add up to 0.30000000000000004.
    settle(String(Number((from + by).toFixed(6))))
  }
  return (
    <span className={cx(fieldBox({ invalid: wrong }), 'desk-number w-32 cursor-text', className)}
      onPointerDown={(event) => {
        const field = event.currentTarget.querySelector('input')
        if (event.target === field) return
        event.preventDefault()
        field?.focus()
      }}>
      <input id={label ? undefined : row?.id} {...props} type="text" role="spinbutton" inputMode={numberKeypad(step, min)} autoComplete="off" aria-label={label} aria-describedby={[unit ? unitId : null, props['aria-describedby'] ?? row?.describedBy].filter(Boolean).join(' ') || undefined}
        aria-valuenow={value ?? undefined} aria-valuemin={min} aria-valuemax={max} aria-invalid={wrong || undefined}
        value={text} onChange={(event) => type(event.target.value)} onKeyDown={keys}
        onBlur={(event) => { props.onBlur?.(event); settle(event.target.value) }}
        className="bg-transparent text-sm text-ink outline-none placeholder:text-ink-faint" />
      {unit ? <span id={unitId}>{unit}</span> : null}
    </span>
  )
}
