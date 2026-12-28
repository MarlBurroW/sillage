import type { CurrentUser } from '@sillage/protocol'
import { useQueryClient } from '@tanstack/react-query'
import { hasDraft } from './editor-documents'
import { citedFile } from './file-links'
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
    const local = citedFile(scope, path).path
    const user = client.getQueryData<CurrentUser | null>(queryKeys.auth.me())
    if (path !== local && !hasDraft(scope, path, user?.id)) path = local
    const { kind } = decodeScope(scope)
    if (user && (kind === 'project' || kind === 'conversation')) selectExplorerFolder(client, user.id, scope, null)
    // The panel may be closed or showing another folder when the link is clicked.
    restoreTabs(scope, user?.id)
    // Before the tab opens: the editor consumes the target once its file has loaded.
    if (target) requestReveal(scope, path, target)
    openTab(scope, path)
    setPanelTab('files')
    setPanelOpen(true)
    if (window.matchMedia(PHONE_LAYOUT).matches) setPanelTree(false, false)
    else revealEditor(scope)
  }
}

/** A palette also transfers keyboard focus to the file when its dialog closes. */
export function focusEditorFile(scope: WorkspaceScope, path: string): void {
  revealEditor(scope, path)
}

/** The panel may mount after the click. Only the files frame knows how much space the rail left. */
function revealEditor(scope: WorkspaceScope, focusPath?: string): void {
  const reveal = () => {
    const panel = document.querySelector<HTMLElement>('[data-panel="workspace"]')
    if (panel?.dataset.filesScope !== scope || panel.inert) return false
    if (window.matchMedia(PHONE_LAYOUT).matches) setPanelTree(false, false)
    else {
      const editor = panel.querySelector<HTMLElement>('[data-files-editor]')
      if (!editor?.clientWidth) return false
      if (getComputedStyle(editor).visibility === 'hidden') setPanelTree(false, false)
    }
    if (!focusPath) return true
    const file = Array.from(panel.querySelectorAll<HTMLElement>('[data-editor-file]'))
      .find((node) => node.dataset.editorFile === focusPath)
    if (!file) return false
    const target = file.querySelector<HTMLElement>('.cm-content') ?? file
    target.focus({ preventScroll: true })
    return document.activeElement === target
  }
  if (reveal()) return
  const observer = new MutationObserver(() => {
    if (!reveal()) return
    observer.disconnect()
    clearTimeout(timer)
  })
  const timer = setTimeout(() => observer.disconnect(), 3000)
  // Visibility changes when the overlaid tree closes, after the editor's DOM already exists.
  observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'inert', 'data-files-scope'] })
}
