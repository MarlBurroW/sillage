import {
  ArrowRightLeft,
  FileText,
  FolderInput,
  FolderPlus,
  GaugeCircle,
  Info,
  ListTree,
  Maximize2,
  MessageCircleQuestion,
  Target,
  Minimize2,
  Search,
  Share2,
  Shrink,
  SquareKanban,
  Zap,
} from 'lucide-react'
import type { ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import type { ConversationDto } from '@sillage/protocol'
import { ProjectInstructionsIcon, useInstructionsName } from '../../components/instructions/InstructionsPlace'
import type { ToolbarEntry } from '../../components/toolbar/MoreMenu'
import { cx } from '../../components/ui'
import { useActionsSummary } from '../../lib/actions'
import { toggleConcentration, useConcentration } from '../../lib/concentration'
import { useFeatures } from '../../lib/features'
import { useTranslate } from '../../lib/i18n'
import { setPanelOpen, setPanelTab } from '../../lib/panel'
import type { ConversationToolKey } from '../../lib/toolbars'
import type { ConversationDialogState } from './use-conversation-dialogs'

export interface ConversationTool extends ToolbarEntry<ConversationToolKey> {
  /** What its icon says beside its label, for a button that shows the icon alone. */
  name?: string
}

/** What decides which tools a conversation offers, the same for the toolbar and the phone's session line. */
export interface ConversationToolsProps {
  conversation: ConversationDto
  isOwner: boolean
  canCompact: boolean
  compactBusy: boolean
  canMove: boolean
  /** The CLI answers side questions and the viewer owns the session, whose quota they spend. */
  canAskAside: boolean
  canManageGoal: boolean
  /** No turn is open: compaction is offered only then. */
  idle: boolean
  cardShown: boolean
  showCard: () => void
  compact: () => Promise<void>
  dialogs: ConversationDialogState
  /** A window over another page: focus mode belongs to the page. */
  windowed: boolean
}

/** Each button's icon where it has no state to show: the customize window, and the menu's rows. */
export const TOOL_ICONS: Record<ConversationToolKey, ReactNode> = {
  'find': <Search size={18} />,
  'side-question': <MessageCircleQuestion size={18} />,
  'goal': <Target size={18} />,
  'card': <SquareKanban size={18} />,
  'actions': <Zap size={18} />,
  'create-project': <FolderPlus size={18} />,
  'concentration': <Maximize2 size={18} />,
  'turns': <ListTree size={18} />,
  'details': <Info size={18} />,
  'usage': <GaugeCircle size={18} />,
  'instructions': <FileText size={18} />,
  'compact': <Shrink size={18} />,
  'export': <Share2 size={18} />,
  'handoff': <ArrowRightLeft size={18} />,
  'move': <FolderInput size={18} />,
}

export function handoffTool(t: ReturnType<typeof useTranslate>, run: () => void, disabled = false): ConversationTool {
  return { key: 'handoff', label: t('conversation.handoff.menu'), icon: TOOL_ICONS.handoff, run, disabled }
}

export function asideTool(t: ReturnType<typeof useTranslate>, dialogs: Pick<ConversationDialogState, 'sideQuestionOpen' | 'setSideQuestionOpen'>): ConversationTool {
  return {
    key: 'side-question',
    label: t(dialogs.sideQuestionOpen ? 'conversation.aside.close' : 'conversation.aside.open'),
    icon: TOOL_ICONS['side-question'],
    pressed: dialogs.sideQuestionOpen,
    run: () => dialogs.setSideQuestionOpen(!dialogs.sideQuestionOpen),
  }
}

export function compactTool(t: ReturnType<typeof useTranslate>, busy: boolean, idle: boolean, run: () => void): ConversationTool {
  return {
    key: 'compact',
    label: busy ? t('conversation.compact.running') : t('conversation.compact.action'),
    icon: TOOL_ICONS.compact,
    // Summarizing during a turn would discard context still being changed.
    disabled: busy || !idle,
    run: () => void run(),
  }
}

export function actionTool(t: ReturnType<typeof useTranslate>, actions: ReturnType<typeof useActionsSummary>, run: () => void): ConversationTool {
  return {
    key: 'actions',
    label: actions.running > 0 ? t('actions.launcher.labelRunning', { count: actions.running }) : t('actions.launcher.label'),
    icon: <Zap size={18} className={cx(actions.running > 0 && 'text-positive')} />,
    run,
    indicator: actions.proposed ? <span className="size-2 rounded-full bg-caution" />
      : actions.running > 0 ? <span className="text-xs font-semibold tabular-nums text-positive">{actions.running}</span> : undefined,
    indicatorLabel: actions.proposed ? `${t('actions.launcher.label')} · ${t('actions.badge.proposed')}`
      : actions.running > 0 ? t('actions.launcher.labelRunning', { count: actions.running }) : undefined,
  }
}

/** Reading tools only use the open thread. They work for a linked conversation
 * without making its identifiers available to local APIs. */
export function useReadingTools(dialogs: Pick<ConversationDialogState, 'setFindOpen' | 'setTurnsOpen' | 'turnsOpen'>) {
  const t = useTranslate()
  const entries = new Map<ConversationToolKey, ConversationTool>()
  const add = (entry: ConversationTool) => entries.set(entry.key, entry)
  add({ key: 'find', label: t('conversation.search'), icon: TOOL_ICONS.find, run: () => dialogs.setFindOpen(true) })
  add({ key: 'turns', label: t('toolbar.tool.turns'), icon: TOOL_ICONS.turns, afterClose: true, run: () => dialogs.setTurnsOpen(!dialogs.turnsOpen) })
  return entries
}

/**
 * The tools of a conversation. Which ones exist depends on the conversation; where they stand depends
 * on the account (`useConversationToolbar`) and on the screen: a toolbar, or the phone's session line
 * and sheet.
 */
export function useConversationTools({
  conversation, isOwner, canCompact, compactBusy, canMove, canAskAside, canManageGoal, idle, cardShown, showCard, compact, dialogs, windowed,
}: ConversationToolsProps): Map<ConversationToolKey, ConversationTool> {
  const t = useTranslate()
  const features = useFeatures()
  const navigate = useNavigate()
  const focused = useConcentration()
  const { projectId, card } = conversation
  const actions = useActionsSummary(projectId ?? '')
  const instructionsName = useInstructionsName(projectId ?? undefined)
  // The welcome conversation keeps to its path (card 285): nothing to share, summarize or hand
  // over, and its first project starts from the recap's short form, not from this discussion.
  const welcome = conversation.welcome

  const entries = useReadingTools(dialogs)
  const add = (entry: ConversationTool) => entries.set(entry.key, entry)
  // Usable mid-turn, unlike compaction: asking without interrupting is the point.
  if (canAskAside) add(asideTool(t, dialogs))
  if (canManageGoal) {
    add({ key: 'goal', label: t('goal.title'), icon: TOOL_ICONS.goal, afterClose: true, run: () => dialogs.setGoalOpen(true) })
  }
  // With a card, it toggles the panel's Card tab; without, it attaches the session to one. Readers
  // who cannot attach only see it with a card.
  if (projectId && (card || isOwner) && features('board')) {
    add({
      key: 'card',
      label: card ? t(cardShown ? 'conversation.card.hide' : 'conversation.card.show', { number: card.number }) : t('conversation.card.link'),
      icon: TOOL_ICONS.card,
      pressed: cardShown,
      afterClose: !card,
      run: () => {
        if (!card) dialogs.setCardLinkOpen(!dialogs.cardLinkOpen)
        else if (cardShown) setPanelOpen(false)
        else showCard()
      },
    })
  }
  if (projectId && features('terminals')) {
    add(actionTool(t, actions, () => { setPanelTab('actions'); setPanelOpen(true) }))
  }
  if (!projectId) {
    add({ key: 'create-project', label: t('discussions.project.create'), icon: TOOL_ICONS['create-project'], run: () => welcome ? navigate('/projects/new') : dialogs.setCreateProjectOpen(true) })
  }
  if (!windowed) {
    add({
      key: 'concentration',
      label: t(focused ? 'concentration.exit' : 'concentration.enter'),
      icon: focused ? <Minimize2 size={18} /> : <Maximize2 size={18} />,
      pressed: focused,
      run: toggleConcentration,
    })
  }
  add({ key: 'details', label: t('conversation.meta.details'), icon: TOOL_ICONS.details, run: () => dialogs.setMetaOpen(true) })
  add({ key: 'usage', label: t('conversation.usage.title'), icon: TOOL_ICONS.usage, run: () => dialogs.setUsageOpen(true) })
  add({
    key: 'instructions',
    label: t(projectId ? 'conversation.instructions' : 'discussions.context'),
    icon: projectId ? <ProjectInstructionsIcon projectId={projectId} size={18} /> : TOOL_ICONS.instructions,
    name: projectId ? instructionsName : undefined,
    run: () => dialogs.setInstructionsOpen(true),
  })
  if (canCompact && !welcome) add(compactTool(t, compactBusy, idle, compact))
  if (isOwner && features('sharing') && !welcome) add({ key: 'export', label: t('export.title'), icon: TOOL_ICONS.export, run: () => dialogs.setExportOpen(true) })
  if (features('handoff') && !welcome) add(handoffTool(t, () => dialogs.setHandoffOpen(true)))
  if (canMove) add({ key: 'move', label: t(conversation.projectId ? 'conversation.move.title' : 'discussions.project.move'), icon: TOOL_ICONS.move, run: () => dialogs.setMoveProjectOpen(true) })

  return entries
}
