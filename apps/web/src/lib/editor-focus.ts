import type { CurrentUser } from '@sillage/protocol'
import { useQueryClient } from '@tanstack/react-query'
import { requestReveal, type RevealTarget } from './editor-reveal'
import { openTab, restoreTabs } from './editor-tabs'
import { selectExplorerFolder } from './explorer-folders'
import { setPanelOpen, setPanelTab, setPanelTree } from './panel'
import { PHONE_LAYOUT } from './viewport'
import { decodeScope, type WorkspaceScope } from './workspace-scope'
import { queryKeys } from './query-keys'

/** A link or search result belongs to the workspace where its path was resolved. */
export function useOpenPanelFile() {
  const client = useQueryClient()
  return (scope: WorkspaceScope, path: string, target?: RevealTarget | null) => {
    const user = client.getQueryData<CurrentUser | null>(queryKeys.auth.me())
    const { kind } = decodeScope(scope)
    if (user && (kind === 'project' || kind === 'conversation')) selectExplorerFolder(client, user.id, scope, null)
    // The panel may be closed or showing another folder when the link is clicked.
    restoreTabs(scope)
    // Before the tab opens: the editor consumes the target once its file has loaded.
    if (target) requestReveal(scope, path, target)
    openTab(scope, path)
    setPanelTab('files')
    setPanelOpen(true)
    const panel = document.querySelector<HTMLElement>('[data-panel="workspace"]')
    // A phone shows one of the two whatever its width, on its side too.
    if (window.matchMedia(PHONE_LAYOUT).matches || (panel && panel.clientWidth < 560)) setPanelTree(false, false)
  }
}

/** Palettes may close before the panel or its network-loaded file has appeared. */
export function focusEditorFile(scope: WorkspaceScope, path: string): void {
  const focus = () => {
    const panel = document.querySelector<HTMLElement>('[data-panel="workspace"]')
    if (panel?.dataset.filesScope !== scope) return false
    const file = Array.from(panel.querySelectorAll<HTMLElement>('[data-editor-file]'))
      .find((node) => node.dataset.editorFile === path)
    if (!file) return false
    // The tree overlays narrow panels even on desktop; keyboard selection must expose the file.
    if (panel.clientWidth < 560 || window.matchMedia(PHONE_LAYOUT).matches) setPanelTree(false, false)
    const target = file.querySelector<HTMLElement>('.cm-content') ?? file
    target.focus({ preventScroll: true })
    return document.activeElement === target
  }
  if (focus()) return
  const observer = new MutationObserver(() => {
    if (!focus()) return
    observer.disconnect()
    clearTimeout(timer)
  })
  const timer = setTimeout(() => observer.disconnect(), 3000)
  // Visibility changes when the overlaid tree closes, after the editor's DOM already exists.
  observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'inert'] })
}
