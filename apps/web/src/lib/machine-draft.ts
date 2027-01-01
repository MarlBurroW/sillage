import type { AgentKind, MachineActivity, MachineReply } from '@sillage/protocol'
import { DEFAULT_DRAFT_AGENT } from './draft-choices'

export function canStartRemote(list: MachineActivity | undefined, projectId: string | null) {
  if (!list?.writable || !list.agents.length) return false
  if (projectId) return list.projects.some(project => project.id === projectId)
  // Older machines can list personal conversations without creating one.
  return list.personal && list.personalDraft === 1 && list.composer === 1 && list.draft === 1
}

/** Only the host knows which enabled CLIs are installed. Never replace an explicit choice
 * that disappeared with a different CLI while the user is editing. */
export function draftAgents(list: MachineActivity, details: MachineReply<'draft'> | undefined, chosen: AgentKind | null) {
  if (list.draft === 1 && list.composer === 1 && !details) return { agent: null, agents: [] }
  const versions = new Map(details?.agents.map(entry => [entry.agent, entry]))
  const last = new Map<AgentKind, number>()
  for (const row of list.sessions) last.set(row.agent, Math.max(last.get(row.agent) ?? 0, row.updatedAt))
  const agents = list.agents.flatMap(agent => {
    const entry = versions.get(agent)
    if (details && !entry?.installed) return []
    return [{ agent, version: entry?.version, lastUsed: entry?.lastUsed ?? last.get(agent) }]
  })
  const recent = agents.reduce<typeof agents[number] | undefined>((latest, entry) =>
    (entry.lastUsed ?? 0) > (latest?.lastUsed ?? 0) ? entry : latest, undefined)
  const suggested = recent ?? agents.find(entry => entry.agent === DEFAULT_DRAFT_AGENT) ?? agents[0]
  const selected = chosen ? agents.find(entry => entry.agent === chosen) : suggested
  return { agents, agent: selected?.agent ?? null }
}
