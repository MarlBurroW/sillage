import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

const run = promisify(execFile)
/** Listing every socket of a busy machine stays well under this; past it the link just waits. */
const TIMEOUT_MS = 3_000

/**
 * TCP ports listened on by a process tree, where systemd cgroups are unavailable (macOS,
 * Windows): actions run there in a terminal, and a `{port}` address needs the port the dev server
 * chose. Sorted, deduplicated; empty when the tools are missing or fail.
 */
export async function treeListeningPorts(rootPid: number, platform: NodeJS.Platform = process.platform): Promise<number[]> {
  try {
    if (platform === 'win32') {
      const [tree, sockets] = await Promise.all([
        run('powershell', ['-NoProfile', '-Command', 'Get-CimInstance Win32_Process | ForEach-Object { "$($_.ProcessId) $($_.ParentProcessId)" }'], { timeout: TIMEOUT_MS, windowsHide: true }),
        run('netstat', ['-ano', '-p', 'TCP'], { timeout: TIMEOUT_MS, windowsHide: true }),
      ])
      return portsOf(descendants(rootPid, parsePidPairs(tree.stdout)), parseNetstat(sockets.stdout))
    }
    const [tree, sockets] = await Promise.all([
      run('ps', ['-A', '-o', 'pid=,ppid='], { timeout: TIMEOUT_MS }),
      // lsof exits 1 when nothing listens: its output is still what we want.
      run('lsof', ['-nP', '-iTCP', '-sTCP:LISTEN', '-F', 'pn'], { timeout: TIMEOUT_MS }).catch((error: { stdout?: string }) => ({ stdout: error.stdout ?? '' })),
    ])
    return portsOf(descendants(rootPid, parsePidPairs(tree.stdout)), parseLsof(sockets.stdout))
  } catch {
    return []
  }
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

/** `netstat -ano` rows in the LISTENING state; the state word is localized, but the remote address is always a zero port. */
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
