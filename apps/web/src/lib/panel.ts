import { useCallback, useEffect, useLayoutEffect, useState, useSyncExternalStore } from 'react'
import { BESIDE_FROM, wantedFrom, type WantedWidth } from './panel-width'
import { rootScale } from './root-scale'
import { PHONE_LAYOUT } from './viewport'

/**
 * Right-side panel state shared outside React. Same structure and rationale as `sidebar.ts`: the
 * conversation header holds the toggle while the panel lives beside the thread, so passing props
 * would cross the entire view for a single boolean.
 */

const OPEN_KEY = 'sillage.panelOpen'
/** Over the page and beside it, the panel has not the same room: two widths, kept apart. */
const WIDTH_KEY = 'sillage.sheetWidth'
const DOCKED_WIDTH_KEY = 'sillage.panelDockedWidth'
const EXPANDED_KEY = 'sillage.panelExpanded'
const TREE_KEY = 'sillage.panelTree'
const TREE_WIDTH_KEY = 'sillage.treeWidth'

let open = localStorage.getItem(OPEN_KEY) === '1'
/**
 * Where the panel passes over the thread, closed at first, whatever layout the reader keeps: in
 * focus mode, in a session brought to the foreground of the wall, and on a phone, where it covers
 * the whole conversation the app was opened for. The first two never overwrite that layout.
 */
type PanelOverlayOwner = 'concentration' | 'wall' | 'phone'
const overlayOwners = new Set<PanelOverlayOwner>()
/** Open state of that overlay, or null where the saved layout applies. */
let overlayOpen: boolean | null = null
/** Asked for once more, it closes: what it passes over is another thread. */
export function setPanelOverlay(owner: PanelOverlayOwner, active: boolean): void {
  if (active) overlayOwners.add(owner)
  else if (!overlayOwners.delete(owner)) return
  const next = overlayOwners.size > 0 ? false : null
  if (next === overlayOpen) return
  overlayOpen = next
  for (const listener of listeners) listener()
}
let expanded = localStorage.getItem(EXPANDED_KEY) === '1'
const listeners = new Set<() => void>()

// Before the first render, which would otherwise show the panel for one frame. The bar of a page reads
// this file, and tests draw one without a screen.
const phoneLayout = typeof window === 'undefined' ? undefined : window.matchMedia?.(PHONE_LAYOUT)
setPanelOverlay('phone', phoneLayout?.matches ?? false)
phoneLayout?.addEventListener('change', () => {
  // Resized with the panel in sight: it stays there, in its other shape. A card of the board has its own on a phone.
  const shown = isPanelOpen() && !lentFrom
  setPanelOverlay('phone', phoneLayout.matches)
  if (shown) setPanelOpen(true)
})

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function setPanelExpanded(next: boolean): void {
  expanded = next
  localStorage.setItem(EXPANDED_KEY, next ? '1' : '0')
  for (const notify of listeners) notify()
}

/**
 * Whether the panel stands beside a page or lies over it, told by the room the page and the panel
 * share. A page that takes a panel puts `containerRef` on the row holding both: a flex box, and the
 * one the panel is positioned in.
 */
export function usePanelLayout() {
  const [width, setWidth] = useState(0)
  const isExpanded = useSyncExternalStore(subscribe, () => expanded || overlayOpen !== null, () => false)
  const overlay = useSyncExternalStore(subscribe, () => overlayOpen !== null, () => false)
  const containerRef = useCallback((node: HTMLDivElement | null) => {
    if (!node) return
    setWidth(node.clientWidth)
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setWidth(entry.contentRect.width)
    })
    observer.observe(node)
    return () => observer.disconnect()
  }, [])
  const canDock = width >= BESIDE_FROM * rootScale() && !overlay
  return { containerRef, canDock, docked: canDock && !isExpanded }
}

/** Open state outside React, for handlers attached once. */
export function isPanelOpen(): boolean {
  return overlayOpen ?? open
}

export function usePanelOpen(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => overlayOpen ?? open,
    () => false,
  )
}

/**
 * How long a closed panel stays mounted, so that its exit plays: longer than its slide (`.sg-side`
 * in overlays.css) and than the way out left by a finger (`exitTime` in use-sheet-drag.ts). The page
 * has its whole width back from the first frame: a panel on its way out is over it, not beside it.
 */
export const PANEL_LINGER_MS = 360

/**
 * Panel presence in the document, separate from its open state. It stays mounted while sliding out,
 * then disappears: live terminals and tree requests should not remain behind a closed panel.
 */
export function usePanelPresence(): { mounted: boolean; open: boolean } {
  const open = usePanelOpen()
  const [mounted, setMounted] = useState(open)

  useEffect(() => {
    if (open) {
      setMounted(true)
      return
    }

    const timer = setTimeout(() => setMounted(false), PANEL_LINGER_MS)
    return () => clearTimeout(timer)
  }, [open])

  return { mounted, open }
}

/** Panels on the page, on their way out included. */
let drawn = 0

/** Called by the panel: it is there, with its own key. */
export function useDrawsPanel(): void {
  // Before the first picture of the panel, so that the page's key leaves as the panel's stands in its place.
  useLayoutEffect(() => {
    drawn += 1
    for (const listener of listeners) listener()
    return () => {
      drawn -= 1
      for (const listener of listeners) listener()
    }
  }, [])
}

/**
 * Open, and there. Between the two its code may still be on its way: the key pressed keeps its place
 * until then, or the whole bar would move under the pointer for nothing one can see.
 */
export function usePanelInPlace(): boolean {
  return useSyncExternalStore(subscribe, () => isPanelOpen() && drawn > 0, () => false)
}

let fetchPanel = () => {}

/** Where the panel's code comes from, told by the file that draws it: the bars that hold its key must not bring it along. */
export function panelComesFrom(fetch: () => void): void {
  fetchPanel = fetch
}

/** Somebody reaches for the panel: its code starts coming before the press. */
export function panelAhead(): void {
  fetchPanel()
}

/** Somebody has just opened it: it takes the focus once, and not when a page comes back with it. */
let justOpened = false

export function panelJustOpened(): boolean {
  const was = justOpened
  justOpened = false
  return was
}

export function setPanelOpen(next: boolean): void {
  if (overlayOpen !== null) {
    if (overlayOpen === next) return
    overlayOpen = next
    justOpened = next
    // The one panel of a phone: only a launch ignores how it was left.
    if (overlayOwners.size === 1 && overlayOwners.has('phone')) keepOpen(next)
    for (const listener of listeners) listener()
    return
  }
  if (next === open) return
  justOpened = next
  keepOpen(next)
  for (const listener of listeners) listener()
}

function keepOpen(next: boolean): void {
  open = next
  localStorage.setItem(OPEN_KEY, next ? '1' : '0')
}

export type PanelTab = 'files' | 'git' | 'history' | 'terminals' | 'actions' | 'agents' | 'mcp' | 'card' | 'browser' | 'preview'

/**
 * Displayed tab and selected subagent. Stored here because the thread controls them: opening a diff
 * file switches to Files, and clicking a banner subagent must open the panel, choose its tab, and
 * select the subagent in one action.
 */
/**
 * Kept per browser tab across reloads: a reload put the Browser tab someone was driving back on
 * Files (audit of card #234, n°15). Session storage, so a new browser tab still opens on Files.
 */
const TAB_KEY = 'sillage.panel.tab'
const PANEL_TABS: readonly PanelTab[] = ['files', 'git', 'history', 'terminals', 'actions', 'agents', 'mcp', 'card', 'browser', 'preview']
function storedTab(): PanelTab {
  try {
    const value = sessionStorage.getItem(TAB_KEY)
    return PANEL_TABS.includes(value as PanelTab) ? value as PanelTab : 'files'
  } catch {
    return 'files'
  }
}
function storeTab(value: PanelTab): void {
  try {
    sessionStorage.setItem(TAB_KEY, value)
  } catch {
    // Storage refused (private mode): the tab is simply not kept across a reload.
  }
}

let tab: PanelTab = storedTab()
let subAgentId: string | null = null

export function usePanelTab(): PanelTab {
  return useSyncExternalStore(
    subscribe,
    () => tab,
    () => 'files' as const,
  )
}

export function setPanelTab(next: PanelTab): void {
  if (next === tab) return
  // Another tool, chosen by hand: the panel is one's own again, open as it stands.
  if (lentFrom) {
    lentFrom = null
    keepOpen(open)
  }
  tab = next
  storeTab(next)
  // Clicking the tab means show subagents rather than reopen the previously viewed one: selection
  // survives thread navigation but not switching tabs. Likewise, returning to Git shows the
  // repository rather than the previously selected turn.
  subAgentId = null
  checkpointKey = null
  reviewGuideId = null
  for (const listener of listeners) listener()
}

/** What the panel goes back to once the board takes its card away; null when it shows none. */
let lentFrom: { tab: PanelTab; open: boolean } | null = null

/**
 * Has the panel show something for as long as a page is there: the card one opens on the board. Nothing
 * of it is written down, so that another page, another browser tab or a reload elsewhere finds the panel
 * as it was left, not open on a card tool that has no card.
 */
export function lendPanel(next: PanelTab): void {
  if (overlayOpen !== null) {
    setPanelTab(next)
    setPanelOpen(true)
    return
  }
  if (open && tab === next) return
  lentFrom ??= { tab, open }
  justOpened ||= !open
  open = true
  tab = next
  for (const listener of listeners) listener()
}

/** The panel as it was before `lendPanel`; closed meanwhile, it stays closed. */
export function returnPanel(): void {
  const before = lentFrom
  if (!before) return
  lentFrom = null
  open &&= before.open
  tab = before.tab
  for (const listener of listeners) listener()
}

/**
 * Turn whose changes the Git tab displays, selected from the thread. Stored here for the same
 * reason as subagent selection: a single thread action must open the panel, choose the tab, and
 * select the turn.
 */
let checkpointKey: string | null = null
/** File of it the thread was clicked on: open there, and in sight. A new object each time, so that the same file asked again shows again. */
let checkpointFile: { path: string } | null = null
/** Guided review shown in the Git tab, selected the same way. One or the other, never both. */
let reviewGuideId: string | null = null

export function usePanelCheckpoint(): string | null {
  return useSyncExternalStore(
    subscribe,
    () => checkpointKey,
    () => null,
  )
}

export function usePanelCheckpointFile(): { path: string } | null {
  return useSyncExternalStore(subscribe, () => checkpointFile, () => null)
}

/** Show a turn's changes in the Git tab with the panel open, on one of its files if asked. */
export function showCheckpoint(key: string, path?: string): void {
  setPanelOpen(true)
  tab = 'git'
  storeTab(tab)
  subAgentId = null
  checkpointKey = key
  checkpointFile = path === undefined ? null : { path }
  reviewGuideId = null
  for (const listener of listeners) listener()
}

export function usePanelReviewGuide(): string | null {
  return useSyncExternalStore(subscribe, () => reviewGuideId, () => null)
}

/** Show a guided review in the Git tab with the panel open. */
export function showReviewGuide(id: string): void {
  setPanelOpen(true)
  tab = 'git'
  storeTab(tab)
  subAgentId = null
  checkpointKey = null
  reviewGuideId = id
  for (const listener of listeners) listener()
}

export function clearReviewGuide(): void {
  if (reviewGuideId === null) return
  reviewGuideId = null
  for (const listener of listeners) listener()
}

/** Open the conversation's live browser, from a browser tool call in the thread. */
export function showBrowser(): void {
  setPanelOpen(true)
  tab = 'browser'
  storeTab(tab)
  subAgentId = null
  checkpointKey = null
  reviewGuideId = null
  for (const listener of listeners) listener()
}

/**
 * Port the Preview tab should show, asked from the thread. Kept here for the same reason as the
 * selected subagent: one click opens the panel, picks the tab and the port.
 */
let previewRequest: { port: number; path: string | null } | null = null

export function usePanelPreviewRequest(): { port: number; path: string | null } | null {
  return useSyncExternalStore(subscribe, () => previewRequest, () => null)
}

/** Open a dev server's preview, from the thread's reminder line or a terminal link, on `path` when given. */
export function showPreview(port: number, path: string | null = null): void {
  setPanelOpen(true)
  tab = 'preview'
  storeTab(tab)
  subAgentId = null
  checkpointKey = null
  reviewGuideId = null
  // A new object each time: asking again for the same page must still take effect.
  previewRequest = { port, path }
  for (const listener of listeners) listener()
}

export function clearCheckpoint(): void {
  if (checkpointKey === null) return
  checkpointKey = null
  reviewGuideId = null
  for (const listener of listeners) listener()
}

/**
 * Terminal to select when it next appears in the list: an action just opened it, and the terminal
 * panel must update its own selection accordingly.
 */
let focusedTerminal: string | null = null

export function useFocusedTerminal(): string | null {
  return useSyncExternalStore(
    subscribe,
    () => focusedTerminal,
    () => null,
  )
}

/** Open the panel on a specific terminal from anywhere in the view. */
export function showTerminal(id: string): void {
  focusedTerminal = id
  tab = 'terminals'
  storeTab(tab)
  setPanelOpen(true)
  for (const listener of listeners) listener()
}

/** The terminal panel has applied the requested selection. */
export function clearFocusedTerminal(): void {
  focusedTerminal = null
}

/** Spawning call of the selected subagent, or null for the list. */
export function useSelectedSubAgent(): string | null {
  return useSyncExternalStore(
    subscribe,
    () => subAgentId,
    () => null,
  )
}

/** Open the panel on a subagent thread from anywhere in the view. */
export function showSubAgent(id: string): void {
  subAgentId = id
  tab = 'agents'
  storeTab(tab)
  // After both assignments: `setPanelOpen` notifies subscribers, which must find the tab and
  // selection already set.
  setPanelOpen(true)
  for (const listener of listeners) listener()
}

/**
 * The Agents pane selection also opens workflows, which have no spawning call of their own to
 * select: a prefixed id keeps a single selection, so going back and switching conversations reset
 * them like a subagent.
 */
const WORKFLOW_PREFIX = 'workflow:'
const WORKFLOW_AGENT_PREFIX = 'workflow-agent:'

/** Open the panel on one workflow: its phases, and agents whose threads can be opened. */
export function showWorkflow(taskId: string): void {
  showSubAgent(WORKFLOW_PREFIX + taskId)
}

/** Open the panel on a workflow agent's thread. */
export function showWorkflowAgent(agentId: string): void {
  showSubAgent(WORKFLOW_AGENT_PREFIX + agentId)
}

type AgentsSelection =
  | { kind: 'subagent'; id: string }
  | { kind: 'workflow'; taskId: string }
  | { kind: 'workflow-agent'; agentId: string }

export function parseAgentsSelection(id: string): AgentsSelection {
  if (id.startsWith(WORKFLOW_AGENT_PREFIX)) return { kind: 'workflow-agent', agentId: id.slice(WORKFLOW_AGENT_PREFIX.length) }
  if (id.startsWith(WORKFLOW_PREFIX)) return { kind: 'workflow', taskId: id.slice(WORKFLOW_PREFIX.length) }
  return { kind: 'subagent', id }
}

/** Open the panel on the subagent and background work list, where workflows show their agents. */
export function showAgentList(): void {
  subAgentId = null
  tab = 'agents'
  storeTab(tab)
  setPanelOpen(true)
  for (const listener of listeners) listener()
}

/**
 * Return to the list. Also called on conversation changes: a spawning call exists only in its own
 * thread, so retaining the selection would display an empty thread.
 */
export function clearSubAgent(): void {
  if (subAgentId === null) return
  subAgentId = null
  for (const listener of listeners) listener()
}

/**
 * The width a person gave the panel beside a page, null for the standard one and « large » for the one
 * that follows the window. Published as a CSS variable, as the column's: dragging emits an event per
 * frame, and rendering the panel each time would make it stick. Written down only on release.
 */
let dockedWidth: WantedWidth = null
/** The same over the page. */
let overWidth: number | null = null

const kept = (key: string): WantedWidth => {
  const value = localStorage.getItem(key)
  if (value === 'large') return value
  const width = Number(value)
  return Number.isFinite(width) && width > 0 ? width : null
}

/** How it is drawn is in panel.css, which keeps it within the room there is whatever is asked. */
function publish(): void {
  const style = document.documentElement.style
  const set = (name: string, value: string | null) => { if (value === null) style.removeProperty(name); else style.setProperty(name, value) }
  // `largeWidth` in CSS, of a page the panel shares its row with.
  set('--panel-beside', dockedWidth === null ? null : dockedWidth === 'large' ? 'calc(100% - clamp(26rem, 100% - 55rem, 45rem))' : `${dockedWidth / 16}rem`)
  set('--panel-over', overWidth === null ? null : `${overWidth / 16}rem`)
}

/** In pixels of a root of 16, beside a page (and its panel) `page` wide. */
export function setDockedPanelWidth(width: number, page: number, persist: boolean): void {
  dockedWidth = wantedFrom(width, page)
  publish()
  if (!persist) return
  if (dockedWidth === null) localStorage.removeItem(DOCKED_WIDTH_KEY)
  else localStorage.setItem(DOCKED_WIDTH_KEY, String(dockedWidth))
}

/** Null gives back the width it has over a page at first. */
export function setPanelWidth(width: number | null, persist: boolean): void {
  overWidth = width === null ? null : Math.round(width)
  publish()
  if (!persist) return
  if (overWidth === null) localStorage.removeItem(WIDTH_KEY)
  else localStorage.setItem(WIDTH_KEY, String(overWidth))
}

export function restorePanelWidth(): void {
  dockedWidth = kept(DOCKED_WIDTH_KEY)
  const over = kept(WIDTH_KEY)
  overWidth = over === 'large' ? null : over
  publish()
}

/**
 * Tree column in the Files tab. A setting rather than a tab: tree and editor form one view, and
 * collapsing the tree gives space back to the editor without switching context. In a narrow panel
 * it overlays the editor and closes when a file is selected.
 */
let treeOpen = localStorage.getItem(TREE_KEY) !== '0'

export function usePanelTree(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => treeOpen,
    () => true,
  )
}

/**
 * Set `persist` to false for automatic narrow-panel closure: available space imposes it rather than
 * user choice. Saving it would keep the tree collapsed on returning to a large screen.
 */
export function setPanelTree(next: boolean, persist = true): void {
  if (next === treeOpen) return
  treeOpen = next
  if (persist) localStorage.setItem(TREE_KEY, next ? '1' : '0')
  for (const listener of listeners) listener()
}

/** Below this width a filename no longer fits beside its icon. */
const MIN_TREE_WIDTH = 150

/** Space reserved for the editor: any less makes a code line unreadable. */
const MIN_EDITOR_WIDTH = 220

/** Original column width before it became adjustable. */
const DEFAULT_TREE_WIDTH = 240

/**
 * Maximum fraction of the container the column may occupy. Keep in sync with `FilesPane`'s
 * `min(var(--tree-width,15rem),60%)`. CSS protects the editor when the panel shrinks afterward;
 * this limit prevents saving a width larger than displayed, which would make the column jump when
 * widened again.
 */
const MAX_TREE_SHARE = 0.6

/**
 * Tree column width published as a CSS variable. `available` is the width of the tree/editor
 * container, not the window: the enclosing panel resizes independently and alone knows the
 * available space.
 */
export function setTreeWidth(px: number, available: number, persist: boolean): number {
  const max = Math.max(
    MIN_TREE_WIDTH,
    Math.min(available * MAX_TREE_SHARE, available - MIN_EDITOR_WIDTH),
  )
  const width = Math.round(Math.min(max, Math.max(MIN_TREE_WIDTH, px)))
  document.documentElement.style.setProperty('--tree-width', `${width}px`)
  if (persist) localStorage.setItem(TREE_WIDTH_KEY, String(width))
  return width
}

export function restoreTreeWidth(): void {
  const stored = Number(localStorage.getItem(TREE_WIDTH_KEY))
  const width = Number.isFinite(stored) && stored > 0 ? stored : DEFAULT_TREE_WIDTH
  // Unlike dragging, no upper bound here: the panel has not been laid out yet. The column's CSS
  // prevents a width saved on a large screen from squeezing the editor in a narrow panel.
  document.documentElement.style.setProperty(
    '--tree-width',
    `${Math.max(MIN_TREE_WIDTH, width)}px`,
  )
}
