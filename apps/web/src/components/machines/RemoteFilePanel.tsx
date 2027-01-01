import '../panel/panel.css'
import type { MachineDirectory } from '@sillage/protocol'
import { ArrowLeft, Bot, ChevronRight, Columns2, FileCode, Folder, GitCompare, MonitorPlay, SquareTerminal, Layers2, Maximize, Minimize, Paperclip, RefreshCw, X, Zap } from 'lucide-react'
import { Activity, lazy, Suspense, useContext, useRef, useState } from 'react'
import { LinkedAgents } from '../../lib/machine-agents'
import { RemoteActionsContext } from '../../lib/machine-actions'
import { useTranslate } from '../../lib/i18n'
import { useRemoteEdits } from '../../lib/machine-documents'
import { useRemoteDirectory, useRemoteFileSearch } from '../../lib/machine-files'
import { useOverlayHistory } from '../../lib/overlay-history'
import { panelJustOpened, setPanelExpanded, setPanelOpen, useDrawsPanel, type PanelTab } from '../../lib/panel'
import { useRemoteAttachments, useRemoteFiles, type OpenRemoteFile, type RemotePanelState, type RemoteTab } from '../../lib/remote-file-space'
import { usePhoneLayout } from '../../lib/viewport'
import { PanelFocus } from '../PanelFocus'
import { FileIcon } from '../palette/FileIcon'
import { PanelRail } from '../panel/PanelRail'
import { PanelStrip, PhonePanelProvider } from '../phone/PanelPage'
import { PanelEdge } from '../panel/PanelEdge'
import { usePanelRoom } from '../panel/panel-frame'
import { Banner, Button, IconButton, PageBar, ScreenButton, ScreenHeader, Segmented, StateTile, StripSearch, cx, type BarKey } from '../ui'
import { AddEntry, EntryActions, EntryDialog, type EntryAction } from './RemoteEntries'
import { RemoteDocumentView } from './RemoteDocumentView'

const RemoteTerminals = lazy(() => import('./RemoteTerminals'))
const RemoteGit = lazy(() => import('./RemoteGit'))
const RemotePreview = lazy(() => import('./RemotePreview'))
const RemoteActions = lazy(() => import('./RemoteActions'))
const RemoteAgents = lazy(() => import('./RemoteAgents'))
const icons = { agents: <Bot />, actions: <Zap />, files: <FileCode />, git: <GitCompare />, terminals: <SquareTerminal />, preview: <MonitorPlay /> }

type Props = RemotePanelState & { visible: boolean; docked: boolean; canDock: boolean; file: OpenRemoteFile | null; back: () => void }

export function RemoteFilePanel(props: Props) {
  const { visible, docked, canDock, file, back, tab, tabs, choose, scope, device } = props
  const t = useTranslate()
  const phone = usePhoneLayout()
  // Retain explicit choices without running a terminal socket or a web page
  // behind the other tabs. This panel is keyed by machine and workspace.
  const [terminal, selectTerminal] = useState<string>()
  const [preview, selectPreview] = useState<string>()
  const [previewPort, target] = useState<{ port: number; path: string } | null>(null)
  const actions = useContext(RemoteActionsContext)
  const agents = useContext(LinkedAgents)
  const tools = tabs.map(tab => {
    const badge = tab === 'actions' ? actions?.running ?? 0 : tab === 'agents' ? agents?.running.length ?? 0 : 0
    return { tab, icon: icons[tab], label: t(tab === 'agents' ? 'panel.agents.title' : `panel.tab.${tab}`),
      badge, state: t('panel.badge.running', { count: badge }) }
  })
  const onChoose = (next: PanelTab) => {
    if (tabs.includes(next as RemoteTab)) choose(next as RemoteTab)
  }
  const [dir, setDir] = useState<MachineDirectory>({ source: scope.projectId ? 'project' : 'outputs', path: '' })
  const [full, expand] = useState(false)
  const aside = useRef<HTMLElement>(null)
  const fullscreen = full && !phone
  const modal = phone || fullscreen
  useDrawsPanel()
  usePanelRoom(aside, visible && !phone, fullscreen)
  const close = () => setPanelOpen(false)
  const parent = () => setDir({ ...dir, path: dir.path.split('/').slice(0, -1).join('/') })
  const up = tab === 'agents' && agents?.selected ? agents.back : tab === 'actions' && actions?.selected ? actions.back : tab !== 'files' ? null : file ? back : dir.path ? parent : null
  const go = up ?? close
  useOverlayHistory(phone && visible && tab !== 'agents' && !!up, go, { ofPage: true })
  const afterAttach = () => {
    if (fullscreen) expand(false)
    if (phone || !docked) close()
  }
  const insert = props.insert && ((text: string) => {
    props.insert!(text)
    afterAttach()
  })
  const keys: BarKey[] = []
  if (canDock && !fullscreen) keys.push({
    id: 'over', icon: docked ? <Layers2 size={18} /> : <Columns2 size={18} />, label: t(docked ? 'panel.expand' : 'panel.dock'),
    onSelect: () => setPanelExpanded(docked),
  })
  keys.push({ id: 'full', icon: fullscreen ? <Minimize size={18} /> : <Maximize size={18} />,
    label: t(fullscreen ? 'panel.fullscreen.exit' : 'panel.fullscreen.enter'), onSelect: () => expand(!fullscreen) })
  const title = t(tab === 'agents' ? 'panel.agents.title' : `panel.tab.${tab}`)
  const label = t('conversation.panel.close')
  return <PanelFocus open={visible} modal={modal} onClose={fullscreen ? () => expand(false) : tab === 'agents' ? go : close}
    takesFocus={phone ? undefined : panelJustOpened} fallbackFocus="[data-panel-toggle]" protectEditor>
    <aside ref={aside} aria-label={title} aria-hidden={!visible} inert={!visible} role={modal ? 'dialog' : undefined}
      aria-modal={modal && visible ? true : undefined} data-panel="workspace" data-remote-files="" data-screen={phone ? '' : undefined}
      data-place={phone ? undefined : fullscreen ? 'full' : docked && visible ? 'beside' : docked ? 'leaving' : 'over'}
      className={cx(phone ? 'screen absolute inset-0 z-20 flex flex-col bg-canvas' : 'tool-panel', fullscreen && 'app-layer',
        !phone && !fullscreen && !docked && 'shadow-pop', 'sg-side', visible ? 'translate-x-0' : 'translate-x-full')}>
      <div className="flex min-h-0 min-w-0 flex-1">
        {!phone && tabs.length > 1 && <PanelRail active={tab} onChoose={onChoose} tools={tools} />}
        <div className={phone ? 'flex min-h-0 min-w-0 flex-1 flex-col' : 'tool-panel-body'}>
          <PhonePanelProvider value={phone ? { back: { label: up ? t('common.back') : label, go }, earlier: null } : null}>
            {phone ? <ScreenHeader flow lined title={title} detail={<bdi className="truncate">{device}</bdi>}
              back={{ label: up ? t('common.back') : label, go }}
              actions={up && <ScreenButton label={label} onClick={close}><X aria-hidden /></ScreenButton>} />
              : <PageBar within panel="own" title={title} context={device} keys={keys} />}
            <div tabIndex={phone ? -1 : undefined} data-panel-initial-focus={phone ? '' : undefined}
              className={cx('flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden', (!phone || tabs.length === 1) && 'pb-safe')}>
              {/* Keep the search and scroll position on Back. A direct citation opens only the
                  requested document: the hidden directory has no live subscription. */}
              {tabs.includes('files') && <Activity mode={tab === 'files' ? 'visible' : 'hidden'}>
                <Activity mode={file ? 'hidden' : 'visible'}>
                  <Directory dir={dir} setDir={setDir} parent={parent} afterAttach={afterAttach} />
                </Activity>
                {file && <RemoteDocumentView key={JSON.stringify([file.source, file.path])} file={file} back={back} afterAttach={afterAttach} />}
              </Activity>}
              <Suspense fallback={<div className="p-3 text-sm text-ink-soft" role="status">{t('machines.loading')}</div>}>
                {tabs.includes('git') && <Activity mode={tab === 'git' ? 'visible' : 'hidden'}>
                  <RemoteGit {...props} insert={insert} />
                </Activity>}
                {tab === 'agents' && agents && <RemoteAgents context={agents} visible={visible} />}
                {tab === 'actions' && actions && <RemoteActions actions={actions} />}
                {tab === 'terminals' && <RemoteTerminals {...props} insert={insert} visible={visible}
                  picked={terminal} onPick={selectTerminal}
                  preview={tabs.includes('preview') ? (port, path) => {
                    target({ port, path })
                    selectPreview(undefined)
                    choose('preview')
                  } : undefined} />}
                {tab === 'preview' && <RemotePreview {...props} insert={insert} port={previewPort}
                  picked={preview} onPick={selectPreview} />}
              </Suspense>
            </div>
          </PhonePanelProvider>
        </div>
      </div>
      {phone && tabs.length > 1 && <PanelStrip tabs={tools} active={tab} onChoose={onChoose} />}
      {!phone && !fullscreen && <PanelEdge panel={aside} docked={docked} />}
    </aside>
  </PanelFocus>
}

function Directory({ dir, setDir, parent, afterAttach }: {
  dir: MachineDirectory; setDir: (value: MachineDirectory) => void; parent: () => void; afterAttach: () => void
}) {
  const t = useTranslate()
  const { open, scope, manage } = useRemoteFiles()!
  const [action, choose] = useState<EntryAction | null>(null)
  const editable = manage && dir.source === 'project'
  const uploads = useRemoteAttachments()
  const edits = useRemoteEdits(scope)
  const [query, changeQuery] = useState('')
  const searching = dir.source === 'project' && !!query.trim()
  const search = useRemoteFileSearch(scope, 'files', searching ? query.trim() : null)
  const { data, error, isPending, isFetching, refetch, hasNextPage, fetchNextPage } = useRemoteDirectory(scope, dir, !searching)
  const root = t(dir.source === 'project' ? 'machines.files.project' : 'machines.files.outputs')
  const entries = searching ? search.entries : data?.pages.flatMap(page => page.entries.map(entry => ({
    ...entry, path: dir.path ? dir.path + '/' + entry.name : entry.name,
  })))
  const loading = searching ? search.loading : isFetching
  return <>
    {scope.projectId && scope.sessionId && <div className="px-3 pt-2">
      <Segmented label={t('panel.tab.files')} value={dir.source} low fill
        onChange={source => setDir({ source, path: '' })}
        options={[{ value: 'project', label: t('machines.files.project') }, { value: 'outputs', label: t('machines.files.outputs') }]} />
    </div>}
    <div className="flex min-h-11 shrink-0 items-center gap-1 border-b border-line px-2 phone:gap-1.5 phone:px-3 phone:py-2">
      {dir.path && <IconButton label={t('common.back')} onClick={parent}><ArrowLeft size={16} /></IconButton>}
      {!dir.path && dir.source === 'project'
        ? <StripSearch className="min-w-0 flex-1" value={query} label={t('filetree.search.label')} placeholder={t('filetree.search.placeholder')} onChange={changeQuery} />
        : <bdi className="min-w-0 flex-1 truncate px-1.5 text-sm font-medium" title={dir.path || root}>{dir.path || root}</bdi>}
      {data && !searching && <span className="text-xs text-ink-soft tabular-nums">{data.pages[0]?.total}</span>}
      {editable && !searching && <AddEntry dir={dir.path} choose={choose} />}
      {!searching && <IconButton label={t('machines.files.refresh')} disabled={isFetching} onClick={() => void refetch()}>
        <RefreshCw size={16} className={isFetching ? 'motion-safe:animate-spin' : undefined} />
      </IconButton>}
    </div>
    {action && editable && <EntryDialog action={action} close={() => choose(null)} done={path => {
      choose(null)
      if (!path) return
      changeQuery('')
      const create = action.kind === 'create'
      setDir({ source: 'project', path: action.directory && create ? path : path.split('/').slice(0, -1).join('/') })
      if (create && !action.directory) open({ source: 'project', path })
    }} />}
    {edits.length > 0 && <div className="flex shrink-0 items-center gap-1 overflow-x-auto border-b border-line px-2 py-1 text-xs">
      <span className="shrink-0 text-ink-soft">{t('machines.files.unsaved')}</span>
      {edits.map(edit => <Button key={edit.path} size="sm" variant="ghost" title={edit.path}
        onClick={() => open({ source: 'project', path: edit.path })}>{edit.path.split('/').at(-1)}</Button>)}
    </div>}
    <div key={dir.source + '/' + dir.path + (searching ? '?' + query : '')} className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-1.5" aria-busy={loading}>
      {(searching ? loading : isPending) && <div className="p-3 text-sm text-ink-soft" role="status">{t('machines.loading')}</div>}
      {!searching && error && <Banner tone="caution">{error.message}</Banner>}
      {search.failed && <Banner tone="caution">{t('filetree.search.error')}</Banner>}
      {!loading && !search.failed && !error && entries?.length === 0 && <StateTile title={t(searching ? 'filetree.search.empty' : 'filetree.empty')} icon={<Folder size={20} />} />}
      <ul aria-label={dir.path || root}>
        {entries?.map((entry, index) => {
          const { name, isDirectory, path } = entry
          const ref = { source: dir.source, path }
          return <li key={index + name} className="group flex min-w-0 items-center rounded-md hover:bg-surface-high focus-within:bg-surface">
            <button type="button" className="flex min-h-9 min-w-0 flex-1 items-center gap-2 rounded-md px-2 text-left text-sm phone:min-h-11"
              title={path} onClick={() => isDirectory ? setDir(ref) : open(ref)}>
              {isDirectory ? <Folder aria-hidden className="shrink-0 text-ink-soft" size={16} /> : <FileIcon name={name} />}
              <span className="min-w-0 flex-1">
                <bdi className="block truncate">{name}</bdi>
                {searching && path !== name && <bdi className="block truncate text-xs text-ink-soft">{path}</bdi>}
              </span>
              {isDirectory && <ChevronRight className="shrink-0 text-ink-soft" aria-hidden size={14} />}
            </button>
            {!isDirectory && uploads && <IconButton label={t('machines.files.attach', { name })} disabled={!!uploads.progress}
              className="shrink-0 [@media(hover:hover)]:opacity-0 group-hover:opacity-100 group-focus-within:opacity-100"
              onClick={() => { uploads.add([ref]); afterAttach() }}><Paperclip size={16} /></IconButton>}
            {editable && <EntryActions entry={{ path, directory: isDirectory }} choose={choose} />}
          </li>
        })}
      </ul>
      {search.truncated && <div role="status" className="p-2 text-sm text-ink-soft">{t('filetree.search.truncated')}</div>}
      {!searching && hasNextPage && <Button size="sm" className="mt-1 w-full" variant="ghost" disabled={isFetching}
        onClick={() => void fetchNextPage()}>{t('machines.files.more')}</Button>}
    </div>
  </>
}
