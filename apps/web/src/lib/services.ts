import type { ServiceAppAction, ServiceAppDto, ServiceDto, ServicesDto } from '@sillage/protocol'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { api } from './api'
import { useBrowsers } from './browsers'
import { useTranslate, type MessageKey } from './i18n'
import { useProjects } from './projects'
import { queryKeys } from './query-keys'

/** `every`: 5 s on the page itself, much less where only what failed is watched. */
export function useServices(enabled = true, every = 5000) {
  return useQuery({ queryKey: queryKeys.services.root(), queryFn: () => api.get<ServicesDto>('/api/services'), enabled, refetchInterval: enabled ? every : false })
}

export function useServiceControls() {
  const client = useQueryClient()
  const again = () => { void client.invalidateQueries({ queryKey: queryKeys.services.root() }) }
  const stop = useMutation({ mutationFn: (id: string) => api.post(`/api/services/${encodeURIComponent(id)}/stop`), onSuccess: again })
  const control = useMutation({
    mutationFn: ({ id, action }: { id: string; action: ServiceAppAction }) => api.post(`/api/services/apps/${encodeURIComponent(id)}/${action}`),
    onSuccess: again,
  })
  return { stop, control, busy: stop.isPending || control.isPending }
}

/** The processes as the page reads them: under the agent or the terminal that started them, or alone. */
export function groupServices(services: readonly ServiceDto[], shown: (entry: ServiceDto) => boolean) {
  // Commands follow their launcher in filtering: it carries the displayed project.
  const launchers = services.filter((entry) => entry.kind === 'launcher' && shown(entry))
  const byLauncher = new Map<number, ServiceDto[]>()
  for (const entry of services) {
    if (entry.launcherPid !== null) byLauncher.set(entry.launcherPid, [...(byLauncher.get(entry.launcherPid) ?? []), entry])
  }
  const under = (kind: ServiceDto['kind']) => (launcher: ServiceDto) => (byLauncher.get(launcher.pid) ?? []).filter((entry) => entry.kind === kind)
  return {
    launchers,
    commandsOf: under('command'),
    helpersOf: under('helper'),
    // Commands whose launcher is invisible keep their place under their own project.
    stray: services.filter((entry) => entry.kind === 'command' && entry.launcherPid !== null
      && !services.some((launcher) => launcher.pid === entry.launcherPid) && shown(entry)),
    detached: services.filter((entry) => entry.kind === 'detached' && shown(entry)),
  }
}

/** Everything the Services page knows, whichever way it is laid out. */
export function useServicesPage() {
  const t = useTranslate()
  const { data: visibleProjects = [] } = useProjects()
  const [project, setProject] = useState('all')
  const [view, setView] = useState<'processes' | 'browsers'>('processes')
  const { data: browsers = [] } = useBrowsers()
  const query = useServices()
  const controls = useServiceControls()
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
    ...projects.map(([value, label]) => ({ value, label, project: visibleProjects.find((entry) => entry.id === value) })),
    ...(owners.some((entry) => !entry.projectId) ? [{ value: 'unknown', label: t('services.noProject') }] : []),
  ]
  // Keep filters clearable when a project's last service has just stopped.
  if (!options.some((option) => option.value === project)) options.push({ value: project, label: t('services.previousProject') })

  const groups = groupServices(services, inProject)
  const shownApps = apps.filter(inProject)
  const total = shownApps.length + groups.launchers.flatMap(groups.commandsOf).length + groups.stray.length + groups.detached.length
  return {
    ...controls, ...groups, query, view, setView, project, setProject, options, visibleProjects, apps: shownApps, total,
    browsers: browsers.filter(inProject), allBrowsers: browsers,
    nothing: total === 0 && groups.launchers.length === 0,
    scannedAt: query.data?.scannedAt ?? Date.now(),
  }
}

/** systemd state badge and label; unknown states display verbatim. */
export const APP_STATES: Record<string, { key: MessageKey; dot: string }> = {
  active: { key: 'services.app.state.active', dot: 'bg-positive' },
  activating: { key: 'services.app.state.activating', dot: 'bg-caution' },
  deactivating: { key: 'services.app.state.deactivating', dot: 'bg-caution' },
  reloading: { key: 'services.app.state.reloading', dot: 'bg-caution' },
  failed: { key: 'services.app.state.failed', dot: 'bg-critical' },
  inactive: { key: 'services.app.state.inactive', dot: 'bg-ink-faint' },
}

export const appName = (app: Pick<ServiceAppDto, 'unit'>) => app.unit.replace(/^sillage-app-/, '').replace(/\.service$/, '')

/** How long something has run, written like an age. */
export { compactDuration as runningFor } from './dates'

/** What failed comes first, then what is on its way, then the rest: each by name. */
export function sortApps(apps: readonly ServiceAppDto[]): ServiceAppDto[] {
  const rank = (app: ServiceAppDto) => (app.state === 'failed' ? 0 : app.state === 'inactive' ? 2 : 1)
  return [...apps].sort((a, b) => rank(a) - rank(b) || appName(a).localeCompare(appName(b)))
}
