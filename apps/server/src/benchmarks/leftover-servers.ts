import type { BackgroundTask } from '@sillage/protocol'
import type { ServiceProcess } from '../services/processes.js'

/** How long a finished run's servers are watched before they count as left behind. */
export const LEFTOVER_GRACE_MS = 60_000

/**
 * Processor share above which a task is still working: a server waiting for requests stays far
 * below it, a build, a test suite or a render does not.
 */
const MAX_IDLE_CPU_SHARE = 0.05

interface Baseline {
  at: number
  /** Processor seconds used so far by each task's processes. */
  cpu: Map<string, number>
}

/**
 * Servers a benchmark run left running after its turn. A run settles only once no background
 * work remains, and agents start a preview server for a person who is not watching: Fable's run
 * stayed open 43 minutes after its answer, until someone stopped the server by hand, and Opus's
 * would have ended `timed_out` with its work done (card:344).
 *
 * Only Claude shells are matched to their processes (`cliTaskId`) and stoppable by id, so other
 * CLIs keep the duration rule alone. A task is stopped once every process of it listens on a port
 * and the whole tree stayed idle for the grace period; anything else (a sub-agent, a monitor, a
 * build next to its server) keeps the run open. The stop goes through the CLI: killed from
 * outside, Claude reports a failure and wakes the agent, which then restarts its server.
 */
export class LeftoverServers {
  private readonly baselines = new Map<string, Baseline>()

  constructor(
    private readonly scan: () => Promise<ServiceProcess[]>,
    private readonly stopTask: (conversationId: string, taskId: string) => Promise<boolean>,
    private readonly graceMs = LEFTOVER_GRACE_MS,
  ) {}

  /** One look at a run whose turn is over but whose background work remains. True once it asked the CLI to stop them. */
  async sweep(conversationId: string, tasks: BackgroundTask[], now: number): Promise<boolean> {
    const cpu = serverTasks(conversationId, tasks, await this.scan())
    const previous = this.baselines.get(conversationId)
    if (!cpu) {
      this.baselines.delete(conversationId)
      return false
    }
    const sameTasks = previous && previous.cpu.size === cpu.size && [...cpu.keys()].every((id) => previous.cpu.has(id))
    if (!previous || !sameTasks) {
      this.baselines.set(conversationId, { at: now, cpu })
      return false
    }
    const elapsedSeconds = (now - previous.at) / 1000
    if (now - previous.at < this.graceMs) return false
    const busy = [...cpu].some(([id, used]) => (used - previous.cpu.get(id)!) / elapsedSeconds > MAX_IDLE_CPU_SHARE)
    if (busy) {
      this.baselines.set(conversationId, { at: now, cpu })
      return false
    }
    this.baselines.delete(conversationId)
    let asked = false
    for (const id of cpu.keys()) asked = (await this.stopTask(conversationId, id)) || asked
    return asked
  }

  /** The run settled or left: nothing to watch any more. */
  forget(conversationId: string): void {
    this.baselines.delete(conversationId)
  }
}

/**
 * Processor seconds of each task when every task is a shell of this conversation whose processes
 * all listen on a port; null as soon as one is not, or cannot be matched to its processes.
 */
export function serverTasks(conversationId: string, tasks: BackgroundTask[], processes: ServiceProcess[]): Map<string, number> | null {
  if (tasks.length === 0) return null
  const cpu = new Map<string, number>()
  for (const task of tasks) {
    const own = processes.filter((entry) => entry.origin?.conversationId === conversationId && entry.cliTaskId === task.id)
    if (own.length === 0 || own.some((entry) => entry.ports.length === 0)) return null
    cpu.set(task.id, own.reduce((sum, entry) => sum + entry.cpuSeconds, 0))
  }
  return cpu
}
