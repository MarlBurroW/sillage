import { useContext, type ComponentPropsWithRef, type ReactNode } from 'react'
import { usePhoneLayout } from '../../lib/viewport'
import { FieldContext } from './field-place'
import { useOpeningFocus } from './Sheet'
import { cx } from './cx'

/**
 * Several lines of text in the box of a field: a note, a prompt, a description. Named like `Input`, by
 * its `FieldRow`, a `FieldLabel` or an `aria-label`.
 *
 * On larger screens alone: a phone gives such a field the room its screen has, so there it takes
 * nothing but the `phoneClassName` of its place.
 */
export function TextArea({ code = false, tall = false, invalid, className, phoneClassName, autoFocus = false, ...props }: ComponentPropsWithRef<'textarea'> & {
  /** What a machine reads: monospaced, no spelling. */
  code?: boolean
  /** All its window is for: as high as the screen allows, up to 360 px. */
  tall?: boolean
  invalid?: boolean
  phoneClassName?: string
}) {
  const phone = usePhoneLayout()
  const row = useContext(FieldContext)
  const mayFocus = useOpeningFocus()
  const wrong = invalid ?? row?.invalid ?? false
  return (
    <textarea
      rows={5} spellCheck={!code}
      {...(row ? { id: row.id, 'aria-describedby': row.describedBy } : null)}
      {...props}
      autoFocus={autoFocus && mayFocus}
      aria-invalid={wrong || undefined}
      data-code={code ? '' : undefined}
      data-tall={tall ? '' : undefined}
      className={phone ? phoneClassName : cx('desk-text', className)}
    />
  )
}

/** The same text as it will be read, in the same box: « Écrire » and « Aperçu » trade places and nothing moves. */
export function TextPreview({ label, children }: { label: string; children: ReactNode }) {
  return <div role="group" aria-label={label} tabIndex={0} className="desk-text-read">{children}</div>
}
