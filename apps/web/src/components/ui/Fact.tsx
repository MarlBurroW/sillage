import type { ReactNode } from 'react'

/**
 * One labeled fact of an object's card, inside a `<dl>`: the label faint, the value beside it. The
 * task cards and a notification's page share it, so their facts read alike.
 */
export function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 gap-2">
      <dt className="shrink-0 text-ink-faint">{label}</dt>
      <dd data-selectable className="min-w-0 break-words">{children}</dd>
    </div>
  )
}
