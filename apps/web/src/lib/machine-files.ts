import { useInfiniteQuery, useQuery, type QueryClient } from '@tanstack/react-query'
import {
  INLINE_IMAGE_TYPES, MACHINE_UPLOAD_BLOCK, MAX_ATTACHMENT_BYTES, MAX_EDITABLE_BYTES,
  type MachineAttachment, type MachineDirectory, type MachineFile, type MachineFileProblem, type MachineFileRef,
  type MachineFileRequest,
} from '@sillage/protocol'
import { startDownload } from './files-io'
import { translate } from './i18n'
import { callMachine } from './machines'
import { useDebounced } from './search'
import { uuidv4 } from './uuid'

export interface RemoteFileScope {
  linkId: string
  projectId: string | null
  sessionId: string | null
  worktreeId: string | null
}

type Progress = (loaded: number, total: number) => void
const problemLabels = {
  exists: 'machines.files.exists',
  changed: 'machines.files.changed',
  missing: 'machines.files.missing',
  forbidden: 'machines.files.forbidden',
  tooLarge: 'machines.files.tooLarge',
  busy: 'machines.files.busy',
  invalid: 'machines.files.invalid',
  failed: 'machines.files.failed',
} as const

export class RemoteFileError extends Error {
  constructor(readonly code: MachineFileProblem) {
    super(translate(problemLabels[code]))
  }
}

export async function requestFile(client: QueryClient, scope: RemoteFileScope, request: MachineFileRequest, signal?: AbortSignal) {
  const { linkId, ...location } = scope
  const { result } = await callMachine(client, linkId, { action: 'file', ...location, request }, signal)
  if (result.kind === 'error') throw new RemoteFileError(result.code)
  return result
}

export async function checkRemotePaths(client: QueryClient, scope: RemoteFileScope, paths: string[]) {
  const files: string[] = []
  let batch: string[] = []
  const send = async () => {
    if (!batch.length) return
    const result = await requestFile(client, scope, { kind: 'check', paths: batch })
    if (result.kind === 'check') files.push(...result.paths)
    batch = []
  }
  for (const path of paths) {
    if (path.length > 4096) continue
    if (batch.join('').length + path.length > 32_000) await send()
    batch.push(path)
  }
  await send()
  return { files }
}

/** Debounce on this side of the link. A late reply must never insert a name for the
 * previous query or the previously selected worktree. */
export function useRemoteFileSearch(scope: RemoteFileScope | null, purpose: 'files' | 'mention', query: string | null) {
  const settled = useDebounced(query, 130)
  const enabled = !!scope?.projectId && query !== null && query === settled && query.length <= 512
  const search = useQuery({
    queryKey: ['machines', 'file-search', scope?.linkId, scope, purpose, settled], enabled, retry: false,
    gcTime: 15_000, staleTime: 5_000, refetchOnWindowFocus: false,
    queryFn: async ({ client, signal }) => {
      const result = await requestFile(client, scope!, { kind: 'search', query: settled!, purpose }, signal)
      if (result.kind !== 'search') throw new RemoteFileError('invalid')
      return result
    },
  })
  return {
    entries: enabled ? (search.data?.entries ?? []).map(item => ({ ...item, name: item.path.split('/').at(-1)! })) : [],
    truncated: enabled && search.data?.truncated,
    loading: query !== null && query.length <= 512 && (!enabled || search.isPending), failed: enabled && search.isError,
  }
}

export async function listRemoteDirectory(client: QueryClient, scope: RemoteFileScope, dir: MachineDirectory, offset: number, signal: AbortSignal) {
  const result = await requestFile(client, scope, { ...dir, kind: 'list', offset }, signal)
  if (result.kind !== 'list') throw new RemoteFileError('invalid')
  return result
}

export function useRemoteDirectory(scope: RemoteFileScope, dir: MachineDirectory, enabled = true) {
  return useInfiniteQuery({
    queryKey: ['machines', 'directory', scope.linkId, scope, dir], initialPageParam: 0, retry: false,
    staleTime: 10_000, gcTime: 30_000, enabled,
    refetchOnWindowFocus: false, refetchOnReconnect: false,
    queryFn: ({ client, signal, pageParam }) => listRemoteDirectory(client, scope, dir, pageParam, signal),
    getNextPageParam: last => last.offset + last.entries.length < last.total ? last.offset + last.entries.length : undefined,
  })
}

export function invalidateMachineWorkspace(client: QueryClient, scope: RemoteFileScope) {
  for (const kind of ['directory', 'document', 'file-search', 'git']) {
    void client.invalidateQueries({
      queryKey: ['machines', kind, scope.linkId, { projectId: scope.projectId }], refetchType: 'active',
    })
  }
}

function encode(bytes: Uint8Array) {
  let binary = ''
  for (let at = 0; at < bytes.length; at += 8192) binary += String.fromCharCode(...bytes.subarray(at, at + 8192))
  return btoa(binary)
}

function decode(base64: string) {
  const text = atob(base64)
  const bytes = new Uint8Array(text.length)
  for (let i = 0; i < text.length; i++) bytes[i] = text.charCodeAt(i)
  return bytes
}

export type RemoteDocument = { file: MachineFile } & (
  | { kind: 'text'; content: string; lossy: boolean }
  | { kind: 'image'; image: Blob }
  | { kind: 'download' }
)

// Load at most one block until the host and the browser agree on a preview. An unchanged
// document or a large archive costs one metadata message. Only raster images get object URLs.
export async function readRemoteFile(client: QueryClient, scope: RemoteFileScope, ref: MachineFileRef,
  signal: AbortSignal, progress: Progress, previous?: RemoteDocument): Promise<RemoteDocument> {
  const first = await requestFile(client, scope, { kind: 'open', ...ref, cachedVersion: previous?.file.version }, signal)
  if (first.kind === 'unchanged' && previous && first.version === previous.file.version) return previous
  if (first.kind === 'download') return { kind: 'download', file: first.file }
  if (first.kind !== 'read') throw new RemoteFileError('invalid')
  const { file } = first
  const image = (INLINE_IMAGE_TYPES as readonly string[]).includes(file.mimeType)
  const header = decode(first.data)
  if (file.sizeBytes > (image ? MAX_ATTACHMENT_BYTES : MAX_EDITABLE_BYTES) || (!image && header.includes(0))) {
    return { kind: 'download', file }
  }
  const bytes = new Uint8Array(file.sizeBytes)
  bytes.set(header)
  progress(header.length, bytes.length)
  for (let offset = header.length; offset < bytes.length;) {
    const next = await requestFile(client, scope, { kind: 'read', source: file.source, path: file.path, offset, version: file.version }, signal)
    if (next.kind !== 'read' || next.file.sizeBytes !== bytes.length || !next.data) throw new RemoteFileError('changed')
    const block = decode(next.data)
    bytes.set(block, offset)
    offset += block.length
    progress(offset, bytes.length)
  }
  if (image) return { kind: 'image', file, image: new Blob([bytes], { type: file.mimeType }) }
  if (bytes.includes(0)) return { kind: 'download', file }
  // Preserve a BOM through a round trip, and never write back a replacement character for invalid UTF-8.
  try {
    return { kind: 'text', file, content: new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes), lossy: false }
  } catch {
    return { kind: 'text', file, content: new TextDecoder().decode(bytes), lossy: true }
  }
}

type Transfer = { kind: 'upload'; filename: string } | { kind: 'write'; path: string; version: string }
async function transfer(client: QueryClient, scope: RemoteFileScope, target: Transfer, source: Blob, signal: AbortSignal, progress: Progress) {
  const transferId = uuidv4()
  const total = source.size
  if (total > (target.kind === 'write' ? MAX_EDITABLE_BYTES : MAX_ATTACHMENT_BYTES)) throw new RemoteFileError('tooLarge')
  let offset = 0
  try {
    do {
      const bytes = await source.slice(offset, offset + MACHINE_UPLOAD_BLOCK).arrayBuffer()
      signal.throwIfAborted()
      const result = await requestFile(client, scope, { ...target, transferId, offset, total, data: encode(new Uint8Array(bytes)) }, signal)
      offset += bytes.byteLength
      progress(offset, total)
      if (result.kind !== 'part') return result
      if (result.next !== offset) throw new RemoteFileError('invalid')
    } while (offset < total)
    throw new RemoteFileError('invalid')
  } catch (error) {
    // Drop an incomplete reservation as soon as possible. The host expires it if it cannot be reached.
    if (total > MACHINE_UPLOAD_BLOCK) void requestFile(client, scope, { kind: 'cancel', transferId }).catch(() => {})
    throw error
  }
}

export async function writeRemoteFile(client: QueryClient, scope: RemoteFileScope, file: MachineFile, text: string,
  signal: AbortSignal, progress: Progress) {
  if (file.source !== 'project' || !file.editable) throw new RemoteFileError('forbidden')
  const result = await transfer(client, scope, { kind: 'write', path: file.path, version: file.version }, new Blob([text]), signal, progress)
  if (result.kind !== 'written') throw new RemoteFileError('invalid')
  return result.file
}

export async function attachRemoteFile(client: QueryClient, scope: RemoteFileScope,
  source: File | (MachineDirectory & { version?: string }), signal: AbortSignal, progress: Progress) {
  const result = source instanceof File
    ? await transfer(client, scope, { kind: 'upload', filename: source.name }, source, signal, progress)
    : await requestFile(client, scope, { kind: 'attach', ...source }, signal)
  if (result.kind !== 'attached') throw new RemoteFileError('invalid')
  return result.attachment
}

export function forgetRemoteAttachment(client: QueryClient, scope: RemoteFileScope, { id, proof }: MachineAttachment) {
  void requestFile(client, scope, { kind: 'discard', attachment: { id, proof } }).catch(() => {})
}

export function downloadRemoteFile(scope: RemoteFileScope, file: MachineFile) {
  const { linkId, projectId, sessionId, worktreeId } = scope
  const query = new URLSearchParams({ source: file.source, path: file.path, version: file.version })
  if (projectId) query.set('projectId', projectId)
  if (sessionId) query.set('sessionId', sessionId)
  if (worktreeId) query.set('worktreeId', worktreeId)
  startDownload('/api/machines/links/' + linkId + '/download?' + query, file.filename)
}
