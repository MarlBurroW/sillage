import { ChartColumn, Gauge, Server } from 'lucide-react'
import { useEffect, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { useFeatures } from '../../lib/features'
import { useTranslate } from '../../lib/i18n'
import { rememberSupervisionTab, supervisionTabs, type SupervisionTab } from '../../lib/supervision'
import { usePhoneLayout } from '../../lib/viewport'
import { NavColumnUnfoldButton } from '../NavColumnUnfoldButton'
import { PhoneScreen } from '../phone/PhoneScreen'
import { Badge, cx, InfoHint, ScrollArea, TabStrip } from '../ui'

const TAB_ICONS: Record<SupervisionTab, ReactNode> = {
  consumption: <ChartColumn size={15} />,
  resources: <Gauge size={15} />,
  services: <Server size={15} />,
}

/**
 * A monitoring page: the space's name, the page's own controls, then one tab per page the account
 * has on, over what the page lists. Tabs are links: each page keeps its address, and coming back
 * through the rail reopens the last one.
 */
export function SupervisionPage({ current, count, info, controls, onRefresh, children, ...data }: {
  current: SupervisionTab
  /** How many things the current page lists, beside its tab. */
  count?: number
  /** What the page is about, behind an info button. */
  info?: { label: string; text: ReactNode }
  /** The page's own controls, at the end of the title row: `ScreenButton`s on a phone. */
  controls?: ReactNode
  onRefresh: () => Promise<unknown>
  children: ReactNode
} & Record<`data-${string}`, string | undefined>) {
  const t = useTranslate()
  const phone = usePhoneLayout()
  const tabs = supervisionTabs(useFeatures())
  useEffect(() => rememberSupervisionTab(current), [current])
  if (phone) {
    return (
      <PhoneScreen {...data} title={t('supervision.title')} info={info?.text} actions={controls} memory={current} restore="always" onRefresh={onRefresh} contentClassName="px-3 pt-1"
        row={tabs.length > 1 ? (
          <TabStrip look="segments" label={t('supervision.tabs')} value={current}
            items={tabs.map((tab) => ({ value: tab, label: t(`${tab}.title`), to: `/${tab}`, data: { 'data-supervision-tab': tab }, count: tab === current ? count : undefined }))} />
        ) : undefined}>
        {children}
      </PhoneScreen>
    )
  }
  return (
    <div {...data} className="flex h-full min-h-0 flex-col">
      <header className="shrink-0 border-b border-line" data-supervision-header>
        <div className="flex items-center gap-3 px-4 py-3 md:px-6">
          <NavColumnUnfoldButton />
          <Gauge size={19} className="shrink-0 text-ink-faint" />
          <h1 className="text-base font-semibold">{t('supervision.title')}</h1>
          {info ? <InfoHint label={info.label}>{info.text}</InfoHint> : null}
          {controls ? <div className="ml-auto">{controls}</div> : null}
        </div>
        {/* One page alone needs no tabs: the rail's entry already leads to it. */}
        {tabs.length > 1 ? (
          <nav aria-label={t('supervision.tabs')} className="flex gap-1 overflow-x-auto px-2 md:px-4">
            {tabs.map((tab) => (
              <Link key={tab} to={`/${tab}`} aria-current={tab === current ? 'page' : undefined} data-supervision-tab={tab}
                className={cx(
                  'flex min-h-11 shrink-0 items-center gap-1.5 border-b-2 px-2.5 text-sm font-medium transition-colors',
                  tab === current ? 'border-accent text-ink' : 'border-transparent text-ink-faint hover:text-ink',
                )}>
                {TAB_ICONS[tab]}
                {t(`${tab}.title`)}
                {tab === current && count !== undefined ? <Badge>{count}</Badge> : null}
              </Link>
            ))}
          </nav>
        ) : null}
      </header>
      <ScrollArea memory={current} restore="always" onRefresh={onRefresh} contentClassName="p-4 md:p-6">{children}</ScrollArea>
    </div>
  )
}
