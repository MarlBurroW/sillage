import { ProjectSelector } from '../components/ProjectSelector'
import { conversationPath } from '@sillage/protocol'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowUpRight, Bot, Check, ListFilter, Play, RefreshCw, RotateCw, Server, Square, SquareTerminal, Unplug, X } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import type { ServiceAppAction, ServiceAppDto, ServiceDto, ServicesDto } from '@sillage/protocol'
import { ServicesList } from '../components/phone/ServicesList'
import { SupervisionPage } from '../components/supervision/SupervisionPage'
import { PortBadge } from '../components/PortBadge'
import { Badge, Banner, Button, EmptyState, IconButton, InfoHint, Menu, MenuItem, ScreenButton, Tabs } from '../components/ui'
import { BrowsersList } from '../components/browser/BrowsersList'
import { useBrowsers } from '../lib/browsers'
import { api } from '../lib/api'
import { useProjects } from '../lib/projects'
import { formatBytes } from '../lib/format'
import { formatDateTime } from '../lib/dates'
import { useTranslate, type MessageKey } from '../lib/i18n'
import { queryKeys } from '../lib/query-keys'
import { usePhoneLayout } from '../lib/viewport'

type Attributed = Pick<ServiceDto, 'projectId' | 'projectName' | 'conversationId' | 'conversationTitle' | 'origin'>

export function ServicesPage() {
  const t = useTranslate()
  const phone = usePhoneLayout()
  const client = useQueryClient()
  const { data: visibleProjects = [] } = useProjects()
  const [project, setProject] = useState('all')
  const [view, setView] = useState<'processes' | 'browsers'>('processes')
  const { data: browsers = [] } = useBrowsers()
  const query = useQuery({
    queryKey: queryKeys.services.root(),
    queryFn: () => api.get<ServicesDto>('/api/services'),
    refetchInterval: 5000,
  })
  const stop = useMutation({
    mutationFn: (id: string) => api.post(`/api/services/${encodeURIComponent(id)}/stop`),
    onSuccess: () => { void client.invalidateQueries({ queryKey: queryKeys.services.root() }) },
  })
  const control = useMutation({
    mutationFn: ({ id, action }: { id: string; action: ServiceAppAction }) =>
      api.post(`/api/services/apps/${encodeURIComponent(id)}/${action}`),
    onSuccess: () => { void client.invalidateQueries({ queryKey: queryKeys.services.root() }) },
  })
  const scannedAt = query.data?.scannedAt ?? Date.now()
  const duration = useDuration(scannedAt)
  const services = query.data?.services ?? []
  const apps = query.data?.apps ?? []
  // Project filtering applies to every list, so build it from their union.
  const owners: { projectId: string | null; projectName?: string | null }[] = [...apps, ...services, ...browsers.map((entry) => ({ projectId: entry.projectId, projectName: visibleProjects.find((p) => p.id === entry.projectId)?.name ?? null }))]
  const projects = [...new Map(owners.filter((entry) => entry.projectId)
    .map((entry) => [entry.projectId!, entry.projectName!])).entries()]
    .sort((a, b) => a[1].localeCompare(b[1]))
  const inProject = (entry: { projectId: string | null }) => project === 'all' || (entry.projectId ?? 'unknown') === project
  const options = [
    { value: 'all', label: t('services.allProjects') },
    ...projects.map(([value, label]) => ({ value, label, project: visibleProjects.find(entry => entry.id === value) })),
    ...(owners.some((entry) => !entry.projectId) ? [{ value: 'unknown', label: t('services.noProject') }] : []),
  ]
  // Keep filters clearable when a project's last service has just stopped.
  if (!options.some((option) => option.value === project)) options.push({ value: project, label: t('services.previousProject') })

  const filteredApps = apps.filter(inProject)
  // Commands follow their launcher in filtering: it carries the displayed project.
  const launchers = services.filter((entry) => entry.kind === 'launcher' && inProject(entry))
  const byLauncher = new Map<number, ServiceDto[]>()
  for (const entry of services) {
    if (entry.launcherPid === null) continue
    byLauncher.set(entry.launcherPid, [...(byLauncher.get(entry.launcherPid) ?? []), entry])
  }
  // Commands whose launcher is invisible keep their place under their own project.
  const stray = services.filter((entry) => entry.kind === 'command' && entry.launcherPid !== null
    && !services.some((launcher) => launcher.pid === entry.launcherPid) && inProject(entry))
  const detached = services.filter((entry) => entry.kind === 'detached' && inProject(entry))
  const commands = launchers.flatMap((launcher) => (byLauncher.get(launcher.pid) ?? []).filter((entry) => entry.kind === 'command'))
  const total = filteredApps.length + commands.length + stray.length + detached.length
  const nothing = total === 0 && launchers.length === 0
  const busy = stop.isPending || control.isPending

  return (
    <SupervisionPage current="services" count={query.data?.supported ? total : undefined} onRefresh={() => query.refetch()}
      info={{
        label: t('common.about', { name: t('services.title') }),
        text: phone ? <><span className="block">{t('services.description')}</span><span className="mt-2 block">{t('services.scope')}</span></> : t('services.description'),
      }}
      controls={phone ? (options.length > 2 ? (
        <Menu trigger={<ScreenButton label={t('services.filter')} aria-pressed={project !== 'all'} className={project === 'all' ? undefined : 'text-accent'}><ListFilter /></ScreenButton>}>
          {options.map((option) => <MenuItem key={option.value} icon={<Check size={16} className={option.value === project ? 'text-accent' : 'invisible'} />} onSelect={() => setProject(option.value)}>{option.label}</MenuItem>)}
        </Menu>
      ) : null) : (
        <IconButton label={t('services.refresh')} disabled={query.isFetching} onClick={() => { void query.refetch() }}>
          <RefreshCw size={17} />
        </IconButton>
      )}>
        <div className="mx-auto flex max-w-5xl flex-col gap-6 phone:gap-3">
          {phone ? null : (
            <div className="flex sm:justify-end">
              <ProjectSelector value={project} onChange={setProject} options={options} label={t('apiTokens.projects.label')} className="sm:w-56 sm:shrink-0" />
            </div>
          )}
          {query.error ? <Banner>{t('services.loadError')} {query.error.message}</Banner> : null}
          {stop.error ? <Banner>{stop.error.message}</Banner> : null}
          {stop.isSuccess ? <Banner tone="info">{t('services.stopRequested')}</Banner> : null}
          {control.error ? <Banner>{control.error.message}</Banner> : null}
          {control.isSuccess ? <Banner tone="info">{t('services.app.actionRequested')}</Banner> : null}
          <Tabs label={t('services.tabs')} value={view} onChange={setView} pinned={false}
            tabs={[{ value: 'processes', label: t('services.tab.processes') }, { value: 'browsers', label: browsers.length ? `${t('services.tab.browsers')} · ${browsers.length}` : t('services.tab.browsers') }]}>
            {view === 'browsers' ? <BrowsersList browsers={browsers.filter(inProject)} /> : <div className="flex flex-col gap-6">
            {query.isPending ? <p role="status" className="text-sm text-ink-faint">{t('services.loading')}</p>
              : query.data && !query.data.supported ? <EmptyState icon={<Server size={22} />} title={t('services.unsupported')} />
                : query.data && nothing ? <EmptyState icon={<Server size={22} />} title={t('services.empty')} description={t('services.emptyHint')} />
                  : query.data && phone ? (
                    <ServicesList apps={filteredApps} launchers={launchers} loose={stray} detached={detached} duration={duration} appState={(state) => APP_STATES[state]} busy={busy}
                      commandsOf={(launcher) => (byLauncher.get(launcher.pid) ?? []).filter((entry) => entry.kind === 'command')}
                      helpersOf={(launcher) => (byLauncher.get(launcher.pid) ?? []).filter((entry) => entry.kind === 'helper')}
                      onApp={(id, action) => control.mutate({ id, action })} onStop={(id) => stop.mutate(id)} />
                  ) : query.data ? (
                    <>
                      <Section id="services-apps" title={t('services.apps.title')} description={t('services.apps.description')}>
                        {filteredApps.length ? (
                          <ul className="flex flex-col gap-2">
                            {filteredApps.map((app) => (
                              <AppRow key={app.id} app={app} scannedAt={scannedAt} busy={busy}
                                onAction={(action) => control.mutate({ id: app.id, action })} />
                            ))}
                          </ul>
                        ) : <p className="text-sm text-ink-faint">{t('services.apps.empty')}</p>}
                      </Section>
                      <Section id="services-launchers" title={t('services.launchers.title')} description={t('services.launchers.description')}>
                        {launchers.length || stray.length ? (
                          <div className="flex flex-col gap-4">
                            {launchers.map((launcher) => (
                              <LauncherGroup key={launcher.id} launcher={launcher} entries={byLauncher.get(launcher.pid) ?? []}
                                scannedAt={scannedAt} busy={busy} onStop={(id) => stop.mutate(id)} />
                            ))}
                            {stray.length ? (
                              <ul className="flex flex-col gap-2">
                                {stray.map((entry) => <ProcessRow key={entry.id} entry={entry} attributed scannedAt={scannedAt} busy={busy} onStop={(id) => stop.mutate(id)} />)}
                              </ul>
                            ) : null}
                          </div>
                        ) : <p className="text-sm text-ink-faint">{t('services.launchers.empty')}</p>}
                      </Section>
                      {detached.length ? (
                        <Section id="services-detached" title={t('services.detached.title')} description={t('services.detached.description')}>
                          <ul className="flex flex-col gap-2">
                            {detached.map((entry) => <ProcessRow key={entry.id} entry={entry} attributed scannedAt={scannedAt} busy={busy} onStop={(id) => stop.mutate(id)} />)}
                          </ul>
                        </Section>
                      ) : null}
                    </>
                  ) : null}
            </div>}
          </Tabs>
          {phone ? null : (
            <details className="text-xs leading-relaxed text-ink-faint">
              <summary className="w-fit cursor-pointer hover:text-ink">{t('services.scopeTitle')}</summary>
              <p className="mt-2 max-w-2xl">{t('services.scope')}</p>
            </details>
          )}
        </div>
    </SupervisionPage>
  )
}

function Section({ id, title, description, children }: { id: string; title: string; description: string; children: ReactNode }) {
  const t = useTranslate()
  return (
    <section aria-labelledby={id} className="flex flex-col gap-3">
      <div className="flex items-center gap-1">
        <h2 id={id} className="text-sm font-semibold">{title}</h2>
        <InfoHint label={t('common.about', { name: title })}>{description}</InfoHint>
      </div>
      {children}
    </section>
  )
}

function useDuration(scannedAt: number) {
  const t = useTranslate()
  return (startedAt: number | null) => {
    if (startedAt === null) return null
    const minutes = Math.max(0, Math.floor((scannedAt - startedAt) / 60000))
    return minutes < 60 ? t('services.minutes', { count: minutes }) : t('services.hours', { count: Math.floor(minutes / 60) })
  }
}

/**
 * Project, then source conversation or terminal, on one line. Without a project the line says
 * nothing about it: "unknown project" repeated on every unattached app was only noise, and the
 * filter still offers it.
 */
function Attribution({ entry }: { entry: Attributed }) {
  const t = useTranslate()
  const parts: ReactNode[] = []
  if (entry.projectId) parts.push(<Link key="project" to={`/p/${entry.projectId}`} className="font-medium text-ink-soft hover:text-accent">{entry.projectName}</Link>)
  if (entry.conversationId) {
    parts.push(
      <Link key="source" to={conversationPath({ projectId: entry.projectId, id: entry.conversationId })} className="flex min-w-0 items-center gap-1 text-accent hover:underline">
        <span className="truncate">{entry.conversationTitle || t('services.conversation')}</span><ArrowUpRight size={12} className="shrink-0" />
      </Link>,
    )
  } else if (entry.origin !== 'unknown' || entry.projectId) {
    parts.push(<span key="source" className="text-ink-faint">{t(entry.origin === 'terminal' ? 'services.terminal' : entry.origin === 'agent' ? 'services.deletedConversation' : 'services.unknownOrigin')}</span>)
  }
  if (parts.length === 0) return null
  return (
    <span className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5">
      {parts.flatMap((part, index) => index === 0 ? [part] : [<span key={`dot-${index}`} aria-hidden className="text-ink-faint">·</span>, part])}
    </span>
  )
}

/** An agent or terminal with its launched work; tools (MCP servers) fit in one word. */
function LauncherGroup({ launcher, entries, scannedAt, busy, onStop }: {
  launcher: ServiceDto
  entries: ServiceDto[]
  scannedAt: number
  busy: boolean
  onStop: (id: string) => void
}) {
  const t = useTranslate()
  const duration = useDuration(scannedAt)
  const commands = entries.filter((entry) => entry.kind === 'command')
  const helpers = entries.filter((entry) => entry.kind === 'helper')
  const agent = launcher.origin === 'agent'
  const Icon = agent ? Bot : SquareTerminal
  const memory = launcher.memoryBytes + helpers.reduce((sum, helper) => sum + helper.memoryBytes, 0)
  const helperNames = helpers.map((helper) => helper.command ?? helper.name).join('\n')
  const kind = t(agent ? 'services.launcher.agent' : launcher.origin === 'terminal' ? 'services.launcher.terminal' : 'services.unknownOrigin')
  return (
    // A square-cornered left-edge marker connects the launcher to its commands.
    <section aria-label={`${kind} ${launcher.conversationTitle ?? launcher.projectName ?? launcher.name}`} className="flex flex-col gap-2 border-l-2 border-line-strong pl-3 md:pl-4">
      <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-sm">
        <span className="flex items-center gap-1.5 text-ink-faint">
          <Icon size={15} className="shrink-0" />
          <span className="text-xs font-medium uppercase tracking-wide">{kind}</span>
        </span>
        <Attribution entry={launcher} />
        <span className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-ink-faint">
          <span>{launcher.name} · {t('services.pid', { pid: launcher.pid })}</span>
          <span title={formatDateTime(launcher.startedAt)}>{duration(launcher.startedAt)}</span>
          <span>{formatBytes(memory)}</span>
          {helpers.length ? <span title={t('services.launcher.helpersHint', { names: helperNames })}>{t('services.launcher.helpers', { count: helpers.length })}</span> : null}
        </span>
      </div>
      {commands.length ? (
        <ul className="flex flex-col gap-2">
          {commands.map((entry) => (
            <ProcessRow key={entry.id} entry={entry} scannedAt={scannedAt} busy={busy} onStop={onStop}
              attributed={entry.conversationId !== launcher.conversationId || entry.projectId !== launcher.projectId} />
          ))}
        </ul>
      ) : <p className="text-xs text-ink-faint">{t('services.launcher.idle')}</p>}
    </section>
  )
}

/** A command and all its descendants, or a detached process. */
function ProcessRow({ entry, attributed, scannedAt, busy, onStop }: {
  entry: ServiceDto
  attributed?: boolean
  scannedAt: number
  busy: boolean
  onStop: (id: string) => void
}) {
  const t = useTranslate()
  const duration = useDuration(scannedAt)
  const title = entry.command ?? entry.name
  const names = entry.processes.map((process) => process.count > 1 ? `${process.name} ×${process.count}` : process.name).join(', ')
  return (
    <li className="surface flex min-w-0 flex-col gap-2 rounded-lg border border-line p-3 md:p-4">
      <div className="flex min-w-0 flex-wrap items-start gap-2">
        {entry.kind === 'detached' ? <Unplug size={14} className="mt-1 shrink-0 text-ink-faint" aria-hidden />
          : <span aria-hidden className="mt-1.5 size-2 shrink-0 rounded-full bg-positive" />}
        <code className="min-w-0 flex-1 basis-64 break-all font-mono text-sm text-ink" title={title}>{title}</code>
        {entry.ports.length ? (
          <span className="flex flex-wrap gap-1" aria-label={t('services.ports')}>
            {entry.ports.map((port) => <PortBadge key={port} port={port} />)}
          </span>
        ) : null}
      </div>
      <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-xs text-ink-faint">
        {attributed ? <Attribution entry={entry} /> : null}
        <span>{t('services.pid', { pid: entry.pid })}</span>
        <span title={formatDateTime(entry.startedAt)}>{duration(entry.startedAt)}</span>
        <span>{formatBytes(entry.memoryBytes)}</span>
        {entry.processCount > 1 ? <span>{t('services.tree', { count: entry.processCount, names })}</span> : null}
        {entry.kind === 'detached' ? <span>{t(entry.stopsWithSillage ? 'services.stopsWithSillage' : 'services.shutdownUnknown')}</span> : null}
        {entry.cwd ? <span className="break-all font-mono">{entry.cwd}</span> : null}
        {entry.canStop ? (
          <Button className="ml-auto" variant="danger" size="sm" icon={<Square size={13} />} title={t('services.stopHint')} disabled={busy} onClick={() => onStop(entry.id)}>
            {t('services.stop')}
          </Button>
        ) : <span className="ml-auto" title={t('services.readOnlyHint')}>{t('services.readOnly')}</span>}
      </div>
    </li>
  )
}

/** systemd state badge and label; unknown states display verbatim. */
const APP_STATES: Record<string, { key: MessageKey; dot: string }> = {
  active: { key: 'services.app.state.active', dot: 'bg-positive' },
  activating: { key: 'services.app.state.activating', dot: 'bg-caution' },
  deactivating: { key: 'services.app.state.deactivating', dot: 'bg-caution' },
  reloading: { key: 'services.app.state.reloading', dot: 'bg-caution' },
  failed: { key: 'services.app.state.failed', dot: 'bg-critical' },
  inactive: { key: 'services.app.state.inactive', dot: 'bg-ink-faint' },
}

function AppRow({ app, scannedAt, busy, onAction }: {
  app: ServiceAppDto
  scannedAt: number
  busy: boolean
  onAction: (action: ServiceAppAction) => void
}) {
  const t = useTranslate()
  const duration = useDuration(scannedAt)
  const state = APP_STATES[app.state]
  const name = app.unit.replace(/^sillage-app-/, '').replace(/\.service$/, '')
  const manageable = app.canStop || app.canRestart || app.canReset
  const logs = `journalctl --user -u ${app.unit}`
  return (
    <li className="surface flex min-w-0 flex-col gap-2 rounded-lg border border-line p-3 md:p-4">
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <span aria-hidden className={`size-2 shrink-0 rounded-full ${state?.dot ?? 'bg-ink-faint'}`} />
        <h3 className="min-w-0 break-all font-medium" title={app.unit}>{name}</h3>
        <span className="text-xs text-ink-faint">{state ? t(state.key, { result: app.result }) : app.state}</span>
        {app.enabled ? <span title={t('services.app.enabledHint', { unit: app.unit })}><Badge tone="caution">{t('services.app.enabled')}</Badge></span> : null}
        {app.ports.length ? (
          <span className="ml-auto flex flex-wrap gap-1" aria-label={t('services.ports')}>
            {app.ports.map((port) => <PortBadge key={port} port={port} />)}
          </span>
        ) : null}
      </div>
      {app.command || app.description ? (
        <p className="flex min-w-0 flex-wrap items-baseline gap-x-2 text-sm">
          {app.command ? <code className="min-w-0 break-all font-mono text-ink" title={app.command}>{app.command}</code> : null}
          {app.description ? <span className="break-words text-xs text-ink-soft">{app.description}</span> : null}
        </p>
      ) : null}
      <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-xs text-ink-faint">
        <Attribution entry={app} />
        {app.startedAt !== null ? <span title={formatDateTime(app.startedAt)}>{duration(app.startedAt)}</span> : null}
        {app.memoryBytes !== null ? <span>{formatBytes(app.memoryBytes)}</span> : null}
        {!app.enabled && app.transient ? <span>{t('services.app.transient')}</span> : null}
        {app.cwd ? <span className="break-all font-mono">{app.cwd}</span> : null}
      </div>
      <div className="flex min-w-0 flex-wrap items-center gap-2 border-t border-line pt-2 text-xs text-ink-faint">
        <span className="min-w-0 break-all font-mono">{t('services.app.logs', { command: logs })}</span>
        <span className="ml-auto flex flex-wrap gap-1">
          {app.canReset ? <Button variant="ghost" size="sm" icon={<X size={13} />} title={t('services.app.resetHint')} disabled={busy} onClick={() => onAction('reset')}>{t('services.app.reset')}</Button> : null}
          {app.canRestart ? (
            <Button variant="secondary" size="sm" icon={app.state === 'inactive' ? <Play size={13} /> : <RotateCw size={13} />} disabled={busy} onClick={() => onAction('restart')}>
              {t(app.state === 'inactive' ? 'services.app.start' : 'services.app.restart')}
            </Button>
          ) : null}
          {app.canStop ? <Button variant="danger" size="sm" icon={<Square size={13} />} disabled={busy} onClick={() => onAction('stop')}>{t('services.app.stop')}</Button> : null}
          {!manageable ? <span title={t('services.app.readOnlyHint')}>{t('services.readOnly')}</span> : null}
        </span>
      </div>
    </li>
  )
}
