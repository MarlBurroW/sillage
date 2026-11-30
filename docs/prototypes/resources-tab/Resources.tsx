import * as Dialog from '@radix-ui/react-dialog'
import { AlertTriangle, ArrowDown, ArrowUpRight, Box, Cpu, HardDrive, MemoryStick, Network, Server, X } from 'lucide-react'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { AgentIcon } from '../../../apps/web/src/components/AgentIcon'
import { Badge, Banner, Button, IconButton, Segmented, cx } from '../../../apps/web/src/components/ui'
import { Tooltip } from '../../../apps/web/src/components/ui/Tooltip'
import { formatBytes } from '../../../apps/web/src/lib/attachments'
import type { Consumer, ConsumerKind, Edition, Role, Snapshot } from './data'

const HISTORY = 60
const TICK = 2000

// ── Live layer ────────────────────────────────────────────────────────────────────────────────
// The real collector would push one sample every 2 s over the socket while the tab is open; the
// mockup wobbles the snapshot instead and keeps the last two minutes in memory.

interface Live {
  snapshot: Snapshot
  cpu: number[]
  cores: number[]
  rx: number[]
  tx: number[]
  consumerCpu: Map<string, number[]>
}

const wobble = (value: number, spread: number) => Math.max(0, value * (1 + (Math.random() - 0.5) * spread))

function sample(base: Snapshot): Snapshot {
  return {
    ...base,
    cpu: Math.min(100, wobble(base.cpu, 0.5)),
    memory: { ...base.memory, used: wobble(base.memory.used, 0.02) },
    net: { rx: wobble(base.net.rx, 0.9), tx: wobble(base.net.tx, 0.9) },
    sillage: { ...base.sillage, anon: Math.min(base.sillage.high * 0.99, wobble(base.sillage.anon, 0.03)), cpu: wobble(base.sillage.cpu, 0.4) },
    consumers: base.consumers.map((entry) => ({ ...entry, cpu: wobble(entry.cpu, 0.6), anon: wobble(entry.anon, 0.02) })),
  }
}

function useLive(base: Snapshot, paused: boolean): Live {
  const seed = (): Live => {
    const samples = Array.from({ length: HISTORY }, () => sample(base))
    return {
      snapshot: samples[HISTORY - 1]!,
      cpu: samples.map((entry) => entry.cpu),
      cores: Array.from({ length: base.host.threads }, () => Math.min(100, wobble(base.cpu, 1.6))),
      rx: samples.map((entry) => entry.net.rx),
      tx: samples.map((entry) => entry.net.tx),
      consumerCpu: new Map(base.consumers.map((consumer) => [consumer.id, samples.map((entry) => entry.consumers.find((c) => c.id === consumer.id)!.cpu)])),
    }
  }
  const [live, setLive] = useState(seed)
  const baseRef = useRef(base)
  useEffect(() => { if (baseRef.current !== base) { baseRef.current = base; setLive(seed()) } })
  useEffect(() => {
    if (paused) return
    const timer = setInterval(() => setLive((previous) => {
      const next = sample(baseRef.current)
      const push = (list: number[], value: number) => [...list.slice(1 - HISTORY), value]
      return {
        snapshot: next,
        cpu: push(previous.cpu, next.cpu),
        cores: previous.cores.map(() => Math.min(100, wobble(next.cpu, 1.6))),
        rx: push(previous.rx, next.net.rx),
        tx: push(previous.tx, next.net.tx),
        consumerCpu: new Map(next.consumers.map((entry) => [entry.id, push(previous.consumerCpu.get(entry.id) ?? [], entry.cpu)])),
      }
    }), TICK)
    return () => clearInterval(timer)
  }, [paused])
  return live
}

// ── Formatting ────────────────────────────────────────────────────────────────────────────────

const percent = (value: number) => `${value < 10 ? value.toFixed(1).replace('.', ',') : Math.round(value)} %`
const rate = (bytes: number) => `${formatBytes(bytes)}/s`
const decimal = (value: number) => value.toFixed(2).replace('.', ',')

// ── Page ──────────────────────────────────────────────────────────────────────────────────────

type KindFilter = 'all' | 'session' | 'app' | 'other'
type Sort = 'memory' | 'cpu'

export function Resources({ base, role, edition, narrow }: { base: Snapshot; role: Role; edition: Edition; narrow: boolean }) {
  const [paused, setPaused] = useState(false)
  const live = useLive(base, paused)
  const { snapshot } = live
  const [diskOpen, setDiskOpen] = useState(false)
  const admin = role === 'admin'
  const server = edition === 'server'
  const diskFree = snapshot.disk.total - snapshot.disk.used
  const diskLow = diskFree < snapshot.disk.margin
  const ceilingShare = snapshot.sillage.anon / snapshot.sillage.high
  const ceilingTone = ceilingShare > 0.85 ? 'critical' : ceilingShare > 0.7 ? 'caution' : 'normal'

  return (
    <div className="flex flex-col gap-6">
      {/* One line naming the machine: what "this machine" is matters on a shared server. */}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-ink-faint">
        <span className="flex items-center gap-1.5 text-sm font-medium text-ink"><Server size={15} className="text-ink-faint" />{snapshot.host.name}</span>
        <span>{snapshot.host.cpu} · {snapshot.host.threads} threads</span>
        <Tooltip label="Charge moyenne sur 1, 5 et 15 minutes : nombre de tâches qui veulent le processeur. Sous 16, la machine suit.">
          <span tabIndex={0} className="cursor-help underline decoration-dotted underline-offset-2">charge {snapshot.host.load.map(decimal).join(' · ')}</span>
        </Tooltip>
        <span>allumée depuis {snapshot.host.uptime}</span>
        <button type="button" onClick={() => setPaused(!paused)} className="ml-auto flex items-center gap-1.5 rounded-md px-1.5 py-0.5 hover:bg-surface-high hover:text-ink">
          <span aria-hidden className={cx('size-1.5 rounded-full', paused ? 'bg-ink-faint' : 'bg-positive motion-safe:animate-pulse')} />
          {paused ? 'En pause' : 'En direct · toutes les 2 s'}
        </button>
      </div>

      {diskLow ? (
        <Banner tone="critical">
          <span className="font-medium">Disque presque plein : {formatBytes(diskFree)} libres sur {snapshot.disk.mount}.</span>{' '}
          Il en faut {formatBytes(snapshot.disk.margin)} : {snapshot.disk.marginReason}.{' '}
          {admin ? <button type="button" onClick={() => setDiskOpen(true)} className="font-medium underline underline-offset-2">Voir ce qui l’occupe</button> : null}
        </Banner>
      ) : null}
      {server && ceilingTone !== 'normal' ? (
        <Banner tone={ceilingTone === 'critical' ? 'critical' : 'caution'}>
          <span className="font-medium">Sillage approche son plafond mémoire ({percent(ceilingShare * 100)}).</span>{' '}
          Au-delà, le système ralentit toutes les sessions et leurs shells. La plus gourmande est indiquée plus bas.
        </Banner>
      ) : null}

      <section aria-labelledby="res-machine" className="flex flex-col gap-3">
        <h2 id="res-machine" className="sr-only">Machine</h2>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <CpuTile live={live} />
          <MemoryTile snapshot={snapshot} />
          <DiskTile snapshot={snapshot} low={diskLow} onDetails={admin ? () => setDiskOpen(true) : undefined} />
          <NetworkTile live={live} />
        </div>
      </section>

      {server ? <CeilingSection snapshot={snapshot} tone={ceilingTone} /> : null}

      <Consumers live={live} role={role} edition={edition} narrow={narrow} />

      <DiskDialog open={diskOpen} onOpenChange={setDiskOpen} snapshot={snapshot} />
    </div>
  )
}

// ── Tiles ─────────────────────────────────────────────────────────────────────────────────────

function Tile({ icon, title, value, sub, children, tone = 'normal', action }: {
  icon: ReactNode
  title: string
  value: ReactNode
  sub: ReactNode
  children: ReactNode
  tone?: 'normal' | 'critical'
  action?: ReactNode
}) {
  return (
    <div className={cx('surface flex min-w-0 flex-col gap-3 rounded-lg border p-4', tone === 'critical' ? 'border-critical/45' : 'border-line')}>
      <div className="flex items-center gap-1.5 text-xs font-medium text-ink-faint">
        {icon}<span className="uppercase tracking-wide">{title}</span>
        {action ? <span className="ml-auto">{action}</span> : null}
      </div>
      <div>
        <div className={cx('text-2xl font-semibold tabular-nums', tone === 'critical' ? 'text-critical' : 'text-ink')}>{value}</div>
        <div className="mt-0.5 text-xs text-ink-faint tabular-nums">{sub}</div>
      </div>
      {children}
    </div>
  )
}

function CpuTile({ live }: { live: Live }) {
  const total = live.snapshot.cpu
  return (
    <Tile icon={<Cpu size={14} />} title="Processeur" value={percent(total)} sub={`${live.cores.length} threads · le plus chargé à ${percent(Math.max(...live.cores))}`}>
      <Sparkline series={[{ values: live.cpu, label: 'Processeur', format: percent }]} max={100} />
      {/* One bar per thread: a single busy thread (a stuck build) shows here when the total stays low. */}
      <div className="flex h-6 items-end gap-[2px]" aria-label="Charge par thread">
        {live.cores.map((core, index) => (
          <Tooltip key={index} label={`Thread ${index} · ${percent(core)}`}>
            <span className="flex h-full flex-1 items-end rounded-[1px] bg-sunken">
              <span className="w-full rounded-t-[1px] bg-accent transition-[height] duration-500" style={{ height: `${Math.max(4, core)}%` }} />
            </span>
          </Tooltip>
        ))}
      </div>
    </Tile>
  )
}

function MemoryTile({ snapshot }: { snapshot: Snapshot }) {
  const { total, used, cache, swapTotal, swapUsed } = snapshot.memory
  const free = Math.max(0, total - used - cache)
  return (
    <Tile icon={<MemoryStick size={14} />} title="Mémoire" value={formatBytes(used)} sub={`utilisés sur ${formatBytes(total)} · ${formatBytes(total - used)} disponibles`}>
      <Stacked label="Répartition de la mémoire" segments={[
        { value: used, className: 'bg-accent', label: 'Utilisée', detail: 'tenue par les programmes' },
        { value: cache, className: 'bg-accent/35', label: 'Cache', detail: 'fichiers récents, rendue dès qu’un programme en a besoin' },
        { value: free, className: 'bg-sunken', label: 'Libre', detail: '' },
      ]} total={total} />
      <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-ink-faint">
        <Legend className="bg-accent" label="Utilisée" />
        <Legend className="bg-accent/35" label="Cache" />
        <Tooltip label="Mémoire déplacée sur le disque. Beaucoup de swap qui bouge = la machine manque de mémoire.">
          <span tabIndex={0} className="ml-auto cursor-help tabular-nums">swap {formatBytes(swapUsed)} / {formatBytes(swapTotal)}</span>
        </Tooltip>
      </div>
    </Tile>
  )
}

function DiskTile({ snapshot, low, onDetails }: { snapshot: Snapshot; low: boolean; onDetails?: () => void }) {
  const { total, used, margin, mount } = snapshot.disk
  const free = total - used
  return (
    <Tile icon={<HardDrive size={14} />} title={`Disque ${mount}`} tone={low ? 'critical' : 'normal'}
      value={`${formatBytes(free)} libres`} sub={`${percent((used / total) * 100)} utilisés sur ${formatBytes(total)}`}
      action={onDetails ? <button type="button" onClick={onDetails} className="rounded px-1 text-xs normal-case tracking-normal text-accent hover:underline">Détail</button> : null}>
      <div className="relative">
        <Stacked label="Occupation du disque" total={total} segments={[
          { value: used, className: low ? 'bg-critical' : 'bg-accent', label: 'Utilisé', detail: '' },
          { value: free, className: 'bg-sunken', label: 'Libre', detail: '' },
        ]} />
        {/* The margin is drawn where free space must not fall below. */}
        <Tooltip label={`Marge à garder : ${formatBytes(margin)}. ${snapshot.disk.marginReason}.`}>
          <span tabIndex={0} aria-label="Marge à garder" className="absolute -top-1 bottom-[-4px] w-0.5 cursor-help bg-ink" style={{ left: `${((total - margin) / total) * 100}%` }} />
        </Tooltip>
      </div>
      <p className="text-xs text-ink-faint">{low ? <span className="font-medium text-critical">Sous la marge de {formatBytes(margin)}</span> : `Marge de ${formatBytes(margin)} respectée`}</p>
    </Tile>
  )
}

function NetworkTile({ live }: { live: Live }) {
  const { rx, tx } = live.snapshot.net
  return (
    <Tile icon={<Network size={14} />} title="Réseau" value={<span className="flex items-baseline gap-3"><span>↓ {rate(rx)}</span></span>} sub={`↑ ${rate(tx)} · interface publique`}>
      <Sparkline series={[
        { values: live.rx, label: 'Reçu', format: rate },
        { values: live.tx, label: 'Envoyé', format: rate, muted: true },
      ]} />
      <div className="flex gap-3 text-xs text-ink-faint">
        <Legend className="bg-accent" label="Reçu" />
        <Legend className="bg-ink-faint" label="Envoyé" />
      </div>
    </Tile>
  )
}

// ── Sillage cgroup ────────────────────────────────────────────────────────────────────────────

function CeilingSection({ snapshot, tone }: { snapshot: Snapshot; tone: 'normal' | 'caution' | 'critical' }) {
  const { anon, cache, high, cpu, pids, pressure } = snapshot.sillage
  const color = tone === 'critical' ? 'bg-critical' : tone === 'caution' ? 'bg-caution' : 'bg-accent'
  return (
    <section aria-labelledby="res-ceiling" className="flex flex-col gap-3">
      <div className="flex flex-col gap-1">
        <h2 id="res-ceiling" className="text-sm font-semibold">Sillage et ses sessions</h2>
        <p className="max-w-2xl text-xs text-ink-faint">
          Le serveur, les CLI et tout ce qu’ils lancent partagent une seule enveloppe mémoire. Quand elle approche du plafond, le système ralentit tout ce qui s’y trouve, y compris les shells des agents.
        </p>
      </div>
      <div className="surface flex flex-col gap-3 rounded-lg border border-line p-4">
        <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
          <span className="text-lg font-semibold tabular-nums">{formatBytes(anon)}</span>
          <span className="text-xs text-ink-faint tabular-nums">sur un plafond de {formatBytes(high)} · {percent((anon / high) * 100)}</span>
          <span className="ml-auto flex flex-wrap gap-x-4 gap-y-1 text-xs text-ink-faint tabular-nums">
            <span>processeur {percent(cpu / snapshot.host.threads)}</span>
            <span>{pids} processus</span>
            <Tooltip label="Part du temps où des tâches de Sillage ont attendu de la mémoire, sur les 10 dernières secondes. 0 % : rien n’attend.">
              <span tabIndex={0} className={cx('cursor-help underline decoration-dotted underline-offset-2', pressure > 5 && 'font-medium text-caution')}>attente mémoire {percent(pressure)}</span>
            </Tooltip>
          </span>
        </div>
        <div className="relative">
          <Stacked label="Mémoire de Sillage" total={high} segments={[
            { value: anon, className: color, label: 'Tenue', detail: 'par le serveur et les sessions' },
            { value: Math.min(cache, Math.max(0, high - anon)), className: 'bg-accent/30', label: 'Cache', detail: 'récupérable' },
            { value: Math.max(0, high - anon - cache), className: 'bg-sunken', label: 'Marge', detail: '' },
          ]} />
        </div>
        <p className="text-xs text-ink-faint">
          Plafond <code className="font-mono">memory.high</code> de <code className="font-mono">sillage.service</code>. Le cache compte dans l’enveloppe mais se libère avant tout ralentissement.
        </p>
      </div>
    </section>
  )
}

// ── Who uses what ─────────────────────────────────────────────────────────────────────────────

/** The heaviest rows are what the page is for; the long tail of idle apps stays one click away. */
const FOLD = 10

const KIND_LABELS: Record<ConsumerKind, string> = { session: 'Session', app: 'App', daemon: 'Sillage', other: 'Hors Sillage' }

/** Name column, then Memory and Processor columns that line up from row to row and with their headers. */
const ROW_GRID = 'grid grid-cols-[1.25rem_minmax(0,1fr)_4.75rem_4rem] items-center gap-x-3 sm:grid-cols-[1.25rem_minmax(0,1fr)_7rem_10rem] md:gap-x-4'

function Consumers({ live, role, edition, narrow }: { live: Live; role: Role; edition: Edition; narrow: boolean }) {
  const [filter, setFilter] = useState<KindFilter>('all')
  const [sort, setSort] = useState<Sort>('memory')
  const [expanded, setExpanded] = useState(false)
  const admin = role === 'admin'
  const threads = live.snapshot.host.threads
  const all = live.snapshot.consumers
  // A member sees their own sessions and apps; the rest of the machine folds into one line.
  const visible = admin ? all : all.filter((entry) => entry.mine)
  const hidden = admin ? [] : all.filter((entry) => !entry.mine)
  const rows = useMemo(() => {
    const kept = visible.filter((entry) => filter === 'all' || entry.kind === filter || (filter === 'other' && entry.kind === 'daemon'))
    return [...kept].sort((a, b) => sort === 'memory' ? b.anon - a.anon : b.cpu - a.cpu)
  }, [visible, filter, sort])
  const maxMemory = Math.max(...rows.map((entry) => entry.anon), 1)
  const count = (kind: KindFilter) => visible.filter((entry) => kind === 'all' || entry.kind === kind || (kind === 'other' && entry.kind === 'daemon')).length
  const filters: { value: KindFilter; label: string; text: string }[] = [
    { value: 'all', label: 'Tout', text: `Tout · ${count('all')}` },
    { value: 'session', label: 'Sessions', text: `Sessions · ${count('session')}` },
    { value: 'app', label: 'Apps', text: `Apps · ${count('app')}` },
  ]
  if (admin) filters.push({ value: 'other', label: edition === 'server' ? 'Hors Sillage' : 'Autres', text: `${edition === 'server' ? 'Hors Sillage' : 'Autres'} · ${count('other')}` })

  // Column headers sort the list, like any table: no separate "sort by" control to find.
  const header = (value: Sort, label: string) => (
    <button type="button" onClick={() => setSort(value)} aria-pressed={sort === value}
      className={cx('flex items-center justify-end gap-1 justify-self-end text-xs font-medium hover:text-ink', sort === value ? 'text-ink' : 'text-ink-faint')}>
      {/* Arrow first, so every label ends on the column's right edge like its values. */}
      {sort === value ? <ArrowDown size={12} aria-hidden /> : null}{label}
    </button>
  )

  return (
    <section aria-labelledby="res-consumers" className="flex flex-col gap-3">
      <div className="flex flex-col gap-1">
        <h2 id="res-consumers" className="text-sm font-semibold">Qui consomme quoi</h2>
        <p className="max-w-2xl text-xs text-ink-faint">
          Chaque session compte son CLI et tout ce qu’il a lancé : shells, tests, navigateurs. La mémoire indiquée est celle réellement tenue ; le cache vient en plus au survol.
        </p>
      </div>
      <Segmented label="Afficher" value={filter} onChange={setFilter} options={filters} className="self-start" />
      <div className="surface rounded-lg border border-line">
        <div className={cx(ROW_GRID, 'border-b border-line px-3 py-2 md:px-4')}>
          <span className="col-span-2 text-xs text-ink-faint">{rows.length} en cours</span>
          {header('memory', 'Mémoire')}
          {header('cpu', narrow ? 'CPU' : 'Processeur')}
        </div>
        <ul className="flex flex-col divide-y divide-line">
          {(expanded ? rows : rows.slice(0, FOLD)).map((entry) => (
            <ConsumerRow key={entry.id} entry={entry} history={live.consumerCpu.get(entry.id) ?? []} memoryShare={entry.anon / maxMemory} narrow={narrow} threads={threads} />
          ))}
          {rows.length > FOLD ? (
            <li>
              <button type="button" onClick={() => setExpanded(!expanded)} className="flex min-h-10 w-full items-center justify-center gap-1.5 text-xs text-ink-soft hover:text-ink">
                {expanded ? 'Ne garder que les 10 premiers' : `Afficher les ${rows.length - FOLD} autres`}
              </button>
            </li>
          ) : null}
          {hidden.length && filter === 'all' ? (
            <li className={cx(ROW_GRID, 'px-3 py-2.5 text-xs text-ink-faint md:px-4')}>
              <Box size={15} className="justify-self-center" />
              <span className="min-w-0">Le reste de la machine : {hidden.length} sessions, apps et services d’autres comptes</span>
              <span className="justify-self-end tabular-nums">{formatBytes(hidden.reduce((sum, entry) => sum + entry.anon, 0))}</span>
              <span className="justify-self-end tabular-nums">{percent(hidden.reduce((sum, entry) => sum + entry.cpu, 0) / threads)}</span>
            </li>
          ) : null}
          {!rows.length ? <li className="px-4 py-6 text-center text-sm text-ink-faint">Rien en cours dans cette catégorie.</li> : null}
        </ul>
      </div>
    </section>
  )
}

function ConsumerRow({ entry, history, memoryShare, narrow, threads }: { entry: Consumer; history: number[]; memoryShare: number; narrow: boolean; threads: number }) {
  const icon = entry.kind === 'session' && entry.agent ? <AgentIcon agent={entry.agent} size={16} />
    : entry.kind === 'app' ? <Server size={15} className="text-ink-faint" />
      : entry.kind === 'daemon' ? <span className="size-3.5 rounded-full bg-accent" aria-hidden />
        : <Box size={15} className="text-ink-faint" />
  const heavy = entry.anon > 4e9 || entry.cpu > 300
  // Same unit as the processor tile: share of the whole machine.
  const machine = history.map((value) => value / threads)
  return (
    <li className={cx(ROW_GRID, 'px-3 py-2.5 md:px-4')}>
      <span className="flex size-5 items-center justify-center">{icon}</span>
      <div className="min-w-0">
        <div className="flex min-w-0 items-center gap-1.5 text-sm">
          {entry.kind === 'session'
            ? <a href="#" onClick={(event) => event.preventDefault()} className="flex min-w-0 items-center gap-1 font-medium text-ink hover:text-accent"><span className="truncate">{entry.name}</span><ArrowUpRight size={12} className="shrink-0 text-ink-faint" /></a>
            : <span className={cx('truncate', entry.kind === 'app' ? 'font-mono text-[0.8125rem]' : 'font-medium')}>{entry.name}</span>}
          {/* On a phone the name needs the room: the port waits for the Processes tab, the warning shrinks to its icon. */}
          {entry.port && !narrow ? <Badge tone="accent">:{entry.port}</Badge> : null}
          {heavy ? (narrow
            ? <AlertTriangle size={13} className="shrink-0 text-caution" aria-label="gourmande" />
            : <Badge tone="caution">gourmande</Badge>) : null}
        </div>
        <div className="mt-0.5 flex min-w-0 gap-1.5 text-xs text-ink-faint">
          {entry.project ? <span className="shrink-0 text-ink-soft">{entry.project}</span> : <span className="shrink-0">{KIND_LABELS[entry.kind]}</span>}
          <span aria-hidden>·</span>
          <span className="truncate">{entry.detail}</span>
        </div>
      </div>
      {/* Memory: the value and, under it, its size against the largest row, so outliers stand out. */}
      <div className="flex flex-col items-end gap-1.5">
        <Tooltip label={<span className="tabular-nums">Tenue {formatBytes(entry.anon)} · cache {formatBytes(entry.cache)} · {entry.pids} processus</span>}>
          <span tabIndex={0} className="cursor-help text-sm tabular-nums">{formatBytes(entry.anon)}</span>
        </Tooltip>
        <span className="h-1 w-full rounded-full bg-sunken"><span className="block h-full rounded-full bg-accent/70" style={{ width: `${Math.max(2, memoryShare * 100)}%` }} /></span>
      </div>
      {/* Processor: the last two minutes beside the current value. */}
      <div className="flex items-center justify-end gap-2">
        {narrow ? null : <ActivityTrace values={machine} threads={threads} />}
        <Tooltip label={`${percent(entry.cpu / threads)} de la machine, soit ${decimal(entry.cpu / 100)} thread sur ${threads}`}>
          <span tabIndex={0} className="w-12 cursor-help text-right text-sm tabular-nums">{percent(entry.cpu / threads)}</span>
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
  const idle = Math.max(...values) < 0.25
  const x = (index: number) => (index / Math.max(1, values.length - 1)) * width
  const y = (value: number) => height - 1 - (value / top) * (height - 3)
  const line = values.map((value, index) => `${index ? 'L' : 'M'}${x(index).toFixed(1)},${y(value).toFixed(1)}`).join('')
  return (
    <svg viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" className="h-[22px] w-20 shrink-0" aria-hidden>
      <line x1={0} x2={width} y1={height - 0.5} y2={height - 0.5} className="stroke-line-strong" strokeWidth={1} vectorEffect="non-scaling-stroke" />
      {idle ? null : <>
        <path d={`${line}L${width},${height}L0,${height}Z`} className="fill-accent/15" />
        <path d={line} fill="none" className="stroke-accent" strokeWidth={1.5} strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
      </>}
    </svg>
  )
}


// ── Disk detail ───────────────────────────────────────────────────────────────────────────────

function DiskDialog({ open, onOpenChange, snapshot }: { open: boolean; onOpenChange: (open: boolean) => void; snapshot: Snapshot }) {
  const max = Math.max(...snapshot.diskEntries.map((entry) => entry.bytes))
  const free = snapshot.disk.total - snapshot.disk.used
  const sillage = snapshot.diskEntries.filter((entry) => entry.sillage).reduce((sum, entry) => sum + entry.bytes, 0)
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-black/60 backdrop-blur-[2px]" />
        <Dialog.Content aria-describedby={undefined}
          className="surface fixed inset-x-0 bottom-0 z-50 flex max-h-[90dvh] flex-col rounded-t-xl border border-line shadow-pop sm:inset-auto sm:top-1/2 sm:left-1/2 sm:w-[min(40rem,calc(100vw-2rem))] sm:-translate-x-1/2 sm:-translate-y-1/2 sm:rounded-xl">
          <div className="flex items-center gap-2 border-b border-line px-4 py-3">
            <HardDrive size={16} className="text-ink-faint" />
            <Dialog.Title className="text-sm font-semibold">Ce qui occupe {snapshot.disk.mount}</Dialog.Title>
            <span className="text-xs text-ink-faint">{formatBytes(free)} libres</span>
            <Dialog.Close asChild><IconButton label="Fermer" className="ml-auto"><X size={18} /></IconButton></Dialog.Close>
          </div>
          <div className="min-h-0 overflow-y-auto p-4">
            <p className="mb-3 text-xs text-ink-faint">
              Les plus gros dossiers, mesurés il y a 4 min (la mesure complète prend une minute et tourne au plus une fois par heure). Sillage occupe {formatBytes(sillage)} à lui seul.
            </p>
            <ul className="flex flex-col gap-3">
              {snapshot.diskEntries.map((entry) => (
                <li key={entry.path} className="flex flex-col gap-1">
                  <div className="flex min-w-0 items-baseline gap-2 text-sm">
                    <span className="font-medium">{entry.label}</span>
                    {entry.sillage ? <Badge tone="accent">Sillage</Badge> : null}
                    <span className="ml-auto shrink-0 tabular-nums">{formatBytes(entry.bytes)}</span>
                  </div>
                  <span className="h-1.5 w-full rounded-full bg-sunken"><span className={cx('block h-full rounded-full', entry.sillage ? 'bg-accent' : 'bg-ink-faint/60')} style={{ width: `${(entry.bytes / max) * 100}%` }} /></span>
                  <div className="flex min-w-0 gap-1.5 text-xs text-ink-faint">
                    <code className="truncate font-mono">{entry.path}</code>
                    {entry.hint ? <><span aria-hidden>·</span><span className="truncate">{entry.hint}</span></> : null}
                  </div>
                </li>
              ))}
            </ul>
          </div>
          <div className="flex flex-wrap items-center gap-2 border-t border-line px-4 py-3">
            <span className="text-xs text-ink-faint">Pistes : nettoyer les worktrees fusionnés, alléger les lignes brutes des vieilles conversations.</span>
            <Dialog.Close asChild><Button size="sm" variant="secondary" className="ml-auto">Fermer</Button></Dialog.Close>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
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
      {segments.filter((segment) => segment.value > 0).map((segment) => (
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
function Sparkline({ series, max, height = 36, bare }: {
  series: { values: number[]; label: string; format: (value: number) => string; muted?: boolean }[]
  max?: number
  height?: number
  bare?: boolean
}) {
  const [hover, setHover] = useState<number | null>(null)
  const width = 200
  const length = series[0]?.values.length ?? 0
  const top = max ?? Math.max(...series.flatMap((entry) => entry.values), 1) * 1.15
  const x = (index: number) => (index / Math.max(1, length - 1)) * width
  const y = (value: number) => height - 1 - (Math.min(value, top) / top) * (height - 2)
  const path = (values: number[]) => values.map((value, index) => `${index ? 'L' : 'M'}${x(index).toFixed(1)},${y(value).toFixed(1)}`).join('')
  const first = series[0]
  return (
    <div className="relative" onPointerLeave={() => setHover(null)}
      onPointerMove={(event) => {
        const box = event.currentTarget.getBoundingClientRect()
        setHover(Math.round(((event.clientX - box.left) / box.width) * (length - 1)))
      }}>
      <svg viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" className="block w-full" style={{ height }} aria-hidden>
        {bare ? null : <line x1={0} x2={width} y1={height - 0.5} y2={height - 0.5} className="stroke-line" strokeWidth={1} vectorEffect="non-scaling-stroke" />}
        {first ? <path d={`${path(first.values)}L${width},${height}L0,${height}Z`} className="fill-accent/10" /> : null}
        {series.map((entry) => (
          <path key={entry.label} d={path(entry.values)} fill="none" strokeWidth={entry.muted ? 1.5 : 2} vectorEffect="non-scaling-stroke"
            strokeLinejoin="round" className={entry.muted ? 'stroke-ink-faint' : 'stroke-accent'} />
        ))}
        {hover !== null ? <line x1={x(hover)} x2={x(hover)} y1={0} y2={height} className="stroke-ink-faint" strokeWidth={1} vectorEffect="non-scaling-stroke" /> : null}
      </svg>
      {hover !== null ? (
        <div className="surface pointer-events-none absolute -top-2 z-10 -translate-y-full rounded-md border border-line px-2 py-1 text-xs whitespace-nowrap shadow-pop tabular-nums"
          style={{ left: `${(hover / Math.max(1, length - 1)) * 100}%`, transform: `translate(${hover > length / 2 ? '-100%' : '0'}, -100%)` }}>
          <div className="text-ink-faint">il y a {(length - 1 - hover) * (TICK / 1000)} s</div>
          {series.map((entry) => <div key={entry.label}>{entry.label} {entry.format(entry.values[hover] ?? 0)}</div>)}
        </div>
      ) : null}
    </div>
  )
}
