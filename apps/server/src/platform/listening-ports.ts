import { execFile } from 'node:child_process'
import { readdir, readFile } from 'node:fs/promises'
import { promisify } from 'node:util'
import { addProcessPorts, processIdentity, readListeningSockets } from '../services/processes.js'

const run = promisify(execFile)
/** Listing every socket of a busy machine stays well under this; past it the link just waits. */
const TIMEOUT_MS = 3_000
/**
 * Every open tab polls the actions every two seconds while it follows a launch: one listing serves
 * them all for this long, and a port that just opened shows at most this late.
 */
const CACHE_MS = 2_000

const recent = new Map<string, { at: number; ports: Promise<Map<number, number[]>> }>()

/**
 * TCP ports listened on by process trees, where actions run in a terminal because no systemd user
 * manager is available (macOS, Windows, a container): a `{port}` address needs the port the dev
 * server chose. One listing serves every root; each tree's ports are sorted and deduplicated, and a
 * root missing from the result listens on nothing that could be found.
 */
export function treesListeningPorts(roots: readonly number[], platform: NodeJS.Platform = process.platform): Promise<Map<number, number[]>> {
  if (roots.length === 0) return Promise.resolve(new Map())
  const now = Date.now()
  for (const [key, entry] of recent) if (now - entry.at > CACHE_MS) recent.delete(key)
  const key = `${platform}:${[...new Set(roots)].sort((a, b) => a - b).join(',')}`
  let entry = recent.get(key)
  if (!entry) {
    entry = { at: now, ports: listTrees(roots, platform).catch(() => new Map()) }
    recent.set(key, entry)
  }
  return entry.ports
}

async function listTrees(roots: readonly number[], platform: NodeJS.Platform): Promise<Map<number, number[]>> {
  const result = new Map<number, number[]>()
  if (platform === 'linux') {
    // /proc needs no tool, unlike ps and lsof that slim container images leave out.
    const [pairs, sockets] = await Promise.all([procPidPairs(), readListeningSockets()])
    for (const root of roots) {
      const ports = new Set<number>()
      for (const pid of descendants(root, pairs)) await addProcessPorts(pid, sockets, ports)
      result.set(root, [...ports].sort((a, b) => a - b))
    }
    return result
  }
  if (platform === 'win32') {
    const [tree, sockets] = await Promise.all([
      run('powershell', ['-NoProfile', '-Command', 'Get-CimInstance Win32_Process | ForEach-Object { "$($_.ProcessId) $($_.ParentProcessId)" }'], { timeout: TIMEOUT_MS, windowsHide: true }),
      // Without `-p TCP`, which keeps IPv4 only: a dev server on `localhost` often listens on ::1.
      run('netstat', ['-ano'], { timeout: TIMEOUT_MS, windowsHide: true }),
    ])
    const pairs = parsePidPairs(tree.stdout)
    const listening = parseNetstat(sockets.stdout)
    for (const root of roots) result.set(root, portsOf(descendants(root, pairs), listening))
    return result
  }
  // macOS: the tree first, so lsof only looks at its processes instead of every socket.
  const pairs = parsePidPairs((await run('ps', ['-A', '-o', 'pid=,ppid='], { timeout: TIMEOUT_MS })).stdout)
  const trees = new Map(roots.map((root) => [root, descendants(root, pairs)]))
  const pids = [...new Set([...trees.values()].flatMap((tree) => [...tree]))]
  const { stdout } = await run('lsof', ['-nP', '-a', '-p', pids.join(','), '-iTCP', '-sTCP:LISTEN', '-F', 'pn'], { timeout: TIMEOUT_MS })
    // lsof exits 1 when nothing listens: its output is still what we want.
    .catch((error: { stdout?: string }) => ({ stdout: error.stdout ?? '' }))
  const listening = parseLsof(stdout)
  for (const [root, tree] of trees) result.set(root, portsOf(tree, listening))
  return result
}

async function procPidPairs(): Promise<[number, number][]> {
  const pids = (await readdir('/proc')).filter((entry) => /^\d+$/.test(entry))
  const pairs: [number, number][] = []
  let cursor = 0
  // A few readers at a time, like the Services scan: a busy machine has thousands of processes.
  await Promise.all(Array.from({ length: 12 }, async () => {
    while (cursor < pids.length) {
      const pid = pids[cursor++]!
      try {
        pairs.push([Number(pid), processIdentity(await readFile(`/proc/${pid}/stat`, 'utf8')).parent])
      } catch { /* Gone since the listing. */ }
    }
  }))
  return pairs
}

function portsOf(pids: Set<number>, sockets: { pid: number; port: number }[]): number[] {
  const ports = new Set(sockets.filter((socket) => pids.has(socket.pid)).map((socket) => socket.port))
  return [...ports].sort((a, b) => a - b)
}

/** `pid ppid` lines, as printed by `ps -o pid=,ppid=` or the PowerShell listing. */
export function parsePidPairs(output: string): [number, number][] {
  const pairs: [number, number][] = []
  for (const line of output.split(/\r?\n/)) {
    const match = /^\s*(\d+)\s+(\d+)\s*$/.exec(line)
    if (match) pairs.push([Number(match[1]), Number(match[2])])
  }
  return pairs
}

/** The root and everything below it. */
export function descendants(rootPid: number, pairs: [number, number][]): Set<number> {
  const children = new Map<number, number[]>()
  for (const [pid, parent] of pairs) {
    if (pid === parent) continue
    children.set(parent, [...(children.get(parent) ?? []), pid])
  }
  const found = new Set([rootPid])
  const queue = [rootPid]
  while (queue.length > 0) {
    for (const child of children.get(queue.pop()!) ?? []) {
      if (found.has(child)) continue
      found.add(child)
      queue.push(child)
    }
  }
  return found
}

/** `lsof -F pn` output: a `p<pid>` line, then `n<address>:<port>` lines for its sockets. */
export function parseLsof(output: string): { pid: number; port: number }[] {
  const sockets: { pid: number; port: number }[] = []
  let pid: number | null = null
  for (const line of output.split('\n')) {
    if (line.startsWith('p')) pid = Number(line.slice(1))
    else if (line.startsWith('n') && pid !== null) {
      const port = /:(\d+)$/.exec(line)
      if (port) sockets.push({ pid, port: Number(port[1]) })
    }
  }
  return sockets
}

/**
 * `netstat -ano` TCP rows (IPv4 and IPv6 alike) in the LISTENING state; the state word is
 * localized, but the remote address of a listening socket always has a zero port.
 */
export function parseNetstat(output: string): { pid: number; port: number }[] {
  const sockets: { pid: number; port: number }[] = []
  for (const line of output.split(/\r?\n/)) {
    const fields = line.trim().split(/\s+/)
    if (fields[0] !== 'TCP' || fields.length !== 5 || !/:0$/.test(fields[2]!)) continue
    const port = /:(\d+)$/.exec(fields[1]!)
    const pid = Number(fields[4])
    if (port && Number.isInteger(pid)) sockets.push({ pid, port: Number(port[1]) })
  }
  return sockets
}
