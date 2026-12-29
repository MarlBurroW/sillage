import type { ReactNode } from 'react'
import type { AwaitedCount } from '../../lib/awaited-count'

/** How many: after a title, a tab, a heading. Amber only for what waits for the reader. */
export function Count({ tone, children }: { tone?: 'caution' | 'accent'; children: ReactNode | AwaitedCount }) {
  if (typeof children === 'object' && children !== null && 'awaited' in children) return <span className="desk-count" data-awaited={children.awaited}>{children.awaited}</span>
  return <span className="desk-count" data-tone={tone}>{children}</span>
}
