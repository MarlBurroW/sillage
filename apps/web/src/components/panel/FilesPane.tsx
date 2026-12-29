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
import { ActiveFile, EditorMore, EditorPane } from './EditorPane'
import { FilesStrip, TreeBody, useFileTree } from './FileTree'
import { PhoneFileTree } from './PhoneFileTree'

/** Which of the two a phone shows: nothing to edit leaves the tree. */
export function useFilesView(scope: string): 'tree' | 'editor' {
  const treeOpen = usePanelTree()
  const { data: user } = useCurrentUser()
  const drafts = useEditorDraftPaths(user?.id ?? '', scope)
  const { active } = useEditorTabs(scope)
  return treeOpen || (active === null && drafts.length === 0) ? 'tree' : 'editor'
}

/**
 * The tree and the editor together, so that going through files never means leaving the one being
 * read. Side by side from 560 px of panel, one above the other under it (panel.css); a phone has two
 * pages instead.
 */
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
  const { data: user } = useCurrentUser()
  const drafts = useEditorDraftPaths(user?.id ?? '', scope)
  const { active } = useEditorTabs(scope)
  // Turning a tablet or narrowing a window changes the frame: the caret, the undo history and the
  // place in the file stay with the editor.
  const { place: file, keep } = useKeptContent()

  useTreeSync(scope)
  const recover = drafts.length > 0 ? <div className="px-2 py-1">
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
            {recover}
            <PhoneFileTree scope={scope} onOpenFile={() => setPanelTree(false, false)} />
          </div>
        </PanelPage>
      </div>
      <div className={cx('min-h-0 min-w-0 flex-1', view !== 'editor' && 'hidden')}>
        <EditorPane scope={scope} file={file} onQuickOpen={onQuickOpen} />
      </div>
    </> : <Explorer scope={scope} title={title} folder={folder} file={file} onQuickOpen={onQuickOpen} />}
    {keep(<ActiveFile scope={scope} />)}
  </>
}

/** The same beside a page, or on a page of its own. */
function Explorer({ scope, title, folder, file, onQuickOpen }: { scope: string; title?: ReactNode; folder?: ReactNode; file: ReactNode; onQuickOpen?: () => void }) {
  const t = useTranslate()
  const treeOpen = usePanelTree()
  const tree = useFileTree({ scope, onOpenFile: noop })
  const { data: user } = useCurrentUser()
  const drafts = useEditorDraftPaths(user?.id ?? '', scope)
  const { paths } = useEditorTabs(scope)
  const host = useRef<HTMLDivElement>(null)
  const column = useRef<HTMLDivElement>(null)
  useEffect(restoreTreeWidth, [])

  /**
   * The column starts at the left of the frame, so its width is how far the pointer is from there.
   * Measured at each event: the panel around changes size on its own.
   */
  const handle = resizeHandle({
    widthAt: (clientX) => clientX - (host.current?.getBoundingClientRect().left ?? 0),
    current: () => column.current?.getBoundingClientRect().width ?? null,
    apply: (width, persist) => setTreeWidth(width, host.current?.getBoundingClientRect().width ?? 0, persist),
  })

  return (
    <PanelPage title={typeof title === 'string' ? title : t('panel.tab.files')}>
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <FilesStrip tree={tree} folder={folder} onQuickOpen={onQuickOpen} more={user ? <EditorMore scope={scope} userId={user.id} /> : null} />
        <div className="files-frame">
          <div ref={host} data-tree={treeOpen || undefined} data-bare={paths.length === 0 && drafts.length === 0 ? '' : undefined} className="files">
            {treeOpen ? <>
              <div ref={column} className="files-tree"><TreeBody tree={tree} /></div>
              {/* Only side by side: one above the other, they share the height. */}
              <div role="separator" aria-orientation="vertical" aria-label={t('panel.tree.resize.aria')} tabIndex={0}
                onPointerDown={handle.onPointerDown} onKeyDown={handle.onKeyDown} className={cx(RESIZE_HANDLE, 'files-grip')} />
            </> : null}
            <div data-files-editor className="files-editor"><EditorPane scope={scope} file={file} /></div>
          </div>
        </div>
      </div>
    </PanelPage>
  )
}

/** The tree stays where it is when a file opens: they are both in sight. */
const noop = () => {}
