import type { ReactNode } from 'react'

/** A few lines about the pull request, under a name of their own. */
export function SideSection({ title, aside, children }: { title: string; aside?: ReactNode; children: ReactNode }) {
  return (
    <section aria-label={title} className="min-w-0">
      <h2 className="mb-1 flex h-7 items-center justify-between border-b border-line text-xs font-medium text-ink-soft">{title}{aside}</h2>
      <ul>{children}</ul>
    </section>
  )
}

/** One line of a section, whether it is a link or a button. */
export const SIDE_LINE = '-mx-2 flex h-7 w-[calc(100%+1rem)] min-w-0 items-center gap-2 rounded-sm px-2 text-left text-13 text-ink-soft hover:bg-surface-high hover:text-ink pointer-coarse:h-11'
