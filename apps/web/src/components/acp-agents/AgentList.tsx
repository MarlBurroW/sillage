import { ChevronRight } from 'lucide-react'
import type { ComponentProps } from 'react'
import { Link } from 'react-router-dom'
import { cliSettingsPath, type AcpAgentDto, type AcpAgentState } from '@sillage/protocol'
import { useTranslate, type MessageKey } from '../../lib/i18n'
import { usePhoneLayout } from '../../lib/viewport'
import { AgentIcon } from '../AgentIcon'
import { SettingsGroup } from '../settings/SettingsKit'
import { Badge, ListGroup, ListRow } from '../ui'

const STATES: Record<AcpAgentState, { label: MessageKey; tone: ComponentProps<typeof Badge>['tone'] }> = {
  ready: { label: 'acp.state.ready', tone: 'positive' },
  unchecked: { label: 'acp.state.unchecked', tone: 'neutral' },
  installing: { label: 'acp.state.installing', tone: 'neutral' },
  not_installed: { label: 'cliUpdates.missing', tone: 'caution' },
  not_found: { label: 'acp.state.notFound', tone: 'caution' },
  sign_in_required: { label: 'acp.state.signIn', tone: 'caution' },
  check_failed: { label: 'acp.state.failed', tone: 'caution' },
  disabled: { label: 'cliUpdates.disabled', tone: 'neutral' },
}

export function AgentStateBadge({ state }: { state: AcpAgentState }) {
  const t = useTranslate()
  const { label, tone } = STATES[state]
  // Whole beside a long name, which gives way.
  return <span className="shrink-0 whitespace-nowrap"><Badge tone={tone}>{t(label)}</Badge></span>
}

/** The agents an administrator added. Each row leads to the agent's page, which holds its actions. */
export function AgentList({ agents }: { agents: readonly AcpAgentDto[] }) {
  const t = useTranslate()
  const phone = usePhoneLayout()
  const named = ({ name, state, update }: AcpAgentDto) => <>
    <span className="min-w-0 truncate">{name}</span>
    <AgentStateBadge state={state} />
    {update ? <span className="shrink-0 whitespace-nowrap"><Badge tone="caution">{t('cliUpdates.available')}</Badge></span> : null}
  </>
  const command = ({ launch }: AcpAgentDto) => [launch.command, ...launch.args].join(' ')
  if (phone) return (
    <ListGroup>
      {agents.map((agent) => (
        <ListRow key={agent.key} to={cliSettingsPath(agent.key)} icon={<AgentIcon agent={agent.key} size={20} />}
          title={<span className="flex flex-wrap items-center gap-x-2 gap-y-1">{named(agent)}</span>}
          detail={agent.description ?? agent.vendor ?? <span className="font-mono">{command(agent)}</span>} />
      ))}
    </ListGroup>
  )
  return (
    <SettingsGroup>
      {agents.map((agent) => (
        <li key={agent.key}>
          <Link to={cliSettingsPath(agent.key)} className="flex min-h-14 items-center gap-3 px-5 py-2.5 transition-colors hover:bg-surface-high">
            <span aria-hidden className="flex size-5 shrink-0 items-center justify-center"><AgentIcon agent={agent.key} size={18} /></span>
            <span className="flex min-w-0 flex-1 flex-col gap-0.5">
              <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm font-medium">{named(agent)}</span>
              {agent.description ?? agent.vendor
                ? <span className="line-clamp-2 text-xs break-words text-ink-faint">{agent.description ?? agent.vendor}</span>
                : <span className="truncate font-mono text-xs text-ink-faint">{command(agent)}</span>}
            </span>
            <ChevronRight size={16} className="shrink-0 text-ink-faint" />
          </Link>
        </li>
      ))}
    </SettingsGroup>
  )
}
