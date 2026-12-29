import { CircleAlert } from 'lucide-react'
import { useContext, useId, type ComponentPropsWithRef, type ReactNode } from 'react'
import { usePhoneLayout } from '../../lib/viewport'
import { cx } from './cx'
import { FieldContext } from './field-place'
import { InfoHint } from './InfoHint'
import { useOpeningFocus } from './Sheet'
import { fieldAttributes, kindOfType, numberKeypad, type FieldKind } from '../../lib/field-kind'

// With the ref: a form can return focus to its field, as sign-in does after a refused password.
export interface FieldProps extends Omit<ComponentPropsWithRef<'input'>, 'id'> {
  label: string
  /** What it takes, for the keyboard of a phone (lib/field-kind.ts). Read from `type` when that says it. */
  kind?: FieldKind
  /** Under it, for as long as it is there: what one has to know to fill it. */
  hint?: string
  /** What it is for: behind an info icon on larger screens, under it on a phone. */
  explain?: string
  error?: string
  /** Said after its name: « facultatif ». Quieter on larger screens, in brackets on a phone. */
  optional?: string
  icon?: ReactNode
  /** Control at the end of the box, such as the button that reveals a password. */
  trailing?: ReactNode
}

/** The box of a field, for an input that carries its name some other way than a visible label. */
export const inputClass =
  'tap-target min-w-0 rounded-md border border-(--sg-field-line) bg-(--sg-field) px-3 text-sm text-ink outline-none ' +
  'transition-colors placeholder:text-ink-faint hover:border-(--sg-field-line-over) focus:border-accent focus:shadow-(--sg-field-ring) disabled:opacity-6 roomy:disabled:opacity-450 roomy:disabled:opacity-45 ' +
  'roomy:aria-invalid:border-critical roomy:aria-invalid:shadow-none'

/** The same box around an input and what goes with it: an icon, a unit, a button. */
export const fieldBox = ({ invalid = false }: { invalid?: boolean } = {}) => cx(
  'tap-target flex items-center gap-2 rounded-md border bg-(--sg-field) px-3 transition-colors roomy:has-[input:disabled]:pointer-events-none roomy:has-[input:disabled]:opacity-45',
  invalid ? 'border-critical phone:focus-within:border-accent'
    : 'border-(--sg-field-line) hover:border-(--sg-field-line-over) focus-within:border-accent focus-within:shadow-(--sg-field-ring)',
)

export function Field({ label, hint: under, explain, error, optional, ...props }: FieldProps) {
  const id = useId()
  const phone = usePhoneLayout()
  const hint = under ?? (phone ? explain : undefined)
  const describedBy = error ? `${id}-error` : hint ? `${id}-hint` : undefined

  return (
    <div className="desk-control flex flex-col gap-1.5">
      {phone || !(explain || optional) ? (
        <label htmlFor={id} className="text-sm font-medium text-ink-soft roomy:text-ink">
          {optional ? `${label} (${optional})` : label}
        </label>
      ) : (
        <span className="desk-label mb-0">
          <label htmlFor={id}>{label}</label>
          {optional ? <span className="font-normal text-ink-faint">{optional}</span> : null}
          {explain ? <InfoHint label={label}>{explain}</InfoHint> : null}
        </span>
      )}

      <Input {...props} id={id} aria-describedby={describedBy} invalid={Boolean(error)} />

      {error ? phone ? (
        <p id={`${id}-error`} className="text-xs sg-notice sg-notice-critical sg-notice-message">
          {error}
        </p>
      ) : <FieldError id={`${id}-error`}>{error}</FieldError> : hint ? (
        <p id={`${id}-hint`} className="text-xs text-ink-faint">
          {hint}
        </p>
      ) : null}
    </div>
  )
}

/** The field without its name: in a `FieldRow`, which gives it one, or with an `aria-label`. */
export function Input({ kind, icon, trailing, invalid, className, autoFocus = false, ...props }: Omit<FieldProps, 'label' | 'hint' | 'error' | 'optional'> & { id?: string; invalid?: boolean }) {
  const mayFocus = useOpeningFocus()
  const row = useContext(FieldContext)
  const wrong = invalid ?? row?.invalid ?? false
  return (
    <div className={fieldBox({ invalid: wrong })}>
      {icon ? <span className="shrink-0 text-ink-faint">{icon}</span> : null}
      <input
        {...fieldAttributes(kind ?? kindOfType(props.type))}
        {...(props.type === 'number' ? { inputMode: numberKeypad(props.step, props.min) } : null)}
        {...(row ? { id: row.id, 'aria-describedby': row.describedBy } : null)}
        {...props}
        autoFocus={autoFocus && mayFocus}
        aria-invalid={wrong ? true : undefined}
        className={cx(
          'min-w-0 flex-1 bg-transparent text-sm text-ink outline-none',
          'placeholder:text-ink-faint',
          className,
        )}
      />
      {trailing}
    </div>
  )
}

/**
 * What is wrong with a field, under it, on larger screens. One line stands in the 16 px kept between
 * two fields, so that the next one does not move; only a longer one takes room of its own.
 */
export function FieldError({ id, children }: { id?: string; children: ReactNode }) {
  return <p id={id} role="alert" className="desk-under" data-wrong=""><CircleAlert size={12} aria-hidden="true" /><span>{children}</span></p>
}

/** The name of a field, over it, on larger screens: `Field` and `Select` have theirs. */
export function FieldLabel({ htmlFor, hint, optional, action, children }: {
  htmlFor?: string
  hint?: ReactNode
  /** Said after the name, quieter: « facultatif ». */
  optional?: string
  /** At the end of its line: `Button size="low"`. */
  action?: ReactNode
  children: string
}) {
  const Name = htmlFor ? 'label' : 'span'
  return (
    <div className="desk-label">
      <Name htmlFor={htmlFor}>{children}</Name>
      {optional ? <span className="font-normal text-ink-faint">{optional}</span> : null}
      {hint ? <InfoHint label={children}>{hint}</InfoHint> : null}
      {action ? <span className="desk-label-end">{action}</span> : null}
    </div>
  )
}
