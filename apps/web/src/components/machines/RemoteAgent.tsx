import type { AgentKind } from '@sillage/protocol'
import { agentMeta } from '../../lib/agent-identities'
import { AgentDrawing } from '../AgentIcon'

export type RemoteAgentNames = Parameters<typeof agentMeta>[1]

export function remoteAgentLabel(agent: AgentKind, names: RemoteAgentNames) {
  return agentMeta(agent, names ?? []).label
}

export function RemoteAgentIcon({ agent, names, size = 14, color }: { agent: AgentKind; names: RemoteAgentNames; size?: number; color?: string }) {
  const { label, mark, initials } = agentMeta(agent, names ?? [])
  return <AgentDrawing label={label} mark={mark} initials={initials ?? ''} size={size} color={color} />
}
