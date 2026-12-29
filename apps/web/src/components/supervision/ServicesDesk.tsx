import { conversationPath, type ServiceAppAction, type ServiceAppDto, type ServiceDto } from '@sillage/protocol'
import { ArrowUpRight, Bot, Check, CircleHelp, CircleX, Folder, Lock, Play, RefreshCw, RotateCw, Server, Square, SquareTerminal, Unplug, X } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { agentLabel } from '../../lib/agent-identities'
import { formatDateTime } from '../../lib/dates'
import { useTranslate } from '../../lib/i18n'
import { memorySize } from '../../lib/resources'
import { APP_STATES, appName, runningFor, sortApps, useServicesPage } from '../../lib/services'
import { AgentIcon } from '../AgentIcon'
import { Ports } from '../PortBadge'
import { ProjectMark } from '../ProjectMark'
import { FormDialog } from '../settings/SettingsKit'
import {
  CopyKey, DataTable, IconButton, IconLink, InfoHint, ListCard, ListCards, Menu, MenuItem, NothingHere, PageState, RowCause, Segmented, StripButton, StripSpace, TableName, Tooltip, cx,
  type TableColumn,
} from '../ui'
import { BrowsersCard } from './BrowsersCard'
import { SupervisionDesk } from './SupervisionDesk'
import { Whereabouts } from './Whereabouts'

type Line =
  | { key: string; kind: 'app'; about: ServiceAppDto }
  | { key: string; kind: 'launcher'; about: ServiceDto; commands: number; helpers: ServiceDto[] }
  /** `under`: started by the line above it, with others after it or not. */
  | { key: string; kind: 'process'; about: ServiceDto; under?: 'more' | 'last' }

/** The bar's tables share their columns, so that ages and sizes line up from one card to the next. */
type Column = 'icon' | 'name' | 'ports' | 'project' | 'age' | 'memory' | 'keys'

/** What runs because of Sillage, on larger screens: what failed first, then who started what. */
export function ServicesDesk() {
  const t = useTranslate()
  const page = useServicesPage()
  const { query, stop, control, busy, view, setView, project, setProject, options, visibleProjects, apps, launchers, commandsOf, helpersOf, stray, detached, browsers, total, nothing, scannedAt } = page
  const [open, setOpen] = useState<string | null>(null)
  const [helping, setHelping] = useState(false)
  const chosen = options.find((option) => option.value === project)

  const process = (about: ServiceDto, under?: 'more' | 'last'): Line => ({ key: `process:${about.id}`, kind: 'process', about, under })
  const groups: { id: string; title: string; hint: string; count: number; empty?: string; lines: Line[] }[] = [
    { id: 'apps', title: t('services.apps.title'), hint: t('services.apps.description'), count: apps.length, empty: t('services.apps.empty'), lines: sortApps(apps).map((about) => ({ key: `app:${about.id}`, kind: 'app', about })) },
    {
      id: 'launchers', title: t('services.launchers.title'), hint: t('services.launchers.description'), count: launchers.length, empty: t('services.launchers.empty'),
      lines: [
        ...launchers.flatMap((about): Line[] => {
          const commands = commandsOf(about)
          return [{ key: `launcher:${about.id}`, kind: 'launcher', about, commands: commands.length, helpers: helpersOf(about) }, ...commands.map((entry, index) => process(entry, index < commands.length - 1 ? 'more' : 'last'))]
        }),
        ...stray.map((entry) => process(entry)),
      ],
    },
    ...(detached.length > 0 ? [{ id: 'detached', title: t('services.detached.title'), hint: t('services.detached.description'), count: detached.length, lines: detached.map((entry) => process(entry)) }] : []),
  ]
  const memoryOf = (line: Line) => (line.about.memoryBytes ?? 0) + (line.kind === 'launcher' ? line.helpers.reduce((sum, helper) => sum + helper.memoryBytes, 0) : 0)

  // Said on the line itself, until the next reading of the list shows what became of it.
  const asked = (line: Line) => line.kind === 'app' ? control.isSuccess && control.variables.id === line.about.id : stop.isSuccess && stop.variables === line.about.id
  const refused = (line: Line) => line.kind === 'app' ? control.isError && control.variables.id === line.about.id ? control.error : null : stop.isError && stop.variables === line.about.id ? stop.error : null

  const columns: TableColumn<Line, Column>[] = [
    { id: 'icon', label: t('desk.table.kind'), silent: true, width: '1rem', cell: (line) => <LeadMark line={line} /> },
    { id: 'name', label: t('services.name'), width: 'minmax(0, 1.5fr)', cell: (line) => <LineName line={line} asked={asked(line)} /> },
    // Most lines have none: narrower, its room goes to the names, and a line says its ports once unfolded.
    { id: 'ports', label: t('services.ports'), width: 'minmax(4.75rem, 0.3fr)', from: 760, cell: (line) => <Ports ports={line.about.ports} max={2} /> },
    {
      id: 'project', label: t('services.project'), width: 'minmax(0, 1fr)', from: 640,
      // A command stands under its session: that line has said it.
      cell: (line) => line.kind === 'process' && line.under ? null
        : <Whereabouts project={visibleProjects.find((entry) => entry.id === line.about.projectId)} projectId={line.about.projectId} name={line.about.projectName}
            conversationId={line.kind === 'launcher' ? null : line.about.conversationId} source={line.kind === 'launcher' ? null : sourceOf(t, line.about)} />,
    },
    {
      id: 'age', label: t('services.age'), width: 'minmax(4.75rem, 0.3fr)', figures: true, from: 560,
      cell: (line) => line.about.startedAt === null ? null : <Tooltip label={t('services.startedAt', { date: formatDateTime(line.about.startedAt, { dateStyle: 'medium', timeStyle: 'short' }) })}><span>{runningFor(scannedAt - line.about.startedAt)}</span></Tooltip>,
    },
    { id: 'memory', label: t('services.memory'), width: 'minmax(4rem, 0.2fr)', align: 'end', figures: true, cell: (line) => (memoryOf(line) ? memorySize(memoryOf(line)) : null) },
    {
      id: 'keys', label: t('desk.table.keys'), silent: true, keys: 2, align: 'end',
      cell: (line) => <LineKeys line={line} busy={busy} onApp={(id, action) => control.mutate({ id, action })} onStop={(id) => stop.mutate(id)} />,
    },
  ]

  return (
    <SupervisionDesk current="services" alerts={query.data?.apps.filter((app) => app.state === 'failed').length} strip={<>
      <Segmented low tabs label={t('services.tabs')} value={view} onChange={setView} options={[
        { value: 'processes', label: t('services.tab.processes'), count: query.data?.supported ? total : undefined },
        { value: 'browsers', label: t('services.tab.browsers'), count: browsers.length },
      ]} />
      <Menu align="start" scrollable trigger={
        <StripButton opens icon={chosen && 'project' in chosen && chosen.project ? <ProjectMark project={chosen.project} size={16} /> : <Folder size={14} />} aria-label={project === 'all' ? `${t('services.filter')}, ${t('services.allProjects')}` : t('services.filter')}
          label={t('services.allProjects')} value={project === 'all' ? null : chosen?.label} />
      }>
        {options.map((option) => (
          <MenuItem key={option.value} icon={'project' in option && option.project ? <ProjectMark project={option.project} size={16} /> : <Folder size={16} />} onSelect={() => setProject(option.value)}>
            <span className="min-w-0 flex-1 truncate">{option.label}</span>{option.value === project ? <Check size={16} className="text-accent" /> : null}
          </MenuItem>
        ))}
      </Menu>
      <StripSpace />
      <IconButton size="sm" label={t('services.scopeTitle')} aria-haspopup="dialog" onClick={() => setHelping(true)}><CircleHelp size={16} /></IconButton>
      <IconButton size="sm" label={t('services.refresh')} aria-busy={query.isFetching || undefined} onClick={() => { void query.refetch() }}><RefreshCw size={16} /></IconButton>
    </>}>
      {view === 'browsers' ? <BrowsersCard browsers={browsers} /> : (
        <PageState query={query} rows={5} tall table="headless" failed={t('services.loadFailed')} icon={<Server size={22} />}
          empty={query.data && !query.data.supported ? { title: t('services.unsupported') } : nothing && { title: t('services.empty'), text: t('services.emptyHint') }}>
          <ListCards>
            {groups.map((group) => {
              const memory = group.lines.reduce((sum, line) => sum + memoryOf(line), 0)
              return (
                <ListCard key={group.id} data-services={group.id} title={group.title} count={group.count} hint={group.hint} content="bare"
                  aside={memory > 0 ? <span className="ml-auto pr-5 text-11 text-ink-faint tabular-nums">{memorySize(memory)}</span> : undefined}>
                  {group.lines.length === 0 ? <NothingHere>{group.empty}</NothingHere> : (
                    <DataTable<Line, Column> tall head={false} label={group.title} name="name" rows={group.lines} rowKey={(line) => line.key} columns={columns}
                      line={(line) => ({
                        onOpen: () => setOpen(open === line.key ? null : line.key),
                        data: { 'data-service': line.kind, 'data-under': line.kind === 'process' && line.under ? line.under : undefined, 'data-unfolded': open === line.key ? '' : undefined },
                      })}
                      below={(line) => {
                        const error = refused(line)
                        return error || open === line.key ? <>
                          {error ? <div className="px-5 py-2"><RowCause tone="critical" live>{error.message}</RowCause></div> : null}
                          {open === line.key ? <Facts line={line} /> : null}
                        </> : null
                      }} />
                  )}
                </ListCard>
              )
            })}
          </ListCards>
        </PageState>
      )}
      <FormDialog open={helping} onOpenChange={setHelping} title={t('services.scopeTitle')}><p className="text-sm">{t('supervision.hint')}</p><p className="text-sm text-ink-soft">{t('services.scope')}</p></FormDialog>
    </SupervisionDesk>
  )
}

type Translate = ReturnType<typeof useTranslate>

/** The session something comes from, or what stands for it. */
function sourceOf(t: Translate, { conversationId, conversationTitle, origin, projectId }: Pick<ServiceDto, 'conversationId' | 'conversationTitle' | 'origin' | 'projectId'>): string | null {
  if (conversationId) return conversationTitle || t('services.conversation')
  if (origin === 'unknown' && !projectId) return null
  return t(origin === 'terminal' ? 'services.terminal' : origin === 'agent' ? 'services.deletedConversation' : 'services.unknownOrigin')
}

function LeadMark({ line }: { line: Line }) {
  const t = useTranslate()
  if (line.kind === 'launcher') return line.about.agent ? <AgentIcon agent={line.about.agent} size={16} /> : line.about.origin === 'agent' ? <Bot size={16} aria-hidden="true" /> : <SquareTerminal size={16} aria-hidden="true" />
  if (line.kind === 'process') return line.under ? <span aria-hidden="true" className="run-tie" data-more={line.under === 'more' ? '' : undefined} />
    : line.about.kind === 'detached' ? <Unplug size={16} aria-hidden="true" className="text-ink-faint" /> : <span aria-hidden="true" className="service-dot bg-positive" />
  const state = APP_STATES[line.about.state]
  if (line.about.state === 'failed') return <CircleX size={16} aria-hidden="true" className="text-critical" />
  return <Tooltip label={state ? t(state.key, { result: line.about.result }) : line.about.state}><span role="img" aria-label={state ? t(state.key, { result: line.about.result }) : line.about.state} className={cx('service-dot relative z-1', state?.dot ?? 'bg-ink-faint')} /></Tooltip>
}

function LineName({ line, asked }: { line: Line; asked: boolean }): ReactNode {
  const t = useTranslate()
  const waiting = asked ? <span role="status">{t('services.asked')}</span> : null
  if (line.kind === 'app') {
    const { about } = line
    const state = APP_STATES[about.state]
    const words = state ? t(state.key, { result: about.result }) : about.state
    return <TableName name={appName(about)}
      detail={waiting ?? (about.state === 'failed' ? <span className="text-critical">{words}</span> : about.state === 'active' ? about.description || about.command : [words, about.description].filter(Boolean).join('. '))} />
  }
  if (line.kind === 'launcher') {
    const { about, commands, helpers } = line
    const who = about.agent ? agentLabel(about.agent) : t(about.origin === 'agent' ? 'services.launcher.agent' : about.origin === 'terminal' ? 'services.launcher.terminal' : 'services.unknownOrigin')
    return <TableName name={about.conversationTitle || (about.origin === 'terminal' ? t('services.terminal') : about.name)}
      detail={[who, commands ? t(commands > 1 ? 'services.launcher.commands.many' : 'services.launcher.commands.one', { count: commands }) : t('services.launcher.idle').toLocaleLowerCase(), helpers.length ? t('services.launcher.helpers', { count: helpers.length }) : null].filter(Boolean).join(', ')} />
  }
  const { about } = line
  return <TableName name={<code className="font-mono text-xs font-normal">{about.command ?? about.name}</code>}
    detail={waiting ?? (line.under ? null : about.kind === 'detached' ? t(about.stopsWithSillage ? 'services.stopsWithSillage' : 'services.shutdownUnknown') : null)} />
}

function LineKeys({ line, busy, onApp, onStop }: { line: Line; busy: boolean; onApp: (id: string, action: ServiceAppAction) => void; onStop: (id: string) => void }) {
  const t = useTranslate()
  const name = line.kind === 'app' ? appName(line.about) : line.about.command ?? line.about.name
  if (line.kind === 'launcher') return line.about.conversationId
    ? <IconLink size="sm" label={t('services.conversation')} to={conversationPath({ projectId: line.about.projectId, id: line.about.conversationId })}><ArrowUpRight size={16} /></IconLink> : null
  const locked = (reason: string) => <Tooltip label={<><b className="block font-medium">{t('services.readOnly')}</b>{reason}</>} side="left"><span tabIndex={0} role="img" aria-label={`${t('services.readOnly')}. ${reason}`} data-glyph="" className="grid size-7 place-items-center rounded-sm text-ink-faint"><Lock size={16} /></span></Tooltip>
  if (line.kind === 'process') return line.about.canStop
    ? <IconButton size="sm" label={t('services.stop.name', { name })} title={<><b className="block font-medium">{t('services.stop')}</b>{t('services.stopHint')}</>} disabled={busy} onClick={() => onStop(line.about.id)}><Square size={16} /></IconButton> : locked(t('services.readOnlyHint'))
  const { about } = line
  if (!about.canStop && !about.canRestart && !about.canReset) return locked(t('services.app.readOnlyHint'))
  const start = about.state === 'inactive'
  return <>
    {about.canReset ? <IconButton size="sm" label={t('services.app.reset.name', { name })} title={t('services.app.resetHint')} disabled={busy} onClick={() => onApp(about.id, 'reset')}><X size={16} /></IconButton> : null}
    {about.canRestart ? <IconButton size="sm" label={t(start ? 'services.app.start.name' : 'services.app.restart.name', { name })} title={t(start ? 'services.app.start' : 'services.app.restart')} disabled={busy} onClick={() => onApp(about.id, 'restart')}>{start ? <Play size={16} /> : <RotateCw size={16} />}</IconButton> : null}
    {about.canStop ? <IconButton size="sm" label={t('services.stop.name', { name })} title={t('services.app.stop')} disabled={busy} onClick={() => onApp(about.id, 'stop')}><Square size={16} /></IconButton> : null}
  </>
}

/** All there is to know about a line, ready to copy. */
function Facts({ line }: { line: Line }) {
  const t = useTranslate()
  const { about } = line
  const command = about.command ?? (line.kind === 'app' ? line.about.executable : line.about.name)
  const pid = line.kind === 'app' ? line.about.mainPid : line.about.pid
  return (
    <dl className="run-facts" data-service-facts="">
      {line.kind === 'app' && line.about.state === 'failed' && line.about.description ? <Fact label={t('services.what')}>{line.about.description}</Fact> : null}
      {command ? <Fact label={t('services.command')} copy={command}><code title={command}>{command}</code></Fact> : null}
      {about.cwd ? <Fact label={t('services.folder')} copy={about.cwd}><code title={about.cwd}>{about.cwd}</code></Fact> : null}
      {line.kind === 'app' ? <Fact label={t('services.journal')} copy={`journalctl --user -u ${line.about.unit}`}><code title={`journalctl --user -u ${line.about.unit}`}>journalctl --user -u {line.about.unit}</code></Fact> : null}
      {about.ports.length > 0 ? <Fact label={t('services.ports')}><Ports ports={about.ports} /></Fact> : null}
      {pid === null ? null : <Fact label="PID"><span className="tabular-nums">{pid}</span></Fact>}
      {line.kind === 'app' ? line.about.enabled ? <Fact label={t('services.atRestart')}><span>{t('services.app.enabled')}</span><InfoHint label={t('services.app.enabled')}>{t('services.app.enabledHint', { unit: line.about.unit })}</InfoHint></Fact>
        : line.about.transient ? <Fact label={t('services.atRestart')}>{t('services.app.transient')}</Fact> : null : null}
      {line.kind === 'launcher' && line.helpers.length > 0 ? <Fact label={t('services.tools')}><span className="truncate" title={t('services.launcher.helpersHint', { names: line.helpers.map((helper) => helper.command ?? helper.name).join(', ') })}>{line.helpers.map((helper) => helper.command ?? helper.name).join(', ')}</span></Fact> : null}
      {line.kind === 'process' && line.about.processCount > 1 ? <Fact label={t('services.processes')}><span className="truncate">{t('services.tree', { count: line.about.processCount, names: line.about.processes.map((one) => (one.count > 1 ? `${one.name} ×${one.count}` : one.name)).join(', ') })}</span></Fact> : null}
    </dl>
  )
}

function Fact({ label, copy, children }: { label: string; copy?: string; children: ReactNode }) {
  const t = useTranslate()
  return <div><dt>{label}</dt><dd>{children}{copy ? <CopyKey text={copy} label={`${t('common.copy')} (${label.toLocaleLowerCase()})`} /> : null}</dd></div>
}
