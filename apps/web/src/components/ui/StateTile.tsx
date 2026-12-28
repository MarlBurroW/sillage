import { useId, useState, type ReactNode, type Ref } from 'react'
import { cx } from './cx'

/** A page with nothing to show yet: what is missing, why it would be useful, and how to begin. */
export interface EmptyPage {
  /** The page's glyph at 22 px, or the logo of the CLI that is missing. */
  icon?: ReactNode
  title: string
  /** One sentence, 44 characters to a line. */
  text?: ReactNode
  /** The page's main action: the bar then has none. */
  action?: ReactNode
}

/** The drawing they share: a tile, a title, a sentence, one action. */
export function StateTile({ icon, title, text, action, alert = false, className, ref }: EmptyPage & { alert?: boolean; className?: string; ref?: Ref<HTMLDivElement> }) {
  const id = useId()
  return (
    <div ref={ref} role={alert ? 'alert' : undefined} className={cx('desk-state', className)} aria-labelledby={alert ? id : undefined}>
      {icon ? <span aria-hidden="true" className="desk-state-tile">{icon}</span> : null}
      <p id={id} className="desk-state-title">{title}</p>
      {text ? <div className="desk-state-text">{text}</div> : null}
      {action ? <div className="desk-state-action">{action}</div> : null}
    </div>
  )
}

/** The button keeps the focus and works while it tries: a second failure does not look like a dead one. */
export function useRetry(retry: () => unknown): { busy: boolean; run: () => void } {
  const [busy, setBusy] = useState(false)
  return {
    busy,
    run: () => {
      if (busy) return
      setBusy(true)
      void Promise.resolve(retry()).catch(() => undefined).finally(() => setBusy(false))
    },
  }
}
