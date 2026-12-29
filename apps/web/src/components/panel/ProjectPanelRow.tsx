import type { ReactNode } from 'react'
import { usePanelLayout, usePanelPresence } from '../../lib/panel'
import { SidePanel } from './lazy'

/**
 * A view of a project with the tool panel at its right: the board, the worktrees, the automations, the
 * project's settings. Its `Page` takes `className="flex-1"`; its `PageBar`, `panel`.
 */
export function ProjectPanelRow({ projectId, cardId = null, onSelectCard, tree = null, children }: {
  projectId: string
  /** The card open on the board, shown by the Card tool. */
  cardId?: string | null
  /** On the board: a card cited in that tool opens in its place. */
  onSelectCard?: (number: number) => void
  /** On the worktrees: the one whose files and changes the panel shows, read through the session living in it. */
  tree?: { scope: string; name: string; path: string } | null
  children: ReactNode
}) {
  const panel = usePanelPresence()
  const { containerRef, canDock, docked } = usePanelLayout()
  return (
    <div ref={containerRef} className="relative flex h-full overflow-clip">
      {children}
      {panel.mounted ? (
        <SidePanel projectId={projectId} open={panel.open} docked={docked} canDock={canDock} cardId={cardId} onSelectCard={onSelectCard}
          treeScope={tree?.scope} workspaceName={tree?.name} worktreePath={tree?.path} />
      ) : null}
    </div>
  )
}
