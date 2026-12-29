import type { AgentKind } from '@sillage/protocol'
import { agentLabel, useAgentList } from '../lib/agent-identities'
import { useTranslate } from '../lib/i18n'
import { AgentIcon } from './AgentIcon'
import { Select } from './ui'

/**
 * The agent of something saved: a task, a board, a benchmark variant. One turned off or removed
 * since stays in the field with its name and mark, and only the others can be chosen.
 */
export function AgentSelect({ value, onChange, bare = false }: {
  value: AgentKind
  onChange: (agent: AgentKind) => void
  /** Named by the `FieldRow` it stands in. */
  bare?: boolean
}) {
  const t = useTranslate()
  const agents = useAgentList()
  return (
    <Select
      label={bare ? undefined : t('draft.cli.legend')}
      value={value}
      onChange={onChange}
      options={[...new Set([...agents, value])].map((agent) => ({ value: agent, label: agentLabel(agent), icon: <AgentIcon agent={agent} size={16} />, disabled: !agents.includes(agent) }))}
    />
  )
}
