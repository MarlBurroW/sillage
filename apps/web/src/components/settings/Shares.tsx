import type { ReactNode } from 'react'
import { Hint, Tooltip } from '../ui'

export interface Share {
  key: string
  label: string
  value: number
  /** That value, written. */
  size: string
  /** What it is made of, in the legend. */
  hint?: string
}

/**
 * What a whole is made of, on larger screens: up to three `Figure`s, one bar in as many parts, and
 * under it the name of each when they are the same kinds every time (`legend`). Sessions come and go:
 * those say their name under the pointer, and all together to a screen reader.
 */
export function ShareCard({ title, figures, shares, free, legend = false, empty }: {
  title: string
  figures: ReactNode
  shares: Share[]
  /** What is left, at the end of the bar. */
  free?: { value: number; label: string }
  legend?: boolean
  /** In the place of the bar while there is nothing to draw: a sentence, or what brings something. */
  empty?: ReactNode
}) {
  const drawn = shares.filter((share) => share.value > 0)
  return (
    <section aria-label={title} className="desk-group">
      <div className="desk-card desk-shares">
        <div className="desk-shares-figures">{figures}</div>
        {drawn.length > 0 ? (
          <div role="img" aria-label={shares.map(({ label, size }) => `${label} ${size}`).join(', ')} className="desk-shares-bar">
            {shares.map(({ key, label, value, size }, index) => value > 0
              ? <Tooltip key={key} label={<>{label}<span className="ml-2 tabular-nums opacity-70">{size}</span></>}><i data-part={legend ? index : 1} style={{ flexGrow: value }} /></Tooltip>
              : null)}
            {free && free.value > 0 ? <Tooltip label={free.label}><i style={{ flexGrow: free.value }} /></Tooltip> : null}
          </div>
        ) : typeof empty === 'string' ? <p className="mt-4 text-xs text-ink-faint">{empty}</p> : empty}
        {legend && drawn.length > 0 ? (
          <ul className="desk-shares-legend">
            {shares.map(({ key, label, size, hint }, index) => {
              const words = <span tabIndex={hint ? 0 : undefined}><i data-part={index} />{label}<b>{size}</b></span>
              return <li key={key}>{hint ? <Hint label={label} content={hint}>{words}</Hint> : words}</li>
            })}
          </ul>
        ) : null}
      </div>
    </section>
  )
}
