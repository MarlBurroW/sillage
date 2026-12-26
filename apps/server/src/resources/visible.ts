import type { AgentKind, ResourceConsumerDto, ResourcesDto, ServiceAppDto, ServiceDto } from '@sillage/protocol'
import type { RawConsumer } from './sampler.js'

/**
 * The consumers one account may see, with the same rule as the Services page: a process or app is
 * visible when Services shows it to the account. The daemon is visible to everyone; services outside
 * Sillage to administrators. What remains folds into `rest`, so totals still add up.
 */
export function visibleConsumers(raw: RawConsumer[], options: {
  processes: ServiceDto[]
  apps: ServiceAppDto[]
  agents: ReadonlyMap<string, AgentKind>
  isAdmin: boolean
}): { consumers: ResourceConsumerDto[]; rest: ResourcesDto['rest'] } {
  const processes = new Map(options.processes.map((entry) => [entry.id, entry]))
  const apps = new Map(options.apps.map((entry) => [entry.id, entry]))
  const consumers: ResourceConsumerDto[] = []
  const hidden: RawConsumer[] = []
  for (const entry of raw) {
    const base = {
      id: entry.key, kind: entry.kind, name: entry.name, agent: null, projectId: null, projectName: null,
      conversationId: null, detail: entry.detail, commands: entry.commands, memory: entry.memory, cache: entry.cache,
      cpuPercent: entry.cpuPercent, processes: entry.processes, ports: entry.ports, history: entry.history,
    } satisfies ResourceConsumerDto
    if (entry.kind === 'sillage') { consumers.push(base); continue }
    if (entry.kind === 'app') {
      const app = entry.appId ? apps.get(entry.appId) : undefined
      if (!app) { hidden.push(entry); continue }
      consumers.push({ ...base, projectId: app.projectId, projectName: app.projectName, conversationId: app.conversationId })
      continue
    }
    if (entry.kind === 'other' && !entry.key.startsWith('process:')) {
      if (options.isAdmin) consumers.push(base)
      else hidden.push(entry)
      continue
    }
    const shown = entry.processIds.flatMap((id) => processes.get(id) ?? [])
    const [seen] = shown
    if (!seen) { hidden.push(entry); continue }
    // Named as Services names it to the account: a member does not read the program of an added agent.
    const launcher = shown.findLast((dto) => dto.kind === 'launcher')?.name
    consumers.push({
      ...base,
      name: entry.kind === 'session' ? seen.conversationTitle ?? launcher ?? entry.name : entry.name,
      detail: launcher ?? entry.detail,
      agent: seen.conversationId ? options.agents.get(seen.conversationId) ?? null : null,
      projectId: seen.projectId, projectName: seen.projectName, conversationId: seen.conversationId,
    })
  }
  const rest = hidden.length ? {
    count: hidden.length,
    memory: hidden.reduce((sum, entry) => sum + entry.memory, 0),
    cpuPercent: hidden.reduce((sum, entry) => sum + entry.cpuPercent, 0),
  } : null
  return { consumers, rest }
}
