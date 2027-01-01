import { benchmarkPath, conversationPath, evaluateSessionQuery, offeredApprovals, worktreeDisplayState, type BenchmarkDto, type ConversationDto, type DecisionDto, type ProjectDto, type SessionFacts } from '@sillage/protocol'
import { Activity, CheckCheck, ChevronRight, CircleHelp, Ellipsis, FlaskConical, History, LayoutGrid, RotateCcw } from 'lucide-react'
import { useMemo, useState, type ReactNode, type RefObject } from 'react'
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router-dom'
import { ACTIVITY_SECTIONS, activitySectionOf, type ActivitySession, type ActivitySection } from '../../lib/activity'
import { PhoneActivityLinks } from '../machines/ActivityLinks'
import { activityForm } from '../../lib/activity-form'
import { benchmarkProgress, type WaitingRun } from '../../lib/benchmarks'
import { liveSeq, useRefreshLists } from '../../lib/conversation-status'
import { useToggleFavorite } from '../../lib/conversations'
import { isAwaitingUser, type ChatItem, type PermissionItem, type QuestionItem } from '../../lib/chat-fold'
import { relativeDate } from '../../lib/dates'
import { openDecision, useAnswerDecision } from '../../lib/decisions'
import { useTranslate, type MessageKey } from '../../lib/i18n'
import { useNow } from '../../lib/now'
import { ownChoices } from '../../lib/permission-choices'
import { permissionQuestion } from '../../lib/permission-question'
import { queryKeys } from '../../lib/query-keys'
import { useMarkRead } from '../../lib/reads'
import { openRestartResumes, useAnswerRestartResumes } from '../../lib/restart-resume'
import { useSessionDoing } from '../../lib/session-doing'
import { useWallSources } from '../../lib/session-wall'
import { shadowedBySection, useSessionViews, viewName } from '../../lib/session-views'
import { useAnswered } from '../../lib/use-answered'
import { useConversationWorktree } from '../../lib/worktrees'
import { useChatStream } from '../../lib/use-chat-stream'
import { AgentIcon } from '../AgentIcon'
import { HighlightedCode } from '../chat/HighlightedCode'
import { summarizeInput } from '../chat/PermissionPrompt'
import { RequestActions, useRequestAnswer } from '../chat/RequestCard'
import { decisionContext, decisionOption, decisionQuestion } from '../decisions/decision-text'
import { ThreadHost, useThreadActions } from '../../lib/thread-host'
import { useMachineGlance, useMachineMark } from '../../lib/machine-follow'
import type { RemoteSession } from '../../lib/machine-activity'
import { RemoteAgentIcon } from '../machines/RemoteAgent'
import { RemotePlace, RemoteRow } from '../machines/RemoteColumn'
import { useMachineHost } from '../../lib/machine-thread-host'
import { useNavModel } from '../nav/nav-model'
import { useSessionState } from '../nav/session-state'
import { Button, ClampedBlock, ContextMenuItem, EmptyState, Menu, MenuItem, ScreenButton, TabStrip, type TabItem } from '../ui'
import { WorktreeStateIcon } from '../WorktreeTag'
import { PhoneScreen } from './PhoneScreen'
import { PhoneSessionRow } from './PhoneSessionRow'

/** What the list shows of the finished sessions under what is still going on: the latest, the rest a tap away. */
const RECENT = 5

type Tab = 'live' | ActivitySection | `view:${string}`

const TAB_LABELS: Record<'live' | ActivitySection, MessageKey> = {
  live: 'activityList.tab.live',
  awaiting: 'activityList.tab.awaiting',
  running: 'activityList.running',
  unread: 'activityList.tab.finished',
  favorites: 'shell.favorites.heading',
}

/**
 * Activity on a phone: what waits for the person first, with the request itself and its answers where
 * a button is enough, then what works and what has just finished. The same sessions, questions and
 * sections as the column and the wall of the larger screens (`useNavModel`, `useWallSources`); the
 * wall stays one tap away.
 */
export function ActivityScreen() {
  const t = useTranslate()
  const navigate = useNavigate()
  const [params, setParams] = useSearchParams()
  const model = useNavModel()
  const { activity, cutSessions, waitingRuns, runningBenchmarks } = model
  const now = useNow()
  const { views } = useSessionViews()
  const toggleFavorite = useToggleFavorite()
  const markRead = useMarkRead()
  const mark = useMachineMark()
  const { refreshing, refresh } = useRefreshLists()
  // Only the server knows that nothing goes on: a list kept on the device has no session at work.
  const known = useAnswered(queryKeys.conversations.visible()) && !model.remote.loadingActivity

  const decided = useMemo(() => new Set(activity.decisions.map((decision) => decision.conversationId)), [activity.decisions])
  const shownViews = views.filter((view) => !shadowedBySection(view))
  const { facts, conversations, projects } = useWallSources(now, model.linked, shownViews.map((entry) => entry.query))
  const view = shownViews.find((entry) => entry.id === params.get('view')) ?? null
  const section = activitySectionOf(params)
  // What runs is the heart of the first list: an address that asks for it alone gets that one.
  const tab: Tab = view ? `view:${view.id}` : section && section !== 'running' ? section : 'live'

  const awaiting = activity.awaiting.map((entry) => entry.conversation)
  const running = activity.running.map((entry) => entry.conversation)
  // Something came out of a session still at work: it has not finished, and stands above already.
  const finished = activity.unread.filter((entry) => !entry.running && !entry.awaiting).map((entry) => entry.conversation)
  const waitingCount = model.total.awaiting
  const viewSessions = (query: string) => evaluateSessionQuery(query, facts.map((fact): SessionFacts => decided.has(fact.id) ? { ...fact, state: 'attention' } : fact), now).ids
    .flatMap((id) => conversations.get(id) ?? [])

  // A session standing over the wall is a page of its own here, with the chevron back to this list.
  const opened = params.get('tile')
  const target = opened ? conversations.get(opened) : undefined
  if (target) return <Navigate to={'remote' in target ? target.path : conversationPath(target)} replace />

  const read = (row: ActivitySession) => {
    if ('remote' in row) {
      if (row.marks?.unreadAt) mark.mutate({ location: row.remote, change: { read: row.marks.unreadAt } })
    } else markRead.mutate({ id: row.id, seq: Math.max(row.lastNotableSeq, liveSeq(row.id)) })
  }
  const projectOf = (conversation: ConversationDto) => conversation.projectId === null ? null : projects.get(conversation.projectId) ?? null
  const rows = (entries: ActivitySession[], options: { marked?: boolean; read?: boolean } = {}) => entries.map((conversation) => 'remote' in conversation ? (
    <RemoteRow key={conversation.id} phone session={conversation} row={conversation} names={conversation.names}
      root={conversation.remote.root} marked={options.marked} />
  ) : (
    <PhoneSessionRow key={conversation.id} conversation={conversation} project={projectOf(conversation)} toggleFavorite={toggleFavorite} marked={options.marked}
      menu={options.read ? <ContextMenuItem icon={<CheckCheck size={14} />} onSelect={() => read(conversation)}>{t('activityList.markRead')}</ContextMenuItem> : undefined} />
  ))

  const open = (next: Tab) => setParams(next.startsWith('view:') ? { view: next.slice(5) } : next === 'live' ? {} : { show: next }, { replace: true })
  const tabs: TabItem<Tab>[] = [
    { value: 'live', label: t(TAB_LABELS.live), count: waitingCount + model.total.running },
    ...ACTIVITY_SECTIONS.filter((key) => key !== 'running' && (key !== 'favorites' || activity.favorites.length > 0 || section === 'favorites')).map((key): TabItem<Tab> => ({
      value: key, label: t(TAB_LABELS[key]), count: key === 'awaiting' ? waitingCount : key === 'unread' ? finished.length : activity.favorites.length,
    })),
    ...shownViews.map((entry): TabItem<Tab> => ({ value: `view:${entry.id}`, label: viewName(entry, t), count: viewSessions(entry.query).length })),
  ]

  const waiting = waitingCount > 0 ? (
    <Group title={t('activityList.awaiting')} tone="caution" name="awaiting">
      {cutSessions > 0 ? <CutSessions count={cutSessions} /> : null}
      {activity.decisions.map((decision) => <WaitingDecision key={decision.id} decision={decision} />)}
      {waitingRuns.map((run) => <WaitingBenchmarkRun key={run.run.id} {...run} />)}
      {awaiting.map((conversation) => 'remote' in conversation ? <LinkedWait key={conversation.id} session={conversation} />
        : <WaitingSession key={conversation.id} conversation={conversation} project={projectOf(conversation)} />)}
    </Group>
  ) : null
  const nothing = known && waitingCount === 0 && model.total.running === 0 && finished.length === 0

  const body = (): ReactNode => {
    if (view) {
      const sessions = viewSessions(view.query)
      return sessions.length > 0 ? <ul data-activity-section="view">{rows(sessions)}</ul>
        : known ? <EmptyState alone icon={<LayoutGrid />} title={t('wall.empty.none')} description={t('wall.empty.query', { query: view.query })} /> : null
    }
    switch (tab) {
      case 'awaiting':
        return waiting ?? (known ? <EmptyState alone icon={<CheckCheck />} title={t('activityList.empty.awaiting')} description={t('activityList.empty.awaitingHint')} /> : null)
      case 'unread':
        return finished.length > 0 ? <ul data-activity-section="unread">{rows(finished, { marked: false, read: true })}</ul>
          : known ? <EmptyState alone icon={<CheckCheck />} title={t('activityList.empty.finished')} description={t('activityList.empty.finishedHint')} /> : null
      case 'favorites':
        return activity.favorites.length > 0 ? <ul data-activity-section="favorites">{rows(activity.favorites)}</ul>
          : known ? <EmptyState alone icon={<Activity />} title={t('shell.favorites.empty')} /> : null
      default:
        if (nothing) return <EmptyState alone icon={<Activity />} title={t('wall.empty.live')} description={t('shell.activity.quiet')} />
        return <>
          {waiting}
          {model.total.running > 0 ? (
            <Group title={t('activityList.running')} name="running">
              <ul>{runningBenchmarks.map((benchmark) => <RunningBenchmark key={benchmark.id} benchmark={benchmark} />)}{rows(running)}</ul>
            </Group>
          ) : null}
          {finished.length > 0 ? (
            <Group title={t('activityList.finished')} name="unread"
              action={finished.length > RECENT ? <button type="button" className="hit font-normal text-accent" onClick={() => open('unread')}>{t('activityList.all', { count: finished.length })}</button> : null}>
              <ul>{rows(finished.slice(0, RECENT), { marked: false, read: true })}</ul>
            </Group>
          ) : null}
        </>
    }
  }

  return (
    <PhoneScreen title={t('shell.overview.heading')} memory={`activity:${tab}`} onRefresh={refresh} refreshing={refreshing} data-activity-screen=""
      row={<TabStrip look="chips" label={t('shell.overview.heading')} items={tabs} value={tab} onChange={open} />}
      actions={<>
        <PhoneActivityLinks />
        <ScreenButton label={t('activityList.wall')} onClick={() => activityForm.apply('wall')} data-activity-wall><LayoutGrid /></ScreenButton>
        <Menu trigger={<ScreenButton label={t('toolbar.more')}><Ellipsis /></ScreenButton>}>
          {/* Answered and expired decisions: the questions' own history, the way Notifications keeps messages. */}
          <MenuItem icon={<History size={16} />} onSelect={() => navigate('/decisions')}>{t('decision.sidebar.history')}</MenuItem>
          <MenuItem icon={<CheckCheck size={16} />} disabled={finished.length === 0}
            onSelect={() => finished.forEach(read)}>{t('notifications.page.markAllRead')}</MenuItem>
        </Menu>
      </>}>
      {body()}
    </PhoneScreen>
  )
}

function Group({ title, name, tone, action, children }: { title: string; name: ActivitySection; tone?: 'caution'; action?: ReactNode; children: ReactNode }) {
  return (
    <section aria-label={title} data-activity-section={name}>
      <h2 className="list-heading" data-tone={tone}>
        <span className="min-w-0 flex-1 truncate">{title}</span>
        {action}
      </h2>
      {children}
    </section>
  )
}

/** Something to answer: its bar in amber, square on that side as everywhere, and the whole card leads to it. */
function WaitingCard({ element, icon, title, detail, to, onOpen, children, ...data }: {
  element?: RefObject<HTMLDivElement | null>
  icon: ReactNode
  title: ReactNode
  detail: ReactNode
  to?: string
  onOpen?: () => void
  children?: ReactNode
} & Record<`data-${string}`, string | undefined>) {
  const head = <>
    {icon}
    <span className="list-line-text">
      <span className="list-line-title">{title}</span>
      <span className="list-line-detail">{detail}</span>
    </span>
    <ChevronRight aria-hidden size={18} strokeWidth={1.9} className="shrink-0 text-ink-faint" />
  </>
  return (
    <div ref={element} className="waiting-card" {...data}>
      {to ? <Link to={to} className="waiting-card-head">{head}</Link> : <button type="button" onClick={onOpen} className="waiting-card-head">{head}</button>}
      {children}
    </div>
  )
}

function LinkedWait({ session }: { session: RemoteSession }) {
  const t = useTranslate()
  const { element, live } = useMachineGlance(session, !!session.marks, '.waiting-card-head')
  const data = !live.read.error && !live.read.isPaused ? live.read.data : undefined
  const page = data?.writable ? data.page : undefined
  const request = data?.session.status === 'awaiting_input' && page?.items.find(isAwaitingUser)
  const host = useMachineHost(live, () => {}, page?.turn ?? 0)
  return <WaitingCard element={element} to={session.path} title={session.title} data-activity-request={request ? request.kind : 'remote'}
    icon={<RemoteAgentIcon agent={session.agent} names={session.names} size={24} />}
    detail={<><RemotePlace session={session} /><span className="shrink-0">· {relativeDate(session.statusChangedAt ?? session.updatedAt)}</span></>}>
    {request ? <ThreadHost.Provider value={host}>
      <Request conversation={{ id: session.id, isOwner: true }} request={request} />
    </ThreadHost.Provider> : <p className="waiting-card-text">{!session.marks ? t('machines.answerThere')
      : page?.hostOnly ? t('machines.hostRequest', { name: session.device }) : live.read.error?.message ?? t('signal.awaiting.go')}</p>}
  </WaitingCard>
}

function WaitingSession({ conversation, project }: { conversation: ConversationDto; project: ProjectDto | null }) {
  const tree = useConversationWorktree(conversation)
  const t = useTranslate()
  const { state, loading } = useChatStream(conversation.id, conversation.status, conversation.lastNotableSeq)
  const { metrics } = useSessionState(conversation)
  const doing = useSessionDoing(conversation)
  // The one asked first: a session may wait for several answers, and takes them in turn.
  const request = state.items.find(isAwaitingUser)
  const shown = tree ? worktreeDisplayState(tree) : null
  return (
    <WaitingCard to={conversationPath(conversation)} title={conversation.title} data-activity-request={request?.kind ?? ''}
      icon={<AgentIcon agent={conversation.agent} size={24} />}
      detail={<>
        {shown ? <span role="img" aria-label={t(`worktrees.state.${shown}`)} className="flex"><WorktreeStateIcon state={shown} size={13} /></span> : null}
        <span className="truncate">{project?.name ?? t('discussions.title')}</span>
        <span className="shrink-0">· {relativeDate(metrics.statusChangedAt ?? conversation.updatedAt)}</span>
      </>}>
      {request ? <Request conversation={conversation} request={request} /> : loading ? <span className="waiting-card-text h-10 animate-pulse rounded-[10px] bg-sunken" /> : <p className="waiting-card-text">{doing?.text ?? t('signal.awaiting')}</p>}
    </WaitingCard>
  )
}

/** What it asks, and its answers when pressing one is all it takes. The rest is answered in the session. */
function Request({ conversation, request }: { conversation: Pick<ConversationDto, 'id' | 'isOwner'>; request: ChatItem }) {
  if (request.kind === 'permission') return <PermissionRequest key={request.id} conversation={conversation} permission={request} />
  if (request.kind === 'question') return <QuestionRequest key={request.id} conversation={conversation} item={request} />
  return <OtherRequest request={request} />
}

function OtherRequest({ request }: { request: ChatItem }) {
  const t = useTranslate()
  const text = request.kind === 'plan' ? planTitle(request.plan) : request.kind === 'elicitation' ? request.message : t('signal.awaiting')
  return <p className="waiting-card-text line-clamp-3">{text}</p>
}

/** The first line a plan says something on. */
function planTitle(plan: string): string {
  return plan.split('\n').map((line) => line.replace(/^#+\s*/, '').trim()).find(Boolean) ?? ''
}

function PermissionRequest({ conversation, permission }: { conversation: Pick<ConversationDto, 'id' | 'isOwner'>; permission: PermissionItem & { position?: number } }) {
  const t = useTranslate()
  const { answer, button, error } = useRequestAnswer<string>()
  const { decidePermission } = useThreadActions(permission.position)
  const question = permissionQuestion(permission)
  const summary = summarizeInput(permission.input)
  // Of an added agent's own choices, those for this call alone, in its words. A lasting one is read, and given, in the session.
  const own = permission.exact ? ownChoices(permission.suggestions, t).filter((choice) => choice.scope === 'once') : null
  const offered = offeredApprovals(permission.suggestions)
  const scope = offered.once ? 'once' : 'session'
  return <>
    {/* A command says what it is; anything else needs the question it answers. */}
    {summary?.language === 'bash' ? null : <p className="waiting-card-text">{t(question.key, question.vars)}</p>}
    {question.said.map((line) => <p key={line} className="waiting-card-text line-clamp-3">{line}</p>)}
    {summary ? (
      <ClampedBlock max="7rem" decisive title={t(question.key, question.vars)} className="waiting-card-code">
        <HighlightedCode code={summary.content} language={summary.language} wrap className="overflow-visible!" />
      </ClampedBlock>
    ) : permission.input === null ? <p className="waiting-card-text">{t('permission.unsaid')}</p> : null}
    {conversation.isOwner && own?.some((choice) => choice.behavior === 'allow') ? (
      <RequestActions long={own[0]!.label !== t('permission.allow')}>
        {own.map(({ id, label, behavior }, index) => (
          <Button key={id} size="wrap" variant={behavior === 'deny' ? 'danger' : index === 0 ? 'primary' : 'secondary'} {...button(id)}
            onClick={() => void answer(id, () => decidePermission(conversation.id, permission.id, behavior === 'allow' ? 'allowed' : 'denied', 'once', id || undefined))}>
            <span className="min-w-0 wrap-anywhere whitespace-normal">{label}</span>
          </Button>
        ))}
      </RequestActions>
    ) : null}
    {conversation.isOwner && !own ? (
      <RequestActions long={scope === 'session'}>
        <Button size="sm" {...button('allow')} onClick={() => void answer('allow', () => decidePermission(conversation.id, permission.id, 'allowed', scope))}>
          {t(scope === 'once' ? 'permission.allow' : 'permission.allowSession')}
        </Button>
        <Button size="sm" variant="danger" {...button('deny')} onClick={() => void answer('deny', () => decidePermission(conversation.id, permission.id, 'denied', 'once'))}>{t('permission.deny')}</Button>
      </RequestActions>
    ) : null}
    {error ? <p role="alert" className="waiting-card-text text-critical">{error}</p> : null}
  </>
}

/** Choices that fit on buttons: one question, one answer, nothing to compare first. */
const MAX_CHOICES = 4

function QuestionRequest({ conversation, item }: { conversation: Pick<ConversationDto, 'id' | 'isOwner'>; item: QuestionItem & { position?: number } }) {
  const t = useTranslate()
  const { answer, button, busy, error } = useRequestAnswer<string>()
  const { answerQuestion } = useThreadActions(item.position)
  const [question] = item.questions
  if (!question) return null
  const simple = item.questions.length === 1 && !question.multiSelect && question.options.length > 0 && question.options.length <= MAX_CHOICES && question.options.every((option) => !option.preview)
  return <>
    <p className="waiting-card-text text-ink">{question.question}</p>
    {simple && conversation.isOwner ? (
      <div className="waiting-card-choices">
        {question.options.map((option) => (
          <button key={option.label} type="button" disabled={busy} aria-busy={button(option.label).busy || undefined} className="waiting-card-choice"
            onClick={() => void answer(option.label, () => answerQuestion(conversation.id, item.id, 'answered', { [question.id]: [option.label] }))}>
            <span>{option.label}</span>
            {option.description ? <span className="type-13 text-ink-faint">{option.description}</span> : null}
          </button>
        ))}
      </div>
    ) : item.questions.length > 1 ? <p className="waiting-card-text">{t('question.prompt.several', { count: item.questions.length })}</p> : null}
    {error ? <p role="alert" className="waiting-card-text text-critical">{error}</p> : null}
  </>
}

function WaitingDecision({ decision }: { decision: DecisionDto }) {
  const t = useTranslate()
  const answer = useAnswerDecision()
  const context = decisionContext(decision, t)
  // Cleaning up a tree removes files: that one is answered where it is explained.
  const direct = decision.source.kind !== 'worktree' && decision.options.length > 0 && decision.options.length <= MAX_CHOICES
  return (
    <WaitingCard onOpen={() => openDecision(decision.id)} data-activity-request="decision" icon={<CircleHelp aria-hidden size={24} strokeWidth={1.6} className="text-caution" />}
      title={t('decision.sidebar.heading')}
      detail={<><span className="truncate">{[decision.projectName, decision.source.label].filter(Boolean).join(' · ')}</span><span className="shrink-0">· {relativeDate(decision.createdAt)}</span></>}>
      <p className="waiting-card-text text-ink">{decisionQuestion(decision, t)}</p>
      {context ? <p className="waiting-card-text line-clamp-3">{context}</p> : null}
      {direct ? (
        <div className="waiting-card-choices">
          {decision.options.map((option) => (
            <button key={option} type="button" disabled={answer.isPending} aria-busy={(answer.isPending && answer.variables.option === option) || undefined} className="waiting-card-choice"
              onClick={() => answer.mutate({ id: decision.id, option, text: '' })}>{decisionOption(decision, option, t)}</button>
          ))}
        </div>
      ) : null}
      {answer.error ? <p role="alert" className="waiting-card-text text-critical">{answer.error.message}</p> : null}
    </WaitingCard>
  )
}

/** Sessions a restart cut: one card for all of them, the choice between them being in its window. */
function CutSessions({ count }: { count: number }) {
  const t = useTranslate()
  const answer = useAnswerRestartResumes()
  const [failed, setFailed] = useState<string | null>(null)
  return (
    <WaitingCard onOpen={() => openRestartResumes(true)} data-activity-cut-sessions="" icon={<RotateCcw aria-hidden size={24} strokeWidth={1.6} className="text-caution" />}
      title={t(count === 1 ? 'restartResume.activity.one' : 'restartResume.activity.many', { count })}
      detail={<span className="truncate">{t('restartResume.activity.cause')}</span>}>
      <RequestActions>
        <Button size="sm" busy={answer.isPending} onClick={() => answer.mutate({ action: 'resume' }, { onError: (error) => setFailed(error.message) })}>
          {t(count === 1 ? 'restartResume.resume' : 'restartResume.resumeAll')}
        </Button>
      </RequestActions>
      {failed ? <p role="alert" className="waiting-card-text text-critical">{failed}</p> : null}
    </WaitingCard>
  )
}

/** A run that asked something stalls its measurement; it is answered in the conversation that holds it. */
function WaitingBenchmarkRun({ benchmark, run }: WaitingRun) {
  const t = useTranslate()
  const variant = benchmark.variants.find((entry) => entry.id === run.variantId)?.label ?? run.variantId
  return (
    <WaitingCard to={conversationPath({ id: run.conversationId, projectId: null })} data-activity-request="benchmark" icon={<FlaskConical aria-hidden size={24} strokeWidth={1.6} className="text-caution" />}
      title={benchmark.repetitions > 1 ? `${variant} · ${run.repetition}` : variant}
      detail={<span className="truncate">{[t('benchmark.title'), benchmark.name].join(' · ')}</span>} />
  )
}

function RunningBenchmark({ benchmark }: { benchmark: BenchmarkDto }) {
  const t = useTranslate()
  const { done, total } = benchmarkProgress(benchmark)
  return (
    <li>
      <Link to={benchmarkPath(benchmark.id)} className="list-line" data-unread="">
        <FlaskConical aria-hidden size={24} strokeWidth={1.6} className="text-accent" />
        <span className="list-line-text">
          <span className="list-line-title">{benchmark.name}</span>
          <span className="list-line-detail"><span className="truncate">{t('benchmark.title')}</span></span>
        </span>
        <span className="list-line-end">{done}/{total}</span>
      </Link>
    </li>
  )
}
