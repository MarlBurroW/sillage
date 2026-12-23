import type { AgentKind } from './events.js'

/**
 * Machine resources and what uses them, for the Resources tab of Services. Percentages of
 * processor time are shares of the whole machine (100 = every thread busy), so a row and the
 * processor tile read in the same unit. Histories hold the last samples, oldest first.
 */
export interface ResourcesDto {
  sampledAt: number
  /** Time between two samples, for history labels. */
  intervalMs: number
  host: {
    name: string
    cpuModel: string
    threads: number
    uptimeSeconds: number
    /** 1, 5 and 15 minute load averages; null where the system has none (Windows). */
    load: [number, number, number] | null
  }
  cpu: { percent: number; cores: number[]; history: number[] }
  memory: {
    total: number
    /** Held by programs; cache is reclaimable and counted apart. */
    used: number
    cache: number
    swapTotal: number
    swapUsed: number
  }
  /** Filesystem holding Sillage's data directory. */
  disk: {
    mount: string
    total: number
    free: number
    /** Free space below which the page warns. */
    margin: number
  } | null
  /** Bytes per second on physical interfaces; null where unreadable. */
  network: { rx: number; tx: number; rxHistory: number[]; txHistory: number[] } | null
  /**
   * The cgroup of the sessions: CLIs, terminals and everything they start. The server is in it too
   * when they share its own (`sessionCeiling` null). Linux with systemd only.
   */
  envelope: {
    /** Programs' memory, and files on a tmpfs: only deleting them gives it back. */
    held: number
    cache: number
    /** `memory.high`, else `memory.max`; null without a limit. */
    ceiling: number | null
    /** What one CLI or terminal may hold when each has a limit of its own, else null. */
    sessionCeiling: number | null
    cpuPercent: number
    processes: number
    /** Share of the last 10 s where tasks waited for memory (`memory.pressure` some avg10); null when unreadable. */
    pressure: number | null
  } | null
  heap: ServerHeapDto
  /** Null where processes cannot be attributed (no /proc). */
  consumers: ResourceConsumerDto[] | null
  /** What a non-administrator may not see, folded into one line. */
  rest: { count: number; memory: number; cpuPercent: number } | null
  /** Administrators on Linux may measure what fills the disk. */
  canInspectDisk: boolean
}

/** The server's own JavaScript memory, agents excluded: reaching the limit restarts Sillage. */
export interface ServerHeapDto {
  used: number
  limit: number
  /** Administrators: when the server last ran out of it, and how many times under that limit. */
  exhausted: { at: number; count: number } | null
  /** Administrators: what to change on this installation, and the next sensible limit. Null where Sillage sets none. */
  raise: { how: 'systemd' | 'installer' | 'docker' | 'helm' | 'command'; toMb: number } | null
}

/** Why Sillage speaks of a session's memory: close to its own limit, or a process ended because the session, all of them, or the machine reached theirs. */
export type SessionMemoryReason = 'near' | 'session' | 'total' | 'machine'

export type ResourceConsumerKind = 'session' | 'terminal' | 'app' | 'sillage' | 'other'

export interface ResourceConsumerDto {
  id: string
  kind: ResourceConsumerKind
  /** Conversation title, unit name, service name. */
  name: string
  agent: AgentKind | null
  projectId: string | null
  projectName: string | null
  conversationId: string | null
  /** Launcher or unit, folder: shown under the name. */
  detail: string | null
  /** Commands an agent or terminal has started (sessions and terminals). */
  commands: number
  /** Memory held: resident size for processes, cgroup `anon` for units. */
  memory: number
  /** Reclaimable page cache, known for units only. */
  cache: number | null
  cpuPercent: number
  processes: number
  ports: number[]
  history: number[]
}

export type DiskUsageState = 'idle' | 'measuring' | 'ready' | 'failed'

/** A known place in Sillage's data directory, named by the interface. */
export type SillageDiskPlace = 'database' | 'worktrees' | 'releases' | 'attachments' | 'agents' | 'accounts' | 'skills' | 'other'

export interface DiskUsageEntryDto {
  path: string
  bytes: number
}

export interface DiskUsageDto {
  state: DiskUsageState
  measuredAt: number | null
  /** Largest folders of the account's home. */
  home: DiskUsageEntryDto[]
  /** Sillage's data directory, place by place. */
  sillage: (DiskUsageEntryDto & { place: SillageDiskPlace })[]
  error: string | null
}
