import type { AgentKind, MachineAction, MachineActivity, MachineReply } from '@sillage/protocol'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Monitor } from 'lucide-react'
import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { agentMeta } from '../../lib/agent-identities'
import type { MessageItem } from '../../lib/chat-fold'
import { formatCount } from '../../lib/format'
import { useTranslate } from '../../lib/i18n'
import { callMachine, machineActivityKey, useMachineSettings } from '../../lib/machines'
import { machineDrafts, writingKey, type Selection } from '../../lib/machine-writing'
import { currentAccount } from '../../lib/persisted-map'
import { machineListFilters } from '../../lib/query-keys'
import { remoteSessionKey, type RemoteLocation } from '../../lib/remote-path'
import { uuidv4 } from '../../lib/uuid'
import { AccountCards } from '../chat/AccountChoice'
import { ModelChoice } from '../chat/agent-choice'
import { ContinuationIntro } from '../chat/ContinuationIntro'
import { ForkDialog } from '../chat/ForkDialog'
import { HandoffForm } from '../chat/HandoffDialog'
import { Banner, Button } from '../ui'
import { RemoteAgentIcon, remoteAgentLabel } from './RemoteAgent'
import { useRemoteControls } from './RemoteComposer'
import { useRemoteAccounts } from './RemoteDraft'

type Request = Extract<MachineAction, { action: 'fork' | 'handoff' }>
type Failure = Extract<MachineReply<'fork'>['result'], { kind: 'error' }>['code']
type Choice = { agent: AgentKind; selections?: Partial<Record<AgentKind, Selection>> }
interface Props {
  location: RemoteLocation
  list: MachineActivity
  device: string
  close: () => void
}

const errors = {
  changed: 'machines.changedTurn', busy: 'machines.continue.busy', handoff_empty: 'machines.continue.empty',
  handoff_too_large: 'machines.continue.large', no_agent_session: 'error.no_agent_session', fork_failed: 'conversation.fork.error',
} as const satisfies Record<Failure, string>

function useContinuation(location: RemoteLocation) {
  const { linkId, projectId, sessionId } = location
  const t = useTranslate()
  const navigate = useNavigate()
  const client = useQueryClient()
  const [requestId] = useState(uuidv4)
  const owner = currentAccount()
  const mutation = useMutation({
    retry: false, gcTime: 0, networkMode: 'always',
    mutationFn: async ({ request }: { request: Request; draft?: string }) => {
      const { result } = await callMachine(client, linkId, request)
      if (result.kind === 'error') throw new Error(t(errors[result.code]))
      return result.id
    },
    onSuccess: (id, { draft }) => {
      if (owner !== currentAccount()) return
      const key = writingKey({ ...location, sessionId: id })
      if (draft && !machineDrafts.get(key)) {
        machineDrafts.set(key, { text: draft, agent: null, worktreeId: null, topicId: null, clientMessageId: uuidv4() })
      }
      // A slow native fork must not take over a different conversation.
      const source = remoteSessionKey(location)
      const { pathname, search } = window.location
      if ('remote:' + pathname === source || (pathname === '/wall' && new URLSearchParams(search).get('tile') === source)) {
        void navigate(location.root + '/c/' + id)
      }
    },
    onSettled: () => { void client.invalidateQueries(machineListFilters(linkId)) },
  })
  return { mutation, from: { projectId, source: sessionId!, requestId } }
}

function Host({ device }: { device: string }) {
  return <div className="flex min-w-0 items-center gap-1.5 text-sm text-ink-soft">
    <Monitor size={16} aria-hidden className="shrink-0" /><bdi className="truncate">{device}</bdi>
  </div>
}

export function RemoteContinuation({ location, list, device, origin, start }: Omit<Props, 'close'> & {
  origin: NonNullable<MachineReply<'timeline'>['continuation']>
  start?: () => void
}) {
  const t = useTranslate()
  return <ContinuationIntro canStart={!!start} onStart={async () => start?.()} reference={
    <div className="flex min-w-0 flex-col gap-1.5 text-sm text-ink-soft">
      <span>{t('machines.continue.kept', { name: device, count: formatCount(origin.budgetTokens) })}</span>
      <Link to={location.root + '/c/' + origin.id} className="flex min-w-0 items-center gap-1.5 text-ink hover:underline">
        <RemoteAgentIcon agent={origin.agent} names={list.customAgents} />
        <bdi className="truncate">{origin.title}</bdi>
      </Link>
    </div>
  } />
}

export function RemoteFork({ location, item, revision, device, close }: Omit<Props, 'list'> & {
  item: MessageItem; revision: string
}) {
  const { from, mutation } = useContinuation(location)
  const t = useTranslate()
  const position = 'position' in item && typeof item.position === 'number' ? item.position : null
  const draft = item.blocks.filter(block => block.type === 'text').map(block => block.text).join('\n\n')
  return <ForkDialog open busy={mutation.isPending} close={close} disabled={position === null}
    origin={<Host device={device} />} error={position === null ? t('machines.changedTurn') : mutation.error?.message}
    confirm={() => {
      if (position === null) return
      mutation.mutate({ draft, request: { ...from, action: 'fork', position, seq: item.seq, revision } })
    }} />
}

/** Selections in this dialog must never overwrite a pending new session
 * in the same project or reconfigure the source conversation. */
export function RemoteHandoff({ location, list, source, cursor, device, close }: Props & { source: AgentKind; cursor: number }) {
  const t = useTranslate()
  const { from, mutation } = useContinuation(location)
  const { linkId, projectId } = location
  const names = list.customAgents ?? []
  const [choice, setChoice] = useState<Choice | null>(null)
  const targets = useQuery({
    queryKey: [...machineActivityKey(linkId), 'targets', projectId, from.source],
    queryFn: ({ client, signal }) => callMachine(client, linkId, { action: 'targets', projectId, id: from.source }, signal),
    retry: false, gcTime: 0, staleTime: Infinity,
  })
  const options = (targets.data?.agents ?? []).flatMap(({ agent, version }) => {
    if (agent === source || !list.agents.includes(agent)) return []
    const meta = agentMeta(agent, names)
    return [{ value: agent, label: meta.label, tone: meta.brand, hint: version ?? meta.blurb ?? '',
      icon: <RemoteAgentIcon agent={agent} size={16} names={names} /> }]
  })
  const agent = (choice ? options.find(option => option.value === choice.agent) : options[0])?.value ?? null
  const draft = { ...location, sessionId: undefined, draft: true }
  const settings = useMachineSettings(draft, agent, {
    draft: choice,
    select: (next, selection) => setChoice({ agent: next, selections: { [next]: selection } }),
    send: mutation,
  }, 0)
  const model = useRemoteControls(settings, mutation.isPending, null)
  const accounts = useRemoteAccounts(draft, agent, settings)
  const modelGroup = model?.groups.find(group => group.key === 'model') ?? null
  const retry = targets.error ? () => void targets.refetch() : settings.stale ? settings.reset : settings.refresh
  const problem = targets.error?.message ?? (settings.stale ? t('machines.staleSettings') : settings.error?.message)
  return <HandoffForm open onOpenChange={next => { if (!next) close() }} busy={mutation.isPending}
    origin={<Host device={device} />} sourceLabel={remoteAgentLabel(source, names)}
    targetLabel={agent ? remoteAgentLabel(agent, names) : ''} agent={agent} options={options}
    onAgent={next => { mutation.reset(); setChoice({ agent: next }) }}
    disabled={!settings.launch || settings.blocked || !!problem} error={mutation.error?.message}
    onConfirm={budgetTokens => {
      if (agent && settings.launch) mutation.mutate({
        request: { ...from, action: 'handoff', cursor, agent, budgetTokens, ...settings.launch },
      })
    }}>
    {targets.isPending || (agent && !settings.data && !problem)
      ? <span role="status" className="text-sm text-ink-soft">{t('machines.readSettings')}</span>
      : !agent && !problem && <Banner>{t('machines.continue.noOther', { name: device })}</Banner>}
    {problem && <Banner tone="caution">{problem}
      <Button size="sm" variant="ghost" onClick={retry}>{t(settings.stale ? 'machines.resetSettings' : 'machines.retry')}</Button>
    </Banner>}
    <ModelChoice choice={{ modelGroup, blocked: settings.disabled ? t('machines.readSettings') : null, modelsPending: settings.fetching }} />
    {accounts && <AccountCards {...accounts} />}
  </HandoffForm>
}
