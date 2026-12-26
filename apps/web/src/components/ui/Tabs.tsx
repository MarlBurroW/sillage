import { useId, type ReactNode } from 'react'
import { cx } from './cx'

/** Sections of one panel, each reachable without scrolling past another. Arrow keys move between tabs. */
export function Tabs<T extends string>({ label, tabs, value, onChange, pinned = true, dense = false, children }: {
  label: string
  tabs: { value: T; label: string }[]
  value: T
  onChange: (value: T) => void
  /** Keeps the tab list in view while its panel scrolls. Off where the panel is the whole page: there the list would cover what is being read. */
  pinned?: boolean
  /** For a navigation column, where the page's own size would wrap short labels. */
  dense?: boolean
  children: ReactNode
}) {
  const id = useId()
  return <div className="flex min-w-0 flex-col gap-4">
    {/*
     * Each tab is as wide as its label, then all share what is left: equal columns ran a long label
     * into its neighbour on a phone (OpenCode's five tabs at 390 px). A label with spaces still wraps
     * before the bar outgrows the screen.
     */}
    <div role="tablist" aria-label={label} className={cx('grid auto-cols-auto grid-flow-col border-b border-line bg-surface', pinned && 'sticky top-0 z-10')}>
      {tabs.map((tab, index) => <button key={tab.value} type="button" role="tab"
        id={`${id}-${tab.value}`} aria-controls={`${id}-panel`} aria-selected={value === tab.value}
        tabIndex={value === tab.value ? 0 : -1}
        onClick={() => onChange(tab.value)}
        onKeyDown={(event) => {
          const next = event.key === 'ArrowRight' ? (index + 1) % tabs.length
            : event.key === 'ArrowLeft' ? (index + tabs.length - 1) % tabs.length
            : event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1 : null
          if (next === null) return
          const nextTab = tabs[next]
          if (!nextTab) return
          event.preventDefault()
          onChange(nextTab.value)
          document.getElementById(`${id}-${nextTab.value}`)?.focus()
        }}
        className={cx('border-b-2 px-1 py-2 text-xs font-medium transition-colors',
          dense ? 'min-h-10 pointer-coarse:min-h-12' : 'min-h-12 sm:px-3 sm:text-sm',
          value === tab.value ? 'border-accent text-accent' : 'border-transparent text-ink-faint hover:text-ink')}>
        {tab.label}
      </button>)}
    </div>
    <div role="tabpanel" id={`${id}-panel`} aria-labelledby={`${id}-${value}`} tabIndex={0}>
      {children}
    </div>
  </div>
}
