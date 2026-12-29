import { formatBytes } from '../../lib/format'
import { ShowOnDiskItem } from '../NativeFiles'
import { desktopFiles, openOnDisk, revealLabel, showOnDisk } from '../../lib/native-open'
import { PanelEmptyState } from './PanelEmptyState'
import { Tooltip, TooltipButton } from '../ui/Tooltip'
import { AppWindow, FileBox, Files, FolderSearch, Check, ChevronDown, ClipboardCopy, Code2, CornerDownRight, Download, Ellipsis, Eye, FileCode, FileDiff, FileWarning, FolderTree, Loader, MessageSquareQuote, Pin, RotateCcw, Save, Search, WrapText, X } from 'lucide-react'
import { Suspense, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { lazyWithReload } from '../../lib/lazy-reload'
import {
  desktopFileAction,
  OPENABLE_MODEL_EXTENSIONS,
  VIEWABLE_DOCUMENT_TYPES,
  VIEWABLE_IMAGE_TYPES,
  VIEWABLE_MEDIA_TYPES,
} from '@sillage/protocol'
import { ask } from '../../lib/ask'
import { useEditorDocument, useEditorDraftPaths } from '../../lib/editor-documents'
import { clearReveal, useReveal } from '../../lib/editor-reveal'
import { citeInComposer, newCitation } from '../../lib/code-citations'
import { useComposerAvailable } from '../../lib/composer-ref'
import { useCurrentUser } from '../../lib/session'
import {
  activateTab,
  closeOtherTabs,
  closeTab,
  openTab,
  pinTab,
  reorderTabs,
  restoreTabs,
  useEditorTabs,
} from '../../lib/editor-tabs'
import { fileIconUrl } from '../../lib/file-icons'
import { languageFromPath } from '../../lib/highlight'
import { downloadFile, rawFileUrl } from '../../lib/files-io'
import { copyText } from '../../lib/clipboard'
import { useTranslate } from '../../lib/i18n'
import { MOD, modPressed } from '../../lib/keys'
import { editorWrap, isMarkdownPath, isSvgPath, markdownView, svgView } from '../../lib/editor-preferences'
import { wsClient } from '../../lib/ws-client'
import { ImageGallery } from '../chat/ImageGallery'
import { Markdown } from '../chat/Markdown'
import { FileLinkContext } from '../../lib/file-links'
import { setPanelTree, usePanelTree } from '../../lib/panel'
import { PanelPage, usePhonePanel } from '../phone/PanelPage'
import { Banner, Button, ContextMenu, ContextMenuItem, ContextMenuSeparator, CutText, IconButton, KeyTip, LoadFailed, Menu, MenuCheckboxItem, MenuItem, MenuLabel, MenuSeparator, MenuSub, PageNotice, ScreenButton, StateTile, cx, useFinePointer } from '../ui'
import { CodeEditor, type CodeEditorHandle } from './CodeEditor'
import { indentationOf, lineBreakOf } from './editor-setup'
import { MediaView } from './MediaView'
import { ToolBones } from './ToolLine'

/** Lazy-load the viewer because three exceeds the rest of the app's size. */
const ModelView = lazyWithReload(() => import('./ModelView').then((m) => ({ default: m.ModelView })))

/** Tab drag transfer type distinct from explorer entries. */
const TAB_DRAG_TYPE = 'application/x-sillage-tab'

interface EditorPaneProps {
  scope: string
  /** Where `ActiveFile` shows: it outlives this frame, which a phone and a wide screen draw differently. */
  file: ReactNode
  onQuickOpen?: () => void
}

/** Open tabs above the active file. */
export function EditorPane(props: EditorPaneProps) {
  const { data: user } = useCurrentUser()
  return user ? <UserEditorPane key={`${user.id}:${props.scope}`} userId={user.id} {...props} /> : null
}

function UserEditorPane({ userId, scope, file, onQuickOpen }: EditorPaneProps & { userId: string }) {
  const { paths, active, preview } = useEditorTabs(scope)
  useEffect(() => restoreTabs(scope, userId), [scope, userId])
  const drafts = useEditorDraftPaths(userId, scope)
  const closedDrafts = drafts.filter((path) => !paths.includes(path))
  const t = useTranslate()
  // The bar of a phone names the file, and its menu holds the others.
  const phone = usePhonePanel() !== null
  const treeOpen = usePanelTree()
  const tabList = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const node = tabList.current
    if (!node) return
    const reveal = () => node.querySelector('[data-editor-tab][aria-pressed="true"]')?.closest('[data-index]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    reveal()
    const observer = new ResizeObserver(reveal)
    observer.observe(node)
    return () => observer.disconnect()
  }, [active, paths])

  const download = active ? { label: t(drafts.includes(active) ? 'editor.download.saved' : 'editor.download', { path: active }), run: () => downloadFile(scope, active) } : null
  const tabItems = <>
    {active ? <ShowOnDiskItem path={active} scope={scope} /> : null}
    <MenuLabel>{t('editor.tabs.open')}</MenuLabel>
    <div className="max-h-60 max-w-[min(28rem,85vw)] overflow-auto">
      {paths.map((path) => <MenuItem key={path} icon={active === path ? <Check size={14} /> : undefined}
        onSelect={() => activateTab(scope, path)}><span className="truncate">{path}{drafts.includes(path) ? ' •' : ''}</span></MenuItem>)}
    </div>
    <MenuSeparator />
    <MenuItem
      icon={<X size={14} />}
      disabled={active === null || paths.length < 2}
      onSelect={() => closeOtherTabs(scope, active)}
    >
      {t('editor.tabs.closeOthers')}
    </MenuItem>
    <MenuItem icon={<X size={14} />} onSelect={() => closeOtherTabs(scope, null)}>
      {t('editor.tabs.closeAll')}
    </MenuItem>
  </>

  const pane = (
    <div className="flex h-full min-h-0 min-w-0 flex-1 flex-col">
      {closedDrafts.length > 0 && !phone ? (
        <PageNotice tone="info" data-closed-drafts="" className="tool-notice-wide" action={closedDrafts.length > 3
          ? <Menu scrollable trigger={<Button size="low" variant="secondary">{t('editor.drafts.reopen')}<ChevronDown size={12} aria-hidden="true" /></Button>}>
            {closedDrafts.map((path) => <MenuItem key={path} onSelect={() => openTab(scope, path)}><span className="truncate" title={path}>{path}</span></MenuItem>)}
          </Menu>
          : <span className="tool-notice-actions">
            {closedDrafts.map((path) => <Button key={path} size="low" variant="secondary" className="max-w-60" title={path} onClick={() => openTab(scope, path)}><span className="truncate">{path}</span></Button>)}
          </span>}>{t('editor.drafts.recover', { count: closedDrafts.length })}</PageNotice>
      ) : closedDrafts.length > 0 ? (
        <details open className="shrink-0 border-b border-line bg-accent-wash px-3 py-2 text-xs text-ink-soft roomy:px-4">
          <summary className="cursor-pointer py-1">{t('editor.drafts.recover', { count: closedDrafts.length })}</summary>
          <div className="flex max-h-32 flex-wrap gap-1 overflow-auto">
            {closedDrafts.map((path) => <Button key={path} size="sm" variant="ghost" className="min-w-0 max-w-full" title={path} onClick={() => openTab(scope, path)}><span className="truncate">{path}</span></Button>)}
          </div>
        </details>
      ) : null}
      {paths.length === 0 ? phone
        ? <PanelEmptyState><p className="text-sm text-ink-faint">{t('editor.empty')}</p></PanelEmptyState>
        : <div className="min-h-0 flex-1 overflow-auto"><StateTile icon={<FileCode />} title={t('editor.none')} text={treeOpen ? t('editor.none.text') : undefined}
          action={treeOpen ? undefined : <Button size="sm" variant="secondary" onClick={() => setPanelTree(true)}>{t('panel.tree.show')}</Button>} /></div> : <>
      {phone ? null : <div ref={tabList} data-file-tabs="" role="group" aria-label={t('editor.tabs.open')} className="tool-tabs edge-fade">
        {paths.map((path, index) => (
          <Tab
            key={path}
            scope={scope}
            path={path}
            index={index}
            active={path === active}
            preview={path === preview}
            dirty={drafts.includes(path)}
            alone={paths.length < 2}
            showParent={paths.some((other) => other !== path && other.split('/').pop() === path.split('/').pop())}
          />
        ))}
      </div>}

      {active ? file : null}
      </>}
    </div>
  )
  if (!phone) return pane
  const dirty = active !== null && drafts.includes(active)
  return (
    <PanelPage
      title={active ? <>{active.split('/').pop()}{dirty ? <span role="img" aria-label={t('editor.tab.unsaved')} className="ml-1.5 inline-block size-1.5 rounded-full bg-accent align-middle" /> : null}</> : t('panel.tab.files')}
      detail={active?.includes('/') ? <span className="truncate" title={active}>{active.slice(0, active.lastIndexOf('/'))}</span> : null}
      mark={active ? <img src={fileIconUrl(active.split('/').pop() ?? active, false)} alt="" aria-hidden className="size-5" /> : null}
      actions={<>
        <ScreenButton label={t('panel.tree.show')} onClick={() => setPanelTree(true, false)}><FolderTree aria-hidden /></ScreenButton>
        <Menu trigger={<ScreenButton label={t('toolbar.more')}><Ellipsis aria-hidden /></ScreenButton>}>
          {onQuickOpen ? <MenuItem icon={<Search size={14} />} onSelect={onQuickOpen}>{t('editor.quickOpen.title')}</MenuItem> : null}
          {download ? <MenuItem icon={<Download size={14} />} onSelect={download.run}>{t(dirty ? 'editor.download.savedVersion' : 'filetree.entry.download')}</MenuItem> : null}
          {active ? <MenuItem icon={<X size={14} />} onSelect={() => closeTab(scope, active)}>{t('editor.tab.closeThis')}</MenuItem> : null}
          {paths.length > 0 ? tabItems : null}
        </Menu>
      </>}
    >{pane}</PanelPage>
  )
}

/** What the editor adds to « Plus » of the explorer: the files that are open, however many, and closing them. */
export function EditorMore({ scope, userId }: { scope: string; userId: string }) {
  const t = useTranslate()
  const { paths, active } = useEditorTabs(scope)
  const drafts = useEditorDraftPaths(userId, scope)
  if (paths.length === 0) return null
  return <>
    <MenuSeparator />
    {active ? <MenuItem icon={<Download size={16} />} hint={active.split('/').pop()} onSelect={() => downloadFile(scope, active)}>{t(drafts.includes(active) ? 'editor.download.savedVersion' : 'filetree.entry.download')}</MenuItem> : null}
    <MenuSub icon={<Files size={16} />} label={t('editor.tabs.open')}>
      {paths.map((path) => <MenuItem key={path} icon={active === path ? <Check size={16} /> : <span className="size-4" />}
        onSelect={() => activateTab(scope, path)}><span className="truncate" title={path}>{path}{drafts.includes(path) ? ' •' : ''}</span></MenuItem>)}
    </MenuSub>
    <MenuItem icon={<X size={16} />} disabled={active === null || paths.length < 2} onSelect={() => closeOtherTabs(scope, active)}>{t('editor.tabs.closeOthers')}</MenuItem>
    <MenuItem icon={<X size={16} />} onSelect={() => closeOtherTabs(scope, null)}>{t('editor.tabs.closeAll')}</MenuItem>
  </>
}

/** Draggable tabs allow grouping related files beyond opening order. Middle-click closes like browsers. */
function Tab({ scope, path, index, active, preview, dirty, alone, showParent }: {
  scope: string
  path: string
  index: number
  active: boolean
  /** Preview tab replaced by the next tree single-click. */
  preview: boolean
  dirty: boolean
  alone: boolean
  showParent: boolean
}) {
  const [dropping, setDropping] = useState(false)
  // The browser's own drag starts from a held finger, on tabs that scroll.
  const draggable = useFinePointer()
  const t = useTranslate()
  const name = path.split('/').pop() ?? path
  const close = () => closeTab(scope, path)

  return (
    <ContextMenu title={path} trigger={
      <div
        draggable={draggable}
        onDragStart={(event) => {
          event.dataTransfer.setData(TAB_DRAG_TYPE, path)
          event.dataTransfer.effectAllowed = 'move'
        }}
        onDragOver={(event) => {
          if (!event.dataTransfer.types.includes(TAB_DRAG_TYPE)) return
          // Without preventDefault browsers silently reject drops.
          event.preventDefault()
          setDropping(true)
        }}
        onDragLeave={() => setDropping(false)}
        onDrop={(event) => {
          event.preventDefault()
          setDropping(false)
          const from = event.dataTransfer.getData(TAB_DRAG_TYPE)
          if (from && from !== path) reorderTabs(scope, from, index)
        }}
        onAuxClick={(event) => {
          if (event.button === 1) close()
        }}
        className="tool-tab"
        data-on={active || undefined}
        data-drop={dropping || undefined}
        data-index={index}
      >
        {/* A double click keeps it, as it does from the tree. */}
        <Tooltip label={<KeyTip label={path} detail={preview ? t('editor.tab.keepHint') : undefined} />} side="bottom">
          <button
            type="button"
            onClick={() => activateTab(scope, path)}
            onDoubleClick={() => pinTab(scope, path)}
            data-editor-tab
            tabIndex={active ? 0 : -1}
            onKeyDown={(event) => {
              if (event.key === 'Delete') {
                event.preventDefault()
                const place = event.currentTarget.closest('[data-file-tabs]')
                close()
                // Closed from the keyboard: the one that comes in front has it now.
                requestAnimationFrame(() => place?.querySelector<HTMLElement>('[data-editor-tab][aria-pressed=true]')?.focus())
                return
              }
              const tabs = Array.from(event.currentTarget.closest('[data-file-tabs]')?.querySelectorAll<HTMLButtonElement>('[data-editor-tab]') ?? [])
              const index = tabs.indexOf(event.currentTarget)
              const next = event.key === 'ArrowRight' ? (index + 1) % tabs.length : event.key === 'ArrowLeft' ? (index - 1 + tabs.length) % tabs.length : event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1 : null
              if (next === null) return
              event.preventDefault()
              tabs[next]?.focus()
              tabs[next]?.click()
            }}
            aria-pressed={active}
            aria-label={t(dirty ? 'editor.tab.labelDirty' : 'editor.tab.label', { path })}
            className="tool-tab-name"
          >
            <img src={fileIconUrl(name, false)} alt="" aria-hidden className="size-4 shrink-0" />
            {/* In italics, it leaves its place to the next file. */}
            <span className={cx('truncate', preview && 'italic')}>{name}</span>
            {showParent ? <span className="tool-tab-place">{path.includes('/') ? path.slice(0, path.lastIndexOf('/')).split('/').pop() : '/'}</span> : null}
            {dirty ? <span aria-hidden="true" className="tool-tab-dot" /> : null}
          </button>
        </Tooltip>
        <TooltipButton type="button" tabIndex={-1} onClick={close} aria-label={t('editor.tab.close', { path })} className="tool-tab-close"><X size={14} /></TooltipButton>
      </div>
    }>
      {preview ? <ContextMenuItem icon={<Pin size={16} />} onSelect={() => pinTab(scope, path)}>{t('editor.tab.keep')}</ContextMenuItem> : null}
      <ContextMenuItem icon={<Download size={16} />} onSelect={() => downloadFile(scope, path)}>{t(dirty ? 'editor.download.savedVersion' : 'filetree.entry.download')}</ContextMenuItem>
      {desktopFiles() ? <ContextMenuItem icon={<FolderSearch size={16} />} onSelect={() => showOnDisk(path, scope)}>{t(revealLabel())}</ContextMenuItem> : null}
      <ContextMenuItem icon={<ClipboardCopy size={16} />} onSelect={() => void copyText(path)}>{t('filetree.entry.copyRelativePath')}</ContextMenuItem>
      <ContextMenuSeparator />
      <ContextMenuItem icon={<X size={16} />} onSelect={close}>{t('editor.tab.closeThis')}</ContextMenuItem>
      <ContextMenuItem icon={<X size={16} />} disabled={alone} onSelect={() => closeOtherTabs(scope, path)}>{t('editor.tabs.closeOthers')}</ContextMenuItem>
      <ContextMenuItem icon={<X size={16} />} onSelect={() => closeOtherTabs(scope, null)}>{t('editor.tabs.closeAll')}</ContextMenuItem>
    </ContextMenu>
  )
}

/** The file of the tab in front. Only one CodeMirror mounted; documents and drafts live outside the panel. */
export function ActiveFile({ scope }: { scope: string }) {
  const { data: user } = useCurrentUser()
  const { active } = useEditorTabs(scope)
  return user && active ? <FileView key={`${user.id}:${active}`} scope={scope} userId={user.id} path={active} /> : null
}

function ExternalFile({ scope, path, error }: { scope: string; path: string; error: { code?: string; sizeBytes?: number } }) {
  const t = useTranslate()
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  // Only the desktop app is on the machine of the file.
  const native = desktopFiles()
  const open = async () => {
    setBusy(true)
    setFailed(!await openOnDisk(scope, path))
    setBusy(false)
  }
  return <div data-editor-file={path} tabIndex={-1} className="min-h-0 min-w-0 flex-1 overflow-auto outline-none">
    <StateTile icon={<FileBox />} title={path.split(/[\\/]/).at(-1) ?? path}
      text={<>{t(error.code === 'too_large' ? 'native.large' : 'native.unavailable')}{error.sizeBytes === undefined ? null : ` (${formatBytes(error.sizeBytes)})`}{failed ? <Banner>{t('native.failed')}</Banner> : null}</>}
      action={<>
        {native && desktopFileAction(path) === 'open' ? <Button size="sm" disabled={busy} icon={<AppWindow size={16} />} onClick={() => void open()}>{t('native.open')}</Button> : null}
        {native ? <Button size="sm" variant="secondary" icon={<FolderSearch size={16} />} onClick={() => showOnDisk(path, scope)}>{t(revealLabel())}</Button> : null}
        <Button size="sm" variant={native ? 'ghost' : 'secondary'} icon={<Download size={16} />} onClick={() => downloadFile(scope, path)}>{t('filetree.entry.download')}</Button>
      </>} />
  </div>
}

function FileView({ userId, scope, path }: { userId: string; scope: string; path: string }) {
  const inPhonePanel = usePhonePanel() !== null
  const editor = useRef<CodeEditorHandle>(null)
  const [position, setPosition] = useState({ line: 1, column: 1 })
  const [selecting, setSelecting] = useState(false)
  const [findPlace, setFindPlace] = useState<HTMLElement | null>(null)
  const composerOpen = useComposerAvailable()
  const cite = () => {
    const lines = editor.current?.selectedLines()
    if (lines) citeInComposer(newCitation({ path, start: lines.start, end: lines.end, code: lines.text, fromDiff: false }))
  }
  const { document, dirty, load, save, refresh, rebase, edit } = useEditorDocument(userId, scope, path)
  const { file, content, error, conflict, disk, loading, saving, persisted, revision } = document
  /** Draft shown against the version on disk; meaningless once nothing differs. */
  const [comparing, setComparing] = useState(false)
  const extension = languageFromPath(path)
  const isMarkdown = isMarkdownPath(path)
  // An SVG is text: it opens like Markdown, rendered or as its source, rather than as an image only.
  const isSvg = isSvgPath(path)
  const isImage = extension in VIEWABLE_IMAGE_TYPES && !isSvg
  const isDocument = extension in VIEWABLE_DOCUMENT_TYPES
  const mediaType = VIEWABLE_MEDIA_TYPES[extension]
  const isModel = OPENABLE_MODEL_EXTENSIONS.has(extension)
  const markdown = markdownView.use()
  const svg = svgView.use()
  const wrap = editorWrap.use() === 'on'
  const previewable = isMarkdown || isSvg
  const reveal = useReveal(scope, path)
  /** Source shown for a search result's line without changing the preference for other files. */
  const [sourceForced, setSourceForced] = useState(false)
  const showingSource = (isMarkdown ? markdown : isSvg ? svg : 'source') === 'source' || sourceForced
  const setView = isMarkdown ? markdownView.apply : svgView.apply
  useEffect(() => {
    if (reveal && !showingSource) setSourceForced(true)
  }, [reveal, showingSource])
  const t = useTranslate()
  const rawView = isImage || isDocument || Boolean(mediaType) || isModel
  useEffect(() => {
    if (!rawView) void load()
  }, [rawView, load])
  useEffect(() => {
    if (!dirty) setComparing(false)
  }, [dirty])

  /**
   * Follow the file on disk while it is displayed: agents write it during turns, and a tab kept
   * open used to show the old text until another tab was opened. Watching its directory is enough
   * (writes and renames both show there), and the explorer shares the same watches.
   */
  const directory = path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : ''
  useEffect(() => {
    if (rawView) return
    const unwatch = wsClient.watchTree(scope, directory)
    const unlisten = wsClient.onTreeChanged((changed, changedPath) => {
      if (changed === scope && changedPath === directory) void refresh()
    })
    // Events missed while hidden or disconnected: check on return.
    const onVisible = () => {
      if (window.document.visibilityState === 'visible') void refresh()
    }
    window.document.addEventListener('visibilitychange', onVisible)
    return () => {
      unwatch()
      unlisten()
      window.document.removeEventListener('visibilitychange', onVisible)
    }
  }, [scope, directory, rawView, refresh])
  // From the version on disk rather than the draft, and only when it changes: scanning a large
  // file on every keystroke would cost more than the editor itself.
  const baseContent = file?.content
  const style = useMemo(
    () => (baseContent === undefined ? null : { lineBreak: lineBreakOf(baseContent), indent: indentationOf(baseContent, path) }),
    [baseContent, path],
  )

  const discard = async () => {
    if (dirty && !await ask({ title: t('editor.discard.confirm'), body: t('editor.discard.confirm.body', { path }), confirmLabel: t('editor.discard.confirm.action') })) return
    void load(true)
  }

  const overwrite = async () => {
    if (await ask({ title: t('editor.conflict.overwriteConfirm'), body: t('editor.conflict.overwriteConfirm.body', { path }), confirmLabel: t('editor.conflict.overwriteConfirm.action') })) void save(true)
  }

  if (isImage) {
    return <div data-editor-file={path} tabIndex={-1} className="flex min-h-0 flex-1 items-center justify-center overflow-auto p-4 outline-none">
      <FileImage src={rawFileUrl(scope, path)} path={path} />
    </div>
  }
  if (isDocument) return <iframe data-editor-file={path} src={rawFileUrl(scope, path)} title={path} className="min-h-0 min-w-0 flex-1 border-0 bg-canvas" />
  if (mediaType) return <MediaView scope={scope} path={path} type={mediaType} />
  if (isModel) {
    return <Suspense fallback={<div className="flex min-h-0 flex-1 items-center justify-center text-ink-faint">
      <Loader size={20} className="animate-spin" aria-label={t('editor.loading')} />
    </div>}>
      <ModelView scope={scope} path={path} />
    </Suspense>
  }

  if (!file) {
    if ((desktopFiles() || !inPhonePanel) && !isSvg && (error?.code === 'binary' || error?.code === 'too_large')) {
      return <ExternalFile path={path} scope={scope} error={error} />
    }
    if (!inPhonePanel) return error ? <div data-editor-file={path} tabIndex={-1} className="tool-scroll outline-none">
      <LoadFailed title={t('editor.failed')} error={error} icon={<FileWarning />} retry={load} />
      {isSvg ? <div className="p-4"><FileImage src={rawFileUrl(scope, path)} path={path} /></div> : null}
    </div> : <ToolBones rows={6} label={t('editor.loading')} />
    return error ? <div data-editor-file={path} tabIndex={-1} className="min-h-0 flex-1 overflow-auto p-3 outline-none">
      <Banner>{error.message}</Banner>
      {/* Too large to edit, an SVG still displays as an image. */}
      {isSvg ? <div className="mt-3 h-full"><FileImage src={rawFileUrl(scope, path)} path={path} /></div> : null}
      <Button size="sm" variant="ghost" className="mt-2" disabled={loading} onClick={() => void load()}>{t('editor.retry')}</Button>
    </div> : <div className="flex min-h-0 flex-1 items-center justify-center text-ink-faint">
      <Loader size={20} className="animate-spin" aria-label={t('editor.loading')} />
    </div>
  }

  return (
    <div data-editor-file={path} tabIndex={-1} className="flex min-h-0 min-w-0 flex-1 flex-col outline-none"
      // The editor handles its own Ctrl+S; elsewhere in the file (Markdown preview, footer) the browser
      // would offer to save the page instead.
      onKeyDown={(event) => {
        if (event.defaultPrevented || !modPressed(event) || event.key.toLowerCase() !== 's') return
        event.preventDefault()
        if (!conflict) void save()
      }}>
      {inPhonePanel ? <>
      {error ? <div className="shrink-0 p-2">
        <Banner>{error.message} {dirty ? t('editor.error.kept') : ''}</Banner>
        <Button variant="ghost" size="sm" disabled={loading || saving} onClick={() => void (error.kind === 'read' ? load() : save())}>{t('editor.retry')}</Button>
      </div> : null}
      {file.lossy ? <div role="note" className="shrink-0 border-b border-line bg-sunken px-3 py-2 text-xs text-ink-soft">{t('editor.lossy')}</div> : null}
      {conflict ? <div role="alert" className="flex shrink-0 flex-wrap items-center gap-2 sg-notice sg-notice-caution px-3 py-2 text-xs text-ink-soft">
        <p className="w-full">{t('editor.conflict.message')}</p>
        {disk ? <Button variant="primary" size="sm" icon={<FileDiff size={13} />} disabled={loading || saving} onClick={() => {
          rebase()
          setComparing(true)
        }}>{t('editor.conflict.compare')}</Button> : null}
        <Button variant="secondary" size="sm" disabled={loading || saving} onClick={discard}>{t('editor.conflict.reload')}</Button>
        <Button variant="secondary" size="sm" disabled={loading || saving} onClick={overwrite}>{t('editor.conflict.overwrite')}</Button>
      </div> : null}

      {comparing && showingSource ? <p role="note" className="shrink-0 border-b border-line bg-sunken px-3 py-2 text-xs text-ink-soft">{t('editor.compare.hint')}</p> : null}
      </> : <>
        {error ? <PageNotice tone="critical" action={<Button variant="secondary" size="low" disabled={loading || saving} onClick={() => void (error.kind === 'read' ? load() : save())}>{t('editor.retry')}</Button>}>
          {error.message} {dirty ? t('editor.error.kept') : ''}
        </PageNotice> : null}
        {file.lossy ? <PageNotice tone="info" role="note">{t('editor.lossy')}</PageNotice> : null}
        {conflict ? <PageNotice role="alert" className="tool-notice-wide" action={<span className="tool-notice-actions">
          {disk ? <Button size="low" icon={<FileDiff size={14} />} disabled={loading || saving} onClick={() => { rebase(); setComparing(true) }}>{t('editor.conflict.compare')}</Button> : null}
          <Button variant="secondary" size="low" disabled={loading || saving} onClick={discard}>{t('editor.conflict.reload')}</Button>
          <Button variant="secondary" size="low" disabled={loading || saving} onClick={overwrite}>{t('editor.conflict.overwrite')}</Button>
        </span>}>{t('editor.conflict.message')}</PageNotice> : null}
        {comparing && showingSource ? <PageNotice tone="info" role="note">{t('editor.compare.hint')}</PageNotice> : null}
      </>}

      {isSvg && !showingSource ? <SvgPreview content={content} label={path} /> : !showingSource ? (
        <div className="min-h-0 min-w-0 flex-1 overflow-auto px-4 py-3">
          {/* Editor scope rather than thread scope: project panels also preview outside conversations. */}
          <FileLinkContext.Provider value={scope}>
            <Markdown text={content} base={path.slice(0, path.lastIndexOf('/') + 1)} />
          </FileLinkContext.Provider>
        </div>
      ) : (
        <>
        {inPhonePanel ? null : <div ref={setFindPlace} className="contents" />}
        <div className="min-h-0 min-w-0 flex-1">
          <CodeEditor
            ref={editor}
            findPlace={inPhonePanel ? undefined : findPlace}
            sessionKey={JSON.stringify([userId, scope, path])}
            revision={revision}
            onPosition={(line, column, selected) => { setPosition({ line, column }); setSelecting(selected) }}
            initial={content}
            path={file.path}
            lineBreak={style?.lineBreak}
            indent={style?.indent}
            readOnly={file.lossy === true}
            wrap={wrap}
            original={comparing ? file.content : null}
            reveal={reveal}
            onRevealed={() => clearReveal(scope, path)}
            onChange={(value) => { edit(value); pinTab(scope, path) }}
            onSave={() => { if (!conflict) void save() }}
          />
        </div>
        </>
      )}

      {/* Only drafts at risk get a visible line; a draft kept on the device is the expected case. */}
      {!(dirty && persisted !== 'device') ? null : !inPhonePanel ? <PageNotice role="note">{t(persisted === 'tab' ? 'editor.drafts.tab' : 'editor.drafts.memory')}</PageNotice> : <p role="note" className="shrink-0 sg-notice sg-notice-caution px-2.5 py-1 text-xs text-ink-soft">
        {t(persisted === 'tab' ? 'editor.drafts.tab' : 'editor.drafts.memory')}
      </p>}

      {inPhonePanel ? <div className="flex shrink-0 flex-wrap items-center gap-x-2 gap-y-1 border-t border-line px-2.5 py-1 text-xs text-ink-faint">
        {showingSource ? <button type="button" className="shrink-0 rounded px-1 py-1 hover:text-ink" aria-label={t('editor.position', position)} title={t('editor.goToLine')} onClick={() => editor.current?.goToLine()}>
          {t('editor.position.short', position)}
        </button> : null}
        <Tooltip label={t('editor.drafts.kept')} disabled={!dirty || persisted !== 'device'}>
          <span role="status" tabIndex={dirty ? 0 : undefined} className={cx('shrink-0 rounded outline-none focus-visible:ring-2 focus-visible:ring-accent', dirty && 'text-ink-soft')}>
            {t(saving ? 'editor.saving' : loading ? 'editor.loading' : dirty ? 'editor.tab.unsaved' : 'editor.saved')}
            {dirty && persisted === 'device' ? <span className="sr-only"> {t('editor.drafts.kept')}</span> : null}
          </span>
        </Tooltip>
        <div className="ml-auto flex shrink-0 items-center gap-0.5">
          {showingSource && selecting && composerOpen ? <IconButton size="sm" label={t('citations.citeSelection')}
            onMouseDown={(event) => event.preventDefault()} onClick={cite}><MessageSquareQuote size={14} /></IconButton> : null}
          {showingSource ? <IconButton size="sm" label={t('editor.find')} onClick={() => editor.current?.find()}><Search size={14} /></IconButton> : null}
          {showingSource ? <IconButton size="sm" label={t('editor.wrap')} aria-pressed={wrap}
            className={wrap ? 'bg-accent-wash text-ink' : undefined} onClick={() => editorWrap.apply(wrap ? 'off' : 'on')}><WrapText size={14} /></IconButton> : null}
          {dirty && !conflict && showingSource ? <IconButton size="sm" label={t(comparing ? 'editor.compare.hide' : 'editor.compare')} aria-pressed={comparing}
            className={comparing ? 'bg-accent-wash text-ink' : undefined} onClick={() => setComparing(!comparing)}><FileDiff size={14} /></IconButton> : null}
          {previewable ? <IconButton size="sm" label={t(showingSource ? 'editor.view.preview' : 'editor.view.source')}
            onClick={() => {
              setSourceForced(false)
              setView(showingSource ? 'preview' : 'source')
            }}>{showingSource ? <Eye size={14} /> : <Code2 size={14} />}</IconButton> : null}
          {dirty && !conflict ? <IconButton size="sm" label={t('editor.discard')} disabled={saving || loading} onClick={discard}><RotateCcw size={14} /></IconButton> : null}
          <Button size="sm" variant={dirty ? 'primary' : 'ghost'} icon={saving ? <Loader size={13} className="animate-spin" /> : <Save size={13} />}
            disabled={!dirty || saving || loading || conflict} onClick={() => void save()}>{t(saving ? 'editor.saving' : 'editor.save')}</Button>
        </div>
      </div> : (
        <EditorFoot path={path} dirty={dirty} conflict={conflict} saving={saving} loading={loading} persisted={persisted} showingSource={showingSource}
          position={position} onGoToLine={() => editor.current?.goToLine()} onDiscard={discard} onSave={() => void save()}
          onCite={showingSource && selecting && composerOpen ? cite : undefined}>
          {showingSource ? <>
            <MenuItem opensField icon={<Search size={16} />} shortcut={`${MOD} F`} onSelect={() => editor.current?.find()}>{t('editor.find')}</MenuItem>
            <MenuItem opensField icon={<CornerDownRight size={16} />} onSelect={() => editor.current?.goToLine()}>{t('editor.goToLine')}</MenuItem>
            <MenuCheckboxItem checked={wrap} onCheckedChange={() => editorWrap.apply(wrap ? 'off' : 'on')}>{t('editor.wrap')}</MenuCheckboxItem>
            {dirty && !conflict ? <MenuCheckboxItem checked={comparing} onCheckedChange={() => setComparing(!comparing)}>{t('editor.compare')}</MenuCheckboxItem> : null}
          </> : null}
          {previewable ? <MenuItem icon={showingSource ? <Eye size={16} /> : <Code2 size={16} />} onSelect={() => {
            setSourceForced(false)
            setView(showingSource ? 'preview' : 'source')
          }}>{t(showingSource ? 'editor.view.preview' : 'editor.view.source')}</MenuItem> : null}
          <MenuSeparator />
          <MenuItem icon={<Download size={16} />} onSelect={() => downloadFile(scope, path)}>{t(dirty ? 'editor.download.savedVersion' : 'filetree.entry.download')}</MenuItem>
          <ShowOnDiskItem path={path} scope={scope} />
        </EditorFoot>
      )}
    </div>
  )
}

/**
 * Under the text: the file, where one is in it and what state it is in, the rest in « Plus ». With
 * unsaved text it becomes the two ways out of that.
 */
function EditorFoot({ path, dirty, conflict, saving, loading, persisted, showingSource, position, onGoToLine, onDiscard, onSave, onCite, children }: {
  path: string
  dirty: boolean
  conflict: boolean
  saving: boolean
  loading: boolean
  persisted: string
  showingSource: boolean
  position: { line: number; column: number }
  onGoToLine: () => void
  onDiscard: () => void
  onSave: () => void
  /** Only with something selected. */
  onCite?: () => void
  children: ReactNode
}) {
  const t = useTranslate()
  const kept = dirty && persisted === 'device'
  const say = t(saving ? 'editor.saving' : loading ? 'editor.loading' : dirty ? 'editor.tab.unsaved' : 'editor.saved')
  const state = (
    <Tooltip label={t('editor.drafts.kept')} disabled={!kept}>
      <span role="status" className="shrink-0">{say}{kept ? <span className="sr-only"> {t('editor.drafts.kept')}</span> : null}</span>
    </Tooltip>
  )
  const where = showingSource ? (
    <button type="button" className="tool-status-key tabular-nums" aria-label={t('editor.position', position)} title={t('editor.goToLine')} onClick={onGoToLine}>{t('editor.position.short', position)}</button>
  ) : null
  const more = <span className="tool-status-keys">
    {/* A press must not take the selection it is about. */}
    {onCite ? <IconButton size="sm" label={t('citations.citeSelection')} onMouseDown={(event) => event.preventDefault()} onClick={onCite}><MessageSquareQuote size={16} /></IconButton> : null}
    <Menu trigger={<IconButton size="sm" label={t('toolbar.more')}><Ellipsis size={16} /></IconButton>}>{children}</Menu>
  </span>
  if (!dirty && !conflict) return (
    <footer className="tool-status">
      <CutText text={path} className="min-w-0 flex-1 font-mono text-11" />
      {where}
      {state}
      {more}
    </footer>
  )
  return (
    <footer data-editor-foot="" className="tool-foot">
      <span className="tool-foot-say">{state}</span>
      <span className="tool-foot-where">{where}</span>
      <span className="flex-1" />
      {dirty && !conflict ? <Button size="sm" variant="secondary" className="tool-foot-lean" icon={<RotateCcw size={16} />} aria-label={t('editor.discard')} disabled={saving || loading} onClick={onDiscard}><span>{t('editor.discard')}</span></Button> : null}
      <Button size="sm" busy={saving} icon={<Save size={16} />} disabled={!dirty || loading || conflict} onClick={onSave}>{t('editor.save')}</Button>
      {more}
    </footer>
  )
}

function FileImage({ src, path }: { src: string; path: string }) {
  return <ImageGallery images={[{ src, alt: path }]} buttonClassName="flex h-full min-w-0 items-center justify-center"
    className="max-h-full max-w-full object-contain" />
}

/**
 * The draft rendered as an image, so the preview follows edits before they are saved. An `img`
 * never runs the scripts an SVG may carry.
 */
function SvgPreview({ content, label }: { content: string; label: string }) {
  const [url, setUrl] = useState<string | null>(null)
  useEffect(() => {
    const next = URL.createObjectURL(new Blob([content], { type: 'image/svg+xml' }))
    setUrl(next)
    return () => URL.revokeObjectURL(next)
  }, [content])
  return <div className="flex min-h-0 flex-1 items-center justify-center overflow-auto p-4">
    {url ? <FileImage src={url} path={label} /> : null}
  </div>
}
