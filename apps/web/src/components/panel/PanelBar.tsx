import type { ReactNode } from 'react'
import { PageBar, type BarKey, type KeyTone, type PageTab } from '../ui'
import { usePanelFrame } from './panel-frame'

export interface PanelBarProps<T extends string = string> {
  /** The tool, or what it has open: the panel's `h2`. */
  title: string
  /** Drawn in place of the title. */
  heading?: ReactNode
  mark?: ReactNode
  context?: ReactNode
  count?: number
  badge?: ReactNode
  hint?: ReactNode
  tabs?: PageTab<T>[]
  tab?: T | null
  onTab?: (tab: T) => void
  tabsPanel?: string
  /** Its own keys, before those of the panel. */
  keys?: BarKey[]
  /** What its « Plus » holds, when it has no strip to put one in. */
  more?: ReactNode
  moreTone?: KeyTone
  moreState?: string
  /** Full screen is in « Plus » of its strip: beside a page its tabs take the room of that key, which leads out again once there. */
  fullElsewhere?: boolean
}

/**
 * The bar of a tool of the panel: its name, its tabs, then over the page, full screen and the panel's
 * own key, at the same places whatever the tool. Nothing where no panel holds it.
 */
export function PanelBar<T extends string = string>({ keys = [], fullElsewhere = false, ...props }: PanelBarProps<T>) {
  const frame = usePanelFrame()
  if (!frame) return null
  // Pinned: with no room left, they are the ones that go to « Plus ».
  const own = [frame.over, fullElsewhere && !frame.fullscreen ? null : frame.full].filter((key) => key !== null).map((key) => ({ ...key, pinned: true }))
  return <PageBar {...props} context={props.context ?? frame.place ?? undefined} within panel="own" keys={[...keys, ...own]} />
}
