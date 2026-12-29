import {
  ChevronsDownUp,
  Ellipsis,
  FilePlus2,
  FolderPlus,
  FolderTree as TreeIcon,
  Loader,
  RefreshCw,
  Search,
  TextSearch,
  Upload,
  X,
} from 'lucide-react'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import type { TreeEntryDto } from '@sillage/protocol'
import { useEditorTabs } from '../../lib/editor-tabs'
import { giveFocus } from '../../lib/focus-ring'
import { useTranslate } from '../../lib/i18n'
import { setPanelTree, usePanelTree } from '../../lib/panel'
import { MOD } from '../../lib/keys'
import { useRovingIn } from '../../lib/roving-focus'
import { useRefreshTree } from '../../lib/tree'
import {
  clearSelection,
  collapseAll,
  revealPath,
  selectOnly,
  setExpanded,
  setTreeDraft,
  useTreeView,
} from '../../lib/tree-view'
import { carriesExternalFiles, enqueueUploads, registerTreeRefresh } from '../../lib/uploads'
import { usePhoneLayout } from '../../lib/viewport'
import { ContextMenu, IconButton, Menu, MenuItem, MenuSeparator, PageNotice, PageStrip, StripSearch, cx } from '../ui'
import { DeleteDialog } from './file-tree/DeleteDialog'
import { copyModifier, DRAG_TYPE, readDragged } from './file-tree/drag'
import { handleTreeKey } from './file-tree/keyboard'
import { EntryMenuItems, RootMenuItems } from './file-tree/menus'
import { entryAt } from './file-tree/rows-dom'
import { ContentResults, SearchResults } from './file-tree/SearchResults'
import { SelectionBar } from './file-tree/SelectionBar'
import { targetFolderOf } from './file-tree/shared'
import { Level } from './file-tree/TreeLevel'
import { UploadQueue } from './file-tree/UploadQueue'
import { useTreeActions } from './file-tree/useTreeActions'

/**
 * Last active file followed by selection, per scope. Outside the component so reopening the column
 * does not undo selection for a file already followed.
 */
const followed = new Map<string, string>()

/** Everything the explorer keeps, whichever way it is drawn: its search and its commands stand beside the tree on a large screen, over it on a phone. */
export function useFileTree({ scope, onOpenFile }: {
  scope: string
  /** Close the column when overlaying the editor so opened files become visible. */
  onOpenFile: () => void
}) {
  const { active: activePath, paths: openPaths } = useEditorTabs(scope)
  const [query, setQuery] = useState('')
  /** Search file contents rather than names. */
  const [inContent, setInContent] = useState(false)
  const list = useRef<HTMLDivElement>(null)
  /** Nested file-drag hover depth for outlining the whole column. */
  const [dragDepth, setDragDepth] = useState(0)
  const target = useTreeView(scope, targetFolderOf)
  const files = useTreeActions({ scope, onOpenFile, openPaths, list, onDropped: () => setDragDepth(0) })

  // Files arriving in collapsed directories have no watches: this refresh makes them appear on opening.
  const refresh = useRefreshTree(scope)
  useEffect(() => registerTreeRefresh(scope, refresh), [scope, refresh])

  // Selection follows the displayed file like desktop editors: expand and select files opened by
  // tabs or thread links so shortcuts target them.
  useEffect(() => {
    if (!activePath || followed.get(scope) === activePath) return
    followed.set(scope, activePath)
    revealPath(scope, activePath)
    selectOnly(scope, activePath, false)
  }, [scope, activePath])

  // A name input left open would come back with the column, unfocused.
  useEffect(() => () => setTreeDraft(scope, null), [scope])

  return {
    ...files, scope, refresh, query, setQuery, inContent, setInContent, list, target, dragDepth, setDragDepth,
    /** In the folder of the selected entry, or at the root. */
    create: (kind: 'file' | 'directory') => {
      // Search results replace the tree, where the name input appears.
      setQuery('')
      if (target) setExpanded(scope, target, true)
      setTreeDraft(scope, { mode: 'create', parent: target, kind })
    },
    upload: () => {
      if (target) setExpanded(scope, target, true)
      files.openPicker(target)
    },
  }
}

/** On a phone, nothing goes from line to line but the finger. */
const NOWHERE = { current: null }

export type FileTreeState = ReturnType<typeof useFileTree>

/** The line over the tree and the editor: which folder is shown, its search, a new file, and « Plus ». */
export function FilesStrip({ tree, folder, more, onQuickOpen }: {
  tree: FileTreeState
  /** The way to choose the folder. */
  folder?: ReactNode
  /** What the editor adds to « Plus ». */
  more?: ReactNode
  onQuickOpen?: () => void
}) {
  const t = useTranslate()
  const treeOpen = usePanelTree()
  const { target, inContent } = tree
  return (
    <PageStrip label={t('filetree.title')} className="files-strip">
      {folder}
      <StripSearch value={tree.query} label={t(inContent ? 'filetree.content.placeholder' : 'filetree.search.label')} placeholder={t(inContent ? 'filetree.content.placeholder' : 'filetree.search.placeholder')}
        onChange={(value) => {
          tree.setQuery(value)
          // What it finds shows in the tree's place.
          if (value && !treeOpen) setPanelTree(true, false)
        }}
        onKeyDown={(event) => {
          if (event.key !== 'ArrowDown') return
          event.preventDefault()
          giveFocus(tree.actions.rows()[0] ?? tree.list.current?.querySelector<HTMLElement>('.tree-line'))
        }} />
      <IconButton size="sm" label={t('filetree.content.toggle')} aria-pressed={inContent} onClick={() => tree.setInContent(!inContent)}><TextSearch size={16} /></IconButton>
      {/* The tooltip names where it goes, which follows the selection. */}
      <IconButton size="sm" label={target ? t('filetree.header.newFileIn', { folder: target }) : t('filetree.root.newFile')} onClick={() => tree.create('file')}><FilePlus2 size={16} /></IconButton>
      <Menu trigger={<IconButton size="sm" label={t('filetree.header.more')}>{tree.busy ? <Loader size={16} className="animate-spin" /> : <Ellipsis size={16} />}</IconButton>}>
        <MenuItem opensField icon={<FolderPlus size={16} />} onSelect={() => tree.create('directory')}>{target ? t('filetree.header.newFolderIn', { folder: target }) : t('filetree.root.newFolder')}</MenuItem>
        <MenuItem icon={<Upload size={16} />} onSelect={tree.upload}>{target ? t('filetree.header.uploadIn', { folder: target }) : t('filetree.root.upload')}</MenuItem>
        <MenuSeparator />
        {onQuickOpen ? <MenuItem icon={<Search size={16} />} shortcut={`${MOD} P`} onSelect={onQuickOpen}>{t('editor.quickOpen.title')}</MenuItem> : null}
        <MenuItem icon={<ChevronsDownUp size={16} />} onSelect={() => collapseAll(tree.scope)}>{t('filetree.header.collapse')}</MenuItem>
        <MenuItem icon={<RefreshCw size={16} />} onSelect={tree.refresh}>{t('filetree.header.refresh')}</MenuItem>
        <MenuItem icon={<TreeIcon size={16} />} onSelect={() => setPanelTree(!treeOpen)}>{t(treeOpen ? 'panel.tree.hide' : 'panel.tree.show')}</MenuItem>
        {more}
      </Menu>
    </PageStrip>
  )
}

/** The tree, or what the search found, and all that happens to its files: drops, uploads, menus, questions. */
export function TreeBody({ tree, head, children }: { tree: FileTreeState; head?: ReactNode; children?: ReactNode }) {
  const t = useTranslate()
  const phone = usePhoneLayout()
  const {
    scope, actions, error, notice, setNotice, pendingDelete, setPendingDelete, deleteEntries, picker, uploadInto,
    query, setQuery, inContent, list, dragDepth, setDragDepth, refresh,
  } = tree
  const typeahead = useRef({ text: '', at: 0 })
  // The selection goes with the arrows: its line is the one they left, and the one Tab comes back to.
  useRovingIn(phone ? NOWHERE : list, { items: '[data-tree-path], .tree-line, .tree-source button', answering: '[data-tree-path]', current: '[data-tree-path][aria-selected=true]' })
  /** Row the tree's menu opens for, or null for the empty space (the root). */
  const [menuEntry, setMenuEntry] = useState<TreeEntryDto | null>(null)
  const searching = query.trim().length >= 2
  const rootItems = (
    <RootMenuItems
      actions={actions}
      onCreate={(kind) => {
        // Search results replace the tree, where the name input appears.
        setQuery('')
        setTreeDraft(scope, { mode: 'create', parent: '', kind })
      }}
      onRefresh={refresh}
    />
  )

  return (
    // The entire column accepts files: hitting a 28-pixel row is difficult with mouse and
    // impractical by touch. Drops outside directories target workspace root.
    <div
      className={cx(
        // Full-height column keeps uploads at the bottom rather than after files and accepts drops
        // below the last row too.
        'relative flex min-h-full flex-col',
        dragDepth > 0 && 'outline-2 -outline-offset-2 outline-dashed outline-accent',
      )}
      onDragEnter={(event) => {
        if (!carriesExternalFiles(event.dataTransfer)) return
        event.preventDefault()
        setDragDepth((depth) => depth + 1)
      }}
      onDragLeave={(event) => {
        if (!carriesExternalFiles(event.dataTransfer)) return
        setDragDepth((depth) => Math.max(0, depth - 1))
      }}
      onDragOver={(event) => {
        const external = carriesExternalFiles(event.dataTransfer)
        if (!external && !event.dataTransfer.types.includes(DRAG_TYPE)) return
        // Without preventDefault the browser rejects the drop and opens the file in place of the page.
        event.preventDefault()
        event.dataTransfer.dropEffect = external || copyModifier(event) ? 'copy' : 'move'
      }}
      onDrop={(event) => {
        setDragDepth(0)
        if (carriesExternalFiles(event.dataTransfer)) {
          event.preventDefault()
          actions.onDrop('', event.dataTransfer)
          return
        }
        // Entries dropped outside rows move to root, like a desktop.
        const dragged = readDragged(event, scope)
        if (!dragged) return
        event.preventDefault()
        actions.onTransfer(dragged, '', copyModifier(event) ? 'copy' : 'move')
      }}
    >
      {/* File picker for touch and keyboard: mobile lacks drag-and-drop, which cannot be the only upload route. */}
      <input
        ref={picker}
        type="file"
        multiple
        className="hidden"
        onChange={(event) => {
          const files = Array.from(event.target.files ?? [])
          enqueueUploads(scope, uploadInto, files.map((file) => ({ file, relativePath: file.name })))
          // Reset so dropping the same file again emits an event.
          event.target.value = ''
        }}
      />

      {head}

      {phone ? <SelectionBar actions={actions} /> : null}

      {phone ? <>
      {error ? (
        <p className="mx-2 mb-1 sg-notice sg-notice-critical px-2 py-1 text-xs">
          {error instanceof Error ? error.message : t('filetree.error.generic')}
        </p>
      ) : null}

      {notice ? (
        <p
          role={notice.tone === 'critical' ? 'alert' : 'status'}
          className={cx(
            'mx-2 mb-1 flex items-start gap-1.5 px-2 py-1 text-xs',
            notice.tone === 'critical'
              ? 'sg-notice sg-notice-critical'
              : 'rounded border border-line bg-sunken text-ink-soft',
          )}
        >
          <span className="min-w-0 flex-1">{notice.text}</span>
          <button
            type="button"
            onClick={() => setNotice(null)}
            aria-label={t('uploads.dismiss')}
            className="shrink-0 rounded p-0.5 opacity-70 hover:opacity-100"
          >
            <X size={11} />
          </button>
        </p>
      ) : null}
      </> : <>
        {error ? <PageNotice tone="critical">{error instanceof Error ? error.message : t('filetree.error.generic')}</PageNotice> : null}
        {notice ? <PageNotice tone={notice.tone === 'critical' ? 'critical' : 'info'} action={<IconButton size="sm" label={t('uploads.dismiss')} onClick={() => setNotice(null)}><X size={16} /></IconButton>}>{notice.text}</PageNotice> : null}
      </>}

      {/*
       * Search replaces rather than filters the tree: opening/closing directories around matches
       * would lose context, and clearing must restore expanded levels unchanged.
       */}
      {/*
       * One menu for the whole tree, for the row under the pointer. A menu per row (plus the …
       * dropdown and its tooltip) took about half a second to mount for a thousand rows. The row
       * is read from the event before the menu opens: right-click, long press, the context-menu
       * key, or a row's … button, which opens it in place.
       */}
      <ContextMenu
        title={menuEntry?.name}
        itemAt={(target) => target.closest('[data-tree-entry]') ?? target.closest('[data-tree-path]')}
        trigger={
          <div
            ref={list}
            className="flex flex-1 flex-col"
            onKeyDown={(event) => handleTreeKey(event, actions, typeahead.current)}
            onContextMenu={(event) => setMenuEntry(entryAt(event.target))}
          >
            {searching && inContent ? (
              <ContentResults scope={scope} query={query} actions={actions} />
            ) : searching ? (
              <SearchResults scope={scope} query={query} actions={actions} />
            ) : (
              <Level path="" depth={0} expanded actions={actions} />
            )}
            {/*
             * Empty space below the entries: its menu aims at the root, like a desktop explorer.
             * Creating there used to require clearing the selection so header buttons would target
             * it. Clicking it clears selection.
             */}
            <div data-tree-background className="min-h-10 flex-1" onClick={() => clearSelection(scope)} />
          </div>
        }
      >
        {menuEntry ? (
          <EntryMenuItems entry={menuEntry} actions={actions} />
        ) : rootItems}
      </ContextMenu>
      {children}

      <UploadQueue scope={scope} />
      {phone ? null : <SelectionBar actions={actions} />}

      <DeleteDialog
        pending={pendingDelete}
        onClose={() => setPendingDelete(null)}
        onConfirm={deleteEntries}
      />
    </div>
  )
}
