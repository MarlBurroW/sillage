import { MAX_ATTACHMENTS_PER_MESSAGE, MAX_ATTACHMENT_BYTES, type MachineAttachment, type MachineActivity } from '@sillage/protocol'
import { useQueryClient } from '@tanstack/react-query'
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useLocation } from 'react-router-dom'
import { LinkedAgents, OpenLinkedAgent, useMachineAgents, type AgentLive } from '../../lib/machine-agents'
import { RemoteActionsContext, useProjectActions } from '../../lib/machine-actions'
import { useTranslate } from '../../lib/i18n'
import { forgetFileLinks } from '../../lib/file-links'
import { attachRemoteFile, checkRemotePaths, invalidateMachineWorkspace, forgetRemoteAttachment, type RemoteFileScope } from '../../lib/machine-files'
import { useRemoteComposer } from '../../lib/machines'
import { setPanelOpen, usePanelLayout, usePanelPresence } from '../../lib/panel'
import type { RemoteLocation } from '../../lib/remote-path'
import {
  RemoteAttachments, RemoteFileSpace, type AttachSource, type OpenRemoteFile, type RemoteTab, type TransferProgress,
} from '../../lib/remote-file-space'
import { usePhoneLayout } from '../../lib/viewport'

const FilePanel = lazy(() => import('./RemoteFilePanel').then(module => ({ default: module.RemoteFilePanel })))

function useUploads(editor: ReturnType<typeof useRemoteComposer>, scope: RemoteFileScope) {
  const t = useTranslate()
  const client = useQueryClient()
  const [progress, setProgress] = useState<TransferProgress | null>(null)
  const [issue, setIssue] = useState<string | null>(null)
  const active = useRef<AbortController | null>(null)
  const files = editor.draft?.attachments ?? []
  useEffect(() => () => { active.current?.abort() }, [scope])
  const remove = (file: MachineAttachment) => {
    if (active.current) return
    editor.files(files.filter(entry => entry.id !== file.id))
    forgetRemoteAttachment(client, scope, file)
  }

  async function add(sources: AttachSource[]) {
    if (active.current || !sources.length) return
    if (files.length + sources.length > MAX_ATTACHMENTS_PER_MESSAGE) {
      setIssue(t('composer.attachments.max', { max: MAX_ATTACHMENTS_PER_MESSAGE }))
      return
    }
    const large = sources.find(item => item instanceof File && item.size > MAX_ATTACHMENT_BYTES)
    if (large instanceof File) {
      setIssue(t('attachments.tooLarge', { name: large.name, max: MAX_ATTACHMENT_BYTES / 1024 / 1024 }))
      return
    }
    const controller = new AbortController()
    active.current = controller
    const cancel = () => controller.abort()
    setIssue(null)
    let added = files
    try {
      for (const source of sources) {
        const name = source instanceof File ? source.name : source.path.split('/').at(-1)!
        const report = (done: number, total: number) => setProgress({ done, total, name, cancel })
        report(0, source instanceof File ? source.size : 0)
        const attachment = await attachRemoteFile(client, scope, source, controller.signal, report)
        if (controller.signal.aborted) {
          forgetRemoteAttachment(client, scope, attachment)
          return
        }
        added = [...added, attachment]
        editor.files(added)
      }
    } catch (error) {
      if (!controller.signal.aborted) setIssue((error as Error).message)
    } finally {
      active.current = null
      setProgress(null)
    }
  }
  return { files, progress, issue, dismiss: () => setIssue(null), add, remove }
}

/** Keep all filesystem operations next to the remote route. A path from another machine is
 * never a local panel scope, even if a project or a conversation happens to have the same ID. */
export function RemoteWorkspace({ location, agentLive, agentNames, children, device, writable, canAttach, manage, running, tabs }: {
  location: RemoteLocation; agentLive?: AgentLive; agentNames?: MachineActivity['customAgents']
  children: ReactNode; device: string; writable: boolean; canAttach: boolean; manage: boolean; running: boolean; tabs: RemoteTab[]
}) {
  const editor = useRemoteComposer(location)
  const { linkId, projectId, sessionId } = location
  const worktreeId = location.draft ? editor.draft?.worktreeId ?? null : null
  const scope = useMemo(() => ({ linkId, projectId, sessionId: sessionId ?? null, worktreeId }),
    [linkId, projectId, sessionId, worktreeId])
  const client = useQueryClient()
  const lookup = useMemo(() => ({
    key: 'machine:' + JSON.stringify(scope),
    check: (paths: string[]) => checkRemotePaths(client, scope, paths),
  }), [scope, client])
  useEffect(() => () => forgetFileLinks(lookup.key), [lookup])
  // Target files can change under an agent. Recheck only the open view at the end of a
  // turn. There is no watcher walking the remote tree, or timer polling while idle.
  const working = useRef<RemoteFileScope | null>(null)
  useEffect(() => {
    if (!running && working.current === scope) {
      invalidateMachineWorkspace(client, scope)
      void client.invalidateQueries({ queryKey: ['machines', 'preview', linkId, scope] })
    }
    working.current = running ? scope : null
  }, [scope, running, linkId, client])
  const uploads = useUploads(editor, scope)
  const files = tabs.includes('files')
  const [picked, choose] = useState<RemoteTab>('files')
  const agents = useMachineAgents(location, agentLive, choose, agentNames)
  const actions = useProjectActions(scope, device, tabs.includes('actions'), () => choose('actions'))
  const route = useLocation()
  const opened = useRef<string | null>(null)
  useEffect(() => {
    if (!actions || opened.current === route.key || !route.pathname.startsWith(location.root + '/')) return
    const id = new URLSearchParams(route.search).get('action')
    if (id && /^[a-zA-Z0-9_-]{1,100}$/.test(id)) {
      opened.current = route.key
      actions.open(id)
    }
  }, [actions, route, location.root])
  const tab = tabs.includes(picked) ? picked : tabs[0]
  const panel = usePanelPresence()
  const layout = usePanelLayout()
  const phone = usePhoneLayout()
  const [selection, select] = useState<{ scope: RemoteFileScope; file: OpenRemoteFile } | null>(null)
  const [dragging, setDragging] = useState(false)
  const open = useCallback((file: OpenRemoteFile) => {
    select({ scope, file })
    choose('files')
    setPanelOpen(true)
  }, [scope])
  const value = useMemo(() => ({ scope, open, device, writable, manage, lookup }), [scope, open, device, writable, manage, lookup])
  const t = useTranslate()
  return <LinkedAgents.Provider value={agents}>
    <OpenLinkedAgent.Provider value={agents?.open ?? null}>
    <RemoteActionsContext.Provider value={actions}>
    <RemoteFileSpace.Provider value={files ? value : null}>
    <RemoteAttachments.Provider value={canAttach ? uploads : null}>
      <div ref={layout.containerRef} className="relative flex h-full min-w-0 flex-1 overflow-clip"
        onDragOver={event => {
          if (!event.dataTransfer.types.includes('Files')) return
          event.preventDefault()
          event.dataTransfer.dropEffect = canAttach && !uploads.progress ? 'copy' : 'none'
          setDragging(canAttach && !uploads.progress)
        }}
        onDragLeave={event => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false) }}
        onDrop={event => {
          if (!event.dataTransfer.types.includes('Files')) return
          event.preventDefault()
          setDragging(false)
          if (canAttach) {
            void uploads.add(Array.from(event.dataTransfer.files))
            if (phone || !layout.docked) setPanelOpen(false)
          }
        }}>
        {children}
        {dragging && <div className="pointer-events-none absolute inset-3 z-30 grid place-items-center rounded-lg border-2 border-dashed border-accent bg-canvas/95">
          <span className="text-sm font-medium">{t('machines.files.drop', { name: device })}</span>
        </div>}
        {tab && panel.mounted && <Suspense fallback={null}>
          <FilePanel key={JSON.stringify(scope)} {...{ tab, tabs, choose, scope, device, writable }} visible={panel.open} docked={layout.docked} canDock={layout.canDock}
            insert={writable ? editor.append : undefined} file={selection?.scope === scope ? selection.file : null} back={() => select(null)} />
        </Suspense>}
      </div>
    </RemoteAttachments.Provider>
    </RemoteFileSpace.Provider>
    </RemoteActionsContext.Provider>
    </OpenLinkedAgent.Provider>
  </LinkedAgents.Provider>
}
