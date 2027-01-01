import { execFile } from 'node:child_process'
import { readFileSync, readlinkSync } from 'node:fs'
import { readdir, readFile, readlink, stat } from 'node:fs/promises'
import { basename } from 'node:path'
import { promisify } from 'node:util'
import type { ServiceKind, ServiceProcessSummary } from '@sillage/protocol'
import { isShellCommand, summarizeCommand } from './command-line.js'
import type { ProcessOrigins } from './origins.js'
import { executionLink, readProcessHost, stopsWithHost, unifiedCgroup, type ProcessHost, type ProcessNode } from './ownership.js'

export interface ServiceProcess {
  id: string
  kind: ServiceKind
  pid: number
  name: string
  command: string | null
  parentPid: number
  parentName: string | null
  /** Launcher under which commands and tools are grouped. */
  launcherPid: number | null
  stopsWithSillage: boolean
  cwd: string | null
  ports: number[]
  startedAt: number
  memoryBytes: number
  /** Processor time used by the tree since each process started, in seconds; rates come from two scans. */
  cpuSeconds: number
  /** Entry and all its descendants. */
  processCount: number
  /** Descendant names ordered by descending frequency. */
  processes: ServiceProcessSummary[]
  /** Identity of every tree process, ensuring only these processes are stopped. */
  members: { pid: number; start: string }[]
  origin: ReturnType<ProcessOrigins['resolve']>
  /** Background task id when the command is a Claude Code shell, so it can be stopped through its CLI. */
  cliTaskId: string | null
}

export interface FoldableProcess extends ProcessNode {
  environment: string
  argv: string[]
}

interface ObservedProcess extends FoldableProcess {
  status: string
  cpuTicks: number
}

/** Names may contain spaces and parentheses. */
export function processIdentity(line: string): { parent: number; start: string } {
  const fields = line.slice(line.lastIndexOf(')') + 2).trim().split(/\s+/)
  if (!/^\d+$/.test(fields[19] ?? '')) throw new Error('Invalid process stat')
  return { parent: Number(fields[1]), start: fields[19]! }
}

/**
 * Claude Code background task behind a shell, from where the shell writes: the CLI sends each
 * Bash call's output to `<temp>/claude-<uid>/<project>/<session>/tasks/<task id>.output`, and that
 * id is what its `stopTask` takes. Probed on Claude Code 2.1.332.
 */
export function claudeTaskId(stdoutTarget: string): string | null {
  return /\/claude-[^/]+\/(?:[^/]+\/)+tasks\/([A-Za-z0-9_-]+)\.output$/.exec(stdoutTarget)?.[1] ?? null
}

/** User plus system time of a process from its `stat` line, in clock ticks. */
export function processCpuTicks(line: string): number {
  const fields = line.slice(line.lastIndexOf(')') + 2).trim().split(/\s+/)
  return (Number(fields[11]) || 0) + (Number(fields[12]) || 0)
}

/** Whether any of these processes still runs: a reused PID with another start time does not count. */
export function anyProcessAlive(members: { pid: number; start: string }[]): boolean {
  return members.some((member) => {
    try { return processIdentity(readFileSync(`/proc/${member.pid}/stat`, 'utf8')).start === member.start } catch { return false }
  })
}

type ListenAddress = (address: string, port: number, inode: string) => void

export function listeningSockets(table: string, observe?: ListenAddress): Map<string, number> {
  const sockets = new Map<string, number>()
  for (const line of table.trim().split('\n').slice(1)) {
    const fields = line.trim().split(/\s+/)
    if (fields[3] !== '0A' || !fields[9]) continue
    const [address, hex] = fields[1]!.split(':')
    const port = parseInt(hex!, 16)
    if (port > 0 && address) {
      sockets.set(fields[9], port)
      observe?.(address, port, fields[9])
    }
  }
  return sockets
}

/** Listening TCP sockets (v4 and v6) of this network namespace, port by socket inode. */
export async function readListeningSockets(observe?: ListenAddress): Promise<Map<string, number>> {
  const [tcp, tcp6] = await Promise.all([
    readFile('/proc/net/tcp', 'utf8').catch(() => ''),
    readFile('/proc/net/tcp6', 'utf8').catch(() => ''),
  ])
  return new Map([...listeningSockets(tcp, observe), ...listeningSockets(tcp6, observe)])
}

/** Adds the ports a process listens on: its descriptors that point at one of these sockets. */
export async function addProcessPorts(pid: number | string, sockets: ReadonlyMap<string, number>, ports: Set<number>): Promise<void> {
  for (const fd of await readdir(`/proc/${pid}/fd`).catch(() => [] as string[])) {
    const target = await readlink(`/proc/${pid}/fd/${fd}`).catch(() => '')
    const inode = /^socket:\[(\d+)\]$/.exec(target)?.[1]
    const port = inode && sockets.get(inode)
    if (port) ports.add(port)
  }
}

let clockTicks: Promise<number> | undefined
function ticks(): Promise<number> {
  return clockTicks ??= promisify(execFile)('getconf', ['CLK_TCK'])
    .then(({ stdout }) => Number(stdout.trim()) || 100).catch(() => 100)
}

function inheritedOrigin(pid: number, nodes: ReadonlyMap<number, FoldableProcess>, origins: ProcessOrigins, root: number) {
  const seen = new Set<number>()
  while (pid !== root && !seen.has(pid)) {
    seen.add(pid)
    const node = nodes.get(pid)
    if (!node) break
    const origin = origins.resolve(node.environment)
    if (origin) return origin
    pid = node.parent
  }
  return null
}

export interface FoldedEntry { kind: ServiceKind; launcherPid: number | null; members: number[] }

/** Groups attached processes under entries. Roots are direct daemon children, their children and orphans; other processes fold under their ancestor root so `npm run dev` and ten subprocesses occupy one row. Under agents, MCP servers are tools rather than commands. */
export function foldProcesses(
  nodes: ReadonlyMap<number, FoldableProcess>, linked: ReadonlySet<number>, host: Pick<ProcessHost, 'pid'>, origins: ProcessOrigins,
): Map<number, FoldedEntry> {
  const entries = new Map<number, FoldedEntry>()
  const classify = (node: FoldableProcess): FoldedEntry | null => {
    if (node.parent === host.pid) return { kind: 'launcher', launcherPid: null, members: [] }
    const parent = nodes.get(node.parent)
    if (!parent || !linked.has(parent.pid)) return { kind: 'detached', launcherPid: null, members: [] }
    if (parent.parent !== host.pid) return null
    const agent = !!origins.resolve(parent.environment)?.conversationId
    const helper = agent && !isShellCommand(node.argv) && /mcp/i.test(node.argv.join(' '))
    return { kind: helper ? 'helper' : 'command', launcherPid: parent.pid, members: [] }
  }
  for (const pid of linked) {
    const node = nodes.get(pid)
    const entry = node && classify(node)
    if (entry) entries.set(pid, { ...entry, members: [pid] })
  }
  for (const pid of linked) {
    if (entries.has(pid)) continue
    const seen = new Set<number>()
    let cursor = nodes.get(pid)?.parent
    while (cursor !== undefined && !entries.has(cursor) && !seen.has(cursor)) {
      seen.add(cursor)
      cursor = nodes.get(cursor)?.parent
    }
    if (cursor !== undefined) entries.get(cursor)?.members.push(pid)
  }
  return entries
}

function summarize(names: string[]): ServiceProcessSummary[] {
  const counts = new Map<string, number>()
  for (const name of names) counts.set(name, (counts.get(name) ?? 0) + 1)
  return [...counts].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
}

/** Origins name projects; they never establish process dependency on Sillage. */
export async function scanServiceProcesses(origins: ProcessOrigins): Promise<ServiceProcess[]> {
  const [sockets, uptime, bootId, hz, entries, host] = await Promise.all([
    readListeningSockets(),
    readFile('/proc/uptime', 'utf8'),
    readFile('/proc/sys/kernel/random/boot_id', 'utf8'),
    ticks(), readdir('/proc'), readProcessHost(),
  ])
  const bootTime = Date.now() - Number(uptime.split(' ')[0]) * 1000
  const pids = entries.filter((entry) => /^\d+$/.test(entry))
  const nodes = new Map<number, ObservedProcess>()
  let cursor = 0

  // Read full ancestry first, then details only for attached processes.
  await Promise.all(Array.from({ length: 12 }, async () => {
    while (cursor < pids.length) {
      const pid = Number(pids[cursor++])
      const root = `/proc/${pid}`
      try {
        if ((await stat(root)).uid !== process.getuid?.()) continue
        const [identity, exe, status, cgroup, environment, cmdline] = await Promise.all([
          readFile(`${root}/stat`, 'utf8'), readlink(`${root}/exe`).catch(() => ''),
          readFile(`${root}/status`, 'utf8'), readFile(`${root}/cgroup`, 'utf8'),
          readFile(`${root}/environ`, 'utf8').catch(() => ''),
          readFile(`${root}/cmdline`, 'utf8').catch(() => ''),
        ])
        if (/^State:\s+Z/m.test(status)) continue
        nodes.set(pid, { pid, ...processIdentity(identity), cpuTicks: processCpuTicks(identity),
          name: basename(exe) || /^Name:\s+(.+)$/m.exec(status)?.[1] || String(pid),
          status, environment, argv: cmdline.split('\0').filter(Boolean), cgroup: unifiedCgroup(cgroup) })
      } catch { /* The process may disappear during scanning. */ }
    }
  }))

  const linked = new Set([...nodes.keys()].filter((pid) => executionLink(pid, nodes, host)))
  const folded = foldProcesses(nodes, linked, host, origins)
  const roots = [...folded.entries()]
  const results: ServiceProcess[] = []
  cursor = 0
  await Promise.all(Array.from({ length: 12 }, async () => {
    while (cursor < roots.length) {
      const [pid, entry] = roots[cursor++]!
      const node = nodes.get(pid)!
      const root = `/proc/${pid}`
      try {
        const ports = new Set<number>()
        const members: ServiceProcess['members'] = []
        let memoryBytes = 0
        let cpuTicks = 0
        for (const member of entry.members) {
          const current = nodes.get(member)!
          members.push({ pid: member, start: current.start })
          memoryBytes += Number(/^VmRSS:\s+(\d+)/m.exec(current.status)?.[1] ?? 0) * 1024
          cpuTicks += current.cpuTicks
          await addProcessPorts(member, sockets, ports)
        }
        const cwd = await readlink(`${root}/cwd`).catch(() => null)
        // Only an agent's own commands can be its CLI's background tasks.
        const cliTaskId = entry.kind === 'command' ? claudeTaskId(await readlink(`${root}/fd/1`).catch(() => '')) : null
        const after = processIdentity(await readFile(`${root}/stat`, 'utf8'))
        if (after.start !== node.start || after.parent !== node.parent) continue
        results.push({
          id: `${bootId.trim()}:${pid}:${node.start}`, kind: entry.kind, pid,
          // Actual CLI executable names may be version numbers; argv[0] carries the name.
          name: basename(node.argv[0] ?? '') || node.name,
          command: summarizeCommand(node.argv),
          parentPid: node.parent, parentName: nodes.get(node.parent)?.name ?? null,
          launcherPid: entry.launcherPid,
          stopsWithSillage: stopsWithHost(node.cgroup, host),
          cwd, ports: [...ports].sort((a, b) => a - b),
          startedAt: Math.round(bootTime + Number(node.start) / hz * 1000),
          memoryBytes,
          cpuSeconds: cpuTicks / hz,
          processCount: entry.members.length,
          processes: summarize(entry.members.slice(1).map((member) => basename(nodes.get(member)!.argv[0] ?? '') || nodes.get(member)!.name)),
          members,
          origin: inheritedOrigin(pid, nodes, origins, host.pid),
          cliTaskId,
        })
      } catch { /* Missing or inaccessible: check again next scan. */ }
    }
  }))
  return results.sort((a, b) => a.startedAt - b.startedAt || a.pid - b.pid)
}

/** Revalidates roots including ancestry: services transferred to tmux must become impossible to stop here. Then SIGTERM every scanned process, rechecking start times: noninteractive shells do not relay signals to children, which would otherwise become detached. */
export function stopServiceProcess(service: ServiceProcess, origins: ProcessOrigins, host: ProcessHost): boolean {
  if (!service.origin || service.kind === 'launcher' || service.kind === 'helper' || service.pid === host.pid) return false
  try {
    const nodes = new Map<number, FoldableProcess>()
    let pid = service.pid
    while (pid > 0 && pid !== host.pid && !nodes.has(pid)) {
      const root = `/proc/${pid}`
      const rawIdentity = readFileSync(`${root}/stat`, 'utf8')
      const identity = processIdentity(rawIdentity)
      let name = rawIdentity.slice(rawIdentity.indexOf('(') + 1, rawIdentity.lastIndexOf(')'))
      let environment = ''
      // The systemd subreaper may be nondumpable: stat/cgroup remain readable whereas
      // exe/environ do not. This does not invalidate child-cgroup evidence.
      try { name = basename(readlinkSync(`${root}/exe`)) } catch { /* stat name. */ }
      try { environment = readFileSync(`${root}/environ`, 'utf8') } catch { /* No origin available. */ }
      nodes.set(pid, { pid, ...identity, name, environment, argv: [],
        cgroup: unifiedCgroup(readFileSync(`${root}/cgroup`, 'utf8')) })
      if (name === 'systemd') break
      if (identity.parent <= 1) break
      pid = identity.parent
    }
    const identity = nodes.get(service.pid)!
    const origin = inheritedOrigin(service.pid, nodes, origins, host.pid)
    const bootId = readFileSync('/proc/sys/kernel/random/boot_id', 'utf8').trim()
    if (`${bootId}:${service.pid}:${identity.start}` !== service.id ||
      identity.parent === host.pid || !executionLink(service.pid, nodes, host) ||
      origin?.projectId !== service.origin.projectId || origin?.conversationId !== service.origin.conversationId) return false
    terminateMembers(service.members.length ? service.members : [{ pid: service.pid, start: identity.start }])
    return true
  } catch { return false }
}

/** SIGTERM to each process still matching its start time: a PID reused since the scan is left alone. */
export function terminateMembers(members: { pid: number; start: string }[]): void {
  for (const member of members) {
    try {
      if (processIdentity(readFileSync(`/proc/${member.pid}/stat`, 'utf8')).start === member.start) process.kill(member.pid, 'SIGTERM')
    } catch { /* Already gone or PID reused: do not target it. */ }
  }
}
