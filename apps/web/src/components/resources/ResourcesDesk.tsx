import { conversationPath, type ProjectDto, type ResourceConsumerDto, type ResourcesDto } from '@sillage/protocol'
import { ArrowDown, ArrowDownWideNarrow, ArrowUp, AppWindow, Box, ChevronDown, ChevronUp, Cpu, HardDrive, MemoryStick, Network, Server, SquareTerminal, TriangleAlert } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { useTranslate } from '../../lib/i18n'
import { useProjects } from '../../lib/projects'
import {
  KIND_LABELS, decimal, envelopeTone, exhaustedText, inFilter, isDiskLow, isHeavy, memorySize, percent, resourceAlerts, steadyRate, uptime, useResources, type KindFilter,
} from '../../lib/resources'
import { useCurrentUser } from '../../lib/session'
import { useSteadyOrder } from '../../lib/steady-order'
import { AgentIcon } from '../AgentIcon'
import { Logo } from '../Logo'
import { Ports } from '../PortBadge'
import { ProjectMark } from '../ProjectMark'
import { SupervisionDesk } from '../supervision/SupervisionDesk'
import { Curve, SplitMeter, SurveyBones, SurveyCard, SurveyFigure, Swatch, tracePath } from '../supervision/Survey'
import { Button, buttonClass, cx, DataTable, InfoHint, Meter, NothingHere, PageState, Segmented, StateTile, StripSpace, Tooltip, type TableSort } from '../ui'
import { DiskWindow, HeapWindow } from './ResourceWindows'

/** The heaviest rows are what the page is for; the long tail of idle apps stays one click away. */
const FOLD = 10

const INK = 'var(--sg-accent)'
const QUIET = 'var(--sg-ink-faint)'
const soft = (ink: string) => `color-mix(in oklch, ${ink} 38%, transparent)`

/** The machine on larger screens: four figures, who uses what, and the limits beside it. */
export function ResourcesDesk() {
  const t = useTranslate()
  const query = useResources()
  const [window, setWindow] = useState<'disk' | 'heap' | null>(null)
  const { data } = query
  const live = query.isError ? t('resources.stale') : data ? t('resources.liveEvery', { seconds: data.intervalMs / 1000 }) : t('resources.loading')
  return (
    <SupervisionDesk current="resources" data-resources-page="" alerts={data && resourceAlerts(data)} strip={<>
      {data ? (
        <span className="survey-say gap-2">
          <Server size={14} aria-hidden="true" className="shrink-0" />
          <b className="font-medium text-ink-soft">{data.host.name}</b>
          <span className="truncate">{[data.host.cpuModel, t('resources.host.threads', { count: data.host.threads }), t('resources.host.uptime', { duration: uptime(t, data.host.uptimeSeconds) })].filter(Boolean).join(', ')}</span>
        </span>
      ) : null}
      <StripSpace />
      <Tooltip label={live}>
        <span className="survey-say mr-1 shrink-0" data-live={query.isError ? 'stale' : 'on'}>
          <span aria-hidden="true" className={cx('size-1.5 rounded-full', query.isError ? 'bg-caution' : data ? 'bg-positive motion-safe:animate-pulse' : 'bg-ink-faint')} />
          {t(query.isError ? 'resources.staleShort' : 'resources.liveShort')}
        </span>
      </Tooltip>
    </>}>
      <PageState query={query} bones={<SurveyBones rows={8} />} failed={t('resources.loadError')} icon={<Cpu size={22} />}>
        {data ? <div className="survey-page">
          <Figures data={data} onDisk={data.canInspectDisk ? () => setWindow('disk') : undefined} />
          <div className="survey-halves">
            {data.consumers ? <Consumers data={data} consumers={data.consumers} /> : <StateTile icon={<Server size={20} />} title={t('resources.consumers.unsupported')} />}
            <Limits data={data} onRaise={data.heap.raise ? () => setWindow('heap') : undefined} />
          </div>
        </div> : null}
      </PageState>
      {data?.canInspectDisk && data.disk ? <DiskWindow open={window === 'disk'} onOpenChange={(open) => setWindow(open ? 'disk' : null)} disk={data.disk} /> : null}
      {data?.heap.raise ? <HeapWindow open={window === 'heap'} onOpenChange={(open) => setWindow(open ? 'heap' : null)} raise={data.heap.raise} /> : null}
    </SupervisionDesk>
  )
}

function Figures({ data, onDisk }: { data: ResourcesDto; onDisk?: () => void }) {
  const t = useTranslate()
  const { cpu, memory, disk, network, host, intervalMs } = data
  const ago = (samples: number) => (samples === 0 ? t('resources.now') : t('resources.ago', { seconds: Math.round((samples * intervalMs) / 1000) }))
  const span = (values: readonly number[]) => <><span>{t('resources.ago.minutes', { count: Math.max(1, Math.round((values.length * intervalMs) / 60_000)) })}</span><span className="ml-auto">{t('resources.now')}</span></>
  const free = Math.max(0, memory.total - memory.used - memory.cache)
  const low = isDiskLow(disk)
  return (
    <div className="survey-figures">
      <SurveyFigure icon={<Cpu size={16} aria-hidden="true" />} label={t('resources.cpu.title')} value={percent(cpu.percent, 0)} foot={span(cpu.history)}
        hint={<>{t('resources.cpu.hint', { count: cpu.cores.length, percent: percent(Math.max(0, ...cpu.cores)) })}{host.load ? ` ${t('resources.cpu.load', { one: decimal(host.load[0]), five: decimal(host.load[1]), fifteen: decimal(host.load[2]) })}` : ''}</>}>
        <Curve label={t('resources.cpu.curve')} top={100} when={ago} series={[{ values: cpu.history, label: t('resources.cpu.title'), format: percent, ink: INK }]} />
      </SurveyFigure>
      <SurveyFigure icon={<MemoryStick size={16} aria-hidden="true" />} label={t('resources.memory.title')} value={memorySize(memory.used)} unit={t('resources.outOf', { total: memorySize(memory.total, true) })}
        hint={<>{t('resources.memory.hint', { available: memorySize(memory.total - memory.used) })}{memory.swapTotal ? ` ${t('resources.memory.swapLine', { used: memorySize(memory.swapUsed), total: memorySize(memory.swapTotal, true) })}` : ''}</>}
        foot={<><Swatch ink={INK}>{t('resources.memory.used')}</Swatch><Swatch ink={soft(INK)}>{t('resources.memory.cache')} {memorySize(memory.cache)}</Swatch><span className="ml-auto truncate">{t('resources.memory.free')} {memorySize(free)}</span></>}>
        <SplitMeter label={t('resources.memory.title')} total={memory.total} parts={[
          { label: t('resources.memory.used'), value: memory.used, text: memorySize(memory.used), ink: INK },
          { label: t('resources.memory.cache'), value: memory.cache, text: memorySize(memory.cache), ink: soft(INK) },
        ]} />
      </SurveyFigure>
      {disk ? (
        <SurveyFigure icon={<HardDrive size={16} aria-hidden="true" />} label={t('resources.disk.title', { mount: disk.mount })} tone={low ? 'caution' : undefined}
          value={memorySize(disk.free, true)} unit={t('resources.disk.freeOf', { total: memorySize(disk.total, true) })}
          action={onDisk ? <Button size="low" variant="ghost" data-disk-details="" onClick={onDisk}>{t('resources.disk.see')}</Button> : null}
          foot={<><span className="truncate">{low ? t('resources.disk.keep', { margin: memorySize(disk.margin, true) }) : t('resources.disk.usedShare', { percent: percent(((disk.total - disk.free) / disk.total) * 100, 0) })}</span><InfoHint label={t('resources.disk.title', { mount: disk.mount })}>{t('resources.disk.marginHint', { margin: memorySize(disk.margin, true) })}</InfoHint></>}>
          {/* The mark stands where free space must not fall below. */}
          <SplitMeter label={t('resources.disk.title', { mount: disk.mount })} total={disk.total} mark={disk.margin < disk.total ? (disk.total - disk.margin) / disk.total : undefined}
            parts={[{ label: t('resources.disk.used'), value: disk.total - disk.free, text: memorySize(disk.total - disk.free), ink: low ? 'var(--sg-caution)' : INK }]} />
        </SurveyFigure>
      ) : null}
      {network ? (
        <SurveyFigure icon={<Network size={16} aria-hidden="true" />} label={t('resources.network.title')} foot={span(network.rxHistory)} value={
          <span className="survey-two">
            <span aria-label={`${t('resources.network.received')} ${steadyRate(network.rx)}`}><ArrowDown size={16} aria-hidden="true" className="shrink-0 text-accent" /><span className="truncate">{steadyRate(network.rx)}</span></span>
            <span aria-label={`${t('resources.network.sent')} ${steadyRate(network.tx)}`}><ArrowUp size={16} aria-hidden="true" className="shrink-0 text-ink-faint" /><span className="truncate">{steadyRate(network.tx)}</span></span>
          </span>
        }>
          <Curve label={t('resources.network.curve')} when={ago} series={[
            { values: network.rxHistory, label: t('resources.network.received'), format: steadyRate, ink: INK },
            { values: network.txHistory, label: t('resources.network.sent'), format: steadyRate, ink: QUIET },
          ]} />
        </SurveyFigure>
      ) : null}
    </div>
  )
}

// ── Who uses what ─────────────────────────────────────────────────────────────────────────────

type Column = 'icon' | 'name' | 'project' | 'ports' | 'memory' | 'cpu'

function Consumers({ data, consumers }: { data: ResourcesDto; consumers: ResourceConsumerDto[] }) {
  const t = useTranslate()
  const { data: projects = [] } = useProjects()
  const [filter, setFilter] = useState<KindFilter>('all')
  const [sort, setSort] = useState<TableSort<Column>>({ by: 'memory', up: false })
  const [all, setAll] = useState(false)
  const threads = data.host.threads
  const size = (entry: ResourceConsumerDto) => (sort.by === 'cpu' ? entry.cpuPercent : entry.memory)
  const wanted = consumers.filter((entry) => inFilter(entry, filter)).sort((a, b) => (size(a) - size(b)) * (sort.up ? 1 : -1) || a.id.localeCompare(b.id)).map((entry) => entry.id)
  const { order, stale, settle, holding } = useSteadyOrder(wanted, `${filter} ${sort.by} ${sort.up}`)
  const byId = new Map(consumers.map((entry) => [entry.id, entry]))
  const rows = order.flatMap((id) => byId.get(id) ?? [])
  const most = Math.max(1, ...rows.map((entry) => entry.memory))
  const count = (kind: KindFilter) => consumers.filter((entry) => inFilter(entry, kind)).length
  const kinds: { value: KindFilter; label: string; count: number }[] = [
    { value: 'all', label: t('resources.consumers.all'), count: count('all') },
    { value: 'session', label: t('resources.consumers.sessions'), count: count('session') },
    { value: 'app', label: t('resources.consumers.apps'), count: count('app') },
    ...(count('other') > 1 ? [{ value: 'other' as const, label: t('resources.consumers.outside'), count: count('other') }] : []),
  ]
  const more = rows.length - FOLD
  return (
    <SurveyCard data-consumers="" title={t('resources.consumers.title')} hint={t('resources.consumers.description')}
      head={<>
        <Segmented low label={t('resources.consumers.filter')} value={filter} onChange={setFilter} options={kinds} />
        {stale ? <Tooltip label={t('resources.consumers.resortHint')}><Button size="low" variant="ghost" className="ml-auto text-accent" icon={<ArrowDownWideNarrow size={14} />} onClick={settle}>{t('resources.consumers.resort')}</Button></Tooltip> : null}
      </>}
      under={more > 0 || (data.rest && filter === 'all') ? <>
        {more > 0 ? <Button size="low" variant="ghost" icon={all ? <ChevronUp size={14} /> : <ChevronDown size={14} />} aria-expanded={all} onClick={() => setAll(!all)}>
          {all ? t('resources.consumers.showLess', { count: FOLD }) : more === 1 ? t('resources.consumers.showOne') : t('resources.consumers.showMore', { count: more })}
        </Button> : null}
        {data.rest && filter === 'all' ? <span className="ml-auto tabular-nums">{t('resources.consumers.restLine', { count: data.rest.count, memory: memorySize(data.rest.memory), cpu: percent(data.rest.cpuPercent, 0) })}</span> : null}
      </> : undefined}>
      {rows.length === 0 ? <NothingHere>{t('resources.consumers.empty')}</NothingHere> : (
        <div {...holding}>
          <DataTable<ResourceConsumerDto, Column> label={t('resources.consumers.title')} name="name" rows={all ? rows : rows.slice(0, FOLD)} rowKey={(entry) => entry.id} sort={sort} onSort={setSort}
            line={(entry) => ({ to: entry.conversationId ? conversationPath({ projectId: entry.projectId, id: entry.conversationId }) : undefined, data: { 'data-consumer': entry.kind } })}
            columns={[
              { id: 'icon', label: t('desk.table.kind'), silent: true, width: '1rem', cell: (entry) => <ConsumerIcon entry={entry} /> },
              { id: 'name', label: t('services.name'), width: 'minmax(0, 1.5fr)', cell: (entry) => <ConsumerName entry={entry} /> },
              { id: 'project', label: t('services.project'), width: 'minmax(0, 0.7fr)', from: 640, cell: (entry) => <ConsumerHome entry={entry} project={projects.find((project) => project.id === entry.projectId)} /> },
              { id: 'ports', label: t('services.port'), width: 'minmax(3.5rem, max-content)', from: 720, cell: (entry) => <Ports ports={entry.ports} max={1} /> },
              {
                id: 'memory', label: t('resources.consumers.memory'), width: 'minmax(9.375rem, 1fr)', sorts: true, figures: true,
                cell: (entry) => <Read says={entry.cache !== null
                  ? t('resources.consumers.memoryHint', { held: memorySize(entry.memory), cache: memorySize(entry.cache), count: entry.processes })
                  : t('resources.consumers.memoryHintResident', { held: memorySize(entry.memory), count: entry.processes })}>
                  <b>{memorySize(entry.memory)}</b><Meter aria-hidden="true" value={entry.memory / most} tone={isHeavy(entry) ? 'caution' : undefined} />
                </Read>,
              },
              {
                id: 'cpu', label: t('resources.consumers.cpu'), width: 'minmax(7.5rem, 0.6fr)', sorts: true, figures: true, from: 520,
                cell: (entry) => <Read trace says={t('resources.consumers.cpuHint', { percent: percent(entry.cpuPercent), threads: decimal((entry.cpuPercent / 100) * threads), total: threads })}>
                  <b>{percent(entry.cpuPercent, 0)}</b><Trace values={entry.history} threads={threads} />
                </Read>,
              },
            ]} />
        </div>
      )}
    </SurveyCard>
  )
}

/** A figure and its drawing, which say more under the pointer or once an arrow gets there. */
function Read({ says, trace = false, children }: { says: string; trace?: boolean; children: ReactNode }) {
  return <Tooltip label={<span className="tabular-nums">{says}</span>}><span tabIndex={0} role="img" aria-label={says} data-trace={trace ? '' : undefined} className="use-figure">{children}</span></Tooltip>
}

/**
 * The last two minutes of a line. The scale starts at one full thread, so that an idle process stays
 * flat instead of a line magnified out of noise.
 */
function Trace({ values, threads }: { values: readonly number[]; threads: number }) {
  const top = Math.max(100 / threads, ...values) * 1.1
  const line = values.length > 1 ? tracePath(values, top) : 'M0 40L100 40'
  return (
    <svg viewBox="0 0 100 40" preserveAspectRatio="none" aria-hidden="true">
      <path d={`${line}L100 40L0 40Z`} fill={INK} opacity={0.12} />
      <path d={line} fill="none" stroke={INK} strokeWidth={1.5} strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
    </svg>
  )
}

function ConsumerIcon({ entry }: { entry: ResourceConsumerDto }) {
  if (entry.kind === 'session' && entry.agent) return <AgentIcon agent={entry.agent} size={16} />
  if (entry.kind === 'sillage') return <Logo size={16} />
  const Icon = entry.kind === 'terminal' ? SquareTerminal : entry.kind === 'app' ? AppWindow : Box
  return <Icon size={16} aria-hidden="true" />
}

function ConsumerName({ entry }: { entry: ResourceConsumerDto }) {
  const t = useTranslate()
  const name = entry.kind === 'sillage' ? t('resources.kind.sillage') : entry.kind === 'terminal' ? t('resources.kind.terminal') : entry.name || t('resources.consumers.untitled')
  const detail = [entry.kind === 'sillage' ? null : entry.detail, entry.commands ? t(entry.commands > 1 ? 'resources.consumers.commands' : 'resources.consumers.commands.one', { count: entry.commands }) : null].filter(Boolean).join(', ')
  return (
    <span className="flex min-w-0 items-center gap-2" title={detail || undefined}>
      <span className="truncate text-sm font-medium text-ink">{name}</span>
      {isHeavy(entry) ? <Tooltip label={t('resources.consumers.heavyHint')}><span className="relative z-1 flex shrink-0 items-center gap-1 text-xs font-normal text-caution"><TriangleAlert size={14} aria-hidden="true" />{t('resources.consumers.heavy')}</span></Tooltip> : null}
    </span>
  )
}

/** Its project, a link; what is not of a project says what it is of. */
function ConsumerHome({ entry, project }: { entry: ResourceConsumerDto; project: ProjectDto | undefined }) {
  const t = useTranslate()
  if (!entry.projectName || !entry.projectId) return <span className="truncate text-ink-faint">{entry.kind === 'sillage' ? t('resources.consumers.daemon') : entry.projectName ?? t(KIND_LABELS[entry.kind])}</span>
  return <><span aria-hidden="true" className="contents">{project ? <ProjectMark project={project} size={16} /> : null}</span><Link to={`/p/${entry.projectId}`} className="relative z-1 truncate rounded-xs hover:text-ink hover:underline">{entry.projectName}</Link></>
}

// ── Memory limits ─────────────────────────────────────────────────────────────────────────────

const TONES = { caution: 'text-caution', critical: 'text-critical' } as const

function Limits({ data: { envelope, heap }, onRaise }: { data: ResourcesDto; onRaise?: () => void }) {
  const t = useTranslate()
  const { data: me } = useCurrentUser()
  const tone = envelopeTone(envelope)
  const share = envelope?.ceiling ? percent((envelope.held / envelope.ceiling) * 100) : ''
  return (
    <SurveyCard title={t('resources.limits')} data-limits="">
      <div className="use-limits">
        {envelope ? (
          <Limit label={t(envelope.sessionCeiling ? 'resources.envelope.sessions' : 'resources.envelope.title')} held={envelope.held} cache={envelope.cache} limit={envelope.ceiling} tone={tone}
            hint={t(envelope.sessionCeiling ? 'resources.envelope.sessionsHint' : envelope.ceiling ? 'resources.envelope.description' : 'resources.envelope.descriptionNoCeiling')}
            action={envelope.sessionCeiling && me?.isAdmin ? <Link to="/settings/sessions" data-ghost="low" className={buttonClass({ size: 'low', variant: 'ghost' })}>{t('resources.envelope.change')}</Link> : null}
            says={tone ? t(envelope.sessionCeiling ? 'resources.envelope.nearSessions' : 'resources.envelope.nearShort', { percent: share }) : null}>
            {envelope.sessionCeiling ? <span>{t('resources.envelope.each', { limit: memorySize(envelope.sessionCeiling, true) })}</span> : null}
            <span>{t('resources.envelope.processes', { count: envelope.processes })}</span>
            <span>{t('resources.envelope.cpu', { percent: percent(envelope.cpuPercent, 0) })}</span>
            {envelope.pressure === null ? null : <span className={envelope.pressure > 5 ? 'text-caution' : undefined}>{t('resources.envelope.pressure', { percent: percent(envelope.pressure, 0) })}</span>}
          </Limit>
        ) : null}
        <Limit label={t('resources.heap.title')} hint={t('resources.heap.hint')} held={heap.used} limit={heap.limit} tone={heap.used / heap.limit > 0.85 ? 'critical' : undefined}
          action={onRaise ? <Button size="low" variant="ghost" data-heap-raise="" onClick={onRaise}>{t('resources.heap.raise')}</Button> : null}
          says={heap.exhausted ? exhaustedText(t, heap.exhausted) : null} saysTone="caution" />
      </div>
    </SurveyCard>
  )
}

/** What something holds, against what it may. */
function Limit({ label, hint, action, held, cache = 0, limit, tone, says, saysTone = tone ?? 'caution', children }: {
  label: string
  hint: string
  action?: ReactNode
  held: number
  cache?: number
  limit: number | null
  tone?: keyof typeof TONES
  /** Why it needs a look. */
  says?: string | null
  saysTone?: keyof typeof TONES
  children?: ReactNode
}) {
  const t = useTranslate()
  const ink = tone ? `var(--sg-${tone})` : INK
  // Without a limit the bar has no end: it is as long as what the group holds.
  const total = limit ?? held + cache
  return (
    <section aria-label={label} className="use-limit">
      <div className="survey-label"><h3 className="truncate">{label}</h3><InfoHint label={label}>{hint}</InfoHint>{action ? <span className="survey-act">{action}</span> : null}</div>
      <div className="survey-value"><span className={tone && TONES[tone]}>{memorySize(held)}</span>{limit ? <small>{t('resources.outOf', { total: memorySize(limit, true) })}</small> : null}</div>
      <SplitMeter label={label} total={total} parts={[
        { label: t('resources.envelope.held'), value: Math.min(held, total), text: memorySize(held), ink },
        ...(cache > 0 ? [{ label: t('resources.memory.cache'), value: Math.min(cache, Math.max(0, total - held)), text: memorySize(cache), ink: soft(ink) }] : []),
      ]} />
      <div className="survey-foot">
        {says ? <p className={cx('flex gap-1.5', TONES[saysTone])}><TriangleAlert size={14} aria-hidden="true" className="mt-px shrink-0" />{says}</p> : null}
        {children}
      </div>
    </section>
  )
}

