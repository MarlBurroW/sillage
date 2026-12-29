import type { ComponentPropsWithRef, MouseEvent, ReactNode } from 'react'
import { Link, type LinkProps, type To } from 'react-router-dom'
import { cx } from './cx'

type RowLinkProps = Omit<ComponentPropsWithRef<'button'>, 'title'> & {
  /** Its address: a link, that a middle click or ⌘ opens elsewhere. A button otherwise. */
  to?: To
  /** An address outside the app: it opens in a tab of its own. */
  href?: string
  replace?: boolean
  state?: unknown
  children: ReactNode
}

/** Words of the line were selected, not the line pressed. */
function selecting(event: MouseEvent<HTMLElement>): boolean {
  const selection = event.detail > 0 ? window.getSelection() : null
  const line = event.currentTarget.closest('.desk-row, .desk-tr, .desk-side-row') ?? event.currentTarget
  return selection?.isCollapsed === false && selection.containsNode(line, true)
}

/**
 * What a line opens, when the whole line opens it: the name is the link, its surface is the line and
 * its focus ring goes round the line. The line's own controls stay above it, and are pressed for
 * themselves. It goes in anything that carries `desk-row`, `desk-tr` or `desk-side-row`.
 */
export function RowLink({ to, href, replace, state, className, onClick, children, ...props }: RowLinkProps) {
  const shared = {
    ...props,
    className: cx('desk-open truncate', className),
    // Dragging over a line selects its words, as over any text.
    draggable: false,
    onClick: (event: MouseEvent<HTMLButtonElement>) => {
      if (selecting(event)) return event.preventDefault()
      onClick?.(event)
    },
  }
  if (href !== undefined) return <a {...(shared as unknown as ComponentPropsWithRef<'a'>)} href={href} target="_blank" rel="noopener noreferrer">{children}</a>
  return to !== undefined
    ? <Link {...(shared as unknown as LinkProps)} to={to} replace={replace} state={state}>{children}</Link>
    : <button type="button" {...shared}>{children}</button>
}
