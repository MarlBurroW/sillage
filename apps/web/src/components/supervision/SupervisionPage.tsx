import type { ReactNode } from 'react'
import { useEffect } from 'react'
import { useFeatures } from '../../lib/features'
import { useTranslate } from '../../lib/i18n'
import { rememberSupervisionTab, supervisionTabs, type SupervisionTab } from '../../lib/supervision'
import { PhoneScreen } from '../phone/PhoneScreen'
import { TabStrip } from '../ui'

/**
 * A monitoring page on a phone: the space's name, the page's own controls, then one tab per page the
 * account has on, over what the page lists. Tabs are links: each page keeps its address, and coming
 * back through the rail reopens the last one. Larger screens have `SupervisionDesk`.
 */
export function SupervisionPage({ current, count, info, controls, onRefresh, children, ...data }: {
  current: SupervisionTab
  /** How many things the current page lists, beside its tab. */
  count?: number
  /** What the page is about, behind an info button. */
  info?: { label: string; text: ReactNode }
  /** The page's own controls, at the end of the title row: `ScreenButton`s. */
  controls?: ReactNode
  onRefresh: () => Promise<unknown>
  children: ReactNode
} & Record<`data-${string}`, string | undefined>) {
  const t = useTranslate()
  const tabs = supervisionTabs(useFeatures())
  useEffect(() => rememberSupervisionTab(current), [current])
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
