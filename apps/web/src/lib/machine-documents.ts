import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query'
import type { MachineFile, MachineFileRef } from '@sillage/protocol'
import { useEffect, useState } from 'react'
import { ask } from './ask'
import { translate } from './i18n'
import { readRemoteFile, RemoteFileError, writeRemoteFile, type RemoteDocument, type RemoteFileScope } from './machine-files'

interface Draft {
  path: string
  version: string
  content: string
}

const draftPrefix = ['machines', 'file-drafts']
const draftKey = (scope: RemoteFileScope) => [...draftPrefix, scope.linkId, scope]
const guarded = new WeakSet<QueryClient>()
const empty: Draft[] = []

// Never persist linked files to localStorage or IndexedDB. A dirty editor survives moving between
// sessions on this page. Warn on leaving the page even if that panel is currently closed.
function guard(client: QueryClient) {
  if (guarded.has(client)) return
  guarded.add(client)
  window.addEventListener('beforeunload', event => {
    if (!client.getQueriesData<Draft[]>({ queryKey: draftPrefix }).some(([, entries]) => entries?.length)) return
    event.preventDefault()
    event.returnValue = true
  })
}

export function useRemoteEdits(scope: RemoteFileScope) {
  const { data } = useQuery({ queryKey: draftKey(scope), queryFn: () => empty, enabled: false, gcTime: Infinity })
  return data ?? empty
}

// Another session can be editing the same tree. We only know a session's precise
// working directory on the host, so err on the side of keeping its draft safe.
export function pendingMachineEdit(client: QueryClient, scope: RemoteFileScope, path: string) {
  const key = [...draftPrefix, scope.linkId, { projectId: scope.projectId }]
  for (const [, edits] of client.getQueriesData<Draft[]>({ queryKey: key })) {
    const draft = edits?.find(edit => edit.path === path || edit.path.startsWith(path + '/'))
    if (draft) return draft.path
  }
  return null
}

function putDraft(client: QueryClient, scope: RemoteFileScope, path: string, value: Draft | null) {
  if (value) guard(client)
  client.setQueryData<Draft[]>(draftKey(scope), current => {
    const rest = current?.filter(entry => entry.path !== path) ?? []
    return value ? [value, ...rest] : rest
  })
}

export function useRemoteDocument(scope: RemoteFileScope, target: MachineFileRef) {
  const client = useQueryClient()
  const key = ['machines', 'document', scope.linkId, scope, target.source, target.path]
  const [percent, setPercent] = useState(0)
  const progress = (done: number, total: number) => setPercent(total ? Math.round(done / total * 100) : 100)
  const read = useQuery({
    queryKey: key, retry: false, gcTime: 0, staleTime: 10_000, refetchOnWindowFocus: true, refetchOnReconnect: true,
    queryFn: ({ signal }) => readRemoteFile(client, scope, { source: target.source, path: target.path }, signal, progress,
      client.getQueryData<RemoteDocument>(key)),
  })
  const document = read.data
  const file = document?.file
  const edits = useRemoteEdits(scope)
  // A rename or deletion on the host must not strand the only copy of unsaved text.
  // Keep the draft readable from the directory even if the original path no longer resolves.
  const path = file?.source === 'project' ? file.path : target.source === 'project' ? target.path : null
  const draft = path ? edits.find(entry => entry.path === path) : undefined
  const text = document?.kind === 'text' ? document.content : null
  const dirty = !!draft && (draft.content !== text || (document?.kind === 'text' && document.lossy))
  const conflict = dirty && !!file && draft.version !== file.version
  const [revision, bump] = useState(0)
  const canEdit = !read.error && file?.editable && document?.kind === 'text' && !document.lossy
  const [showDiff, compare] = useState(false)
  const refresh = () => {
    setPercent(0)
    void read.refetch()
  }
  const write = useMutation({
    mutationFn: async ({ file, draft }: { file: MachineFile; draft: Draft }) => {
      setPercent(0)
      return writeRemoteFile(client, scope, file, draft.content, new AbortController().signal, progress)
    },
    retry: false, gcTime: 0,
    onSuccess: async (saved, { draft }) => {
      await client.cancelQueries({ queryKey: key, exact: true })
      const current = client.getQueryData<Draft[]>(draftKey(scope))?.find(entry => entry.path === saved.path)
      // A keystroke during the final network round trip belongs to the next version.
      if (current) putDraft(client, scope, saved.path, current.content === draft.content ? null : { ...current, version: saved.version })
      client.setQueryData<RemoteDocument>(key, (): RemoteDocument => ({ file: saved, kind: 'text', content: draft.content, lossy: false }))
      void client.invalidateQueries({ queryKey: ['machines', 'git', scope.linkId, { projectId: scope.projectId }] })
      compare(false)
    },
    onError: error => {
      if (error instanceof RemoteFileError && error.code === 'changed') refresh()
    },
  })
  useEffect(() => {
    // A save may have succeeded on the host just before the connection dropped. Once a
    // refresh sees the exact draft, the editor no longer needs to guard against closing.
    if (!draft || dirty || write.isPending || read.error) return
    const latest = client.getQueryData<Draft[]>(draftKey(scope))?.find(entry => entry.path === draft.path)
    if (latest?.content === text) putDraft(client, scope, draft.path, null)
  }, [draft, dirty, write.isPending, read.error, text, client, scope])
  const save = async () => {
    if (!file || !canEdit || !draft || !dirty || write.isPending || read.isFetching) return
    if (conflict && !await ask({ title: translate('editor.conflict.overwriteConfirm'),
      body: translate('editor.conflict.overwriteConfirm.body', { path: file.path }), confirmLabel: translate('editor.conflict.overwriteConfirm.action') })) return
    write.mutate({ file, draft })
  }
  const discard = async () => {
    if (!draft || !dirty || write.isPending) return
    if (!await ask({ title: translate('editor.discard.confirm'), body: translate('editor.discard.confirm.body', { path: draft.path }),
      confirmLabel: translate('editor.discard.confirm.action') })) return
    putDraft(client, scope, draft.path, null)
    write.reset()
    bump(current => current + 1)
    compare(false)
    refresh()
  }
  const change = (content: string) => {
    if (!file || !canEdit) return
    putDraft(client, scope, file.path, content === text && !write.isPending ? null : {
      path: file.path, version: draft?.version ?? file.version, content,
    })
  }
  return {
    document, file, content: document || read.error ? draft?.content ?? text : null, readOnly: !canEdit,
    dirty, conflict, save, change, discard,
    refresh: () => { write.reset(); refresh() }, percent, compare, showDiff, original: showDiff ? text : null,
    error: read.error ?? (conflict ? null : write.error), loading: read.isFetching, saving: write.isPending,
    revision: read.dataUpdatedAt + revision,
  }
}
