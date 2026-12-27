import { useId, type ComponentPropsWithRef, type ReactNode } from 'react'
import { cx } from './cx'
import { useOpeningFocus } from './Sheet'
import { fieldAttributes, kindOfType, numberKeypad, type FieldKind } from '../../lib/field-kind'

// With the ref: a form can return focus to its field, as sign-in does after a refused password.
export interface FieldProps extends Omit<ComponentPropsWithRef<'input'>, 'id'> {
  label: string
  /** What it takes, for the keyboard of a phone (lib/field-kind.ts). Read from `type` when that says it. */
  kind?: FieldKind
  hint?: string
  error?: string
  icon?: ReactNode
  /** Control at the end of the box, such as the button that reveals a password. */
  trailing?: ReactNode
}

/** The box of a field, for an input that carries its name some other way than a visible label. */
export const inputClass =
  'tap-target min-w-0 rounded-md border border-line bg-sunken px-3 text-sm text-ink outline-none ' +
  'transition-colors placeholder:text-ink-faint hover:border-line-strong focus:border-accent disabled:opacity-60'

export function Field({ label, kind, hint, error, icon, trailing, className, autoFocus = false, ...props }: FieldProps) {
  const id = useId()
  const mayFocus = useOpeningFocus()
  const describedBy = error ? `${id}-error` : hint ? `${id}-hint` : undefined

  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-sm font-medium text-ink-soft">
        {label}
      </label>

      <div
        className={cx(
          'tap-target flex items-center gap-2 rounded-md border bg-sunken px-3',
          'transition-colors focus-within:border-accent',
          error ? 'border-critical' : 'border-line hover:border-line-strong',
        )}
      >
        {icon ? <span className="shrink-0 text-ink-faint">{icon}</span> : null}
        <input
          {...fieldAttributes(kind ?? kindOfType(props.type))}
          {...(props.type === 'number' ? { inputMode: numberKeypad(props.step, props.min) } : null)}
          {...props}
          autoFocus={autoFocus && mayFocus}
          id={id}
          aria-describedby={describedBy}
          aria-invalid={error ? true : undefined}
          className={cx(
            'min-w-0 flex-1 bg-transparent text-sm text-ink outline-none',
            'placeholder:text-ink-faint',
            className,
          )}
        />
        {trailing}
      </div>

      {error ? (
        <p id={`${id}-error`} className="text-xs sg-notice sg-notice-critical sg-notice-message">
          {error}
        </p>
      ) : hint ? (
        <p id={`${id}-hint`} className="text-xs text-ink-faint">
          {hint}
        </p>
      ) : null}
    </div>
  )
}
