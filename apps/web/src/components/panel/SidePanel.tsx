import { TooltipButton } from '../ui/Tooltip'
import {
  Bot,
  FileCode,
  GitCompare,
  History,
  Layers2,
  Maximize,
  Minimize,
  Search,
  Columns2,
  FolderTree,
  Globe,
  MonitorPlay,
  PlugZap,
  SquareKanban,
  SquareTerminal,
  Zap,
} from 'lucide-react'
import { memo, useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import type { AgentKind, McpServerStatus } from '@sillage/protocol'
import { useActions } from '../../lib/actions'
import type { BackgroundWork } from '../../lib/background'
import type { EditTurn, TaskState, TurnCheckpoint } from '../../lib/chat-fold'
import { useOpenPanelFile } from '../../lib/editor-focus'
import { useProjectFolders } from '../../lib/project-folders'
import { folderScope, useExplorerFolder } from '../../lib/explorer-folders'
import { useTranslate } from '../../lib/i18n'
import {
  restorePanelWidth,
  setDockedPanelWidth,
  setPanelExpanded,
  setPanelOpen,
  setPanelTab,
  setPanelTree,
  setPanelWidth,
  usePanelCheckpoint,
  usePanelReviewGuide,
  usePanelTab,
  usePanelTree,
  useSelectedSubAgent,
  type PanelTab,
} from '../../lib/panel'
import { useOverlayHistory } from '../../lib/overlay-history'
import { usePanelTrail } from '../../lib/panel-trail'
import { useSheetDrag } from '../../lib/use-sheet-drag'
import { projectScope } from '../../lib/workspace-scope'
import { RESIZE_HANDLE, resizeHandle } from '../../lib/resize-handle'
import { usePhoneLayout } from '../../lib/viewport'
import { PanelFocus } from '../PanelFocus'
import { PanelStrip, PhonePanelProvider, type PanelStripItem } from '../phone/PanelPage'
import { PanelToggle } from './PanelToggle'
import type { SubAgent } from '../../lib/subagents'
import { useRefreshTree } from '../../lib/tree'
import { useProjects } from '../../lib/projects'
import { IconButton, cx } from '../ui'
import { ActionsPane } from './ActionsPane'
import { AgentsPane } from './AgentsPane'
import { FolderSwitcher } from './FolderSwitcher'
import { FilesPane, useFilesView } from './FilesPane'
import { GitPane } from './GitPane'
import { HistoryPane } from './HistoryPane'
import { CardPane } from './CardPane'
import { McpPane } from './McpPane'
import { BrowserPane } from '../browser/BrowserPane'
import { PreviewPane, projectTargets } from '../preview/PreviewPane'
import { usePreviews } from '../../lib/previews'
import { useBrowsers, browserOfConversation } from '../../lib/browsers'
import { useAppSettings } from '../../lib/app-settings'
import { PANEL_TAB_FEATURES, useFeatures } from '../../lib/features'
import { resolveAgentTools } from '@sillage/protocol'
import { TerminalsPane } from './TerminalsPane'
import { QuickOpen } from './QuickOpen'

/** Shared empty default: a fresh map per render would re-render the Agents tab for nothing. */
const NO_WORKFLOWS: ReadonlyMap<string, TaskState> = new Map()

/** What one opens from a phone the most comes first: the last ones share a place in the strip. */
const PHONE_ORDER: PanelTab[] = ['files', 'git', 'terminals', 'browser', 'card', 'agents', 'history', 'preview', 'actions', 'mcp']

/**
 * Right-side panel beside the thread when space permits, with expanded editor view. Overlay content
 * on phones and boards. No backdrop or outside-click closure: live terminals and ongoing editing
 * must not disappear after a misplaced click. Conversations use their cwd including worktrees,
 * where agents write. Project views (Board, draft) have no conversation: Files, Git, and Terminals
 * use project workspace; omit session-only History, Agents, and MCP tabs.
 *
 * Memoized: the conversation page renders at each beat of a streamed reply, and the panel's props
 * stay the same unless the reply changes what it shows (an edit, a sub-agent, background work, the
 * turn's end).
 */
export const SidePanel = memo(function SidePanel({
  projectId,
  conversationId,
  agent,
  editTurns = [],
  history,
  checkpoints = [],
  canRestore = false,
  turnRunning = false,
  subAgents = [],
  background = [],
  workflows = NO_WORKFLOWS,
  mcpServers = [],
  open,
  docked = false,
  canDock = false,
  workspaceName,
  worktreePath,
  cardId = null,
  cardActions,
}: {
  projectId: string | null
  /** Absent in project views, leaving directory-oriented tabs only. */
  conversationId?: string
  /** Conversation CLI for actions supported by particular CLIs. */
  agent?: AgentKind
  editTurns?: EditTurn[]
  history?: { hasMore: boolean; loading: boolean; load: () => Promise<void> }
  /** Turn checkpoints for turn-filtered Git views. */
  checkpoints?: TurnCheckpoint[]
  /** True for the thread owner, the only user allowed to restore workspace state. */
  canRestore?: boolean
  turnRunning?: boolean
  subAgents?: SubAgent[]
  background?: BackgroundWork[]
  /** Workflow tasks by spawning call, finished ones included, whose agents the Agents tab opens. */
  workflows?: ReadonlyMap<string, TaskState>
  mcpServers?: McpServerStatus[]
  /** False during exit: still mounted but leaving. */
  open: boolean
  docked?: boolean
  canDock?: boolean
  workspaceName?: string
  worktreePath?: string
  /** Card the conversation handles, shown in its own tab. */
  cardId?: string | null
  /** Owner actions on the conversation's card link. */
  cardActions?: { change: () => void; detach: () => void; detaching: boolean }
}) {
  // Tab state lives outside the panel because thread actions choose it when opening diff files or
  // banner subagents.
  const t = useTranslate()
  const { data: allActions } = useActions()
  const proposedActions = (allActions ?? []).filter(
    (action) => action.projectId === projectId && action.status === 'proposed',
  ).length
  const scope = conversationId ?? projectScope(projectId ?? '')
  const { data: projects } = useProjects()
  const project = projects?.find((entry) => entry.id === projectId)
  const projectFolders = useProjectFolders(projectId)
  const folder = useExplorerFolder(scope, projectFolders.data)
  const filesScope = folder ? folderScope(folder) : scope
  const openPanelFile = useOpenPanelFile()
  const workspaceLabel = [project?.name, workspaceName ?? t('terminal.dir.workspace')].filter(Boolean).join(' · ')
  const chosenTab = usePanelTab()
  const features = useFeatures()
  /** A tab whose feature the account switched off, gone from the rail. */
  const off = (candidate: PanelTab) => {
    const feature = PANEL_TAB_FEATURES[candidate]
    return feature !== undefined && !features(feature)
  }
  // Tab selection survives view changes; project views fall back from session-only tabs to Files
  // rather than displaying nothing, and so does a tab switched off since.
  const tab: PanelTab =
    (!projectId && ['actions', 'terminals', 'preview'].includes(chosenTab)) || (chosenTab === 'card' && !(conversationId && cardId)) || off(chosenTab)
      ? 'files'
      : conversationId || !['history', 'agents', 'mcp', 'browser'].includes(chosenTab) ? chosenTab : 'files'
  const treeOpen = usePanelTree()
  const selectedSubAgent = useSelectedSubAgent()
  // The Browser tab exists where agents may open one (the family is on for this project) or where
  // one is open anyway (turned off since, still running).
  const { data: browsers } = useBrowsers()
  const { data: appSettings } = useAppSettings()
  // The Preview tab follows the project's dev servers: shown while one listens (always on Desktop,
  // where ports can be named by hand), with their count.
  const { data: previewList } = usePreviews()
  const previewCount = projectId ? projectTargets(previewList?.targets ?? [], projectId, conversationId).length : 0
  const previewTab = projectId !== undefined && !off('preview') && (previewCount > 0 || previewList?.mode === 'direct' || chosenTab === 'preview')
  const browserOpen = conversationId !== undefined && browserOfConversation(browsers, conversationId) !== undefined
  const browserTab = conversationId !== undefined && !off('browser') && (browserOpen || resolveAgentTools(appSettings?.agentTools ?? {}, project?.agentTools ?? null).browser)
  const browserBadge = browserOpen ? 1 : 0

  /** The tabs there are here, in the order of the rail. */
  const tabs = ([
    { tab: 'files', icon: <FileCode />, badge: 0, here: true },
    { tab: 'git', icon: <GitCompare />, badge: 0, here: true },
    { tab: 'history', icon: <History />, badge: 0, here: conversationId !== undefined },
    { tab: 'terminals', icon: <SquareTerminal />, badge: 0, here: Boolean(projectId) },
    // Count only actions awaiting review because they need the user.
    { tab: 'actions', icon: <Zap />, badge: proposedActions, here: Boolean(projectId) },
    { tab: 'preview', icon: <MonitorPlay />, badge: previewCount, here: previewTab },
    { tab: 'card', icon: <SquareKanban />, badge: 0, here: conversationId !== undefined && Boolean(cardId) },
    { tab: 'agents', icon: <Bot />, badge: subAgents.filter((agent) => agent.status === 'running').length + background.length, here: conversationId !== undefined },
    { tab: 'browser', icon: <Globe />, badge: browserBadge, here: browserTab },
    // Count only failing servers: badging a healthy inventory would constantly demand attention without reason.
    { tab: 'mcp', icon: <PlugZap />, badge: mcpServers.filter((s) => s.state === 'failed' || s.state === 'needs-auth').length, here: conversationId !== undefined },
  ] satisfies { tab: PanelTab; icon: ReactNode; badge: number; here: boolean }[])
    .filter((entry) => entry.here && !off(entry.tab))
    .map((entry): PanelStripItem => ({ ...entry, label: t(`panel.tab.${entry.tab}`) }))

  /**
   * First render deliberately starts offscreen, entering only next render: elements born in place
   * have no transition and would appear abruptly.
   */
  const [entered, setEntered] = useState(false)
  const [fullscreenAsked, setFullscreen] = useState(false)
  const [quickOpen, setQuickOpen] = useState(false)
  const aside = useRef<HTMLElement>(null)
  const refresh = useRefreshTree(filesScope)
  const wasRunning = useRef(turnRunning)
  const wide = !usePhoneLayout()
  const fullscreen = fullscreenAsked && wide
  const modal = !wide || fullscreen
  // On a phone the panel covers its conversation: Back and a finger to the right uncover it, and it
  // leaves with that conversation.
  const close = useCallback(() => setPanelOpen(false), [])
  useOverlayHistory(open && !wide, close, { ofPage: true })
  // What covers a tab's list there: its editor, a turn's changes, an agent's thread.
  const checkpointKey = usePanelCheckpoint()
  const guideId = usePanelReviewGuide()
  const filesView = useFilesView(filesScope)
  const trail = usePanelTrail({
    active: open && !wide,
    tab,
    // The card just linked is one answer of the server away; a card taken off leaves its tab.
    standIn: tab !== chosenTab,
    view: tab === 'files' ? (filesView === 'editor' ? filesView : null)
      : tab === 'git' ? (guideId ? `guide:${guideId}` : checkpointKey ? `turn:${checkpointKey}` : null)
        : tab === 'agents' ? selectedSubAgent : null,
  })
  useSheetDrag(aside, { toward: 'right', enabled: open && !wide, stays: true, onDismiss: close })

  // History and Git resolve paths in the session even when Files displays another folder.
  const openInFiles = (path: string) => openPanelFile(scope, path)

  useEffect(restorePanelWidth, [])

  useEffect(() => {
    const frame = requestAnimationFrame(() => setEntered(true))
    return () => cancelAnimationFrame(frame)
  }, [])

  /**
   * Refresh at turn completion when tree changes are settled, not continuously: files change on
   * every write during turns and repeated refresh would flash without adding useful information.
   */
  useEffect(() => {
    if (wasRunning.current && !turnRunning) refresh()
    wasRunning.current = turnRunning
  }, [turnRunning, refresh])

  /**
   * The panel hugs its right edge, the screen's on a page, so width is pointer distance from that
   * edge without retaining a gesture-start offset.
   */
  const handle = resizeHandle({
    widthAt: (clientX) => {
      const width = (aside.current?.getBoundingClientRect().right ?? window.innerWidth) - clientX
      // Docked, CSS caps the panel at its row minus 26rem for the thread, not at the window: clamp
      // the same way, or a drag past the cap stores a width never displayed and the way back has a
      // dead zone until the pointer reaches the displayed edge again.
      const row = docked ? aside.current?.parentElement?.getBoundingClientRect().width : undefined
      return row === undefined ? width : Math.min(width, row - 26 * 16)
    },
    current: () => aside.current?.getBoundingClientRect().width ?? null,
    apply: docked ? setDockedPanelWidth : setPanelWidth,
  })

  const earlier = history?.hasMore ? (
    <button type="button" disabled={history.loading} onClick={() => void history.load()}
      className="shrink-0 border-b border-line p-2 text-xs text-ink-soft hover:text-ink phone:type-14 phone:min-h-11">
      {t(history.loading ? 'journal.history.loading' : 'journal.history.earlier')}
    </button>
  ) : null
  const folderSwitcher = <FolderSwitcher key={scope} scope={scope} projectId={projectId} selected={folder} rootPath={worktreePath ?? project?.workspacePath ?? ''} />
  const phonePanel = wide ? null : {
    back: { label: t(trail.back ? 'common.back' : 'conversation.panel.close'), go: trail.back ?? close },
    earlier,
  }

  return (
    <PanelFocus open={open} modal={modal} onClose={() => fullscreen ? setFullscreen(false) : setPanelOpen(false)} protectEditor>
    <aside
      ref={aside}
      inert={!open}
      aria-hidden={!open}
      aria-label={t('panel.aria')}
      role={modal ? 'dialog' : undefined}
      aria-modal={modal && open ? true : undefined}
      // Stable marker for thread-search shortcuts to detect origins here: aria-label changes with language.
      data-panel="workspace"
      data-files-scope={filesScope}
      data-fullscreen={fullscreen || undefined}
      onKeyDownCapture={(event) => {
        if (!open || quickOpen || tab !== 'files' || event.defaultPrevented || event.altKey || event.shiftKey) return
        if (!(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== 'p') return
        if (!aside.current?.contains(event.target as Node)) return
        event.preventDefault()
        event.stopPropagation()
        setQuickOpen(true)
      }}
      className={cx(
        // Do not hide overflow here or the left-edge resize handle is clipped; inner scrolling
        // bounds content. Shadow conveys elevation, distinguishing the overlay from an extra column
        // apparently clipping the thread.
        'flex flex-col', wide ? 'surface border-l border-line shadow-pop' : 'bg-canvas',
        // The whole page on a phone, adjustable width beyond. Absolute positioning references the shell
        // layer and follows visual viewport. Clamp width in CSS as well as persistence so later
        // window resizing cannot leave an oversized panel.
        fullscreen ? 'app-layer z-40 pt-safe' : docked
          ? 'relative z-20 h-full w-[clamp(20rem,var(--panel-docked-width,48%),calc(100%-26rem))] shrink-0'
          : cx('absolute inset-0 z-20 roomy:left-auto roomy:w-[min(var(--panel-width,45rem),calc(100vw-10rem))] roomy:max-w-full', wide && 'pt-safe'),
        'sg-side',
        entered && open ? 'translate-x-0' : 'translate-x-full',
      )}
    >
      <PhonePanelProvider value={phonePanel}>
      {/* A phone has a strip under the pane instead of the rail beside it, and each pane its own bar. */}
      <div tabIndex={wide ? undefined : -1} data-panel-initial-focus={wide ? undefined : ''} data-move={trail.move ?? undefined} className={cx('flex min-h-0 flex-1', !wide && 'panel-panes')}>
        {/*
         * The rail keeps all sections accessible without shrinking targets in narrow panels and
         * scrolls on short screens.
         */}
        {wide ? <nav aria-label={t('panel.aria')} className="flex w-12 shrink-0 flex-col items-center overflow-y-auto border-r border-line bg-sunken py-1 pb-safe">
          {tabs.map((entry) => <Tab key={entry.tab} icon={entry.icon} label={entry.label} badge={entry.badge} active={tab === entry.tab} onSelect={() => setPanelTab(entry.tab)} />)}
        </nav> : null}
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      {/* `pr-1` puts the toggle 4px from the edge, where page headers put theirs. */}
      {wide ? <header className="flex min-h-[var(--header-height)] shrink-0 flex-wrap items-center gap-y-1 border-b border-line py-1 pr-1 pl-1.5">
        <div className="min-w-0 flex-1 pl-2">
          <h2 className="truncate text-sm font-medium text-ink">{t(`panel.tab.${tab}`)}</h2>
          {tab === 'files' ? folderSwitcher
            : fullscreen ? <p title={workspaceLabel} className="hidden truncate text-xs text-ink-faint md:block">{workspaceLabel}</p> : null}
        </div>

        {/* The tab's own actions first, then how the panel sits in the window, then the way out. */}
        <div className="flex shrink-0 items-center gap-0.5 pl-1">
          {tab === 'files' ? (
            <>
              {/*
               * The explorer carries its own search and refresh, so this bar repeats neither. Quick
               * open only stands in while the explorer is put away, left of the toggle that hid it
               * so that toggle does not move.
               */}
              {treeOpen ? null : (
                <IconButton size="sm" label={t('editor.quickOpen.title')} aria-keyshortcuts="Control+P Meta+P" onClick={() => setQuickOpen(true)}><Search size={16} /></IconButton>
              )}
              <IconButton
                label={treeOpen ? t('panel.tree.hide') : t('panel.tree.show')}
                size="sm"
                aria-pressed={treeOpen}
                onClick={() => setPanelTree(!treeOpen)}
              >
                {/* Not a panel glyph: beside the panel toggle it read as a second one. */}
                <FolderTree size={16} className={cx(treeOpen && 'text-accent')} />
              </IconButton>
              <span aria-hidden className="mx-1.5 h-4 w-px bg-line" />
            </>
          ) : null}
          {/*
           * Three glyph families for three different moves: panes for where the panel sits, corner
           * brackets for full screen, and diagonal arrows left to the page's concentration mode.
           */}
          {canDock && !fullscreen ? (
            <IconButton
              label={t(docked ? 'panel.expand' : 'panel.dock')}
              size="sm"
              onClick={() => setPanelExpanded(docked)}
            >
              {docked ? <Layers2 size={16} /> : <Columns2 size={16} />}
            </IconButton>
          ) : null}
          <IconButton size="sm" label={t(fullscreen ? 'panel.fullscreen.exit' : 'panel.fullscreen.enter')} onClick={() => setFullscreen((value) => !value)}>
            {fullscreen ? <Minimize size={16} /> : <Maximize size={16} />}
          </IconButton>
          <PanelToggle data-panel-initial-focus />
        </div>
      </header> : null}

      {/*
       * Keep Files mounted behind other tabs to preserve tree expansion, scroll, and editor
       * contents without rereads.
       */}
      <div
        className={cx(
          'min-h-0 min-w-0 flex-1 overflow-hidden pb-safe',
          tab === 'files' ? 'flex' : 'hidden',
        )}
      >
        <FilesPane key={filesScope} scope={filesScope} folder={folderSwitcher} onQuickOpen={() => setQuickOpen(true)} />
      </div>

      {wide && ['history', 'agents', 'git'].includes(tab) ? earlier : null}

      {/* Mount these two views only when visible: log data or on-show Git rereads lose nothing. */}
      {tab === 'git' ? (
        <GitPane
          scope={scope}
          conversationId={conversationId}
          checkpoints={checkpoints}
          canRestore={canRestore}
          turnRunning={turnRunning}
          onOpenFile={openInFiles}
        />
      ) : null}

      {tab === 'history' && conversationId ? (
        <HistoryPane
          conversationId={conversationId}
          turns={editTurns}
          onOpenFile={openInFiles}
        />
      ) : null}

      {/*
       * Mount terminals with the panel, not just active tabs: switching to diffs must not interrupt
       * compiling shells.
       */}
      <div
        className={cx(
          'min-h-0 min-w-0 flex-1 overflow-hidden',
          tab === 'terminals' ? 'flex' : 'hidden',
        )}
      >
        <div className="min-h-0 min-w-0 flex-1">
          {projectId ? <TerminalsPane
            projectId={projectId}
            conversationId={conversationId}
            visible={tab === 'terminals'}
          /> : null}
        </div>
      </div>

      {tab === 'actions' && projectId ? <ActionsPane projectId={projectId} conversationId={conversationId} /> : null}

      {/*
       * Mount agents only when visible: no live content is retained, all comes from logs, and
       * hidden timers need not tick.
       */}
      {tab === 'agents' && conversationId && agent ? (
        <AgentsPane
          conversationId={conversationId}
          agent={agent}
          agents={subAgents}
          background={background}
          workflows={workflows}
          selectedId={selectedSubAgent}
        />
      ) : null}

      {/* Like subagents, log-derived content loses nothing by mounting only when viewed. */}
      {tab === 'preview' && projectId ? <PreviewPane key={projectId} projectId={projectId} conversationId={conversationId} /> : null}

      {tab === 'browser' && conversationId ? <BrowserPane target={{ kind: 'conversation', conversationId }} /> : null}

      {tab === 'mcp' ? <McpPane servers={mcpServers} conversationId={conversationId} agent={agent} /> : null}

      {tab === 'card' && projectId && cardId ? <CardPane projectId={projectId} cardId={cardId} onChange={cardActions?.change} onDetach={cardActions?.detach} detaching={cardActions?.detaching} conversationId={conversationId} /> : null}

        </div>
      </div>
      </PhonePanelProvider>
      {wide ? null : <PanelStrip tabs={PHONE_ORDER.flatMap((wanted) => tabs.find((entry) => entry.tab === wanted) ?? [])} active={tab} onChoose={trail.choose} />}

      {/* Left-edge resize handle on desktop only; a phone's panel has nothing to adjust. */}
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label={t('panel.resize.aria')}
        tabIndex={0}
        onPointerDown={handle.onPointerDown}
        onKeyDown={handle.onKeyDown}
        className={cx(RESIZE_HANDLE, 'absolute inset-y-0 -left-1 hidden', !fullscreen && 'roomy:block')}
      />
      <QuickOpen key={filesScope} scope={filesScope} workspaceLabel={folder?.path ?? workspaceLabel} open={open && quickOpen} onOpenChange={setQuickOpen} onSelect={(path) => openPanelFile(filesScope, path)} />
    </aside>
    </PanelFocus>
  )
})

function Tab({
  icon,
  label,
  active,
  badge = 0,
  onSelect,
}: {
  icon: ReactNode
  label: string
  active: boolean
  /** Tab count; zero displays nothing. */
  badge?: number
  onSelect: () => void
}) {
  const t = useTranslate()
  return (
    <TooltipButton
      type="button"
      onClick={onSelect}
      aria-pressed={active}
      // Keep the button's accessible name when its visible label disappears: icons alone cannot
      // explain their destination.
      aria-label={badge > 0 ? t('panel.tab.badge', { label, count: badge }) : label}
      title={label}
      className={cx(
        'relative flex size-11 shrink-0 items-center justify-center border-l-2 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:-outline-offset-4 focus-visible:outline-accent',
        active ? 'border-accent bg-accent-wash text-accent' : 'border-transparent text-ink-faint hover:bg-surface-high hover:text-ink',
      )}
    >
      <span className="shrink-0 [&>svg]:size-5">{icon}</span>
      {badge > 0 ? (
        <span className="absolute top-1 right-0.5 flex min-w-4 h-4 px-0.5 items-center justify-center rounded-full bg-accent text-[0.625rem] font-semibold text-accent-ink">
          {badge > 99 ? '99+' : badge}
        </span>
      ) : null}
    </TooltipButton>
  )
}
