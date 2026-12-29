import { createContext, useContext, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { Ellipsis } from 'lucide-react'
import { useTranslate } from '../../lib/i18n'
import type { PanelTab } from '../../lib/panel'
import { stripTabs } from '../../lib/panel-places'
import type { PhoneBack } from '../../lib/phone-nav'
import { CountDot, ListGroup, ListRow, Screen, ScreenHeader, cx } from '../ui'
import * as Sheet from '../ui/Sheet'
import { PanelBar, type PanelBarProps } from '../panel/PanelBar'
import { usePanelFrame } from '../panel/panel-frame'
import { TooltipButton } from '../ui/Tooltip'

/** What the tool panel, or a page made of one of its panes, gives the bar of each of them on a phone. */
export interface PhonePanel {
  back: PhoneBack
  /** What waits elsewhere, on a page; the panel covers one that says it already. */
  waiting?: number
  /** Loads more of the thread, for the tabs that list what it holds; nothing once it is all there. */
  earlier: ReactNode
}

const PanelContext = createContext<PhonePanel | null>(null)
export const PhonePanelProvider = PanelContext.Provider

/** Null beside the page. */
export function usePhonePanel(): PhonePanel | null {
  return useContext(PanelContext)
}

/**
 * A tool of the panel, under its own bar: a screen of the phone, or the bar all tools share beside a
 * page (`desk`, which needs no more than the title by default). A pane wraps itself in it to say what
 * its bar holds. On a page made of one of these panes, nothing is added.
 */
export function PanelPage<T extends string = string>({ title, detail, mark, actions, row, flow = true, earlier = false, desk, className, children }: {
  title: ReactNode
  detail?: ReactNode
  mark?: ReactNode
  /** `ScreenButton`s: two at most, then « ⋯ ». */
  actions?: ReactNode
  /** Second row of the bar. */
  row?: ReactNode
  /** False for a `ScrollArea`, which passes under the bar. */
  flow?: boolean
  /** It lists what the loaded part of the thread holds. */
  earlier?: boolean
  /** Its bar beside a page, where that says more than `title`. */
  desk?: Partial<PanelBarProps<T>>
  className?: string
  children: ReactNode
}) {
  const panel = usePhonePanel()
  const frame = usePanelFrame()
  if (!panel) {
    if (!frame) return children
    return (
      <>
        <PanelBar title={typeof title === 'string' ? title : ''} {...desk} />
        {earlier ? frame.earlier : null}
        {children}
      </>
    )
  }
  return (
    <Screen className={className}>
      <ScreenHeader flow={flow} lined={flow} title={title} detail={detail} mark={mark} back={panel.back} waiting={panel.waiting} actions={actions}>{row}</ScreenHeader>
      {earlier ? panel.earlier : null}
      {children}
    </Screen>
  )
}

export interface PanelStripItem {
  tab: PanelTab
  icon: ReactNode
  label: string
  /** Zero draws nothing. */
  badge: number
}

/** The tabs of the panel under the thumb. Away while typing, which leaves the height to the keyboard. */
export function PanelStrip({ tabs, active, onChoose }: { tabs: PanelStripItem[]; active: PanelTab; onChoose: (tab: PanelTab) => void }) {
  const t = useTranslate()
  const strip = useRef<HTMLElement>(null)
  const [width, setWidth] = useState(() => window.innerWidth)
  const [open, setOpen] = useState(false)
  useLayoutEffect(() => {
    const node = strip.current
    if (!node) return
    const observer = new ResizeObserver(([entry]) => {
      // Nothing to measure while the keyboard hides it.
      if (entry && entry.contentRect.width > 0) setWidth(entry.contentRect.width)
    })
    observer.observe(node)
    return () => observer.disconnect()
  }, [])
  const { shown, more } = stripTabs(tabs, width)
  const hidden = more.some((item) => item.tab === active)
  return (
    <nav ref={strip} aria-label={t('panel.aria')} data-panel-strip className="panel-strip kb:hidden">
      {shown.map((item) => (
        <StripButton key={item.tab} icon={item.icon} label={item.label} badge={item.badge} active={item.tab === active} onClick={() => onChoose(item.tab)} />
      ))}
      {more.length > 0 ? (
        <StripButton icon={<Ellipsis />} label={t('toolbar.more')} badge={more.reduce((sum, item) => sum + item.badge, 0)} active={hidden} dialog={open} onClick={() => setOpen(true)} />
      ) : null}
      <Sheet.Root open={open} onOpenChange={setOpen}>
        <Sheet.Content aria-describedby={undefined}>
          <Sheet.Header title={t('toolbar.more')} />
          <Sheet.Body>
            <ListGroup>
              {more.map((item) => (
                <ListRow key={item.tab} icon={item.icon} title={<span className={cx(item.tab === active && 'text-accent')}>{item.label}</span>} value={item.badge > 0 ? item.badge : undefined}
                  onClick={() => { setOpen(false); onChoose(item.tab) }} />
              ))}
            </ListGroup>
          </Sheet.Body>
        </Sheet.Content>
      </Sheet.Root>
    </nav>
  )
}

function StripButton({ icon, label, badge, active, dialog, onClick }: { icon: ReactNode; label: string; badge: number; active: boolean; dialog?: boolean; onClick: () => void }) {
  const t = useTranslate()
  return (
    <TooltipButton type="button" onClick={onClick} aria-label={badge > 0 ? t('panel.tab.badge', { label, count: badge }) : label}
      aria-pressed={active} aria-haspopup={dialog === undefined ? undefined : 'dialog'} aria-expanded={dialog} data-active={active || undefined} className="panel-strip-tab">
      <span>{icon}{badge > 0 ? <CountDot count={badge} className="panel-strip-count" /> : null}</span>
    </TooltipButton>
  )
}
