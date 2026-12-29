import { Check, ListFilter, Server } from 'lucide-react'
import { BrowsersList } from '../components/browser/BrowsersList'
import { ServicesList } from '../components/phone/ServicesList'
import { ServicesDesk } from '../components/supervision/ServicesDesk'
import { SupervisionPage } from '../components/supervision/SupervisionPage'
import { Banner, EmptyState, Menu, MenuItem, ScreenButton, Tabs } from '../components/ui'
import { useTranslate } from '../lib/i18n'
import { APP_STATES, useServicesPage } from '../lib/services'
import { usePhoneLayout } from '../lib/viewport'

/** What runs because of Sillage: the machine's part of the monitoring space. */
export function ServicesPage() {
  return usePhoneLayout() ? <PhoneServices /> : <ServicesDesk />
}

function PhoneServices() {
  const t = useTranslate()
  const { query, stop, control, busy, view, setView, project, setProject, options, apps, launchers, commandsOf, helpersOf, stray, detached, browsers, allBrowsers, total, nothing, scannedAt } = useServicesPage()
  const duration = (startedAt: number | null) => {
    if (startedAt === null) return null
    const minutes = Math.max(0, Math.floor((scannedAt - startedAt) / 60000))
    return minutes < 60 ? t('services.minutes', { count: minutes }) : t('services.hours', { count: Math.floor(minutes / 60) })
  }
  return (
    <SupervisionPage current="services" count={query.data?.supported ? total : undefined} onRefresh={() => query.refetch()}
      info={{ label: t('common.about', { name: t('services.title') }), text: <><span className="block">{t('services.description')}</span><span className="mt-2 block">{t('services.scope')}</span></> }}
      controls={options.length > 2 ? (
        <Menu trigger={<ScreenButton label={t('services.filter')} aria-pressed={project !== 'all'} className={project === 'all' ? undefined : 'text-accent'}><ListFilter /></ScreenButton>}>
          {options.map((option) => <MenuItem key={option.value} icon={<Check size={16} className={option.value === project ? 'text-accent' : 'invisible'} />} onSelect={() => setProject(option.value)}>{option.label}</MenuItem>)}
        </Menu>
      ) : null}>
      <div className="mx-auto flex max-w-5xl flex-col gap-3">
        {query.error ? <Banner>{t('services.loadError')} {query.error.message}</Banner> : null}
        {stop.error ? <Banner>{stop.error.message}</Banner> : null}
        {stop.isSuccess ? <Banner tone="info">{t('services.stopRequested')}</Banner> : null}
        {control.error ? <Banner>{control.error.message}</Banner> : null}
        {control.isSuccess ? <Banner tone="info">{t('services.app.actionRequested')}</Banner> : null}
        <Tabs label={t('services.tabs')} value={view} onChange={setView} pinned={false}
          tabs={[{ value: 'processes', label: t('services.tab.processes') }, { value: 'browsers', label: allBrowsers.length ? `${t('services.tab.browsers')} · ${allBrowsers.length}` : t('services.tab.browsers') }]}>
          {view === 'browsers' ? <BrowsersList browsers={browsers} /> : <div className="flex flex-col gap-6">
            {query.isPending ? <p role="status" className="text-sm text-ink-faint">{t('services.loading')}</p>
              : query.data && !query.data.supported ? <EmptyState icon={<Server size={22} />} title={t('services.unsupported')} />
                : query.data && nothing ? <EmptyState icon={<Server size={22} />} title={t('services.empty')} description={t('services.emptyHint')} />
                  : query.data ? (
                    <ServicesList apps={apps} launchers={launchers} loose={stray} detached={detached} duration={duration} appState={(state) => APP_STATES[state]} busy={busy}
                      commandsOf={commandsOf} helpersOf={helpersOf} onApp={(id, action) => control.mutate({ id, action })} onStop={(id) => stop.mutate(id)} />
                  ) : null}
          </div>}
        </Tabs>
      </div>
    </SupervisionPage>
  )
}
