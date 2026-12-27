import { Info } from 'lucide-react'
import { useMemo, useState, type ComponentPropsWithRef, type ReactNode } from 'react'
import { usePhoneBack, useWaitingElsewhere, type PhoneBack } from '../../lib/phone-nav'
import { Hint } from '../ui/InfoHint'
import { PageTabsContext } from '../ui/page-tabs'
import { Screen, ScreenHeader } from '../ui/ScreenHeader'
import { ScrollArea } from '../ui/ScrollArea'

/**
 * A page of the phone made of one list: its bar, then what scrolls under it. The root of a space has
 * a large title and nothing to go back to; any other page has the chevron, and the count of what
 * waits elsewhere. Both follow from the address, so a page only says what it is about.
 */
export function PhoneScreen({ title, detail, mark, info, actions, row, search, tabs = false, back: given, memory, restore, onRefresh, refreshing, contentClassName, over, children, ...props }: Omit<ComponentPropsWithRef<'div'>, 'title'> & {
  title: ReactNode
  /** The quiet line under the title. */
  detail?: ReactNode
  mark?: ReactNode
  /** What the page is for, behind an info button: never a paragraph at the top of a list. */
  info?: ReactNode
  /** `ScreenButton`s: two at most, then « ⋯ ». The info button counts as one. */
  actions?: ReactNode
  /** Second row of the bar: chips, segments. */
  row?: ReactNode
  /** A `BarSearch`, laid over the title while one filters. */
  search?: ReactNode
  /** The page has `Tabs` or `PageTabs` of its own, which take that second row. */
  tabs?: boolean
  /** Corrects the page above, which the address says otherwise. */
  back?: PhoneBack | null
  memory?: string
  restore?: 'back' | 'always'
  onRefresh?: () => Promise<unknown> | void
  refreshing?: boolean
  contentClassName?: string
  /** Over the list: a round button, dialogs. */
  over?: ReactNode
  children: ReactNode
}) {
  const above = usePhoneBack()
  const back = given === undefined ? above : given
  const waiting = useWaitingElsewhere()
  const [slot, setSlot] = useState<HTMLElement | null>(null)
  const place = useMemo(() => ({ node: slot }), [slot])
  const list = <ScrollArea memory={memory} restore={restore} onRefresh={onRefresh} refreshing={refreshing} contentClassName={contentClassName}>{children}</ScrollArea>
  return (
    <Screen {...props}>
      <ScreenHeader
        large={back === null} title={title} detail={detail} mark={mark} back={back} waiting={back ? waiting : 0}
        actions={<>
          {info ? <BarInfo label={typeof title === 'string' ? title : undefined}>{info}</BarInfo> : null}
          {actions}
        </>}
      >
        {search}
        {tabs ? <div ref={setSlot} className="phone-bar-row" /> : row ? <BarRow>{row}</BarRow> : null}
      </ScreenHeader>
      {tabs ? <PageTabsContext value={place}>{list}</PageTabsContext> : list}
      {over}
    </Screen>
  )
}

/** Chips or segments under the title, at the measure of the bar. */
export function BarRow({ children }: { children: ReactNode }) {
  return <div className="phone-bar-row">{children}</div>
}

/** What a page is for, one tap away from its title. */
export function BarInfo({ label, children }: { label?: string; children: ReactNode }) {
  return (
    <Hint label={label ?? ''} content={children}>
      <button type="button" aria-label={label} className="screen-bar-button text-ink-faint"><Info aria-hidden /></button>
    </Hint>
  )
}
