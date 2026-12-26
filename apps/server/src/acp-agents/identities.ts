import type { Db } from '@sillage/db'
import type { AgentKind, AgentMark } from '@sillage/protocol'
import { AcpAgentStore } from './store.js'

/** What a page shows of an added agent, removed ones included: what they wrote stays readable. */
export type AddedAgents = ReadonlyMap<AgentKind, { name: string; mark: AgentMark | null }>

export function addedAgents(db: Db): AddedAgents {
  return new Map(new AcpAgentStore(db).all().map(({ key, name, mark }) => [key, { name, mark }]))
}
