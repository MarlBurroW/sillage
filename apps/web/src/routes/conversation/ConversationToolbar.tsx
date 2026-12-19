import {
  ArrowRightLeft,
  FileText,
  FolderInput,
  FolderPlus,
  GaugeCircle,
  Info,
  Maximize2,
  MessageCircleQuestion,
  Minimize2,
  MoreHorizontal,
  Search,
  Share2,
  Shrink,
  SquareKanban,
  Zap,
} from 'lucide-react'
import { useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react'
import { useNavigate } from 'react-router-dom'
import type { ConversationDto } from '@sillage/protocol'
import { ActionsLauncher } from '../../components/actions/ActionsLauncher'
import { ConcentrationButton } from '../../components/chat/ConcentrationButton'
import { InstructionsButton, ProjectInstructionsIcon } from '../../components/instructions/InstructionsPlace'
import { MoreMenu, PinnedButton, type ToolbarEntry } from '../../components/toolbar/MoreMenu'
import { ToolbarSettings } from '../../components/toolbar/ToolbarSettings'
import { IconButton, cx } from '../../components/ui'
import { useActionsSummary } from '../../lib/actions'
import { toggleConcentration, useConcentration } from '../../lib/concentration'
import { useFeatures } from '../../lib/features'
import { useTranslate } from '../../lib/i18n'
import { setPanelOpen, setPanelTab } from '../../lib/panel'
import { setPinned, splitToolbar, useConversationToolbar, type ConversationToolKey } from '../../lib/toolbars'
import type { ConversationDialogState } from './use-conversation-dialogs'

type Entry = ToolbarEntry<ConversationToolKey>

/** Each button's icon where it has no state to show: the customize window, and the menu's rows. */
const TOOL_ICONS: Record<ConversationToolKey, ReactNode> = {
  'find': <Search size={18} />,
  'side-question': <MessageCircleQuestion size={18} />,
  'card': <SquareKanban size={18} />,
  'actions': <Zap size={18} />,
  'create-project': <FolderPlus size={18} />,
  'concentration': <Maximize2 size={18} />,
  'details': <Info size={18} />,
  'usage': <GaugeCircle size={18} />,
  'instructions': <FileText size={18} />,
  'compact': <Shrink size={18} />,
  'export': <Share2 size={18} />,
  'handoff': <ArrowRightLeft size={18} />,
  'move': <FolderInput size={18} />,
}

/** Icon buttons are 44px with 2px between them. */
const SLOT = 46

/**
 * The conversation's buttons: those the account pinned, then « More » with the rest. Which buttons
 * exist depends on the conversation, as before; where they stand depends on the account
 * (`useConversationToolbar`). On a narrow thread the row gets a line of its own, and the pinned
 * buttons that do not fit wait in the menu rather than scroll out of sight.
 */
export function ConversationToolbar({
  conversation,
  conversationId,
  isOwner,
  canCompact,
  compactBusy,
  canMove,
  canAskAside,
  idle,
  cardShown,
  showCard,
  compact,
  dialogs,
  windowed,
}: {
  conversation: ConversationDto
  conversationId: string
  isOwner: boolean
  canCompact: boolean
  compactBusy: boolean
  canMove: boolean
  canAskAside: boolean
  idle: boolean
  cardShown: boolean
  showCard: () => void
  compact: () => Promise<void>
  dialogs: ConversationDialogState
  /** A window over another page: focus mode belongs to the page. */
  windowed: boolean
}) {
  const t = useTranslate()
  const features = useFeatures()
  const navigate = useNavigate()
  const focused = useConcentration()
  const { items, save } = useConversationToolbar()
  const [customizing, setCustomizing] = useState(false)
  const row = useRef<HTMLDivElement>(null)
  const capacity = useCapacity(row)
  const { projectId, card } = conversation
  const actions = useActionsSummary(projectId ?? '')
  // The welcome conversation keeps to its path (card 285): nothing to share, summarize or hand
  // over, and its first project starts from the recap's short form, not from this discussion.
  const welcome = conversation.welcome

  const entries = new Map<ConversationToolKey, Entry>()
  const add = (entry: Entry) => entries.set(entry.key, entry)
  add({ key: 'find', label: t('conversation.search'), icon: TOOL_ICONS.find, run: () => dialogs.setFindOpen(true) })
  // Usable mid-turn, unlike compaction: asking without interrupting is the point.
  if (canAskAside) {
    add({
      key: 'side-question',
      label: t(dialogs.sideQuestionOpen ? 'conversation.aside.close' : 'conversation.aside.open'),
      icon: TOOL_ICONS['side-question'],
      pressed: dialogs.sideQuestionOpen,
      run: () => dialogs.setSideQuestionOpen(!dialogs.sideQuestionOpen),
    })
  }
  // With a card, it toggles the panel's Card tab; without, it attaches the session to one. Readers
  // who cannot attach only see it with a card.
  if (projectId && (card || isOwner) && features('board')) {
    add({
      key: 'card',
      label: card ? t(cardShown ? 'conversation.card.hide' : 'conversation.card.show', { number: card.number }) : t('conversation.card.link'),
      icon: TOOL_ICONS.card,
      pressed: cardShown,
      run: () => {
        if (!card) dialogs.setCardLinkOpen(true)
        else if (cardShown) setPanelOpen(false)
        else showCard()
      },
    })
  }
  if (projectId && features('terminals')) {
    add({
      key: 'actions',
      label: actions.running > 0 ? t('actions.launcher.labelRunning', { count: actions.running }) : t('actions.launcher.label'),
      icon: <Zap size={18} className={cx(actions.running > 0 && 'text-positive')} />,
      // From the menu there is no button for the launcher's popover to hang from: the panel's tab
      // lists the same actions.
      run: () => { setPanelTab('actions'); setPanelOpen(true) },
      indicator: actions.proposed ? <span className="size-2 rounded-full bg-caution" />
        : actions.running > 0 ? <span className="text-xs font-semibold tabular-nums text-positive">{actions.running}</span> : undefined,
      indicatorLabel: actions.proposed ? `${t('actions.launcher.label')} · ${t('actions.badge.proposed')}`
        : actions.running > 0 ? t('actions.launcher.labelRunning', { count: actions.running }) : undefined,
    })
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
    run: () => dialogs.setInstructionsOpen(true),
  })
  if (canCompact && !welcome) {
    add({
      key: 'compact',
      label: compactBusy ? t('conversation.compact.running') : t('conversation.compact.action'),
      icon: TOOL_ICONS.compact,
      // Summarizing during a turn would discard context still being changed.
      disabled: compactBusy || !idle,
      run: () => void compact(),
    })
  }
  if (isOwner && features('sharing') && !welcome) add({ key: 'export', label: t('export.title'), icon: TOOL_ICONS.export, run: () => dialogs.setExportOpen(true) })
  if (features('handoff') && !welcome) add({ key: 'handoff', label: t('conversation.handoff.menu'), icon: TOOL_ICONS.handoff, run: () => dialogs.setHandoffOpen(true) })
  if (canMove) add({ key: 'move', label: t('conversation.move.title'), icon: TOOL_ICONS.move, run: () => dialogs.setMoveProjectOpen(true) })

  const { shown, more } = splitToolbar(items, (key) => entries.has(key), capacity)
  const inside = more.map((key) => entries.get(key)!)
  const signals = inside.flatMap((entry) => (entry.indicatorLabel ? [entry.indicatorLabel] : []))
  const moreLabel = signals.length > 0 ? `${t('toolbar.more')} — ${t('toolbar.more.signals', { items: signals.join(', ') })}` : t('toolbar.more')

  const pinned = (entry: Entry) => {
    switch (entry.key) {
      case 'actions': return <ActionsLauncher projectId={projectId!} conversationId={conversationId} />
      case 'concentration': return <ConcentrationButton />
      case 'instructions': if (projectId) return <InstructionsButton projectId={projectId} onOpen={entry.run} />
    }
    return (
      <IconButton label={entry.label} disabled={entry.disabled} onClick={entry.run}
        aria-pressed={entry.key === 'side-question' ? entry.pressed : undefined}>
        <span className={cx('flex', entry.pressed && 'text-accent')}>{entry.icon}</span>
      </IconButton>
    )
  }

  return (
    <div ref={row} data-conversation-toolbar
      className="order-last flex w-full shrink-0 items-center justify-start gap-0.5 overflow-x-auto @min-[56rem]/thread:order-none @min-[56rem]/thread:justify-end @min-[56rem]/thread:w-auto">
      {/* Focus mode hides the rest of the row (concentration.css), so its way out stands alone
          here, a direct child, even when the account keeps it in « More » or entered from the palette. */}
      {focused && !windowed ? <ConcentrationButton /> : <>
      {shown.map((key) => (
        <PinnedButton key={key} onUnpin={() => save(setPinned(items, key, false))} onCustomize={() => setCustomizing(true)}>
          {pinned(entries.get(key)!)}
        </PinnedButton>
      ))}
      <MoreMenu
        trigger={
          <IconButton label={moreLabel} className="relative" data-toolbar-more data-more-holds={more.join(' ')}>
            <MoreHorizontal size={18} />
            {signals.length > 0 ? <span className="absolute top-2 right-1.5 size-2 rounded-full bg-caution ring-2 ring-surface md:top-1" /> : null}
          </IconButton>
        }
        entries={inside}
        nameOf={(key) => t(`toolbar.tool.${key}`)}
        onPin={(key) => save(setPinned(items, key, true))}
        onCustomize={() => setCustomizing(true)}
      />
      <ToolbarSettings open={customizing} onOpenChange={setCustomizing}
        title={t('toolbar.settings.title.conversation')} fixed={t('toolbar.settings.fixed.conversation')}
        items={items} describe={(key) => ({ name: t(`toolbar.tool.${key}`), icon: TOOL_ICONS[key] })} save={save} />
      </>}
    </div>
  )
}

/**
 * How many pinned buttons the row holds beside « More ». Only a row on a line of its own is
 * limited: beside the title, the title gives way. The row's computed `order` says which layout the
 * container query chose, so the breakpoint stays written once, in the class list.
 */
function useCapacity(row: RefObject<HTMLDivElement | null>): number {
  const [capacity, setCapacity] = useState(Number.POSITIVE_INFINITY)
  useLayoutEffect(() => {
    const element = row.current
    if (!element) return
    const measure = () => {
      const ownLine = getComputedStyle(element).order !== '0'
      setCapacity(ownLine ? Math.max(0, Math.floor((element.clientWidth + 2) / SLOT) - 1) : Number.POSITIVE_INFINITY)
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    if (element.parentElement) observer.observe(element.parentElement)
    return () => observer.disconnect()
  }, [row])
  return capacity
}
