import { Files } from 'lucide-react'
import { useEffect, useRef, type ReactNode } from 'react'
import { useTranslate } from '../../lib/i18n'
import { useEditorDraftPaths } from '../../lib/editor-documents'
import { useEditorTabs } from '../../lib/editor-tabs'
import { useCurrentUser } from '../../lib/session'
import { restoreTreeWidth, setPanelTree, setTreeWidth, usePanelTree } from '../../lib/panel'
import { RESIZE_HANDLE, resizeHandle } from '../../lib/resize-handle'
import { useTreeSync } from '../../lib/tree'
import { PanelPage, usePhonePanel } from '../phone/PanelPage'
import { Button, ScreenButton, cx } from '../ui'
import { useKeptContent } from '../ui/KeptContent'
import { ActiveFile, EditorPane } from './EditorPane'
import { FileTree } from './FileTree'

/**
 * Tree and editor together. Formerly separate tabs forced leaving the tree to view files, requiring
 * defensive double-clicking and feeling like nested tabs. Below NARROW_PX they cannot fit side by
 * side: overlay the tree and close it on file selection, as on fullscreen touch panels.
 */
/** Keep aligned with the 35rem min/max container-query thresholds below. */
const NARROW_PX = 560

/** Which of the two a pane too narrow for both shows: nothing to edit leaves the tree. */
export function useFilesView(scope: string): 'tree' | 'editor' {
  const treeOpen = usePanelTree()
  const { data: user } = useCurrentUser()
  const drafts = useEditorDraftPaths(user?.id ?? '', scope)
  const { active } = useEditorTabs(scope)
  return treeOpen || (active === null && drafts.length === 0) ? 'tree' : 'editor'
}

export function FilesPane({ scope, title, folder, mark, onQuickOpen }: {
  scope: string
  /** What the bar of a phone says over the tree: the name of the pane, unless a page has its own. */
  title?: ReactNode
  /** The folder shown, or the way to choose it. */
  folder?: ReactNode
  mark?: ReactNode
  onQuickOpen?: () => void
}) {
  const t = useTranslate()
  const phone = usePhonePanel() !== null
  const view = useFilesView(scope)
  const treeOpen = usePanelTree()
  const { data: user } = useCurrentUser()
  const drafts = useEditorDraftPaths(user?.id ?? '', scope)
  const { active } = useEditorTabs(scope)
  const host = useRef<HTMLDivElement>(null)
  const column = useRef<HTMLDivElement>(null)
  // Turning a tablet or narrowing a window changes the frame: the caret, the undo history and the
  // place in the file stay with the editor.
  const { place: file, keep } = useKeptContent()

  useTreeSync(scope)
  useEffect(restoreTreeWidth, [])

  /**
   * Measure on click rather than continuous state: width only decides whether to close the column;
   * observation would rerender the tree every resize frame.
   */
  const closeIfOverlaid = () => {
    const width = host.current?.getBoundingClientRect().width ?? 0
    if (width < NARROW_PX) setPanelTree(false, false)
  }

  /**
   * Column starts at container left, so pointer x minus that edge is width. Remeasure on every
   * event because the parent panel resizes independently and window changes during dragging could
   * invalidate initial space.
   */
  const handle = resizeHandle({
    widthAt: (clientX) => clientX - (host.current?.getBoundingClientRect().left ?? 0),
    current: () => column.current?.getBoundingClientRect().width ?? null,
    apply: (width, persist) =>
      setTreeWidth(width, host.current?.getBoundingClientRect().width ?? 0, persist),
  })

  const recover = (className?: string) => drafts.length > 0 ? <div className={cx('px-2 py-1', className)}>
    <Button size="sm" variant="secondary" className="w-full" onClick={() => setPanelTree(false, false)}>
      {t('editor.drafts.recover', { count: drafts.length })}
    </Button>
  </div> : null

  return <>
    {phone ? <>
      {/* Two pages: the file opens over the tree, which waits under it at the same place. */}
      <div className={cx('min-h-0 min-w-0 flex-1', view !== 'tree' && 'hidden')}>
        <PanelPage title={title ?? t('panel.tab.files')} detail={folder} mark={mark} actions={active === null ? null : (
          <ScreenButton label={t('editor.tabs.open')} onClick={() => setPanelTree(false, false)}><Files aria-hidden /></ScreenButton>
        )}>
          <div className="min-h-0 flex-1 overflow-auto overscroll-contain py-1">
            {recover()}
            <FileTree scope={scope} onOpenFile={() => setPanelTree(false, false)} />
          </div>
        </PanelPage>
      </div>
      <div className={cx('min-h-0 min-w-0 flex-1', view !== 'editor' && 'hidden')}>
        <EditorPane scope={scope} file={file} onQuickOpen={onQuickOpen} />
      </div>
    </> : (
      // Relative positioning anchors overlaid tree columns to this frame.
      <div ref={host} className="@container relative flex min-h-0 min-w-0 flex-1">
        {treeOpen ? (
          <div
            ref={column}
            className={cx(
              'min-h-0 shrink-0 overflow-auto overscroll-contain border-r border-line py-1',
              // Place beside the editor when space permits, otherwise overlay. Add surface background
              // only when overlaid, avoiding an unexplained lighter rectangle otherwise. Clamp width
              // in CSS too for panels shrunk after dragging.
              '@min-[35rem]:w-[min(var(--tree-width,15rem),60%)]',
              '@max-[35rem]:absolute @max-[35rem]:inset-y-0 @max-[35rem]:left-0 @max-[35rem]:z-10',
              '@max-[35rem]:w-full @max-[35rem]:bg-surface @max-[35rem]:shadow-card',
            )}
          >
            {recover('@min-[35rem]:hidden')}
            <FileTree scope={scope} onOpenFile={closeIfOverlaid} />
          </div>
        ) : null}

        {/*
         * Handles only beside editors: overlays share no space and touch handles would intercept
         * scrolling mid-screen.
         */}
        {treeOpen ? (
          <div
            role="separator"
            aria-orientation="vertical"
            aria-label={t('panel.tree.resize.aria')}
            tabIndex={0}
            onPointerDown={handle.onPointerDown}
            onKeyDown={handle.onKeyDown}
            className={cx(RESIZE_HANDLE, 'relative z-10 -ml-1 shrink-0 @max-[35rem]:hidden')}
          />
        ) : null}

        {/*
         * min-w-0 prevents flex content sizing from forcing editor width onto the panel instead of
         * scrolling internally.
         */}
        <div data-files-editor className={cx('min-h-0 min-w-0 flex-1', treeOpen && '@max-[35rem]:invisible')}>
          <EditorPane scope={scope} file={file} />
        </div>
      </div>
    )}
    {keep(<ActiveFile scope={scope} />)}
  </>
}
