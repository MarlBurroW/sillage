import { access, readFile, readdir, statfs } from 'node:fs/promises'
import { cpus, freemem, hostname, loadavg, totalmem, uptime } from 'node:os'

/** Busy and total time of one processor line, in clock ticks. */
export interface CpuTimes { busy: number; total: number }

/** `/proc/stat` lines `cpu` (whole machine) then `cpuN`; iowait counts as idle, as top does. */
export function parseProcStat(contents: string): { total: CpuTimes; cores: CpuTimes[] } {
  const lines = contents.split('\n').filter((line) => /^cpu\d*\s/.test(line))
  const times = (line: string): CpuTimes => {
    const values = line.trim().split(/\s+/).slice(1, 9).map(Number)
    const total = values.reduce((sum, value) => sum + (value || 0), 0)
    const idle = (values[3] ?? 0) + (values[4] ?? 0)
    return { busy: total - idle, total }
  }
  const [machine, ...cores] = lines
  return { total: machine ? times(machine) : { busy: 0, total: 0 }, cores: cores.map(times) }
}

/** Busy share between two readings, 0–100. */
export function busyPercent(before: CpuTimes | undefined, after: CpuTimes): number {
  if (!before) return 0
  const total = after.total - before.total
  return total > 0 ? Math.min(100, Math.max(0, ((after.busy - before.busy) / total) * 100)) : 0
}

/** `/proc/meminfo` in bytes: "used" is what programs hold, the way `free` computes it. */
export function parseMeminfo(contents: string) {
  const value = (key: string) => Number(new RegExp(`^${key}:\\s+(\\d+)`, 'm').exec(contents)?.[1] ?? 0) * 1024
  const total = value('MemTotal')
  const available = value('MemAvailable') || value('MemFree')
  const cache = value('Cached') + value('Buffers') + value('SReclaimable') - value('Shmem')
  return {
    total,
    used: Math.max(0, total - available),
    cache: Math.max(0, Math.min(cache, available)),
    swapTotal: value('SwapTotal'),
    swapUsed: Math.max(0, value('SwapTotal') - value('SwapFree')),
  }
}

/** Received and sent bytes per interface from `/proc/net/dev`. */
export function parseNetDev(contents: string): Map<string, { rx: number; tx: number }> {
  const interfaces = new Map<string, { rx: number; tx: number }>()
  for (const line of contents.split('\n').slice(2)) {
    const at = line.indexOf(':')
    if (at < 0) continue
    const fields = line.slice(at + 1).trim().split(/\s+/).map(Number)
    interfaces.set(line.slice(0, at).trim(), { rx: fields[0] ?? 0, tx: fields[8] ?? 0 })
  }
  return interfaces
}

/**
 * cgroup v2 `memory.stat`: `anon` is held memory, `file` the page cache charged to the group.
 * `shmem`, a part of `file`, is what was written to a tmpfs (`/dev/shm`, often `/tmp`): held too,
 * until the files are deleted.
 */
export function parseMemoryStat(contents: string): { anon: number; file: number; shmem: number } {
  const value = (key: string) => Number(new RegExp(`^${key} (\\d+)`, 'm').exec(contents)?.[1] ?? 0)
  return { anon: value('anon'), file: value('file'), shmem: value('shmem') }
}

/** `some avg10` of a PSI file (`/proc/pressure/*`, `memory.pressure`). */
export function parsePressure(contents: string): number | null {
  const match = /^some avg10=([\d.]+)/m.exec(contents)
  return match ? Number(match[1]) : null
}

/** A cgroup limit file: `max` means none. */
export function parseLimit(contents: string): number | null {
  const value = contents.trim()
  return /^\d+$/.test(value) ? Number(value) : null
}

/** Mount point holding `path`, the longest prefix in `/proc/mounts`. */
export function mountPoint(mounts: string, path: string): string {
  let best = '/'
  for (const line of mounts.split('\n')) {
    const point = line.split(' ')[1]?.replace(/\\040/g, ' ')
    if (point && (path === point || path.startsWith(point.endsWith('/') ? point : `${point}/`)) && point.length > best.length) best = point
  }
  return best
}

/**
 * Free space worth keeping: 5 % of the disk, at least 10 GiB. Below it, logs, backups and builds
 * start failing; the page warns before.
 */
export function diskMargin(total: number): number {
  return Math.max(10 * 1024 ** 3, total * 0.05)
}

export interface CgroupReading {
  anon: number
  file: number
  shmem: number
  /** Cumulated processor time, in seconds. */
  cpuSeconds: number
  processes: number
}

const read = (path: string) => readFile(path, 'utf8').catch(() => '')

export async function readCgroup(group: string): Promise<CgroupReading | null> {
  const root = `/sys/fs/cgroup${group}`
  const [memory, cpu, pids] = await Promise.all([read(`${root}/memory.stat`), read(`${root}/cpu.stat`), read(`${root}/pids.current`)])
  if (!memory && !cpu) return null
  return {
    ...parseMemoryStat(memory),
    cpuSeconds: Number(/^usage_usec (\d+)/m.exec(cpu)?.[1] ?? 0) / 1e6,
    processes: Number(pids.trim()) || 0,
  }
}

export async function readCgroupLimits(group: string): Promise<{ ceiling: number | null; pressure: number | null }> {
  const root = `/sys/fs/cgroup${group}`
  const [high, max, pressure] = await Promise.all([read(`${root}/memory.high`), read(`${root}/memory.max`), read(`${root}/memory.pressure`)])
  return { ceiling: parseLimit(high) ?? parseLimit(max), pressure: parsePressure(pressure) }
}

/** Physical interfaces only: bridges, veths and tunnels would count the same bytes twice. */
async function physicalInterfaces(names: string[]): Promise<Set<string>> {
  const physical = new Set<string>()
  await Promise.all(names.map((name) => access(`/sys/class/net/${name}/device`).then(() => physical.add(name), () => undefined)))
  return physical
}

/** Raw counters of one sample; rates come from the difference with the previous one. */
export interface MachineCounters {
  at: number
  cpu: { total: CpuTimes; cores: CpuTimes[] } | null
  memory: ReturnType<typeof parseMeminfo>
  network: { rx: number; tx: number } | null
  host: { name: string; cpuModel: string; threads: number; uptimeSeconds: number; load: [number, number, number] | null }
  disk: { mount: string; total: number; free: number } | null
}

let interfaces: Promise<Set<string>> | undefined

export async function readMachine(dataDir: string): Promise<MachineCounters> {
  const linux = process.platform === 'linux'
  const processors = cpus()
  const [stat, meminfo, netdev, mounts, disk] = await Promise.all([
    linux ? read('/proc/stat') : '', linux ? read('/proc/meminfo') : '', linux ? read('/proc/net/dev') : '',
    linux ? read('/proc/mounts') : '', statfs(dataDir).catch(() => null),
  ])
  const network = netdev ? parseNetDev(netdev) : null
  if (network) interfaces ??= physicalInterfaces([...network.keys()])
  const physical = network ? await interfaces! : null
  const load = loadavg() as [number, number, number]
  return {
    at: Date.now(),
    // Outside Linux, os.cpus() carries the same counters, in milliseconds.
    cpu: stat ? parseProcStat(stat) : {
      total: processors.reduce((sum, core) => {
        const total = Object.values(core.times).reduce((a, b) => a + b, 0)
        return { busy: sum.busy + total - core.times.idle, total: sum.total + total }
      }, { busy: 0, total: 0 }),
      cores: processors.map((core) => {
        const total = Object.values(core.times).reduce((a, b) => a + b, 0)
        return { busy: total - core.times.idle, total }
      }),
    },
    memory: meminfo ? parseMeminfo(meminfo) : { total: totalmem(), used: totalmem() - freemem(), cache: 0, swapTotal: 0, swapUsed: 0 },
    network: network && physical ? [...network].filter(([name]) => physical.has(name))
      .reduce((sum, [, value]) => ({ rx: sum.rx + value.rx, tx: sum.tx + value.tx }), { rx: 0, tx: 0 }) : null,
    host: {
      name: hostname(),
      cpuModel: processors[0]?.model.trim() ?? '',
      threads: processors.length || 1,
      uptimeSeconds: Math.round(uptime()),
      load: process.platform === 'win32' ? null : load,
    },
    disk: disk ? { mount: linux ? mountPoint(mounts, dataDir) : dataDir, total: disk.blocks * disk.bsize, free: disk.bavail * disk.bsize } : null,
  }
}

/** Units and scopes outside Sillage worth listing: system services, other user units, login sessions. */
export async function otherCgroups(exclude: (group: string) => boolean): Promise<string[]> {
  const list = async (parent: string, pattern: RegExp) =>
    (await readdir(`/sys/fs/cgroup${parent}`).catch(() => [] as string[])).filter((name) => pattern.test(name)).map((name) => `${parent}/${name}`)
  const users = await list('/user.slice', /^user-\d+\.slice$/)
  const managers = (await Promise.all(users.map((user) => list(user, /^user@\d+\.service$/)))).flat()
  const groups = (await Promise.all([
    list('/system.slice', /\.(service|scope)$/),
    ...users.map((user) => list(user, /^session-.+\.scope$/)),
    ...managers.map((manager) => list(`${manager}/app.slice`, /\.(service|scope)$/)),
  ])).flat()
  return groups.filter((group) => !exclude(group))
}
