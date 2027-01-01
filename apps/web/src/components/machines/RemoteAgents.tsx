import type { MachinePage, MachineParent } from '@sillage/protocol'
import { useMutation } from '@tanstack/react-query'
import { Bot } from 'lucide-react'
import { useMemo } from 'react'
import { useTranslate } from '../../lib/i18n'
import { linkedAgent, OpenLinkedAgent, type AgentLive, type AgentPanel } from '../../lib/machine-agents'
import { useMachineHost } from '../../lib/machine-thread-host'
import { useMachineTimeline } from '../../lib/machines'
import { useOverlayHistory } from '../../lib/overlay-history'
import { useRovingFocus } from '../../lib/roving-focus'
import { subAgentLabel, subAgentSubtitle } from '../../lib/subagents'
import { ThreadHost } from '../../lib/thread-host'
import { useRunningToolLabel } from '../../lib/tool-style'
import { usePhoneLayout } from '../../lib/viewport'
import { SubAgentRow } from '../chat/SubAgentRow'
import { AgentLineView, AgentStopButton, AgentTokens, AgentTranscript, PaneHeader, StateWord } from '../panel/AgentsPane'
import { ToolBones } from '../panel/ToolLine'
import { Banner, Button, StateTile } from '../ui'
import { RemoteAgentIcon } from './RemoteAgent'

// The list shares the main thread's loaded turns. A child only gets its own
// cursor and subscription for as long as that exact occurrence is on screen.
export default function RemoteAgents({ context, visible }: { context: AgentPanel; visible: boolean }) {
  const { rows, selected, open, live } = context
  const phone = usePhoneLayout()
  const t = useTranslate()
  const list = useRovingFocus<HTMLDivElement>({ rows: '.tool-line', others: true })
  const cli = live.read.data?.session.agent
  if (selected) return <>
    {phone && visible && context.path.map(ref => <BackStep key={ref.position} back={context.back} />)}
    <Selected key={selected.position} context={context} parent={selected} visible={visible} />
  </>
  return <div ref={phone ? undefined : list} className={phone ? 'flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto p-3' : 'tool-scroll tool-list'}>
    <Earlier live={live} />
    {!rows.length && <StateTile icon={<Bot size={22} />} title={t('machines.agents.empty')} />}
    {rows.map(({ ref, agent }) => phone
      ? <SubAgentRow key={ref.position} agent={agent} onSelect={() => open(ref)} />
      : <AgentLineView key={ref.position} agent={agent} onOpen={() => open(ref)}
          icon={cli ? <RemoteAgentIcon agent={cli} names={context.names} size={16} /> : <Bot size={16} />} />)}
  </div>
}

// One Back per level even when two nested agents have the same title.
function BackStep({ back }: { back: () => void }) {
  useOverlayHistory(true, back, { ofPage: true })
  return null
}

function Earlier({ live }: { live: AgentLive }) {
  const t = useTranslate()
  const { read, history } = live
  const before = read.data?.page?.before
  if (!before) return null
  return <>
    {history.error && <Banner tone="caution">{history.error.message}</Banner>}
    <Button className="self-center" variant="ghost" size="sm" disabled={history.isPending}
      onClick={() => history.mutate(before)}>{t('journal.history.earlier')}</Button>
  </>
}

function Selected({ context, parent, visible }: { context: AgentPanel; parent: MachineParent; visible: boolean }) {
  const t = useTranslate()
  const phone = usePhoneLayout()
  const live = useMachineTimeline(context.location, visible, false, parent)
  const host = useMachineHost(live, () => {}, 0)
  const { read } = live
  const page = !live.denied && read.data?.writable ? read.data.page : undefined
  const stop = useMutation({
    mutationFn: (target: NonNullable<MachinePage['stopAgent']>) => live.control({ kind: 'stopAgent', target }),
    retry: false, gcTime: 0,
  })
  const target = page?.stopAgent
  const sent = target && stop.variables?.taskId === target.taskId && stop.variables.runId === target.runId && stop.variables.turn === target.turn
  const button = !read.error && target && <AgentStopButton phone={phone} busy={stop.isPending || !!sent && stop.isSuccess}
    stop={() => stop.mutate(target)} />
  const word = useRunningToolLabel()
  const agent = useMemo(() => page?.spawn && linkedAgent(page.spawn, page.items, word), [page, word])
  const title = agent ? subAgentLabel(agent) : t('panel.agents.title')
  const subtitle = agent ? subAgentSubtitle(agent, agent.summary) : ''
  const state = agent && <StateWord status={agent.status} />
  const tokens = agent && <AgentTokens count={agent.totalTokens} />
  return <>
    {phone ? <div className="flex min-w-0 items-center gap-2 border-b border-line px-3 py-2">
      <div className="min-w-0 flex-1"><h3 title={title} className="truncate type-14 font-medium">{title}</h3>
        <div title={subtitle} className="truncate type-12 text-ink-faint">{subtitle}</div></div>
      {tokens}{state}{button}
    </div> : <PaneHeader title={title} subtitle={subtitle} subtitleTitle={agent?.summary}
        state={state} onBack={context.back} icon={<Bot size={16} />}
        backLabel={context.nested ? t('common.back') : undefined}>{tokens}{button}</PaneHeader>}
    {sent && stop.error && <Banner tone="caution">{stop.error.message}</Banner>}
    {read.error && <Banner tone="caution">{read.error.message}</Banner>}
    {read.data?.unavailable ? <Banner tone="caution">{t('machines.historyUnavailable')}</Banner>
      : agent ? <ThreadHost.Provider value={host}>
        <OpenLinkedAgent.Provider value={context.push}>
          <AgentTranscript agent={agent} conversationId={context.session + '/agent/' + parent.position} earlier={<Earlier live={live} />} />
        </OpenLinkedAgent.Provider>
      </ThreadHost.Provider> : !read.error && <ToolBones rows={3} label={t('machines.loading')} />}
  </>
}
