import './panel.css'
import {
  Bot,
  FileCode,
  GitCompare,
  History,
  Layers2,
  Maximize,
  Minimize,
  Columns2,
  Globe,
  MonitorPlay,
  PlugZap,
  SquareKanban,
  SquareTerminal,
  Zap,
} from 'lucide-react'
import { memo, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { AgentKind, McpServerStatus } from '@sillage/protocol'
import { useActions } from '../../lib/actions'
import type { BackgroundWork } from '../../lib/background'
import type { EditTurn, TaskState, TurnCheckpoint } from '../../lib/chat-fold'
import { useOpenPanelFile } from '../../lib/editor-focus'
import { useProjectFolders } from '../../lib/project-folders'
import { folderScope, useExplorerFolder } from '../../lib/explorer-folders'
import { useTranslate, type MessageKey } from '../../lib/i18n'
import {
  panelJustOpened,
  restorePanelWidth,
  setPanelExpanded,
  setPanelOpen,
  setPanelTab,
  useDrawsPanel,
  usePanelCheckpoint,
  usePanelReviewGuide,
  usePanelTab,
  useSelectedSubAgent,
  type PanelTab,
} from '../../lib/panel'
import { useOverlayHistory } from '../../lib/overlay-history'
import { usePanelTrail } from '../../lib/panel-trail'
import { useSheetDrag } from '../../lib/use-sheet-drag'
import { projectScope } from '../../lib/workspace-scope'
import { usePhoneLayout } from '../../lib/viewport'
import { PanelFocus } from '../PanelFocus'
import { PanelStrip, PhonePanelProvider, type PanelStripItem } from '../phone/PanelPage'
import type { SubAgent } from '../../lib/subagents'
import { useRefreshTree } from '../../lib/tree'
import { useProjects } from '../../lib/projects'
import { modPressed } from '../../lib/keys'
import { PageContext, cx } from '../ui'
import { ActionsPane } from './ActionsPane'
import { AgentsPane } from './AgentsPane'
import { FolderSwitcher } from './FolderSwitcher'
import { FilesPane, useFilesView } from './FilesPane'
import { GitPane } from './GitPane'
import { PanelEdge } from './PanelEdge'
import { PanelFrameContext, usePanelRoom, type PanelFrame } from './panel-frame'
import { PanelRail } from './PanelRail'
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

/** What the figure of a tool counts. */
const TOOL_STATES: Partial<Record<PanelTab, MessageKey>> = {
  actions: 'panel.badge.actions', preview: 'panel.badge.preview', browser: 'panel.badge.browser', mcp: 'panel.badge.mcp',
}

/**
 * The tool panel at the right of a page: beside it when there is room for both, over it otherwise or
 * when asked, the whole screen on demand. No backdrop and no closing from outside: live terminals and
 * a text being written must not leave after a misplaced click. A conversation gives its tools its own
 * folder, worktree included; a project's views have none, and lose with it the tools of a session:
 * History, Agents, Browser and MCP.
 *
 * It stands in a row with the page, whose width `usePanelLayout` measures. The page has its final
 * width from the first frame, both ways: what comes and goes is the panel alone.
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
  treeScope,
  cardId = null,
  onSelectCard,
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
  /** Beside the page rather than over it, and whether there is room for that: `usePanelLayout`. */
  docked?: boolean
  canDock?: boolean
  workspaceName?: string
  worktreePath?: string
  /** On the page of the worktrees: the folder of the tree looked at, in place of the project's. */
  treeScope?: string
  /** Card the conversation handles, or the one open on the board: shown in its own tool. */
  cardId?: string | null
  /** What a card cited there opens, on a view that shows them itself. */
  onSelectCard?: (number: number) => void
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
  const scope = conversationId ?? treeScope ?? projectScope(projectId ?? '')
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
  const wide = !usePhoneLayout()
  // A session has one card or none; a project's views have them all, one of which may be open.
  const cardHere = Boolean(cardId) || (wide && Boolean(projectId) && !conversationId)
  // A conversation without a project has dev servers too: its thread card opens them here.
  const previewHere = Boolean(projectId) || conversationId !== undefined
  const tab: PanelTab =
    (!projectId && ['actions', 'terminals'].includes(chosenTab)) || (chosenTab === 'preview' && !previewHere) || (chosenTab === 'card' && !cardHere) || off(chosenTab)
      ? 'files'
      : conversationId || !['history', 'agents', 'mcp', 'browser'].includes(chosenTab) ? chosenTab : 'files'
  const selectedSubAgent = useSelectedSubAgent()
  // The Browser tab exists where agents may open one (the family is on for this project) or where
  // one is open anyway (turned off since, still running).
  const { data: browsers } = useBrowsers()
  const { data: appSettings } = useAppSettings()
  // The Preview tab follows the dev servers of the project, or of the conversation without one:
  // shown while one listens (always on Desktop, where ports can be named by hand), with their count.
  const { data: previewList } = usePreviews()
  const previewCount = previewHere ? projectTargets(previewList?.targets ?? [], projectId, conversationId).length : 0
  const previewTab = previewHere && !off('preview') && (previewCount > 0 || previewList?.mode === 'direct' || chosenTab === 'preview')
  const browserOpen = conversationId !== undefined && browserOfConversation(browsers, conversationId) !== undefined
  const browserTab = conversationId !== undefined && !off('browser') && (browserOpen || resolveAgentTools(appSettings?.agentTools ?? {}, project?.agentTools ?? null).browser)
  const browserBadge = browserOpen ? 1 : 0

  /** The tools there are here, in the order of the rail. */
  const tabs = ([
    { tab: 'files', icon: <FileCode />, badge: 0, here: true },
    { tab: 'git', icon: <GitCompare />, badge: 0, here: true },
    { tab: 'history', icon: <History />, badge: 0, here: conversationId !== undefined },
    { tab: 'terminals', icon: <SquareTerminal />, badge: 0, here: Boolean(projectId) },
    // Count only actions awaiting review because they need the user.
    { tab: 'actions', icon: <Zap />, badge: proposedActions, here: Boolean(projectId) },
    { tab: 'preview', icon: <MonitorPlay />, badge: previewCount, here: previewTab },
    { tab: 'card', icon: <SquareKanban />, badge: 0, here: cardHere },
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
  useDrawsPanel()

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

  const earlier = history?.hasMore ? (
    <button type="button" disabled={history.loading} onClick={() => void history.load()}
      className="shrink-0 border-b border-line p-2 text-xs text-ink-soft hover:text-ink roomy:h-9 roomy:p-0 roomy:hover:bg-surface-high phone:type-14 phone:min-h-11">
      {t(history.loading ? 'journal.history.loading' : 'journal.history.earlier')}
    </button>
  ) : null
  const folderSwitcher = <FolderSwitcher key={scope} scope={scope} projectId={projectId} selected={folder} rootPath={worktreePath ?? project?.workspacePath ?? ''} />
  const phonePanel = wide ? null : {
    back: { label: t(trail.back ? 'common.back' : 'conversation.panel.close'), go: trail.back ?? close },
    earlier,
  }
  usePanelRoom(aside, wide && open, fullscreen)
  /** What the bar of every tool ends with. */
  const place = fullscreen ? 'full' : !docked ? 'over' : open ? 'beside' : 'leaving'
  const frame = useMemo((): PanelFrame => ({
    place: fullscreen ? [project?.name, workspaceName].filter(Boolean).join(' · ') || null : null,
    over: canDock && !fullscreen ? {
      id: 'over', icon: docked ? <Layers2 size={18} /> : <Columns2 size={18} />, label: t(docked ? 'panel.expand' : 'panel.dock'), onSelect: () => setPanelExpanded(docked),
    } : null,
    full: {
      id: 'full', icon: fullscreen ? <Minimize size={18} /> : <Maximize size={18} />, label: t(fullscreen ? 'panel.fullscreen.exit' : 'panel.fullscreen.enter'),
      onSelect: () => setFullscreen((value) => !value),
    },
    fullscreen,
    earlier,
    // `earlier` is drawn anew at each render: what it shows is what counts.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [canDock, docked, fullscreen, project?.name, workspaceName, history, t])

  return (
    <>
    {wide && docked && open ? <span aria-hidden="true" className="tool-panel-ground" /> : null}
    <PanelFocus open={open} modal={modal} onClose={() => fullscreen ? setFullscreen(false) : setPanelOpen(false)} takesFocus={wide ? panelJustOpened : undefined} fallbackFocus={wide ? '[data-panel-toggle]' : undefined} protectEditor>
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
        if (!modPressed(event) || event.key.toLowerCase() !== 'p') return
        if (!aside.current?.contains(event.target as Node)) return
        event.preventDefault()
        event.stopPropagation()
        setQuickOpen(true)
      }}
      data-place={wide ? place : undefined}
      // No hidden overflow: it would cut the edge one takes, half of which is over the page.
      className={cx(
        wide ? 'tool-panel' : 'absolute inset-0 z-20 flex flex-col bg-canvas',
        fullscreen && 'app-layer', wide && place !== 'beside' && !fullscreen && 'shadow-pop',
        'sg-side', entered && open ? 'translate-x-0' : 'translate-x-full',
      )}
    >
      <PhonePanelProvider value={phonePanel}>
      {/* A phone has a strip under the pane instead of the rail beside it, and each pane its own bar. */}
      <div tabIndex={wide ? undefined : -1} data-panel-initial-focus={wide ? undefined : ''} data-move={trail.move ?? undefined} className={cx('flex min-h-0 flex-1', !wide && 'panel-panes')}>
        {wide ? <PanelRail active={tab} onChoose={setPanelTab}
          tools={tabs.map((entry) => ({ ...entry, state: t(TOOL_STATES[entry.tab] ?? 'panel.badge.running', { count: entry.badge }) }))} /> : null}
        <div className={wide ? 'tool-panel-body' : 'flex min-h-0 min-w-0 flex-1 flex-col'}>
      {/* The parts of a page inside would take the page's own strip and body for theirs. */}
      <PageContext value={null}>
      <PanelFrameContext value={wide ? frame : null}>
      {/*
       * Keep Files mounted behind other tabs to preserve tree expansion, scroll, and editor
       * contents without rereads.
       */}
      <div
        className={cx(
          'min-h-0 min-w-0 flex-1 overflow-hidden',
          wide ? 'flex-col' : 'pb-safe',
          tab === 'files' ? 'flex' : 'hidden',
        )}
      >
        <FilesPane key={filesScope} scope={filesScope} folder={folderSwitcher} onQuickOpen={() => setQuickOpen(true)} />
      </div>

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
        <div className={cx('min-h-0 min-w-0 flex-1', wide && 'flex flex-col')}>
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
      {tab === 'preview' ? <PreviewPane key={projectId ?? conversationId} projectId={projectId} conversationId={conversationId} /> : null}

      {tab === 'browser' && conversationId ? <BrowserPane target={{ kind: 'conversation', conversationId }} /> : null}

      {tab === 'mcp' ? <McpPane servers={mcpServers} conversationId={conversationId} agent={agent} /> : null}

      {tab === 'card' && projectId ? <CardPane projectId={projectId} cardId={cardId} onSelectCard={onSelectCard} onChange={cardActions?.change} onDetach={cardActions?.detach} detaching={cardActions?.detaching} conversationId={conversationId} /> : null}

      </PanelFrameContext>
      </PageContext>
        </div>
      </div>
      </PhonePanelProvider>
      {wide ? null : <PanelStrip tabs={PHONE_ORDER.flatMap((wanted) => tabs.find((entry) => entry.tab === wanted) ?? [])} active={tab} onChoose={trail.choose} />}

      {wide && !fullscreen ? <PanelEdge panel={aside} docked={docked} /> : null}
      <QuickOpen key={filesScope} scope={filesScope} workspaceLabel={folder?.path ?? workspaceLabel} open={open && quickOpen} onOpenChange={setQuickOpen} onSelect={(path) => openPanelFile(filesScope, path)} />
    </aside>
    </PanelFocus>
    </>
  )
})
