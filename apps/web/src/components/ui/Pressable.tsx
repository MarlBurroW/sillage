import type { ComponentPropsWithRef } from 'react'
import { Link, type LinkProps, type To } from 'react-router-dom'

export type PressableProps = Omit<ComponentPropsWithRef<'button'>, 'title'> & {
  /** Its address: a link. */
  to?: To
  /** An address outside the app: a link that opens in a tab of its own. */
  href?: string
  /** Of the link: takes the page's place, or carries something to the next. */
  replace?: boolean
  state?: unknown
}

/**
 * A link, a button, or a plain box, by what it is given to do. Everything else goes through, so that
 * it can be the trigger of a menu or carry data attributes.
 */
export function Pressable({ to, href, replace, state, ...props }: PressableProps) {
  if (href !== undefined) return <a {...(props as unknown as ComponentPropsWithRef<'a'>)} href={href} target="_blank" rel="noopener noreferrer" />
  if (to !== undefined) return <Link {...(props as unknown as LinkProps)} to={to} replace={replace} state={state} />
  // A trigger is recognised by what Radix adds to it.
  if (props.onClick || props['aria-haspopup'] || props.type) return <button type="button" {...props} />
  return <div {...(props as unknown as ComponentPropsWithRef<'div'>)} />
}
