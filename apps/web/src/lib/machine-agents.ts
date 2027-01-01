import { isSpawnTool, type MachineActivity, type MachinePage, type MachineParent, type MachineTool } from '@sillage/protocol'
import { createContext, useCallback, useMemo, useState, type Dispatch, type SetStateAction } from 'react'
import { setPanelOpen } from './panel'
import type { RemoteTab } from './remote-file-space'
import { remoteSessionKey, type RemoteLocation } from './remote-path'
import { buildSubAgents, type SubAgent } from './subagents'
import type { useMachineTimeline } from './machines'
import type { ToolItem } from './chat-fold'

export type AgentLive = ReturnType<typeof useMachineTimeline>

// Give the local fold one occurrence at a time: an older call may have the
// very same native ID. The host already isolated the selected child's rows.
export function linkedAgent(call: MachineTool, items: MachinePage['items'] = [], runningTool?: (tool: ToolItem) => string): SubAgent {
  const agent = buildSubAgents([call, ...items.flatMap(item =>
    item.kind === 'message' || item.kind === 'tool' ? [{ ...item, parentToolCallId: call.id }] : [])],
  new Map(call.task ? [[call.task.id, call.task]] : []), runningTool)[0]!
  agent.toolCount = Math.max(agent.toolCount, call.task?.toolUses ?? 0)
  return agent
}

export function linkedSpawns(items: MachinePage['items']) {
  return items.flatMap(call => call.kind === 'tool' && isSpawnTool(call.name)
    ? [{ ref: { id: call.id, position: call.position }, agent: linkedAgent(call) }] : [])
}

type Trail = { session: string; path: MachineParent[] }
const empty: MachineParent[] = []

export function useMachineAgents(location: RemoteLocation, live: AgentLive | undefined, choose: Dispatch<SetStateAction<RemoteTab>>,
  names?: MachineActivity['customAgents']) {
  const [trail, setTrail] = useState<Trail | null>(null)
  const session = remoteSessionKey(location)
  const path = trail?.session === session ? trail?.path ?? empty : empty
  const items = live?.read.data?.page?.items
  const rows = useMemo(() => items ? linkedSpawns(items) : [], [items])
  const open = useCallback((ref?: MachineParent) => {
    if (!session) return
    setTrail({ session, path: ref ? [ref] : [] })
    choose('agents')
    setPanelOpen(true)
  }, [session, choose])
  const push = useCallback((ref: MachineParent) => {
    if (session) setTrail({ session, path: [...path, ref] })
  }, [path, session])
  const back = () => { if (session) setTrail({ session, path: path.slice(0, -1) }) }
  return live && session ? { live, location, session, rows, names, running: rows.filter(row => row.agent.status === 'running').map(row => row.agent),
    path, selected: path.at(-1), nested: path.length > 1, open, push, back } : null
}

export type AgentPanel = NonNullable<ReturnType<typeof useMachineAgents>>
export const LinkedAgents = createContext<AgentPanel | null>(null)
// Kept separate so tokens arriving on the main thread never redraw all tool rows.
export const OpenLinkedAgent = createContext<((ref: MachineParent) => void) | null>(null)
