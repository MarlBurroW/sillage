import { useContext, useId, useMemo, type ReactNode } from 'react'
import { usePhoneLayout } from '../../lib/viewport'
import { cx } from './cx'
import { FieldError } from './Field'
import { FieldContext, type FieldPlace } from './field-place'
import { InListContext } from './in-list'
import { InfoHint } from './InfoHint'

/**
 * A setting that is typed or chosen, as one line of a card: its name at the left, its field at the
 * right, 320 px wide at most. The field takes its name from the line: `Input`, `Select` without a
 * label, `PasswordField`, or any control through `FieldContext`.
 *
 *   <FieldRow label={t('…')} hint={t('…')} error={error}><Input value={name} onChange={…} /></FieldRow>
 *
 * `wide`: under its name and at full width, for a path, a prompt, what deserves its room. In a window,
 * fields stand under their name: `Field`, `Select`, or `FieldLabel` over anything else. On a phone
 * they all do.
 */
export function FieldRow({ label, detail, hint, error, status, wide = false, fit = false, icon, children }: {
  label: string
  /** A quieter line under the name. */
  detail?: ReactNode
  hint?: ReactNode
  error?: string | null | false
  /** Before the field: a `SaveSay`, where the field saves by itself. */
  status?: ReactNode
  wide?: boolean
  /** The control keeps its own width: a `Switch`, a `NumberField`, a `Segmented`. */
  fit?: boolean
  icon?: ReactNode
  children: ReactNode
}) {
  const id = useId()
  const phone = usePhoneLayout()
  const Item = useContext(InListContext) ? 'li' : 'div'
  const place = useMemo<FieldPlace>(() => ({ id, labelledBy: `${id}-label`, describedBy: error ? `${id}-error` : undefined, invalid: Boolean(error) }), [id, error])
  const name = <label id={`${id}-label`} htmlFor={id}>{label}</label>
  const field = <FieldContext value={place}>{children}</FieldContext>
  if (phone) return (
    <Item className="flex flex-col gap-1.5">
      <span className="flex items-center text-sm font-medium text-ink-soft">{name}{hint ? <InfoHint label={label}>{hint}</InfoHint> : null}</span>
      {field}
      {error ? <p id={`${id}-error`} className="text-xs sg-notice sg-notice-critical sg-notice-message">{error}</p> : detail ? <p className="text-xs text-ink-faint">{detail}</p> : null}
    </Item>
  )
  const words = (
    <div className="desk-row-main">
      <div className="desk-row-title"><span className="truncate">{name}</span>{hint ? <InfoHint label={label}>{hint}</InfoHint> : null}</div>
      {detail ? <div className="desk-row-detail"><span className="min-w-0">{detail}</span></div> : null}
    </div>
  )
  if (wide) return (
    <Item className="desk-long">
      {icon ? <span aria-hidden="true" className="desk-row-icon">{icon}</span> : null}
      <div className="flex items-center gap-4">{words}{status}</div>
      {field}
      {error ? <FieldError id={`${id}-error`}>{error}</FieldError> : null}
    </Item>
  )
  return (
    <Item className="desk-row desk-field-row" data-tall={detail ? '' : undefined} data-wrong={error ? '' : undefined}>
      {icon ? <span aria-hidden="true" className="desk-row-icon">{icon}</span> : null}
      {words}
      <div className="desk-row-ends">
        {status}
        <div className={cx('desk-row-field', fit && 'desk-row-fit')}>
          {field}
          {error ? <FieldError id={`${id}-error`}>{error}</FieldError> : null}
        </div>
      </div>
    </Item>
  )
}
