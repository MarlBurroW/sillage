import { ChartColumn, Gauge, Server } from 'lucide-react'
import { useEffect, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { useFeatures } from '../../lib/features'
import { useTranslate } from '../../lib/i18n'
import { rememberSupervisionTab, supervisionTabs, type SupervisionTab } from '../../lib/supervision'
import { MobileNavigationButton } from '../MobileNavigation'
import { Badge, cx } from '../ui'

const TAB_ICONS: Record<SupervisionTab, ReactNode> = {
  consumption: <ChartColumn size={15} />,
  resources: <Gauge size={15} />,
  services: <Server size={15} />,
}

/**
 * The top of a monitoring page: the space's name, the page's own controls, then one tab per page
 * the account has on. Tabs are links: each page keeps its address, and coming back through the
 * rail reopens the last one.
 */
export function SupervisionHeader({ current, count, children }: {
  current: SupervisionTab
  /** How many things the current page lists, beside its tab. */
  count?: number
  /** The page's own controls, at the end of the title row. */
  children?: ReactNode
}) {
  const t = useTranslate()
  const tabs = supervisionTabs(useFeatures())
  useEffect(() => rememberSupervisionTab(current), [current])
  return (
    <header className="shrink-0 border-b border-line" data-supervision-header>
      <div className="flex items-center gap-3 px-4 py-3 md:px-6">
        <MobileNavigationButton />
        <Gauge size={19} className="shrink-0 text-ink-faint" />
        <h1 className="text-base font-semibold">{t('supervision.title')}</h1>
        {children}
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
  )
}
