import type { ReactNode } from 'react'

/** How many: after a title, a tab, a heading. Amber only for what waits for the reader. */
export function Count({ tone, children }: { tone?: 'caution' | 'accent'; children: ReactNode }) {
  return <span className="desk-count" data-tone={tone}>{children}</span>
}
