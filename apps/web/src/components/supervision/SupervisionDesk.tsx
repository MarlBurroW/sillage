import { ChartColumn, Cpu, Gauge, Server } from 'lucide-react'
import { useEffect, type ReactNode } from 'react'
import { useFeatures } from '../../lib/features'
import { useTranslate } from '../../lib/i18n'
import { resourceAlerts, useResourcesGlance } from '../../lib/resources'
import { useServices } from '../../lib/services'
import { DESK_TABS, rememberSupervisionTab, type SupervisionTab } from '../../lib/supervision'
import { Page, PageBar, PageBody, PageStrip } from '../ui'
import '../../styles/supervision.css'

const TAB_ICONS: Record<SupervisionTab, ReactNode> = {
  services: <Server size={16} />,
  resources: <Cpu size={16} />,
  consumption: <ChartColumn size={16} />,
}

/** Where only what went wrong is watched, a look a minute is enough: the page itself reads far more often. */
const WATCH_MS = 60_000

/**
 * One page for what one watches rather than does: a bar with a tab for each, a line of controls, and
 * the whole width. The three stand in the same places, so nothing moves from one to the next.
 */
export function SupervisionDesk({ current, alerts, strip, children, ...data }: {
  current: SupervisionTab
  /** What needs a look on this page, which already reads it. */
  alerts?: number
  strip: ReactNode
  children: ReactNode
} & Record<`data-${string}`, string | undefined>) {
  const t = useTranslate()
  const featureOn = useFeatures()
  const tabs = DESK_TABS.filter((tab) => featureOn(tab))
  useEffect(() => rememberSupervisionTab(current), [current])
  const { data: services } = useServices(current !== 'services' && tabs.includes('services'), WATCH_MS)
  const { data: resources } = useResourcesGlance(current !== 'resources' && tabs.includes('resources'))
  const counts: Record<SupervisionTab, number | undefined> = {
    services: services?.apps.filter((app) => app.state === 'failed').length,
    resources: resources && resourceAlerts(resources),
    consumption: undefined,
    [current]: alerts,
  }
  return (
    <Page {...data}>
      <PageBar<SupervisionTab>
        mark={<Gauge size={20} />} title={t('supervision.title')} tabsLabel={t('supervision.tabs')} tab={current}
        tabs={tabs.map((tab) => ({ value: tab, icon: TAB_ICONS[tab], label: t(`${tab}.title`), to: `/${tab}`, count: counts[tab] || undefined, tone: 'caution', data: { 'data-supervision-tab': tab } }))} />
      <PageStrip>{strip}</PageStrip>
      <PageBody width="survey" memory={`supervision:${current}`} restore="always">{children}</PageBody>
    </Page>
  )
}
