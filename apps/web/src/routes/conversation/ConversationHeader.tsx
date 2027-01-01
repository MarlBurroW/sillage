import { CalendarClock, FlaskConical, Folder, FolderKanban, SquareKanban } from 'lucide-react'
import { memo } from 'react'
import { useNavigate } from 'react-router-dom'
import { benchmarkPath, conversationPath, schedulePath, type ConversationDto, type ProjectDto, type WorktreeDto } from '@sillage/protocol'
import { WallKeys } from '../../components/wall/WallKeys'
import { ActionsLauncher } from '../../components/actions/ActionsLauncher'
import { AgentIcon } from '../../components/AgentIcon'
import { columnLabel } from '../../components/board/columns'
import { BarPiece, Bone, CutText, MenuItem, PageBar, type BarKey } from '../../components/ui'
import { useActionsSummary } from '../../lib/actions'
import { agentLabel } from '../../lib/agent-identities'
import { useBenchmarks } from '../../lib/benchmarks'
import { useConcentration, useConcentrationFocus } from '../../lib/concentration'
import { formatMoment } from '../../lib/dates'
import { useTranslate } from '../../lib/i18n'
import { setPanelOpen, setPanelTab } from '../../lib/panel'
import { useSchedules } from '../../lib/schedules'
import { usePinnedConversationTools } from './use-pinned-conversation-tools'
import { TOOL_ICONS, useConversationTools, type ConversationTool, type ConversationToolsProps } from './use-conversation-tools'
import { useWorktreeKeys } from './use-worktree-keys'

/**
 * The conversation's bar: whose it is and where it works, then what applies to it now, the buttons
 * the account pinned, and « More » with the rest. Which tools exist depends on the conversation;
 * where they stand depends on the account (`useConversationToolbar`) and on the room there is.
 * Memoized, as the composer is: the page renders at each beat of a streamed reply.
 */
export const ConversationHeader = memo(function ConversationHeader({ project, projectPending, worktree, canClean, linked, onFind, onClose, ...tools }: Omit<ConversationToolsProps, 'windowed'> & {
  project: ProjectDto | undefined
  projectPending: boolean
  worktree: WorktreeDto | undefined
  /** May clean this project's worktrees. */
  canClean: boolean
  /** Project sessions a discussion led to. */
  linked: ConversationDto[]
  /** Opens the search, or closes it where the reading was. */
  onFind: () => void
  /** Present when the conversation is a window over another page: it can be closed, or opened as a page. */
  onClose?: () => void
}) {
  const t = useTranslate()
  const navigate = useNavigate()
  const windowed = Boolean(onClose)
  const { conversation, showCard } = tools
  const { projectId, card } = conversation
  const focused = useConcentration() && !windowed
  useConcentrationFocus(focused)
  const entries = useConversationTools({ ...tools, windowed })
  const pinned = usePinnedConversationTools(entries, tools.dialogs.findOpen, onFind)
  const actions = useActionsSummary(projectId ?? '')
  const tree = useWorktreeKeys(conversation, { project, worktree, canClean })

  const key = (entry: ConversationTool): BarKey => {
    const plain = pinned.keyOf(entry)
    if (entry.key === 'actions') return {
      ...plain, icon: TOOL_ICONS.actions, label: t('actions.launcher.label'),
      count: actions.running || undefined, tone: actions.proposed ? 'caution' : actions.running > 0 ? 'positive' : undefined,
      state: [actions.running > 0 ? t('actions.badge.running') : null, actions.proposed ? t('actions.badge.proposed') : null].filter(Boolean).join(', ') || undefined,
      wrap: (trigger) => <ActionsLauncher projectId={projectId!} conversationId={conversation.id} trigger={trigger} />,
    }
    return plain
  }

  const { signals } = pinned
  const place = conversation.projectId ? project?.name : t(conversation.benchmarkId ? 'benchmark.runOf' : conversation.scheduleId ? 'schedule.runOf' : 'discussions.personal')
  const linkedKey: BarKey = {
    id: 'linked', icon: <FolderKanban size={18} />, label: t('discussions.project.linked'), count: linked.length,
    menu: linked.map((entry) => <MenuItem key={entry.id} icon={<AgentIcon agent={entry.agent} size={16} />} onSelect={() => void navigate(conversationPath(entry))}>{entry.title}</MenuItem>),
  }
  const exit = entries.get('concentration')

  return (
    <>
      <PageBar
        panel={!focused}
        within={windowed}
        data-conversation-toolbar=""
        data-focus={focused ? '' : undefined}
        // No column lists the runs of a benchmark: its page does.
        back={!focused && !windowed && conversation.benchmarkId ? { to: benchmarkPath(conversation.benchmarkId), label: t('benchmark.back.one') } : undefined}
        mark={<AgentIcon agent={conversation.agent} size={20} />}
        title={conversation.title}
        heading={<CutText text={conversation.title} />}
        // The logo is drawn, not read: its CLI is told after the title.
        badge={<span className="sr-only">{agentLabel(conversation.agent)}</span>}
        belongs={place}
        context={focused ? undefined : <>
          {projectId ? (
            <>
            <BarPiece to={`/p/${projectId}`}>{projectPending ? <span role="status" aria-label={t('project.loading')} className="inline-flex align-middle"><Bone className="h-3 w-24" /></span> : project?.name ?? t('shell.project.settings')}</BarPiece>
            {conversation.scheduleId ? <SchedulePlace conversation={conversation} scheduleId={conversation.scheduleId} /> : null}
            </>
          ) : conversation.benchmarkId ? <BenchmarkPlace conversation={conversation} benchmarkId={conversation.benchmarkId} />
            : conversation.scheduleId ? <SchedulePlace conversation={conversation} scheduleId={conversation.scheduleId} />
            : <>
              <BarPiece wide>{t('discussions.personal')}</BarPiece>
              <BarPiece secondary icon={<Folder size={12} />} label={t('discussions.folder.open')} onSelect={() => { setPanelTab('files'); setPanelOpen(true) }}>{t('discussions.folder')}</BarPiece>
            </>}
          {tree.context}
          {/* The card sits with the project and branch: it names what the session is for. The panel
              shows it beside the thread, where the board would take one away from it. */}
          {card ? (
            <BarPiece wide secondary icon={<SquareKanban size={12} />} onSelect={showCard} data-session-card
              label={t('conversation.card.open', { number: card.number, title: card.title, column: columnLabel(card.column) })}>
              <span className="font-medium">#{card.number}</span> {card.title}
            </BarPiece>
          ) : null}
        </>}
        // Focus mode keeps its way out, even for an account that has it in « More » or entered it from the palette.
        keys={focused && exit ? [{ ...key(exit), pressed: true, pinned: false, contextMenu: undefined }]
          : [...tree.keys, ...(linked.length > 0 ? [linkedKey] : []), ...pinned.shown.map(key)]}
        more={focused ? undefined : <>
          {tree.more}
          {pinned.more}
        </>}
        moreTone={signals.length > 0 ? 'caution' : undefined}
        moreState={signals.length > 0 ? t('toolbar.more.signals', { items: signals.join(', ') }) : undefined}
      >
        {onClose ? <WallKeys path={conversationPath(conversation)} close={onClose} /> : null}
      </PageBar>
      {tree.windows}
      {pinned.settings}
    </>
  )
})

/** A run belongs to its benchmark: lead back to the table rather than to the discussions. */
function BenchmarkPlace({ conversation, benchmarkId }: { conversation: ConversationDto; benchmarkId: string }) {
  const t = useTranslate()
  const { data } = useBenchmarks()
  const benchmark = data?.find((entry) => entry.id === benchmarkId)
  const run = benchmark?.runs.find((entry) => entry.conversationId === conversation.id)
  const variant = benchmark?.variants.find((entry) => entry.id === run?.variantId)
  return <>
    <BarPiece wide to={benchmarkPath(benchmarkId)} icon={<FlaskConical size={12} />} label={t('benchmark.runOf')}>{benchmark?.name ?? t('benchmark.runOf')}</BarPiece>
    {variant ? <BarPiece secondary>{variant.label}</BarPiece> : null}
  </>
}

/** An automation's run, likewise: back to its task, which keeps its history. */
function SchedulePlace({ conversation, scheduleId }: { conversation: ConversationDto; scheduleId: string }) {
  const t = useTranslate()
  const { data } = useSchedules()
  const task = data?.find((entry) => entry.id === scheduleId)
  return <>
    <BarPiece wide to={schedulePath({ id: scheduleId, projectId: conversation.projectId })} icon={<CalendarClock size={12} />} label={t('schedule.runOf')} data-schedule-run>{task?.name ?? t('schedule.runOf')}</BarPiece>
    <BarPiece secondary>{formatMoment(conversation.createdAt)}</BarPiece>
  </>
}
