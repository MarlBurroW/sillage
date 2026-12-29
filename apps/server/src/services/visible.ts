import { setTimeout as delay } from 'node:timers/promises'
import { inArray } from 'drizzle-orm'
import { conversations, projects } from '@sillage/db'
import type { ServiceAppAction, ServiceAppDto, ServiceDto } from '@sillage/protocol'
import { addedAgents } from '../acp-agents/identities.js'
import type { AppContext } from '../context.js'
import { notFound, conflict } from '../errors.js'
import { controlServiceApp, scanServiceApps, serviceAppRunning, type ServiceApp } from './apps.js'
import { processOrigins, type ProcessOrigins } from './origins.js'
import { readProcessHost } from './ownership.js'
import { anyProcessAlive, scanServiceProcesses, stopServiceProcess, terminateMembers, type ServiceProcess } from './processes.js'
import { canReadProject } from '../projects/access.js'

/** Stops a background task through the conversation's CLI; false when no live CLI knows it. */
export type CliTaskStopper = (conversationId: string, taskId: string) => Promise<boolean>

export interface StopOptions {
  stopTask?: CliTaskStopper
  /** How long to wait for the processes to be gone; 0 returns once the stop is under way. */
  waitMs?: number
}

export interface ServiceView {
  origins: ProcessOrigins
  /** Processes, from a cache of two seconds unless `fresh`. */
  scan: (fresh?: boolean) => Promise<ServiceProcess[]>
  scannedAt: () => number
  invalidate: () => void
  visible: (processes: ServiceProcess[], userId: string, isAdmin: boolean) => ServiceDto[]
  visibleApps: (apps: ServiceApp[], userId: string, isAdmin: boolean) => ServiceAppDto[]
  /** Both lists for one account, as the Services page and previews see them. */
  read: (userId: string, isAdmin: boolean, fresh?: boolean) => Promise<{ services: ServiceDto[]; apps: ServiceAppDto[] }>
  /** Stops a command the account may stop. Resolves to whether it is gone within `waitMs`. */
  stopProcess: (id: string, userId: string, isAdmin: boolean, options?: StopOptions) => Promise<boolean>
  /** Stops, restarts or resets an app the account may control. A stop waits like `stopProcess`. */
  controlApp: (id: string, action: ServiceAppAction, userId: string, isAdmin: boolean, options?: Pick<StopOptions, 'waitMs'>) => Promise<boolean>
}

/** How long a CLI gets to end a background task's processes before Sillage signals the rest. */
const CLI_STOP_GRACE_MS = 2000

async function settled(running: () => boolean | Promise<boolean>, waitMs: number): Promise<boolean> {
  const deadline = Date.now() + waitMs
  while (await running()) {
    if (Date.now() >= deadline) return false
    await delay(150)
  }
  return true
}

const views = new Map<string, ServiceView>()

/**
 * What runs because of Sillage, filtered to what an account may see. Shared by the Services routes
 * and dev previews, which may only proxy ports this view shows the account. One per data directory,
 * so both share the scan cache.
 */
export function serviceView(ctx: Pick<AppContext, 'db' | 'config'>): ServiceView {
  const existing = views.get(ctx.config.paths.data)
  if (existing) return existing
  const origins = processOrigins(ctx.config.paths.data)
  let pending: Promise<ServiceProcess[]> | undefined
  let cached: { processes: ServiceProcess[]; at: number } | undefined
  const scan = async (fresh = false): Promise<ServiceProcess[]> => {
    if (!fresh && cached && Date.now() - cached.at < 2000) return cached.processes
    return pending ??= scanServiceProcesses(origins).then((processes) => {
      cached = { processes, at: Date.now() }
      return processes
    }).finally(() => { pending = undefined })
  }

  /** Origin project and conversation, or null when the user must not see it: another user's private project, or unknown origins for non-administrators. */
  const attribution = (userId: string, isAdmin: boolean) => {
    const allProjects = ctx.db.select().from(projects).all()
    const allConversations = new Map(ctx.db.select({
      id: conversations.id, userId: conversations.userId, projectId: conversations.projectId, title: conversations.title, agent: conversations.agent,
    }).from(conversations).all().map((row) => [row.id, row]))
    return (origin: ServiceProcess['origin']) => {
      if (origin?.projectId === null && origin.userId) {
        if (origin.userId !== userId) return null
        const conversation = origin.conversationId ? allConversations.get(origin.conversationId) : null
        return { project: null, conversation: conversation ?? null, personal: true }
      }
      const personal = origin?.conversationId && allConversations.get(origin.conversationId)
      if (personal && personal.projectId === null) return personal.userId === userId ? { project: null, conversation: personal } : null
      const project = allProjects.find((candidate) => candidate.id === origin?.projectId)
      if (project ? !canReadProject(project, userId) : !isAdmin) return null
      const conversation = origin?.conversationId && allConversations.get(origin.conversationId)
      const linked = conversation && conversation.projectId === project?.id ? conversation : null
      return { project: project ?? null, conversation: linked || null }
    }
  }

  /** Name of the added agent of each conversation that has one. */
  const addedAgentNames = (): ReadonlyMap<string, string> => {
    const added = addedAgents(ctx.db)
    return new Map(ctx.db.select({ id: conversations.id, agent: conversations.agent }).from(conversations)
      .where(inArray(conversations.agent, [...added.keys()])).all().map(({ id, agent }) => [id, added.get(agent)!.name]))
  }

  const visible = (processes: ServiceProcess[], userId: string, isAdmin: boolean): ServiceDto[] => {
    const attribute = attribution(userId, isAdmin)
    // Only administrators read what an added agent is started with; the others read its name instead.
    const named = isAdmin ? null : addedAgentNames()
    return processes.flatMap((entry): ServiceDto[] => {
      const seen = attribute(entry.origin)
      if (!seen) return []
      const { project, conversation: linked } = seen
      const agent = named?.get(entry.origin?.conversationId ?? '')
      const hidden = agent !== undefined && entry.kind === 'launcher'
      return [{
        id: entry.id, kind: entry.kind, pid: entry.pid, name: hidden ? agent : entry.name, command: hidden ? null : entry.command,
        parentPid: entry.parentPid, parentName: agent !== undefined && entry.launcherPid !== null ? agent : entry.parentName, launcherPid: entry.launcherPid,
        stopsWithSillage: entry.stopsWithSillage, cwd: entry.cwd, ports: entry.ports,
        startedAt: entry.startedAt, memoryBytes: entry.memoryBytes,
        processCount: entry.processCount, processes: entry.processes,
        projectId: project?.id ?? null, projectName: project?.name ?? null,
        conversationId: linked?.id ?? null, conversationTitle: linked?.title ?? null, agent: linked?.agent ?? null,
        origin: entry.origin ? entry.origin.conversationId ? 'agent' : 'terminal' : 'unknown',
        // Control launchers through their conversation or terminal. Stopping agent tools
        // (MCP servers) here would break conversations without freeing useful resources.
        canStop: !!entry.origin && (!!project || !!linked || Boolean(seen.personal)) && (entry.kind === 'command' || entry.kind === 'detached'),
      }]
    })
  }

  /** Apps follow process visibility, except administrators may also control apps with unknown origins. The `sillage-app-` prefix explicitly declares that Sillage may stop them, and administrators already control machine units. Forgetting to pass an origin token must not leave an app impossible to stop through the interface. */
  const visibleApps = (apps: ServiceApp[], userId: string, isAdmin: boolean): ServiceAppDto[] => {
    const attribute = attribution(userId, isAdmin)
    return apps.flatMap((entry): ServiceAppDto[] => {
      const seen = attribute(entry.origin)
      if (!seen) return []
      const { project, conversation } = seen
      const manageable = !!project || !!conversation || seen.personal || isAdmin
      const running = ['active', 'activating', 'reloading'].includes(entry.state)
      return [{
        id: entry.id, unit: entry.unit, description: entry.description, executable: entry.executable, command: entry.command,
        state: entry.state, subState: entry.subState, result: entry.result, mainPid: entry.mainPid,
        ports: entry.ports, cwd: entry.cwd, startedAt: entry.startedAt, memoryBytes: entry.memoryBytes,
        enabled: entry.enabled, transient: entry.transient,
        projectId: project?.id ?? null, projectName: project?.name ?? null,
        conversationId: conversation?.id ?? null, conversationTitle: conversation?.title ?? null,
        origin: entry.origin ? entry.origin.conversationId ? 'agent' : 'terminal' : 'unknown',
        canStop: manageable && running,
        // Stopped transient units are unloaded by systemd and never appear in the inactive
        // list again; only failed units remain restartable.
        canRestart: manageable && entry.state !== 'deactivating',
        canReset: manageable && entry.state === 'failed',
      }]
    })
  }


  const invalidate = () => { cached = undefined }
  const view: ServiceView = {
    origins,
    scan,
    scannedAt: () => cached?.at ?? Date.now(),
    invalidate,
    visible,
    visibleApps,
    read: async (userId, isAdmin, fresh) => {
      const [processes, apps] = await Promise.all([scan(fresh), scanServiceApps(origins)])
      return { services: visible(processes, userId, isAdmin), apps: visibleApps(apps, userId, isAdmin) }
    },
    stopProcess: async (id, userId, isAdmin, { stopTask, waitMs = 0 } = {}) => {
      const processes = await scan(true)
      const service = visible(processes, userId, isAdmin).find((entry) => entry.id === id)
      if (!service) throw notFound('service_gone', 'This service is no longer available.')
      if (!service.canStop) throw conflict('service_untracked', 'The origin of this service is unknown.')
      const entry = processes.find((candidate) => candidate.id === id)!
      // A Claude background shell stops through its CLI, which reports it as stopped. Killed from
      // outside, the CLI sees a failure and wakes the agent, which then investigates and offers to
      // restart the server (probed on Claude Code 2.1.332).
      const viaCli = !!(stopTask && entry.cliTaskId && entry.origin?.conversationId &&
        await stopTask(entry.origin.conversationId, entry.cliTaskId))
      if (!viaCli && !stopServiceProcess(entry, origins, await readProcessHost())) {
        throw conflict('service_changed', 'The service has changed or could not be stopped. Refresh the list.')
      }
      // The CLI ends the whole tree within milliseconds; whatever escaped it still gets a signal.
      if (viaCli && !await settled(() => anyProcessAlive(entry.members), CLI_STOP_GRACE_MS)) terminateMembers(entry.members)
      invalidate()
      return settled(() => anyProcessAlive(entry.members), waitMs)
    },
    controlApp: async (id, action, userId, isAdmin, { waitMs = 0 } = {}) => {
      const app = visibleApps(await scanServiceApps(origins), userId, isAdmin).find((entry) => entry.id === id)
      if (!app) throw notFound('service_gone', 'This app is no longer available. Refresh the list.')
      const allowed = action === 'stop' ? app.canStop : action === 'restart' ? app.canRestart : app.canReset
      if (!allowed) throw conflict('service_app_refused', 'This action is not available for this app.')
      try {
        await controlServiceApp(app.unit, action)
      } catch (err) {
        throw conflict('service_app_failed', `systemd refused: ${err instanceof Error ? err.message : String(err)}`)
      }
      return action === 'stop' ? settled(() => serviceAppRunning(app.unit), waitMs) : true
    },
  }
  views.set(ctx.config.paths.data, view)
  return view
}
