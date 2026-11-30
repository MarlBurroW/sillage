import { Gauge } from 'lucide-react'
import { MobileNavigationButton } from '../components/MobileNavigation'
import { ResourcesPanel } from '../components/resources/ResourcesPanel'
import { useTranslate } from '../lib/i18n'

/** The machine's load and who uses it: a rail space of its own, full width like Consumption. */
export function ResourcesPage() {
  const t = useTranslate()
  return (
    <div className="flex h-full min-h-0 flex-col" data-resources-page>
      <header className="flex shrink-0 items-center gap-3 border-b border-line px-4 py-3 md:px-6">
        <MobileNavigationButton />
        <Gauge size={19} className="shrink-0 text-ink-faint" />
        <h1 className="text-base font-semibold">{t('resources.title')}</h1>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto p-4 md:p-6">
        <div className="mx-auto max-w-5xl">
          <ResourcesPanel />
        </div>
      </div>
    </div>
  )
}
