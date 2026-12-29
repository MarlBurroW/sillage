import { useContext, useId, useLayoutEffect, useRef, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { openUnderTabs } from '../../lib/scroll-memory'
import { usePhoneLayout } from '../../lib/viewport'
import { InBarContext, PageTabsContext } from './page-tabs'
import { TabStrip, tabId, type TabItem } from './TabStrip'
import { cx } from './cx'

/** Past this many, a phone gives each tab the width of its words and scrolls the rest. */
const SEGMENTS = 3

/**
 * Sections of one panel, each reachable without scrolling past another. Arrow keys move between
 * tabs. When the page has a bar to give (`PageTabsContext`) they stand in it: after its title on
 * larger screens, on a phone as its segments, or chips past three.
 */
export function Tabs<T extends string>({ label, tabs, value, onChange, pinned = true, chips = false, children }: {
  label: string
  /** An icon, how many it holds, a mark: on larger screens, where the bar has the room. */
  tabs: (Pick<TabItem<T>, 'icon' | 'count' | 'tone' | 'badge'> & { value: T; label: string })[]
  value: T
  onChange: (value: T) => void
  /**
   * Keeps the tab list in view while its panel scrolls. Off where the panel is the whole page: there
   * the list would cover what is being read. `phone`: only there, where the way back up is long.
   */
  pinned?: boolean | 'phone'
  /** On a phone, chips however few: the parts of a page rather than the faces of one thing. */
  chips?: boolean
  children: ReactNode
}) {
  const panel = useId()
  const phone = usePhoneLayout()
  const bar = useContext(PageTabsContext)
  const inBar = pinned && bar !== null
  const list = useRef<HTMLDivElement>(null)
  const body = useRef<HTMLDivElement>(null)
  const shown = useRef(value)
  // Before a page that remembers each tab's place, which then has the last word.
  useLayoutEffect(() => {
    if (shown.current === value) return
    shown.current = value
    if (inBar) body.current?.closest('.scroll-y')?.scrollTo({ top: 0, behavior: 'instant' })
    else if (pinned && list.current) openUnderTabs(list.current)
  }, [value, pinned, inBar])
  const strip = <TabStrip label={label} items={phone ? tabs.map((tab) => ({ value: tab.value, label: tab.label })) : tabs} value={value} onChange={onChange} panel={panel} fill look={!phone ? 'line' : chips || tabs.length > SEGMENTS ? 'chips' : 'segments'} />
  return <div className="flex min-w-0 flex-col gap-4">
    {inBar ? bar.node ? createPortal(phone ? strip : <InBarContext value={true}>{strip}</InBarContext>, bar.node) : null : (
      <div ref={list} className={cx('roomy:border-b roomy:border-line roomy:bg-surface roomy:[&_[role=tab]]:min-h-12', pinned && 'sticky-tabs', pinned === 'phone' && 'roomy:static')}>{strip}</div>
    )}
    {/* On larger screens the page under the bar scrolls with the keyboard on its own: a stop here would only delay what it holds. */}
    <div ref={body} role="tabpanel" id={panel} aria-labelledby={tabId(panel, value)} tabIndex={phone ? 0 : undefined}>
      {children}
    </div>
  </div>
}
