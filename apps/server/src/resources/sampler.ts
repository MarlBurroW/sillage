import { readFile } from 'node:fs/promises'
import { basename } from 'node:path'
import type { ResourceConsumerKind } from '@sillage/protocol'
import { sessionScopes } from '../platform/session-scopes.js'
import { scanServiceApps, type ServiceApp } from '../services/apps.js'
import { readProcessHost, unifiedCgroup, type ProcessHost } from '../services/ownership.js'
import type { ServiceProcess } from '../services/processes.js'
import type { ServiceView } from '../services/visible.js'
import { busyPercent, diskMargin, otherCgroups, readCgroup, readCgroupLimits, readMachine, type MachineCounters } from './readings.js'

export const SAMPLE_INTERVAL_MS = 3000
/** Two minutes of history. */
export const HISTORY_LENGTH = 40
/** Sampling stops this long after the last reader left, so a closed tab costs nothing. */
const IDLE_STOP_MS = 30_000
/** Services outside Sillage below both thresholds are noise for this page. */
const OTHER_MIN_MEMORY = 16 * 1024 ** 2
const OTHER_MIN_CPU = 0.2

/** What uses resources, before visibility: the route filters it per account. */
export interface RawConsumer {
  key: string
  kind: ResourceConsumerKind
  /** Service process ids making the group, which decide who sees it. */
  processIds: string[]
  appId: string | null
  conversationId: string | null
  name: string
  detail: string | null
  commands: number
  memory: number
  cache: number | null
  cpuPercent: number
  processes: number
  ports: number[]
  history: number[]
}

export interface ResourceSample {
  at: number
  machine: MachineCounters
  cpu: { percent: number; cores: number[]; history: number[] }
  network: { rx: number; tx: number; rxHistory: number[]; txHistory: number[] } | null
  disk: { mount: string; total: number; free: number; margin: number } | null
  envelope: { held: number; cache: number; ceiling: number | null; sessionCeiling: number | null; cpuPercent: number; processes: number; pressure: number | null } | null
  /** Null where processes cannot be attributed. */
  consumers: RawConsumer[] | null
  processes: ServiceProcess[]
  apps: ServiceApp[]
}

const push = (history: number[] | undefined, value: number) => [...(history ?? []).slice(1 - HISTORY_LENGTH), value]

/** Folds a service process into its consumer: one per conversation, one per terminal, one per orphan. */
export function consumerKey(entry: ServiceProcess): { key: string; kind: ResourceConsumerKind } {
  if (entry.origin?.conversationId) return { key: `conversation:${entry.origin.conversationId}`, kind: 'session' }
  if (entry.origin) return { key: `terminal:${entry.kind === 'launcher' ? entry.pid : entry.launcherPid ?? entry.pid}`, kind: 'terminal' }
  return { key: `process:${entry.id}`, kind: 'other' }
}

/** Docker's pieces read as one consumer, like `docker stats` users think of it. */
export function otherName(group: string): { key: string; name: string } {
  const unit = basename(group)
  if (/^docker-[0-9a-f]+\.scope$/.test(unit) || unit === 'docker.service' || unit === 'containerd.service') return { key: 'other:docker', name: 'Docker' }
  return { key: `other:${group}`, name: unit.replace(/\.service$/, '') }
}

export class ResourceSampler {
  private timer: NodeJS.Timeout | null = null
  private lastRead = 0
  private latest: ResourceSample | null = null
  private pending: Promise<ResourceSample> | null = null
  private host: Promise<ProcessHost> | null = null
  /** Previous counters for rates. */
  private previous: {
    machine?: MachineCounters
    processCpu: Map<string, number>
    groupCpu: Map<string, number>
    daemonCpu?: number
    envelopeCpu?: number
    at?: number
  } = { processCpu: new Map(), groupCpu: new Map() }
  private histories = { cpu: [] as number[], rx: [] as number[], tx: [] as number[], consumers: new Map<string, number[]>() }

  constructor(private readonly view: ServiceView, private readonly dataDir: string) {}

  /** The latest sample, starting the sampler when nobody was reading. */
  async read(): Promise<ResourceSample> {
    this.lastRead = Date.now()
    if (!this.timer) {
      this.timer = setInterval(() => {
        if (Date.now() - this.lastRead > IDLE_STOP_MS) return this.stop()
        void this.sample().catch(() => undefined)
      }, SAMPLE_INTERVAL_MS)
      this.timer.unref()
    }
    return this.latest ?? this.sample()
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer)
    this.timer = null
    // A later reader starts fresh rather than drawing a rate across the pause.
    this.latest = null
    this.previous = { processCpu: new Map(), groupCpu: new Map() }
    this.histories = { cpu: [], rx: [], tx: [], consumers: new Map() }
  }

  private sample(): Promise<ResourceSample> {
    return this.pending ??= this.collect().then((sample) => { this.latest = sample; return sample }).finally(() => { this.pending = null })
  }

  private async collect(): Promise<ResourceSample> {
    const linux = process.platform === 'linux'
    const machine = await readMachine(this.dataDir)
    const before = this.previous
    const seconds = before.at ? (machine.at - before.at) / 1000 : 0
    const threads = machine.host.threads
    /** Share of the whole machine from a processor-time difference. */
    const share = (now: number, then: number | undefined) =>
      then === undefined || seconds <= 0 ? 0 : Math.min(100, Math.max(0, ((now - then) / seconds / threads) * 100))

    const cpuPercent = machine.cpu ? busyPercent(before.machine?.cpu?.total, machine.cpu.total) : 0
    const cores = machine.cpu ? machine.cpu.cores.map((core, index) => busyPercent(before.machine?.cpu?.cores[index], core)) : []
    this.histories.cpu = push(this.histories.cpu, cpuPercent)
    let network: ResourceSample['network'] = null
    if (machine.network) {
      const rate = (now: number, then: number | undefined) => then === undefined || seconds <= 0 ? 0 : Math.max(0, (now - then) / seconds)
      const rx = rate(machine.network.rx, before.machine?.network?.rx)
      const tx = rate(machine.network.tx, before.machine?.network?.tx)
      this.histories.rx = push(this.histories.rx, rx)
      this.histories.tx = push(this.histories.tx, tx)
      network = { rx, tx, rxHistory: this.histories.rx, txHistory: this.histories.tx }
    }

    const processCpu = new Map<string, number>()
    const groupCpu = new Map<string, number>()
    let consumers: RawConsumer[] | null = null
    let envelope: ResourceSample['envelope'] = null
    let processes: ServiceProcess[] = []
    let apps: ServiceApp[] = []
    const daemonCpu = (() => { const usage = process.cpuUsage(); return (usage.user + usage.system) / 1e6 })()

    if (linux) {
      const host = await (this.host ??= readProcessHost())
      ;[processes, apps] = await Promise.all([this.view.scan(), scanServiceApps(this.view.origins)])
      const groups = new Map<string, RawConsumer>()
      const blank = (key: string, kind: ResourceConsumerKind, name: string): RawConsumer => ({
        key, kind, processIds: [], appId: null, conversationId: null, name, detail: null, commands: 0,
        memory: 0, cache: null, cpuPercent: 0, processes: 0, ports: [], history: [],
      })

      groups.set('sillage', { ...blank('sillage', 'sillage', 'Sillage'), memory: process.memoryUsage().rss, processes: 1,
        cpuPercent: share(daemonCpu, before.daemonCpu) })

      for (const entry of processes) {
        processCpu.set(entry.id, entry.cpuSeconds)
        const { key, kind } = consumerKey(entry)
        const group = groups.get(key) ?? blank(key, kind, entry.command ?? entry.name)
        groups.set(key, group)
        group.processIds.push(entry.id)
        group.conversationId ??= entry.origin?.conversationId ?? null
        if (entry.kind === 'launcher') { group.name = entry.name; group.detail = entry.name }
        if (entry.kind === 'command' || entry.kind === 'detached') group.commands += 1
        group.memory += entry.memoryBytes
        group.processes += entry.processCount
        // A process first seen in this sample has no rate yet rather than its lifetime total.
        group.cpuPercent += share(entry.cpuSeconds, before.processCpu.get(entry.id) ?? entry.cpuSeconds)
        group.ports = [...new Set([...group.ports, ...entry.ports])].sort((a, b) => a - b)
        if (!group.detail && entry.cwd) group.detail = entry.cwd
      }

      await Promise.all(apps.filter((app) => app.controlGroup).map(async (app) => {
        const reading = await readCgroup(app.controlGroup)
        if (!reading) return
        const key = `app:${app.unit}`
        groupCpu.set(key, reading.cpuSeconds)
        groups.set(key, { ...blank(key, 'app', app.unit.replace(/^sillage-app-/, '').replace(/\.service$/, '')),
          appId: app.id, conversationId: app.origin?.conversationId ?? null, detail: app.description || app.cwd,
          memory: reading.anon, cache: reading.file, processes: reading.processes, ports: app.ports,
          cpuPercent: share(reading.cpuSeconds, before.groupCpu.get(key)) })
      }))

      // The daemon's own group is left out even when it is not a systemd service (desktop, container):
      // its sessions are already listed one by one.
      const own = unifiedCgroup(await readFile('/proc/self/cgroup', 'utf8').catch(() => ''))
      const others = await otherCgroups((group) => group === host.cgroup || group === own
        || (own?.startsWith(`${group}/`) ?? false) || /\/sillage-app-[^/]+\.service$/.test(group))
      await Promise.all(others.map(async (group) => {
        const reading = await readCgroup(group)
        if (!reading) return
        const { key, name } = otherName(group)
        groupCpu.set(group, reading.cpuSeconds)
        const cpu = share(reading.cpuSeconds, before.groupCpu.get(group))
        const existing = groups.get(key)
        if (existing) {
          existing.memory += reading.anon
          existing.cache = (existing.cache ?? 0) + reading.file
          existing.processes += reading.processes
          existing.cpuPercent += cpu
        } else {
          groups.set(key, { ...blank(key, 'other', name), detail: basename(group), memory: reading.anon, cache: reading.file, processes: reading.processes, cpuPercent: cpu })
        }
      }))

      consumers = [...groups.values()].filter((group) => group.kind !== 'other' || group.key.startsWith('process:')
        || group.memory >= OTHER_MIN_MEMORY || group.cpuPercent >= OTHER_MIN_CPU)
      const histories = new Map<string, number[]>()
      for (const consumer of consumers) {
        consumer.history = push(this.histories.consumers.get(consumer.key), consumer.cpuPercent)
        histories.set(consumer.key, consumer.history)
      }
      this.histories.consumers = histories

      // With scopes of their own, the sessions' slice; otherwise the group they share with the server.
      const scopes = sessionScopes()?.envelope ?? null
      const group = scopes?.group ?? host.cgroup
      if (group) {
        const [reading, limits] = await Promise.all([readCgroup(group), readCgroupLimits(group)])
        // The slice goes away with its last scope: no session holds anything.
        if (reading || scopes) {
          envelope = { held: (reading?.anon ?? 0) + (reading?.shmem ?? 0), cache: (reading?.file ?? 0) - (reading?.shmem ?? 0),
            ceiling: scopes?.limits.total ?? limits.ceiling, sessionCeiling: scopes?.limits.session ?? null, pressure: limits.pressure,
            processes: reading?.processes ?? 0, cpuPercent: reading ? share(reading.cpuSeconds, before.envelopeCpu) : 0 }
          this.previous.envelopeCpu = reading?.cpuSeconds
        }
      }
    }

    this.previous = { ...this.previous, machine, processCpu, groupCpu, daemonCpu, at: machine.at }
    return {
      at: machine.at, machine, network, envelope, consumers, processes, apps,
      cpu: { percent: cpuPercent, cores, history: this.histories.cpu },
      disk: machine.disk ? { ...machine.disk, margin: diskMargin(machine.disk.total) } : null,
    }
  }
}
