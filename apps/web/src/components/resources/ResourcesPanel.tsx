import * as Dialog from '@radix-ui/react-dialog'
import { conversationPath, type DiskUsageDto, type ResourceConsumerDto, type ResourcesDto, type SillageDiskPlace } from '@sillage/protocol'
import { AlertTriangle, ArrowDown, ArrowUpRight, Box, Cpu, HardDrive, MemoryStick, Network, RefreshCw, Server, SquareTerminal, X } from 'lucide-react'
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { AgentIcon } from '../AgentIcon'
import { PortBadge } from '../PortBadge'
import { Badge, Banner, Button, EmptyState, IconButton, Segmented, cx } from '../ui'
import { Tooltip } from '../ui/Tooltip'
import { formatBytes } from '../../lib/attachments'
import { locale, useTranslate, type MessageKey } from '../../lib/i18n'
import { useDiskUsage, useMeasureDisk, useResources } from '../../lib/resources'
import { useMediaQuery } from '../../lib/viewport'

/** The heaviest rows are what the page is for; the long tail of idle apps stays one click away. */
const FOLD = 10
/** A row this heavy gets a warning badge: it is what to look at when the machine struggles. */
const HEAVY_MEMORY = 4 * 1024 ** 3
const HEAVY_CPU = 20

type Translate = ReturnType<typeof useTranslate>

const percent = (value: number) => `${new Intl.NumberFormat(locale(), { maximumFractionDigits: value < 10 ? 1 : 0, minimumFractionDigits: value < 10 ? 1 : 0 }).format(value)} %`
const decimal = (value: number) => new Intl.NumberFormat(locale(), { maximumFractionDigits: 2, minimumFractionDigits: 2 }).format(value)
const rate = (bytes: number) => `${formatBytes(Math.round(bytes))}/s`

const everyProject = () => true

/** Machine tiles, Sillage's memory envelope, then who uses what. A screen may narrow the list to some projects. */
export function ResourcesPanel({ projectFilter = everyProject }: { projectFilter?: (projectId: string | null) => boolean }) {
  const t = useTranslate()
  const query = useResources()
  const [diskOpen, setDiskOpen] = useState(false)
  const data = query.data
  if (query.isPending) return <p role="status" className="text-sm text-ink-faint">{t('resources.loading')}</p>
  if (!data) return <Banner>{t('resources.loadError')} {query.error?.message}</Banner>

  const diskLow = !!data.disk && data.disk.free < data.disk.margin
  const envelope = data.envelope
  const ceilingShare = envelope?.ceiling ? envelope.held / envelope.ceiling : 0
  const ceilingTone = ceilingShare > 0.85 ? 'critical' : ceilingShare > 0.7 ? 'caution' : 'normal'

  return (
    <div className="flex flex-col gap-6">
      <HostLine data={data} stale={query.isError} />
      {diskLow && data.disk ? (
        <Banner tone="critical">
          <span className="font-medium">{t('resources.disk.lowTitle', { free: formatBytes(data.disk.free), mount: data.disk.mount })}</span>{' '}
          {t('resources.disk.lowBody', { margin: formatBytes(data.disk.margin) })}{' '}
          {data.canInspectDisk ? <button type="button" onClick={() => setDiskOpen(true)} className="font-medium underline underline-offset-2">{t('resources.disk.inspect')}</button> : null}
        </Banner>
      ) : null}
      {ceilingTone !== 'normal' ? (
        <Banner tone={ceilingTone === 'critical' ? 'critical' : 'caution'}>
          <span className="font-medium">{t('resources.envelope.nearTitle', { percent: percent(ceilingShare * 100) })}</span>{' '}
          {t('resources.envelope.nearBody')}
        </Banner>
      ) : null}

      <section aria-label={t('resources.machine')} className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <CpuTile data={data} />
        <MemoryTile data={data} />
        {data.disk ? <DiskTile disk={data.disk} low={diskLow} onDetails={data.canInspectDisk ? () => setDiskOpen(true) : undefined} /> : null}
        {data.network ? <NetworkTile network={data.network} intervalMs={data.intervalMs} /> : null}
      </section>

      {envelope ? <Envelope envelope={envelope} threads={data.host.threads} tone={ceilingTone} /> : null}

      {data.consumers ? <Consumers data={data} consumers={data.consumers} projectFilter={projectFilter} />
        : <EmptyState icon={<Server size={22} />} title={t('resources.consumers.unsupported')} />}

      {data.canInspectDisk && data.disk ? <DiskDialog open={diskOpen} onOpenChange={setDiskOpen} mount={data.disk.mount} /> : null}
    </div>
  )
}

function uptime(t: Translate, seconds: number) {
  const days = Math.floor(seconds / 86400)
  const hours = Math.floor((seconds % 86400) / 3600)
  return days ? t('resources.host.days', { days, hours }) : t('resources.host.hours', { hours, minutes: Math.floor((seconds % 3600) / 60) })
}

/** What "this machine" is: on a shared server it is worth saying. */
function HostLine({ data, stale }: { data: ResourcesDto; stale: boolean }) {
  const t = useTranslate()
  const { host } = data
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-ink-faint">
      <span className="flex items-center gap-1.5 text-sm font-medium text-ink"><Server size={15} className="text-ink-faint" />{host.name}</span>
      <span>{host.cpuModel ? `${host.cpuModel} · ` : ''}{t('resources.host.threads', { count: host.threads })}</span>
      {host.load ? (
        <Tooltip label={t('resources.host.loadHint', { threads: host.threads })}>
          <span tabIndex={0} className="cursor-help underline decoration-dotted underline-offset-2">{t('resources.host.load', { values: host.load.map(decimal).join(' · ') })}</span>
        </Tooltip>
      ) : null}
      <span>{t('resources.host.uptime', { duration: uptime(t, host.uptimeSeconds) })}</span>
      <span className="ml-auto flex items-center gap-1.5">
        <span aria-hidden className={cx('size-1.5 rounded-full', stale ? 'bg-caution' : 'bg-positive motion-safe:animate-pulse')} />
        {stale ? t('resources.stale') : t('resources.live', { seconds: data.intervalMs / 1000 })}
      </span>
    </div>
  )
}

// ── Tiles ─────────────────────────────────────────────────────────────────────────────────────

function Tile({ icon, title, value, sub, children, critical, action }: {
  icon: ReactNode
  title: string
  value: ReactNode
  sub: ReactNode
  children: ReactNode
  critical?: boolean
  action?: ReactNode
}) {
  return (
    <div className={cx('surface flex min-w-0 flex-col gap-3 rounded-lg border p-4', critical ? 'border-critical/45' : 'border-line')}>
      <div className="flex min-h-5 items-center gap-1.5 text-xs font-medium text-ink-faint">
        {icon}<h3 className="truncate uppercase tracking-wide">{title}</h3>
        {action ? <span className="ml-auto">{action}</span> : null}
      </div>
      <div>
        <div className={cx('text-2xl font-semibold tabular-nums', critical ? 'text-critical' : 'text-ink')}>{value}</div>
        <div className="mt-0.5 text-xs text-ink-faint tabular-nums">{sub}</div>
      </div>
      {children}
    </div>
  )
}

function CpuTile({ data }: { data: ResourcesDto }) {
  const t = useTranslate()
  const { cpu } = data
  const busiest = Math.max(0, ...cpu.cores)
  return (
    <Tile icon={<Cpu size={14} />} title={t('resources.cpu.title')} value={percent(cpu.percent)}
      sub={t('resources.cpu.sub', { count: cpu.cores.length, percent: percent(busiest) })}>
      <Sparkline series={[{ values: cpu.history, label: t('resources.cpu.title'), format: percent }]} max={100} intervalMs={data.intervalMs} />
      {/* One bar per thread: a single busy thread (a stuck build) shows here while the total stays low. */}
      <div className="flex h-6 items-end gap-[2px]" role="img" aria-label={t('resources.cpu.perThread')}>
        {cpu.cores.map((core, index) => (
          <Tooltip key={index} label={t('resources.cpu.thread', { index, percent: percent(core) })}>
            <span className="flex h-full flex-1 items-end rounded-[1px] bg-sunken">
              <span className="w-full rounded-t-[1px] bg-accent transition-[height] duration-500" style={{ height: `${Math.max(4, core)}%` }} />
            </span>
          </Tooltip>
        ))}
      </div>
    </Tile>
  )
}

function MemoryTile({ data }: { data: ResourcesDto }) {
  const t = useTranslate()
  const { total, used, cache, swapTotal, swapUsed } = data.memory
  return (
    <Tile icon={<MemoryStick size={14} />} title={t('resources.memory.title')} value={formatBytes(used)}
      sub={t('resources.memory.sub', { total: formatBytes(total), available: formatBytes(total - used) })}>
      <Stacked label={t('resources.memory.title')} total={total} segments={[
        { value: used, className: 'bg-accent', label: t('resources.memory.used'), detail: t('resources.memory.usedDetail') },
        { value: cache, className: 'bg-accent/35', label: t('resources.memory.cache'), detail: t('resources.memory.cacheDetail') },
        { value: Math.max(0, total - used - cache), className: 'bg-sunken', label: t('resources.memory.free'), detail: '' },
      ]} />
      <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-ink-faint">
        <Legend className="bg-accent" label={t('resources.memory.used')} />
        {cache ? <Legend className="bg-accent/35" label={t('resources.memory.cache')} /> : null}
        {swapTotal ? (
          <Tooltip label={t('resources.memory.swapHint')}>
            <span tabIndex={0} className="ml-auto cursor-help tabular-nums">{t('resources.memory.swap', { used: formatBytes(swapUsed), total: formatBytes(swapTotal) })}</span>
          </Tooltip>
        ) : null}
      </div>
    </Tile>
  )
}

function DiskTile({ disk, low, onDetails }: { disk: NonNullable<ResourcesDto['disk']>; low: boolean; onDetails?: () => void }) {
  const t = useTranslate()
  const used = disk.total - disk.free
  return (
    <Tile icon={<HardDrive size={14} />} title={t('resources.disk.title', { mount: disk.mount })} critical={low}
      value={t('resources.disk.free', { free: formatBytes(disk.free) })}
      sub={t('resources.disk.sub', { percent: percent((used / disk.total) * 100), total: formatBytes(disk.total) })}
      action={onDetails ? <button type="button" onClick={onDetails} className="rounded px-1 text-xs normal-case tracking-normal text-accent hover:underline">{t('resources.disk.details')}</button> : null}>
      <div className="relative">
        <Stacked label={t('resources.disk.title', { mount: disk.mount })} total={disk.total} segments={[
          { value: used, className: low ? 'bg-critical' : 'bg-accent', label: t('resources.disk.used'), detail: '' },
          { value: disk.free, className: 'bg-sunken', label: t('resources.disk.freeLabel'), detail: '' },
        ]} />
        {/* Drawn where free space must not fall below. */}
        <Tooltip label={t('resources.disk.marginHint', { margin: formatBytes(disk.margin) })}>
          <span tabIndex={0} aria-label={t('resources.disk.marginLabel')} className="absolute -top-1 bottom-[-4px] w-0.5 cursor-help bg-ink"
            style={{ left: `${((disk.total - disk.margin) / disk.total) * 100}%` }} />
        </Tooltip>
      </div>
      <p className="text-xs text-ink-faint">
        {low ? <span className="font-medium text-critical">{t('resources.disk.below', { margin: formatBytes(disk.margin) })}</span>
          : t('resources.disk.kept', { margin: formatBytes(disk.margin) })}
      </p>
    </Tile>
  )
}

function NetworkTile({ network, intervalMs }: { network: NonNullable<ResourcesDto['network']>; intervalMs: number }) {
  const t = useTranslate()
  return (
    <Tile icon={<Network size={14} />} title={t('resources.network.title')} value={`↓ ${rate(network.rx)}`}
      sub={t('resources.network.sub', { tx: rate(network.tx) })}>
      <Sparkline intervalMs={intervalMs} series={[
        { values: network.rxHistory, label: t('resources.network.received'), format: rate },
        { values: network.txHistory, label: t('resources.network.sent'), format: rate, muted: true },
      ]} />
      <div className="flex gap-3 text-xs text-ink-faint">
        <Legend className="bg-accent" label={t('resources.network.received')} />
        <Legend className="bg-ink-faint" label={t('resources.network.sent')} />
      </div>
    </Tile>
  )
}

// ── Sillage's cgroup ──────────────────────────────────────────────────────────────────────────

function Envelope({ envelope, threads, tone }: { envelope: NonNullable<ResourcesDto['envelope']>; threads: number; tone: 'normal' | 'caution' | 'critical' }) {
  const t = useTranslate()
  const { held, cache, ceiling, cpuPercent, processes, pressure } = envelope
  const color = tone === 'critical' ? 'bg-critical' : tone === 'caution' ? 'bg-caution' : 'bg-accent'
  // Without a ceiling the bar has no end: scale it on what the group holds.
  const scale = ceiling ?? held + cache
  return (
    <section aria-labelledby="resources-envelope" className="flex flex-col gap-3">
      <div className="flex flex-col gap-1">
        <h2 id="resources-envelope" className="text-sm font-semibold">{t('resources.envelope.title')}</h2>
        <p className="max-w-2xl text-xs text-ink-faint">{t(ceiling ? 'resources.envelope.description' : 'resources.envelope.descriptionNoCeiling')}</p>
      </div>
      <div className="surface flex flex-col gap-3 rounded-lg border border-line p-4">
        <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
          <span className="text-lg font-semibold tabular-nums">{formatBytes(held)}</span>
          <span className="text-xs text-ink-faint tabular-nums">
            {ceiling ? t('resources.envelope.ofCeiling', { ceiling: formatBytes(ceiling), percent: percent((held / ceiling) * 100) }) : t('resources.envelope.noCeiling')}
          </span>
          <span className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-ink-faint tabular-nums sm:ml-auto">
            <span>{t('resources.envelope.cpu', { percent: percent(cpuPercent) })}</span>
            <span>{t('resources.envelope.processes', { count: processes })}</span>
            {pressure !== null ? (
              <Tooltip label={t('resources.envelope.pressureHint')}>
                <span tabIndex={0} className={cx('cursor-help underline decoration-dotted underline-offset-2', pressure > 5 && 'font-medium text-caution')}>
                  {t('resources.envelope.pressure', { percent: percent(pressure) })}
                </span>
              </Tooltip>
            ) : null}
          </span>
        </div>
        <Stacked label={t('resources.envelope.title')} total={scale} segments={[
          { value: held, className: color, label: t('resources.envelope.held'), detail: '' },
          { value: Math.min(cache, Math.max(0, scale - held)), className: 'bg-accent/30', label: t('resources.memory.cache'), detail: t('resources.memory.cacheDetail') },
          { value: Math.max(0, scale - held - cache), className: 'bg-sunken', label: t('resources.envelope.room'), detail: '' },
        ]} />
        {ceiling ? <p className="text-xs text-ink-faint">{t('resources.envelope.footnote', { threads })}</p> : null}
      </div>
    </section>
  )
}

// ── Who uses what ─────────────────────────────────────────────────────────────────────────────

type KindFilter = 'all' | 'session' | 'app' | 'other'
type Sort = 'memory' | 'cpu'

/** Name column, then Memory and Processor columns that line up from row to row and with their headers. */
const ROW_GRID = 'grid grid-cols-[1.25rem_minmax(0,1fr)_4.75rem_4rem] items-center gap-x-3 sm:grid-cols-[1.25rem_minmax(0,1fr)_7rem_10rem] md:gap-x-4'

const inFilter = (entry: ResourceConsumerDto, filter: KindFilter) =>
  filter === 'all' || (filter === 'session' ? entry.kind === 'session' || entry.kind === 'terminal' : filter === 'app' ? entry.kind === 'app' : entry.kind === 'other' || entry.kind === 'sillage')

function Consumers({ data, consumers, projectFilter }: { data: ResourcesDto; consumers: ResourceConsumerDto[]; projectFilter: (projectId: string | null) => boolean }) {
  const t = useTranslate()
  const narrow = useMediaQuery('(max-width: 639px)')
  const [filter, setFilter] = useState<KindFilter>('all')
  const [sort, setSort] = useState<Sort>('memory')
  const [expanded, setExpanded] = useState(false)
  // The page's project filter keeps the daemon and outside services, which belong to no project.
  const visible = consumers.filter((entry) => entry.kind === 'sillage' || entry.kind === 'other' || projectFilter(entry.projectId))
  const rows = useMemo(() => visible.filter((entry) => inFilter(entry, filter))
    .sort((a, b) => sort === 'memory' ? b.memory - a.memory : b.cpuPercent - a.cpuPercent), [visible, filter, sort])
  const maxMemory = Math.max(1, ...rows.map((entry) => entry.memory))
  const count = (kind: KindFilter) => visible.filter((entry) => inFilter(entry, kind)).length
  const filters: { value: KindFilter; label: string; text: string }[] = [
    { value: 'all', label: t('resources.consumers.all'), text: `${t('resources.consumers.all')} · ${count('all')}` },
    { value: 'session', label: t('resources.consumers.sessions'), text: `${t('resources.consumers.sessions')} · ${count('session')}` },
    { value: 'app', label: t('resources.consumers.apps'), text: `${t('resources.consumers.apps')} · ${count('app')}` },
  ]
  if (count('other') > 1) filters.push({ value: 'other', label: t('resources.consumers.outside'), text: `${t('resources.consumers.outside')} · ${count('other')}` })

  // Column headers sort the list, like any table: no separate "sort by" control to find.
  const header = (value: Sort, label: string) => (
    <button type="button" onClick={() => setSort(value)} aria-pressed={sort === value}
      className={cx('flex items-center justify-end gap-1 justify-self-end text-xs font-medium hover:text-ink', sort === value ? 'text-ink' : 'text-ink-faint')}>
      {/* Arrow first, so every label ends on the column's right edge like its values. */}
      {sort === value ? <ArrowDown size={12} aria-hidden /> : null}{label}
    </button>
  )

  return (
    <section aria-labelledby="resources-consumers" className="flex flex-col gap-3">
      <div className="flex flex-col gap-1">
        <h2 id="resources-consumers" className="text-sm font-semibold">{t('resources.consumers.title')}</h2>
        <p className="max-w-2xl text-xs text-ink-faint">{t('resources.consumers.description')}</p>
      </div>
      <Segmented label={t('resources.consumers.filter')} value={filter} onChange={setFilter} options={filters} className="self-start" />
      <div className="surface rounded-lg border border-line">
        <div className={cx(ROW_GRID, 'border-b border-line px-3 py-2 md:px-4')}>
          <span className="col-span-2 text-xs text-ink-faint">{t('resources.consumers.count', { count: rows.length })}</span>
          {header('memory', t('resources.consumers.memory'))}
          {header('cpu', narrow ? t('resources.consumers.cpuShort') : t('resources.consumers.cpu'))}
        </div>
        <ul className="flex flex-col divide-y divide-line">
          {(expanded ? rows : rows.slice(0, FOLD)).map((entry) => (
            <ConsumerRow key={entry.id} entry={entry} memoryShare={entry.memory / maxMemory} narrow={narrow} threads={data.host.threads} />
          ))}
          {rows.length > FOLD ? (
            <li>
              <button type="button" onClick={() => setExpanded(!expanded)} className="flex min-h-10 w-full items-center justify-center text-xs text-ink-soft hover:text-ink">
                {expanded ? t('resources.consumers.showLess', { count: FOLD }) : t('resources.consumers.showMore', { count: rows.length - FOLD })}
              </button>
            </li>
          ) : null}
          {data.rest && filter === 'all' ? (
            <li className={cx(ROW_GRID, 'px-3 py-2.5 text-xs text-ink-faint md:px-4')}>
              <Box size={15} className="justify-self-center" aria-hidden />
              <span className="min-w-0">{t('resources.consumers.rest', { count: data.rest.count })}</span>
              <span className="justify-self-end tabular-nums">{formatBytes(data.rest.memory)}</span>
              <span className="justify-self-end tabular-nums">{percent(data.rest.cpuPercent)}</span>
            </li>
          ) : null}
          {!rows.length ? <li className="px-4 py-6 text-center text-sm text-ink-faint">{t('resources.consumers.empty')}</li> : null}
        </ul>
      </div>
    </section>
  )
}

function ConsumerIcon({ entry }: { entry: ResourceConsumerDto }) {
  if (entry.kind === 'session' && entry.agent) return <AgentIcon agent={entry.agent} size={16} />
  if (entry.kind === 'terminal') return <SquareTerminal size={15} className="text-ink-faint" />
  if (entry.kind === 'app') return <Server size={15} className="text-ink-faint" />
  if (entry.kind === 'sillage') return <span className="size-3.5 rounded-full bg-accent" aria-hidden />
  return <Box size={15} className="text-ink-faint" />
}

const KIND_LABELS: Record<ResourceConsumerDto['kind'], MessageKey> = {
  session: 'resources.kind.session', terminal: 'resources.kind.terminal', app: 'resources.kind.app',
  sillage: 'resources.kind.sillage', other: 'resources.kind.outside',
}

function ConsumerRow({ entry, memoryShare, narrow, threads }: { entry: ResourceConsumerDto; memoryShare: number; narrow: boolean; threads: number }) {
  const t = useTranslate()
  const heavy = entry.memory > HEAVY_MEMORY || entry.cpuPercent > HEAVY_CPU
  const name = entry.kind === 'sillage' ? t('resources.kind.sillage') : entry.kind === 'terminal' ? t('resources.kind.terminal') : entry.name
  const detail = [
    entry.kind === 'sillage' ? t('resources.consumers.daemon') : entry.detail,
    entry.commands ? t('resources.consumers.commands', { count: entry.commands }) : null,
  ].filter(Boolean).join(' · ')
  return (
    <li className={cx(ROW_GRID, 'px-3 py-2.5 md:px-4')}>
      <span className="flex size-5 items-center justify-center"><ConsumerIcon entry={entry} /></span>
      <div className="min-w-0">
        <div className="flex min-w-0 items-center gap-1.5 text-sm">
          {entry.conversationId ? (
            <Link to={conversationPath({ projectId: entry.projectId, id: entry.conversationId })} className="flex min-w-0 items-center gap-1 font-medium text-ink hover:text-accent">
              <span className="truncate">{name || t('resources.consumers.untitled')}</span><ArrowUpRight size={12} className="shrink-0 text-ink-faint" />
            </Link>
          ) : <span className={cx('truncate', entry.kind === 'app' ? 'font-mono text-[0.8125rem]' : 'font-medium')}>{name}</span>}
          {/* On a phone the name needs the room: ports wait for the Processes tab, the warning shrinks to its icon. */}
          {!narrow ? entry.ports.map((port) => <PortBadge key={port} port={port} />) : null}
          {heavy ? (narrow
            ? <AlertTriangle size={13} className="shrink-0 text-caution" aria-label={t('resources.consumers.heavy')} />
            : <Badge tone="caution">{t('resources.consumers.heavy')}</Badge>) : null}
        </div>
        <div className="mt-0.5 flex min-w-0 gap-1.5 text-xs text-ink-faint">
          <span className="shrink-0 text-ink-soft">{entry.projectName ?? t(KIND_LABELS[entry.kind])}</span>
          {detail ? <><span aria-hidden>·</span><span className="truncate">{detail}</span></> : null}
        </div>
      </div>
      {/* Memory: the value and, under it, its size against the largest row, so outliers stand out. */}
      <div className="flex flex-col items-end gap-1.5">
        <Tooltip label={<span className="tabular-nums">{entry.cache !== null
          ? t('resources.consumers.memoryHint', { held: formatBytes(entry.memory), cache: formatBytes(entry.cache), count: entry.processes })
          : t('resources.consumers.memoryHintResident', { held: formatBytes(entry.memory), count: entry.processes })}</span>}>
          <span tabIndex={0} className="cursor-help text-sm tabular-nums">{formatBytes(entry.memory)}</span>
        </Tooltip>
        <span className="h-1 w-full rounded-full bg-sunken"><span className="block h-full rounded-full bg-accent/70" style={{ width: `${Math.max(2, memoryShare * 100)}%` }} /></span>
      </div>
      {/* Processor: the last two minutes beside the current value. */}
      <div className="flex items-center justify-end gap-2">
        {narrow ? null : <ActivityTrace values={entry.history} threads={threads} />}
        <Tooltip label={t('resources.consumers.cpuHint', { percent: percent(entry.cpuPercent), threads: decimal((entry.cpuPercent / 100) * threads), total: threads })}>
          <span tabIndex={0} className="w-12 cursor-help text-right text-sm tabular-nums">{percent(entry.cpuPercent)}</span>
        </Tooltip>
      </div>
    </li>
  )
}

/**
 * A row's processor history. The scale starts at one full thread so an idle process stays a flat,
 * neutral rule instead of an accent line magnified out of noise; activity rises out of it.
 */
function ActivityTrace({ values, threads }: { values: number[]; threads: number }) {
  const width = 80
  const height = 22
  const top = Math.max(100 / threads, ...values) * 1.1
  const idle = Math.max(0, ...values) < 0.25
  const x = (index: number) => (index / Math.max(1, values.length - 1)) * width
  const y = (value: number) => height - 1 - (value / top) * (height - 3)
  const line = values.map((value, index) => `${index ? 'L' : 'M'}${x(index).toFixed(1)},${y(value).toFixed(1)}`).join('')
  return (
    <svg viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" className="h-[22px] w-20 shrink-0" aria-hidden>
      <line x1={0} x2={width} y1={height - 0.5} y2={height - 0.5} className="stroke-line-strong" strokeWidth={1} vectorEffect="non-scaling-stroke" />
      {idle || values.length < 2 ? null : <>
        <path d={`${line}L${width},${height}L0,${height}Z`} className="fill-accent/15" />
        <path d={line} fill="none" className="stroke-accent" strokeWidth={1.5} strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
      </>}
    </svg>
  )
}

// ── Disk detail ───────────────────────────────────────────────────────────────────────────────

const PLACE_LABELS: Record<SillageDiskPlace, MessageKey> = {
  database: 'resources.place.database', worktrees: 'resources.place.worktrees', releases: 'resources.place.releases',
  attachments: 'resources.place.attachments', agents: 'resources.place.agents', accounts: 'resources.place.accounts',
  skills: 'resources.place.skills', other: 'resources.place.other',
}

function DiskDialog({ open, onOpenChange, mount }: { open: boolean; onOpenChange: (open: boolean) => void; mount: string }) {
  const t = useTranslate()
  const usage = useDiskUsage(open)
  const measure = useMeasureDisk()
  const data = usage.data
  // Opening the window is the request: measure unless a recent result stands (the server decides).
  const { mutate } = measure
  useEffect(() => { if (open) mutate(false) }, [open, mutate])
  const measuring = data?.state === 'measuring' || measure.isPending
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-black/60 backdrop-blur-[2px]" />
        <Dialog.Content aria-describedby={undefined}
          className="surface fixed inset-x-0 bottom-0 z-50 flex max-h-[90dvh] flex-col rounded-t-xl border border-line shadow-pop sm:inset-auto sm:top-1/2 sm:left-1/2 sm:w-[min(40rem,calc(100vw-2rem))] sm:-translate-x-1/2 sm:-translate-y-1/2 sm:rounded-xl">
          <div className="flex items-center gap-2 border-b border-line px-4 py-3">
            <HardDrive size={16} className="shrink-0 text-ink-faint" />
            <Dialog.Title className="truncate text-sm font-semibold">{t('resources.diskDialog.title', { mount })}</Dialog.Title>
            <Dialog.Close asChild><IconButton label={t('resources.diskDialog.close')} className="ml-auto"><X size={18} /></IconButton></Dialog.Close>
          </div>
          <div className="min-h-0 overflow-y-auto p-4">
            {data?.state === 'failed' ? <Banner>{t('resources.diskDialog.failed')} {data.error}</Banner> : null}
            {data && data.state !== 'failed' && (data.home.length || data.sillage.length) ? <DiskLists usage={data} /> : null}
            {measuring && !data?.home.length ? <p role="status" className="py-6 text-center text-sm text-ink-faint">{t('resources.diskDialog.measuring')}</p> : null}
          </div>
          <div className="flex flex-wrap items-center gap-2 border-t border-line px-4 py-3">
            <Link to="/settings/stockage" onClick={() => onOpenChange(false)} className="text-xs text-accent hover:underline">{t('resources.diskDialog.storage')}</Link>
            <span className="text-xs text-ink-faint">
              {measuring ? t('resources.diskDialog.measuringShort')
                : data?.measuredAt ? t('resources.diskDialog.measuredAt', { time: new Date(data.measuredAt).toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' }) }) : null}
            </span>
            <Button size="sm" variant="secondary" className="ml-auto" icon={<RefreshCw size={14} />} disabled={measuring} onClick={() => measure.mutate(true)}>
              {t('resources.diskDialog.remeasure')}
            </Button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

function DiskLists({ usage }: { usage: DiskUsageDto }) {
  const t = useTranslate()
  const max = Math.max(1, ...usage.home.map((entry) => entry.bytes), ...usage.sillage.map((entry) => entry.bytes))
  const bar = (bytes: number, sillage: boolean) => (
    <span className="h-1.5 w-full rounded-full bg-sunken"><span className={cx('block h-full rounded-full', sillage ? 'bg-accent' : 'bg-ink-faint/60')} style={{ width: `${(bytes / max) * 100}%` }} /></span>
  )
  return (
    <div className="flex flex-col gap-5">
      <p className="text-xs text-ink-faint">{t('resources.diskDialog.intro')}</p>
      {usage.sillage.length ? (
        <section className="flex flex-col gap-3">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-ink-faint">{t('resources.diskDialog.sillage')}</h3>
          <ul className="flex flex-col gap-3">
            {usage.sillage.map((entry) => (
              <li key={entry.path} className="flex flex-col gap-1">
                <div className="flex min-w-0 items-baseline gap-2 text-sm">
                  <span className="truncate font-medium">{entry.place === 'other' ? entry.path.split('/').at(-1) : t(PLACE_LABELS[entry.place])}</span>
                  <span className="ml-auto shrink-0 tabular-nums">{formatBytes(entry.bytes)}</span>
                </div>
                {bar(entry.bytes, true)}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {usage.home.length ? (
        <section className="flex flex-col gap-3">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-ink-faint">{t('resources.diskDialog.home')}</h3>
          <ul className="flex flex-col gap-3">
            {usage.home.map((entry) => (
              <li key={entry.path} className="flex flex-col gap-1">
                <div className="flex min-w-0 items-baseline gap-2 text-sm">
                  <code className="truncate font-mono text-[0.8125rem]">{entry.path}</code>
                  <span className="ml-auto shrink-0 tabular-nums">{formatBytes(entry.bytes)}</span>
                </div>
                {bar(entry.bytes, false)}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  )
}

// ── Marks ─────────────────────────────────────────────────────────────────────────────────────

function Legend({ className, label }: { className: string; label: string }) {
  return <span className="flex items-center gap-1.5"><span aria-hidden className={cx('size-2 rounded-[2px]', className)} />{label}</span>
}

/** A horizontal bar of parts; 2 px gaps keep adjacent fills apart, each part says what it is on hover. */
function Stacked({ segments, total, label }: { segments: { value: number; className: string; label: string; detail: string }[]; total: number; label: string }) {
  return (
    <div role="img" aria-label={`${label} : ${segments.map((segment) => `${segment.label} ${formatBytes(segment.value)}`).join(', ')}`} className="flex h-2.5 w-full gap-[2px] overflow-hidden rounded-full">
      {segments.filter((segment) => segment.value > 0 && total > 0).map((segment) => (
        <Tooltip key={segment.label} label={<span className="tabular-nums">{segment.label} · {formatBytes(segment.value)}{segment.detail ? ` · ${segment.detail}` : ''}</span>}>
          <span className={cx('h-full transition-[width] duration-500', segment.className)} style={{ width: `${(segment.value / total) * 100}%` }} />
        </Tooltip>
      ))}
    </div>
  )
}

/**
 * Two minutes of history as a 2 px line, with a crosshair and the value under the pointer.
 * Several series share one scale (received and sent are both bytes per second).
 */
function Sparkline({ series, max, height = 36, intervalMs }: {
  series: { values: number[]; label: string; format: (value: number) => string; muted?: boolean }[]
  max?: number
  height?: number
  intervalMs: number
}) {
  const t = useTranslate()
  const [hover, setHover] = useState<number | null>(null)
  const width = 200
  const length = series[0]?.values.length ?? 0
  const top = max ?? Math.max(1, ...series.flatMap((entry) => entry.values)) * 1.15
  const x = (index: number) => (index / Math.max(1, length - 1)) * width
  const y = (value: number) => height - 1 - (Math.min(value, top) / top) * (height - 2)
  const path = (values: number[]) => values.map((value, index) => `${index ? 'L' : 'M'}${x(index).toFixed(1)},${y(value).toFixed(1)}`).join('')
  const first = series[0]
  const index = hover !== null ? Math.min(hover, length - 1) : null
  return (
    <div className="relative" onPointerLeave={() => setHover(null)}
      onPointerMove={(event) => {
        const box = event.currentTarget.getBoundingClientRect()
        setHover(Math.max(0, Math.round(((event.clientX - box.left) / box.width) * (length - 1))))
      }}>
      <svg viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" className="block w-full" style={{ height }} aria-hidden>
        <line x1={0} x2={width} y1={height - 0.5} y2={height - 0.5} className="stroke-line" strokeWidth={1} vectorEffect="non-scaling-stroke" />
        {first && length > 1 ? <path d={`${path(first.values)}L${width},${height}L0,${height}Z`} className="fill-accent/10" /> : null}
        {length > 1 ? series.map((entry) => (
          <path key={entry.label} d={path(entry.values)} fill="none" strokeWidth={entry.muted ? 1.5 : 2} vectorEffect="non-scaling-stroke"
            strokeLinejoin="round" className={entry.muted ? 'stroke-ink-faint' : 'stroke-accent'} />
        )) : null}
        {index !== null ? <line x1={x(index)} x2={x(index)} y1={0} y2={height} className="stroke-ink-faint" strokeWidth={1} vectorEffect="non-scaling-stroke" /> : null}
      </svg>
      {index !== null && length > 1 ? (
        <div className="surface pointer-events-none absolute -top-2 z-10 rounded-md border border-line px-2 py-1 text-xs whitespace-nowrap shadow-pop tabular-nums"
          style={{ left: `${(index / Math.max(1, length - 1)) * 100}%`, transform: `translate(${index > length / 2 ? '-100%' : '0'}, -100%)` }}>
          <div className="text-ink-faint">{t('resources.ago', { seconds: Math.round(((length - 1 - index) * intervalMs) / 1000) })}</div>
          {series.map((entry) => <div key={entry.label}>{entry.label} {entry.format(entry.values[index] ?? 0)}</div>)}
        </div>
      ) : null}
    </div>
  )
}
