import { ThreadScrollContext, useThreadScroll } from '../../lib/use-thread-scroll'
import { PanelEmptyState } from './PanelEmptyState'
import { TooltipButton } from '../ui/Tooltip'
import type { AgentKind } from '@sillage/protocol'
import { ArrowLeft, Bot, ChevronRight, Radio, Square, SquareTerminal, Target, Waves } from 'lucide-react'
import { Fragment, useEffect, useLayoutEffect, useRef, useMemo, useState, type CSSProperties, type ReactNode } from 'react'
import { useAgentCapabilities } from '../../lib/agents'
import { parseAnsi } from '../../lib/ansi'
import { AnsiText } from '../AnsiText'
import {
  hasReadableOutput,
  useBackgroundTaskOutput,
  useStopBackgroundTask,
  type BackgroundWork,
} from '../../lib/background'
import { useTranslate, type MessageKey } from '../../lib/i18n'
import { clearSubAgent, parseAgentsSelection, showSubAgent, showWorkflow, showWorkflowAgent } from '../../lib/panel'
import { subAgentLabel, subAgentSubtitle, type SubAgent } from '../../lib/subagents'
import { buildAgentTree, type AgentNode } from '../../lib/agent-tree'
import { giveFocus } from '../../lib/focus-ring'
import { formatBytes, formatDuration, formatTokens } from '../../lib/format'
import { useNow } from '../../lib/now'
import { useRovingFocus } from '../../lib/roving-focus'
import { currentPhase, findWorkflowAgent, useWorkflowAgentThread, type LocatedWorkflowAgent } from '../../lib/workflows'
import { workflowAgentThread, type TaskState } from '../../lib/chat-fold'
import { buildRows } from '../../lib/tool-rows'
import { useThinkingShown } from '../../lib/thinking-display'
import { ChatThread } from '../chat/ChatThread'
import { TurnActivity } from '../chat/TurnActivity'
import { SubAgentRow } from '../chat/SubAgentRow'
import { ToolStatusIcon } from '../chat/ToolCall'
import { AgentIcon } from '../AgentIcon'
import { PanelPage, usePhonePanel } from '../phone/PanelPage'
import { ClampedBlock, Count, CutText, EmptyState, IconButton, PageStrip, Screen, ScreenHeader, StateTile, StripSpace, cx } from '../ui'
import { usePanelFrame } from './panel-frame'
import { ToolHead, ToolLine } from './ToolLine'
import { WorkflowPhases, workflowAgentDetails } from './WorkflowPhases'

/**
 * Conversation subagents: list and selected thread. Share rendering with the main thread: messages,
 * reasoning, and calls are the same content and should not require synchronized duplicate views.
 */
export function AgentsPane({
  conversationId,
  agent,
  agents,
  background,
  workflows,
  selectedId,
}: {
  conversationId: string
  /** Conversation CLI determining whether background tasks can be stopped. */
  agent: AgentKind
  agents: SubAgent[]
  /** Work continuing outside turns without openable threads because the CLI supplies no content. */
  background: BackgroundWork[]
  /** Workflow tasks of the conversation, finished ones included, by spawning call. */
  workflows: ReadonlyMap<string, TaskState>
  selectedId: string | null
}) {
  const t = useTranslate()
  const phone = usePhonePanel() !== null
  const capabilities = useAgentCapabilities(agent)
  // The line a thread was opened from has the focus again once one is back.
  const left = useRef<string | null>(null)
  useEffect(() => {
    if (selectedId !== null) { left.current = selectedId; return }
    if (left.current === null) return
    const line = document.querySelector<HTMLElement>(`[data-agent-line="${CSS.escape(left.current)}"] button`)
    left.current = null
    if (document.activeElement === null || document.activeElement === document.body) giveFocus(line)
  }, [selectedId])
  const selection = selectedId === null ? null : parseAgentsSelection(selectedId)
  const selected = selection?.kind === 'subagent' ? agents.find((agent) => agent.id === selection.id) ?? null : null

  if (selection?.kind === 'workflow') {
    const task = [...workflows.values()].find((candidate) => candidate.id === selection.taskId) ?? null
    return <WorkflowView task={task} onBack={clearSubAgent} />
  }
  if (selection?.kind === 'workflow-agent') {
    const located = findWorkflowAgent(workflows.values(), selection.agentId)
    return (
      <WorkflowAgentThread
        key={selection.agentId}
        conversationId={conversationId}
        agentId={selection.agentId}
        located={located}
        onBack={located ? () => showWorkflow(located.task.id) : clearSubAgent}
      />
    )
  }

  if (selected) {
    return (
      <SubAgentThread conversationId={conversationId} cli={agent} agent={selected} canStop={capabilities.stopBackgroundTask} onBack={clearSubAgent} />
    )
  }

  if (agents.length === 0 && background.length === 0) {
    return (
      <PanelPage title={t('panel.tab.agents')} earlier>
        {phone ? <PanelEmptyState>
          <EmptyState
            title={t('subagent.pane.empty.title')}
            description={t('subagent.pane.empty.description')}
          />
        </PanelEmptyState> : <StateTile icon={<Bot size={22} />} title={t('subagent.pane.empty.title')} text={t('subagent.pane.empty.description')} />}
      </PanelPage>
    )
  }

  return <PanelPage title={t('panel.tab.agents')} earlier><AgentsList conversationId={conversationId} agent={agent} agents={agents} background={background} /></PanelPage>
}

type BackgroundFamily = 'workflow' | 'shell' | 'subagent' | 'monitor' | 'goal'

/**
 * CLI names for task families. SDK documents readable names (shell, subagent), while version 2.1
 * emits raw discriminants (local_bash, local_agent). Strip local_ before lookup to cover both.
 */
const KIND_ALIASES: Record<string, BackgroundFamily | undefined> = {
  workflow: 'workflow',
  bash: 'shell',
  shell: 'shell',
  agent: 'subagent',
  subagent: 'subagent',
  mcp_task: 'monitor',
  monitor: 'monitor',
  goal: 'goal',
}

const KIND_ICONS: Record<BackgroundFamily, ReactNode> = {
  workflow: <Waves size={13} />,
  shell: <SquareTerminal size={13} />,
  subagent: <Bot size={13} />,
  monitor: <Radio size={13} />,
  goal: <Target size={13} />,
}

const KIND_LABELS: Record<BackgroundFamily, MessageKey> = {
  workflow: 'panel.background.kind.workflow',
  shell: 'panel.background.kind.shell',
  subagent: 'panel.background.kind.subagent',
  monitor: 'panel.background.kind.monitor',
  goal: 'panel.background.kind.goal',
}

/**
 * Background work above rather than mixed with subagents, each with what it launched beneath it.
 * Shell rows open onto the output the CLI kept for them; the others stay inert, since the CLI
 * reports their activity but nothing they wrote.
 */
function AgentsList({
  conversationId,
  agent,
  agents,
  background,
}: {
  conversationId: string
  agent: AgentKind
  agents: SubAgent[]
  background: BackgroundWork[]
}) {
  const t = useTranslate()
  const phone = usePhonePanel() !== null
  const list = useRovingFocus<HTMLDivElement>({ rows: '.tool-line', others: true })
  const capabilities = useAgentCapabilities(agent)
  const tree = useMemo(() => buildAgentTree(agents, background), [agents, background])
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set())
  const { stopping, stop } = useStopBackgroundTask(conversationId)
  const rows: BackgroundRowContext = {
    conversationId,
    canStop: capabilities.stopBackgroundTask,
    canRead: capabilities.readBackgroundOutput,
    open,
    stopping,
    stop: (taskId) => void stop(taskId),
    toggle: (taskId) =>
      setOpen((prev) => {
        const next = new Set(prev)
        if (!next.delete(taskId)) next.add(taskId)
        return next
      }),
  }

  if (!phone) {
    return (
      <div ref={list} className="tool-scroll tool-list">
        {tree.background.length > 0 ? <>
          <ToolHead><h3>{t('panel.background.title')}</h3><Count>{tree.background.length}</Count></ToolHead>
          <DeskNodes nodes={tree.background} depth={0} cli={agent} rows={rows} />
          {tree.agents.length > 0 ? <ToolHead><h3>{t('panel.agents.title')}</h3><Count>{tree.agents.length}</Count></ToolHead> : null}
        </> : null}
        <DeskNodes nodes={tree.agents} depth={0} cli={agent} rows={rows} />
      </div>
    )
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto p-2 phone:gap-2 phone:p-3">
      {tree.background.length > 0 ? (
        <section className="mb-1 flex flex-col gap-1">
          <h2 className="px-1 text-[0.6875rem] font-medium uppercase tracking-wide text-ink-faint">
            {t('panel.background.title')}
          </h2>
          <AgentNodes nodes={tree.background} rows={rows} />
        </section>
      ) : null}
      <AgentNodes nodes={tree.agents} rows={rows} />
    </div>
  )
}

/** Beside a page: the same tree as lines, what one launched 16 px further in than its own. */
function DeskNodes({ nodes, depth, cli, rows }: { nodes: AgentNode[]; depth: number; cli: AgentKind; rows: BackgroundRowContext }) {
  return nodes.map((node) => (
    <Fragment key={node.kind === 'agent' ? node.agent.id : node.work.id}>
      {node.kind === 'agent' ? <AgentLine agent={node.agent} depth={depth} cli={cli} rows={rows} /> : <BackgroundLine task={node.work} depth={depth} rows={rows} />}
      <DeskNodes nodes={node.children} depth={depth + 1} cli={cli} rows={rows} />
    </Fragment>
  ))
}

const depthOf = (depth: number) => (depth > 0 ? { '--depth': depth } as CSSProperties : undefined)

type AgentStatus = SubAgent['status']
const STATES: Record<'running' | 'done' | 'failed' | 'interrupted', { tone: string; label: MessageKey }> = {
  running: { tone: 'text-accent', label: 'panel.workflow.agent.running' },
  done: { tone: 'text-positive', label: 'panel.workflow.agent.done' },
  failed: { tone: 'text-critical', label: 'panel.workflow.agent.error' },
  interrupted: { tone: 'text-ink-faint', label: 'panel.workflow.agent.stopped' },
}

/** What it is doing now, in a word. */
export function StateWord({ status }: { status: AgentStatus }) {
  const t = useTranslate()
  const state = STATES[status === 'failed' || status === 'interrupted' || status === 'running' ? status : 'done']
  return <span className={cx('tool-line-state', state.tone)}><ToolStatusIcon status={status} />{t(state.label)}</span>
}

/** How long it has been at work: a figure that moves is what says it is alive. */
function Elapsed({ agent }: { agent: SubAgent }) {
  const running = agent.status === 'running'
  const now = useNow(1000, running)
  const elapsed = Math.max(now - agent.startedAt, 0)
  return <span className="tabular-nums">{formatDuration(running ? elapsed : agent.durationMs ?? elapsed)}</span>
}

function StopKey({ label, taskId, rows }: { label: string; taskId: string; rows: Pick<BackgroundRowContext, 'stopping' | 'stop'> }) {
  const busy = rows.stopping.has(taskId)
  return <IconButton size="sm" label={label} aria-disabled={busy || undefined} onClick={() => { if (!busy) rows.stop(taskId) }}><Square size={16} /></IconButton>
}

function AgentLine({ agent, depth, cli, rows }: { agent: SubAgent; depth: number; cli: AgentKind; rows: BackgroundRowContext }) {
  // What the turn waits for ends with the turn's own stop.
  const t = useTranslate()
  const stop = rows.canStop && agent.status === 'running' && agent.detached && agent.taskId !== null
    ? <StopKey label={t('subagent.pane.stop')} taskId={agent.taskId} rows={rows} /> : null
  return <AgentLineView agent={agent} depth={depth} icon={<AgentIcon agent={cli} size={16} />}
    onOpen={() => showSubAgent(agent.id)} stop={stop} />
}

export function AgentLineView({ agent, depth = 0, icon, onOpen, stop }: {
  agent: SubAgent; depth?: number; icon: ReactNode; onOpen: () => void; stop?: ReactNode
}) {
  const t = useTranslate()
  const doing = agent.summary ?? agent.activity
  return (
    <ToolLine data-agent-line={agent.id} style={depthOf(depth)} icon={icon} onOpen={onOpen}
      name={<span className="truncate">{subAgentLabel(agent)}</span>}
      detail={<>
        <span>{subAgentSubtitle(agent, null)}</span>
        {doing ? <CutText text={doing} /> : null}
        {agent.toolCount > 0 ? <span className="tabular-nums">{t(agent.toolCount > 1 ? 'subagent.row.toolCount.other' : 'subagent.row.toolCount.one', { count: agent.toolCount })}</span> : null}
        <Elapsed agent={agent} />
      </>}
      ends={<>
        <StateWord status={agent.status} />
        {stop ?? <ChevronRight size={14} aria-hidden="true" />}
      </>} />
  )
}

function BackgroundLine({ task, depth, rows }: { task: BackgroundWork; depth: number; rows: BackgroundRowContext }) {
  const t = useTranslate()
  const { family, kindLabel, about, readable, expanded } = useBackgroundLine(task, rows)
  return (
    <>
      <ToolLine data-background-line={task.id} style={depthOf(depth)} icon={family ? KIND_ICONS[family] : <Waves />} open={readable ? expanded : undefined} onOpen={readable ? () => rows.toggle(task.id) : undefined}
        name={<span className={cx('truncate', family === 'shell' && task.description === task.command && 'font-mono')} title={task.description}>{task.description}</span>}
        detail={<>
          <span>{kindLabel}</span>
          {about ? <CutText text={about} /> : null}
          {task.toolUses > 0 ? <span className="tabular-nums">{t(task.toolUses > 1 ? 'panel.background.tools.many' : 'panel.background.tools.one', { count: task.toolUses })}</span> : null}
        </>}
        ends={<>
          <StateWord status="running" />
          {rows.canStop || task.stoppable ? <StopKey label={t(family === 'goal' ? 'panel.background.pauseGoal' : 'panel.background.stop')} taskId={task.id} rows={rows} /> : null}
        </>} />
      {task.workflow ? <WorkflowPhases progress={task.workflow} depth={depth + 1} onOpenAgent={showWorkflowAgent} /> : null}
      {expanded ? <BackgroundOutput conversationId={rows.conversationId} taskId={task.id} title={task.command ?? task.description} command={task.command} /> : null}
    </>
  )
}

/** What every background row needs from the list: unfolded rows and pending stops are shared. */
interface BackgroundRowContext {
  conversationId: string
  canStop: boolean
  canRead: boolean
  open: ReadonlySet<string>
  stopping: ReadonlySet<string>
  stop: (taskId: string) => void
  toggle: (taskId: string) => void
}

function AgentNodes({ nodes, rows }: { nodes: AgentNode[]; rows: BackgroundRowContext }) {
  return nodes.map((node) => {
    const key = node.kind === 'agent' ? node.agent.id : node.work.id
    return (
      <div key={key} className="flex flex-col gap-1">
        {node.kind === 'agent' ? (
          <SubAgentRow agent={node.agent} onSelect={() => showSubAgent(node.agent.id)} />
        ) : (
          <BackgroundRow task={node.work} rows={rows} />
        )}
        {/* Square left rule: the children's thread hangs from the row above. */}
        {node.children.length > 0 ? (
          <div className="ml-2 flex flex-col gap-1 border-l border-line pl-2">
            <AgentNodes nodes={node.children} rows={rows} />
          </div>
        ) : null}
      </div>
    )
  })
}

/** What a line of background work says, whatever draws it. */
function useBackgroundLine(task: BackgroundWork, rows: BackgroundRowContext) {
  const t = useTranslate()
  // Display unknown types unchanged rather than forcing a family because CLI versions add new kinds.
  const family = KIND_ALIASES[task.kind.replace(/^local_/, '')]
  const familyLabel = family ? t(KIND_LABELS[family]) : task.kind
  // A backgrounded sub-agent says which agent it is, as its thread row does.
  const kindLabel = task.subagentType ? `${familyLabel} · ${task.subagentType}` : familyLabel
  const phase = task.workflow ? currentPhase(task.workflow) : null
  // A workflow's CLI activity names whichever agent reported last, so it hops between them:
  // its script name and phase describe it, and its agents are listed below. CLIs that send no
  // snapshot keep the activity line.
  const about = task.workflow ? [task.workflowName, phase ? t('panel.workflow.phase', phase) : null].filter(Boolean).join(' · ') : task.summary ?? task.activity
  const readable = rows.canRead && hasReadableOutput(task.kind)
  return { family, kindLabel, about, readable, expanded: readable && rows.open.has(task.id) }
}

function BackgroundRow({ task, rows }: { task: BackgroundWork; rows: BackgroundRowContext }) {
  const t = useTranslate()
  const { family, kindLabel, about, readable, expanded } = useBackgroundLine(task, rows)
  const subtitle = [kindLabel, about].filter(Boolean).join(' · ')
  const heading = (
    <>
      <span className="shrink-0 text-accent">
        {family ? KIND_ICONS[family] : <Waves size={13} />}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-xs text-ink phone:type-15">{task.description}</span>
        <span className="block truncate text-[0.6875rem] text-ink-faint phone:type-12">{subtitle}</span>
      </span>
    </>
  )
  return (
    <div className="flex flex-col gap-1.5 rounded-md border border-line bg-surface-high px-2 py-1.5 phone:rounded-[14px] phone:px-3.5 phone:py-2.5">
      <div className="flex items-center gap-2">
        {readable ? (
          <button
            type="button"
            onClick={() => rows.toggle(task.id)}
            aria-expanded={expanded}
            className="flex min-w-0 flex-1 items-center gap-2 rounded text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
          >
            <ChevronRight
              size={12}
              className={cx('shrink-0 text-ink-faint transition-transform', expanded && 'rotate-90')}
            />
            {heading}
          </button>
        ) : (
          heading
        )}

        {task.toolUses > 0 ? (
          <span className="shrink-0 text-[0.6875rem] tabular-nums text-ink-faint">
            {t(task.toolUses > 1 ? 'panel.background.tools.many' : 'panel.background.tools.one', {
              count: task.toolUses,
            })}
          </span>
        ) : null}

        {rows.canStop || task.stoppable ? (
          <TooltipButton
            type="button"
            onClick={() => rows.stop(task.id)}
            disabled={rows.stopping.has(task.id)}
            title={t(family === 'goal' ? 'panel.background.pauseGoal' : 'panel.background.stop')}
            aria-label={t(family === 'goal' ? 'panel.background.pauseGoal' : 'panel.background.stop')}
            className="hit shrink-0 rounded p-1 text-ink-faint transition-colors hover:bg-surface hover:text-critical disabled:cursor-default disabled:opacity-40"
          >
            <Square size={11} fill="currentColor" />
          </TooltipButton>
        ) : null}
      </div>
      {task.workflow ? (
        <div className="border-t border-line pt-1.5">
          <WorkflowPhases progress={task.workflow} onOpenAgent={showWorkflowAgent} />
        </div>
      ) : null}
      {expanded ? <BackgroundOutput conversationId={rows.conversationId} taskId={task.id} title={task.command ?? task.description} command={task.command} /> : null}
    </div>
  )
}

/**
 * Tail of a background shell, refreshed while open, drawn as the terminal it runs in: the command
 * as the prompt line, the program's colors, a blinking cursor while it runs (a listed task is a
 * running one). Follows the end like a terminal unless the reader scrolled up, so new lines never
 * yank them away from what they are reading.
 */
function BackgroundOutput({
  conversationId,
  taskId,
  title,
  command,
}: {
  conversationId: string
  taskId: string
  title: string
  command: string | null
}) {
  const t = useTranslate()
  const phone = usePhonePanel() !== null
  const { data, isError, isPending } = useBackgroundTaskOutput(conversationId, taskId, true)
  const lines = useMemo(() => {
    if (!data) return []
    const parsed = parseAnsi(data.output)
    // Trailing newlines would push the cursor onto empty lines below the last output.
    while (parsed.length > 0 && parsed[parsed.length - 1]!.length === 0) parsed.pop()
    return parsed
  }, [data])

  let status: string | null = null
  if (isError) status = t('panel.background.output.unavailable')
  else if (isPending) status = t('panel.background.output.loading')
  else if (lines.length === 0) status = t('panel.background.output.empty')

  return (
    <div className={cx('sg-ansi overflow-hidden bg-sunken font-mono', phone ? 'rounded-md border border-line text-[0.6875rem] leading-relaxed' : 'tool-output')}>
      {command ? (
        <div className={cx('flex gap-1.5 text-ink-soft', phone ? 'border-b border-line px-2 py-1' : 'tool-output-command')} title={command}>
          <span aria-hidden className="shrink-0 select-none text-accent">$</span>
          <span className="truncate">{command}</span>
        </div>
      ) : null}
      {/* A fresh row starts at the end, whatever the previous one left behind. */}
      <ClampedBlock key={taskId} tail max="20rem" title={title} className={phone ? 'px-2 py-1.5' : 'tool-output-text'}>
        {data?.truncated ? (
          // The tail is what the CLI keeps: the cut is above, so say so where it happens.
          <p className="mb-1 select-none text-ink-faint">
            {'… '}
            {t('panel.background.output.truncated', {
              shown: formatBytes(new TextEncoder().encode(data.output).length),
              total: formatBytes(data.totalBytes),
            })}
          </p>
        ) : null}
        <pre className="whitespace-pre-wrap break-words font-[inherit] text-ink">
          {status ? <span className="text-ink-faint">{status}</span> : <AnsiText lines={lines} />}
          {isError ? null : (
            <span
              aria-hidden
              className={cx(
                'sg-terminal-cursor inline-block h-[1.15em] w-[0.6em] translate-y-[0.2em] bg-ink-soft',
                status ? 'ml-1.5' : 'ml-px',
              )}
            />
          )}
        </pre>
      </ClampedBlock>
    </div>
  )
}

function SubAgentThread({
  conversationId,
  cli,
  agent,
  canStop,
  onBack,
}: {
  conversationId: string
  cli: AgentKind
  agent: SubAgent
  /** The conversation's CLI can stop one background task without ending the turn. */
  canStop: boolean
  onBack: () => void
}) {
  const phone = usePhonePanel() !== null
  const { stopping, stop } = useStopBackgroundTask(conversationId)
  const running = agent.status === 'running'
  // Only work detached from its call can be stopped alone: a subagent the turn is waiting on ends
  // with the turn's own stop.
  const stoppable = canStop && running && agent.detached && agent.taskId !== null

  return (
    <ThreadPage onBack={onBack}>
      <PaneHeader
        onBack={onBack}
        icon={phone ? <Bot size={14} className={cx('shrink-0', running ? 'text-accent' : 'text-ink-faint')} /> : <AgentIcon agent={cli} size={16} />}
        state={<StateWord status={agent.status} />}
        title={subAgentLabel(agent)}
        // The model's own status says what it is after; the mechanical activity sits at the bottom of the thread.
        subtitle={subAgentSubtitle(agent, agent.summary)}
        subtitleTitle={agent.summary}
      >
        <AgentTokens count={agent.totalTokens} />
        {stoppable && agent.taskId && <AgentStopButton phone={phone} busy={stopping.has(agent.taskId)}
          stop={() => void stop(agent.taskId!)} />}
      </PaneHeader>

      <AgentTranscript agent={agent} conversationId={conversationId} />
    </ThreadPage>
  )
}

// Turn usage includes only the main agent.
export function AgentTokens({ count }: { count: number }) {
  const t = useTranslate()
  return count > 0 ? <span className="shrink-0 text-11 tabular-nums text-ink-faint phone:type-12">
    {t('subagent.tokens', { count: formatTokens(count) })}
  </span> : null
}

export function AgentStopButton({ phone, busy, stop }: { phone: boolean; busy: boolean; stop: () => void }) {
  const label = useTranslate()('subagent.pane.stop')
  if (!phone) return <IconButton size="sm" label={label} aria-disabled={busy || undefined}
    onClick={() => { if (!busy) stop() }}><Square size={16} /></IconButton>
  return <TooltipButton type="button" onClick={stop} disabled={busy} title={label} aria-label={label}
    className="flex size-11 shrink-0 items-center justify-center rounded-md text-ink-faint transition-colors hover:bg-surface hover:text-critical disabled:cursor-default disabled:opacity-40">
    <Square size={16} fill="currentColor" />
  </TooltipButton>
}

export function AgentTranscript({ agent, conversationId, earlier }: {
  agent: SubAgent; conversationId: string; earlier?: ReactNode
}) {
  const running = agent.status === 'running'
  const t = useTranslate()
  const thinkingShown = useThinkingShown()
  const rows = useMemo(() => buildRows(agent.items, agent.id, running, thinkingShown), [agent.items, agent.id, running, thinkingShown])
  return (
    <FollowedThread>
      {earlier}
      {rows.length === 0 ? (
        <p className="text-xs text-ink-faint">
          {/* CLI streams subagent work; there is nothing to show before its first output. */}
          {running ? t('subagent.pane.starting') : t('subagent.pane.silent')}
        </p>
      ) : (
        <ChatThread rows={rows} conversationId={conversationId} turnRunning={running} />
      )}
      {running && rows.length > 0 ? <TurnActivity label={agent.activity ?? t('message.thinking.label')} /> : null}
    </FollowedThread>
  )
}

/**
 * One workflow, finished ones included: they leave the background list, and this is where their
 * agents stay reachable.
 */
function WorkflowView({ task, onBack }: { task: TaskState | null; onBack: () => void }) {
  const t = useTranslate()
  const phone = usePhonePanel() !== null
  if (!task?.workflow) {
    return (
      <ThreadPage onBack={onBack}>
        <PaneHeader onBack={onBack} icon={<Waves size={14} className="shrink-0 text-ink-faint" />} title={t('panel.workflow.gone')} subtitle="" />
      </ThreadPage>
    )
  }
  const state = task.done ? t(`toolcall.workflow.ended.${task.outcome ?? 'completed'}`) : t('panel.workflow.agent.running')
  return (
    <ThreadPage onBack={onBack}>
      <PaneHeader
        onBack={onBack}
        icon={<Waves size={14} className={cx('shrink-0', task.done ? 'text-ink-faint' : 'text-accent')} />}
        title={task.description}
        subtitle={[task.workflowName, phone ? state : null].filter(Boolean).join(' · ')}
        state={<span className={cx('tool-line-state', task.done ? 'text-ink-faint' : 'text-accent')}>{state}</span>}
      />
      <div className={phone ? 'min-h-0 flex-1 overflow-y-auto p-2' : 'tool-scroll'}>
        <WorkflowPhases progress={task.workflow} ended={task.done} onOpenAgent={showWorkflowAgent} />
      </div>
    </ThreadPage>
  )
}

/** How many items a workflow agent's thread loads at first, and adds per "earlier" click. */
const WORKFLOW_THREAD_PAGE = 300

/**
 * A workflow agent's thread, read from the transcript the CLI writes for it: the stream carries
 * none of it. Polled while the agent runs, so it trails the agent by a few seconds.
 */
function WorkflowAgentThread({
  conversationId,
  agentId,
  located,
  onBack,
}: {
  conversationId: string
  agentId: string
  located: LocatedWorkflowAgent | null
  onBack: () => void
}) {
  const t = useTranslate()
  // Back leads to the agent's workflow when it is known, to the list otherwise.
  const backLabel = located ? t('panel.workflow.back') : undefined
  const [limit, setLimit] = useState(WORKFLOW_THREAD_PAGE)
  const agent = located?.agent ?? null
  // A workflow whose process is gone keeps its last snapshot: only a live one is still writing.
  const running = !!agent && (agent.state === 'running' || agent.state === 'queued') && !located?.task.done
  const { data, isError, isPending } = useWorkflowAgentThread(conversationId, agentId, running, limit)
  const thread = workflowAgentThread(agentId)
  const items = data?.items ?? null
  const thinkingShown = useThinkingShown()
  const rows = useMemo(() => {
    if (!items) return []
    // A call still open once the agent stopped will never return: say so, as the main thread does.
    const settled = running ? items : items.map((item) => item.kind === 'tool' && item.status === 'running' ? { ...item, status: 'interrupted' as const } : item)
    return buildRows(settled, thread, running, thinkingShown)
  }, [items, thread, running, thinkingShown])
  const details = agent ? workflowAgentDetails(agent, t, !!located?.task.done).details : ''

  let body: ReactNode
  if (isError) body = <p className="text-xs text-ink-faint">{t('panel.workflow.thread.unavailable')}</p>
  else if (isPending) body = <p className="text-xs text-ink-faint">{t('panel.workflow.thread.loading')}</p>
  else if (rows.length === 0) body = <p className="text-xs text-ink-faint">{t(running ? 'subagent.pane.starting' : 'panel.workflow.thread.empty')}</p>
  else body = null

  return (
    <ThreadPage onBack={onBack}>
      <PaneHeader
        onBack={onBack}
        backLabel={backLabel}
        icon={<Bot size={14} className={cx('shrink-0', running ? 'text-accent' : 'text-ink-faint')} />}
        title={agent?.label ?? agentId}
        subtitle={details}
      />
      <FollowedThread>
        {data && data.earlier > 0 ? (
          <button type="button" onClick={() => setLimit(limit + WORKFLOW_THREAD_PAGE)} className="self-center text-[0.6875rem] text-ink-faint hover:text-accent">
            {t('panel.workflow.thread.earlier', { count: data.earlier })}
          </button>
        ) : null}
        {body ?? <ChatThread rows={rows} conversationId={conversationId} turnRunning={running} />}
        {agent?.state === 'error' && agent.error ? <p className="text-xs sg-notice sg-notice-critical sg-notice-message">{agent.error}</p> : null}
        {running && rows.length > 0 ? (
          <TurnActivity label={agent?.lastTool ? t('activity.toolRunning', { name: agent.lastTool }) : t('message.thinking.label')} />
        ) : null}
      </FollowedThread>
    </ThreadPage>
  )
}

/** One thread, over the list it was opened from: a screen of its own on a phone. */
function ThreadPage({ onBack, children }: { onBack: () => void; children: ReactNode }) {
  const t = useTranslate()
  const phone = usePhonePanel() !== null
  const frame = usePanelFrame()
  if (phone) return <Screen>{children}</Screen>
  return (
    <PanelPage title={t('panel.tab.agents')}>
      <div className="flex min-h-0 min-w-0 flex-1 flex-col" onKeyDown={(event) => {
        // One thing at a time: out of full screen first, then back to the list, then the panel.
        if (event.key !== 'Escape' || event.defaultPrevented || frame?.fullscreen) return
        event.preventDefault()
        event.stopPropagation()
        onBack()
      }}>{children}</div>
    </PanelPage>
  )
}

/** Back button, icon and two lines: the head every thread of the pane shares. */
export function PaneHeader({
  onBack,
  backLabel,
  icon,
  title,
  subtitle,
  subtitleTitle,
  state,
  children,
}: {
  onBack: () => void
  /** Where going back leads, when not to the list. */
  backLabel?: string
  icon: ReactNode
  title: string
  subtitle: string
  /** Full text on hover when the subtitle is cut. */
  subtitleTitle?: string | null
  /** In a word, beside a page: a phone reads it in the subtitle. */
  state?: ReactNode
  children?: ReactNode
}) {
  const t = useTranslate()
  const back = useRef<HTMLButtonElement>(null)
  // The line that opened it is gone: the way back to it has the focus.
  useEffect(() => { if (back.current && (document.activeElement === null || document.activeElement === document.body)) giveFocus(back.current) }, [])
  // On a phone the way back also knows where the thread was opened from.
  const panel = usePhonePanel()
  if (panel) {
    return <ScreenHeader flow lined title={title} detail={subtitle ? <span className="truncate" title={subtitleTitle ?? undefined}>{subtitle}</span> : null}
      mark={<span className="[&>svg]:size-5">{icon}</span>} back={panel.back} actions={children} />
  }
  return (
    <PageStrip label={title} className="agent-strip">
      <IconButton ref={back} size="sm" label={backLabel ?? t('subagent.pane.back')} onClick={onBack}><ArrowLeft size={16} /></IconButton>
      <span aria-hidden="true" className="agent-strip-icon">{icon}</span>
      <h3 className="agent-strip-name">{title}</h3>
      {subtitle ? <span className="agent-strip-about" title={subtitleTitle ?? subtitle}>{subtitle}</span> : null}
      <StripSpace />
      {state}
      {children}
    </PageStrip>
  )
}

/**
 * Scrolling thread that follows its end until the reader scrolls up, like the conversation.
 * Exported for test:thread-scroll-ui, which runs it through the conversation's races.
 */
export function FollowedThread({ children }: { children: ReactNode }) {
  const scroller = useRef<HTMLDivElement>(null)
  const thread = useThreadScroll(48)
  useLayoutEffect(() => {
    if (scroller.current) thread.open(scroller.current, null)
    return () => thread.close()
  }, [thread])
  return (
    <div ref={scroller} data-thread-scroller className="min-h-0 min-w-0 flex-1 overflow-y-auto overscroll-contain p-3 roomy:px-4 roomy:py-5">
      <div className="flex flex-col gap-3">
        <ThreadScrollContext.Provider value={thread}>{children}</ThreadScrollContext.Provider>
      </div>
    </div>
  )
}
