import { Check, Minus } from 'lucide-react'
import type { ComponentPropsWithRef, ReactNode } from 'react'
import { cx } from './cx'

/**
 * A choice kept with the rest of a form, or one line among several: what applies at once is a
 * `Switch`. The system's own box is not used: it follows neither the theme nor the contrast.
 */
export function CheckBox({ checked, onChange, label, children, className, ...props }: Omit<ComponentPropsWithRef<'button'>, 'onChange' | 'children'> & {
  /** `mixed` over a list of which only some are ticked. */
  checked: boolean | 'mixed'
  onChange: (checked: boolean) => void
  /** Its name, when nothing is written beside it. */
  label?: string
  children?: ReactNode
}) {
  return (
    <button type="button" role="checkbox" aria-checked={checked} aria-label={label} {...props} data-bare={children ? undefined : ''}
      className={cx('desk-check', className)} onClick={(event) => { props.onClick?.(event); if (!event.defaultPrevented) onChange(checked !== true) }}>
      <span aria-hidden="true" className="desk-box">{checked === 'mixed' ? <Minus size={12} strokeWidth={3} /> : checked ? <Check size={12} strokeWidth={3} /> : null}</span>
      {children ? <span className="min-w-0">{children}</span> : null}
    </button>
  )
}
