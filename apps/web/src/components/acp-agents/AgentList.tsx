import { ChevronRight } from 'lucide-react'
import type { ComponentProps } from 'react'
import { Link } from 'react-router-dom'
import { cliSettingsPath, type AcpAgentDto, type AcpAgentState } from '@sillage/protocol'
import { lastRefusal, useCheckAcpAgent, useUpdateAcpAgent } from '../../lib/acp-agents'
import { signInPath } from '../../lib/acp-sign-in'
import { useTranslate, type MessageKey } from '../../lib/i18n'
import { usePhoneLayout } from '../../lib/viewport'
import { AgentIcon } from '../AgentIcon'
import { Badge, Button, buttonClass, CutText, ListCard, ListGroup, ListRow, RowCause, Switch, Tag } from '../ui'
import { checkSentence } from './CheckResult'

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
    <ListCard aria-label={t('acp.list.added')}>
      {agents.map((agent) => <DeskAgentRow key={agent.key} agent={agent} command={command(agent)} />)}
    </ListCard>
  )
}

const FAILED = new Set<AcpAgentState>(['not_found', 'check_failed'])

/** On larger screens: what it is, or why it does not work, then what can be done without opening its page. */
function DeskAgentRow({ agent, command }: { agent: AcpAgentDto; command: string }) {
  const t = useTranslate()
  const { key, name, state, handshake, install, update, failure, enabled } = agent
  const offer = useUpdateAcpAgent(key)
  const check = useCheckAcpAgent(key)
  const version = install?.current?.version ?? handshake?.agent?.version
  const about = agent.description ?? agent.vendor
  const refusal = lastRefusal(agent)
  return (
    <ListRow to={cliSettingsPath(key)} icon={<AgentIcon agent={key} size={16} />} title={name} off={!enabled}
      tag={<>
        {version ? <Tag>{version}</Tag> : null}
        <Tag tone={state === 'ready' ? 'positive' : FAILED.has(state) ? 'critical' : state === 'sign_in_required' || state === 'not_installed' ? 'caution' : undefined}>{check.isPending ? t('acp.check.pending') : t(STATES[state].label)}</Tag>
        {update ? <Tag tone="accent">{t('cliUpdates.available')}</Tag> : null}
      </>}
      detail={FAILED.has(state) && refusal ? <CutText text={[checkSentence(refusal, t), failure?.message].filter(Boolean).join(' ')} className="text-critical" />
        : about ? <CutText text={about} /> : <CutText text={command} className="font-mono" />}
      below={offer.error || check.error ? <RowCause live tone="critical">{(offer.error ?? check.error)?.message}</RowCause> : undefined}
      trailing={<>
        {!enabled ? null : state === 'sign_in_required' ? <Link to={signInPath(key)} className={buttonClass({ variant: 'secondary', size: 'sm' })}>{t('acp.signIn.action')}</Link>
          : state === 'unchecked' || FAILED.has(state) ? <Button size="sm" variant="secondary" busy={check.isPending} onClick={() => check.mutate()}>{t('acp.check.action')}</Button> : null}
        <Switch label={t('acp.offer.label', { agent: name })} checked={enabled} disabled={offer.isPending} onCheckedChange={(next) => offer.mutate({ enabled: next })} />
        <ChevronRight size={16} aria-hidden className="shrink-0 text-ink-faint" />
      </>} />
  )
}
