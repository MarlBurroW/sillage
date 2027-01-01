import { isUtf8 } from 'node:buffer'
import { createHash, randomUUID } from 'node:crypto'
import { constants, lstatSync, realpathSync, renameSync, type BigIntStats } from 'node:fs'
import { access, lstat, open, realpath, rm, stat, type FileHandle } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, relative, sep } from 'node:path'
import {
  INLINE_IMAGE_TYPES, MACHINE_DIRECTORY_PAGE, MACHINE_READ_BLOCK, MAX_ATTACHMENT_BYTES, MAX_EDITABLE_BYTES, machineFilename,
  type MachineFile, type MachineFileProblem, type MachineFileRef, type MachineFileRequest, type MachineFileResult,
} from '@sillage/protocol'
import { sniffMimeType, type AttachmentStore } from '../attachments/store.js'
import { conversationOutputsDir, conversationOutputsRoot } from '../conversations/outputs.js'
import { DomainError } from '../errors.js'
import { MENTION_RESULTS, searchTree, searchWorkspaceEntries, type WorkspaceEntry } from '../search/search-files.js'
import { createEntry, deleteEntry, listDirectory, moveEntry, refuseGitInternals, resolveRealInside } from '../workspace.js'

export interface FileScope {
  userId: string
  sessionId: string | null
  root: string | null
  data: string
  attachments: AttachmentStore
  writable: boolean
  check: () => void
}

export class FileProblem extends Error {
  constructor(readonly code: MachineFileProblem) { super(code) }
}

// Filesystem errors can contain private paths on the host. Return only a small, translated category.
export function fileFailure(error: unknown): MachineFileResult {
  if (error instanceof FileProblem) return { kind: 'error', code: error.code }
  if (error instanceof DomainError) {
    if (error.status === 401) throw error
    if (error.code === 'entry_exists') return { kind: 'error', code: 'exists' }
    if (error.code === 'move_into_self') return { kind: 'error', code: 'invalid' }
    if (error.status === 400 && error.code.endsWith('_failed')) return { kind: 'error', code: 'failed' }
    return { kind: 'error', code: error.status === 404 ? 'missing' : 'forbidden' }
  }
  switch ((error as NodeJS.ErrnoException)?.code) {
    case 'ENOENT': case 'ENOTDIR': return { kind: 'error', code: 'missing' }
    case 'EACCES': case 'EPERM': case 'ELOOP': return { kind: 'error', code: 'forbidden' }
    default: return { kind: 'error', code: 'failed' }
  }
}

export function inside(root: string, path: string) {
  const part = relative(root, path)
  return !isAbsolute(part) && part !== '..' && !part.startsWith('..' + sep)
}

function portable(path: string) {
  return path.split(sep).join('/')
}

function permitted(name: string) {
  // Include dotfiles such as .gitignore, but never repository storage, temporary saves or device streams.
  return machineFilename.safeParse(name).success && !/^\.git[ .]*$/i.test(name)
    && !name.startsWith('.sillage-save-') && (process.platform !== 'win32' || !name.includes(':'))
}

function outputs(scope: FileScope) {
  return scope.sessionId ? conversationOutputsDir(conversationOutputsRoot(scope.data), scope.sessionId) : null
}

type Entry = { source: 'project' | 'outputs'; path: string }
function location(scope: FileScope, ref: MachineFileRef): Entry {
  if (ref.source === 'outputs' || ref.source === 'project') return { source: ref.source, path: ref.path }
  if (ref.source !== 'reference') throw new FileProblem('forbidden')
  if (!isAbsolute(ref.path)) return { source: 'project', path: portable(ref.path).replace(/^\.\//, '') }
  const folder = outputs(scope)
  if (folder && inside(folder, ref.path)) return { source: 'outputs', path: portable(relative(folder, ref.path)) }
  if (scope.root && inside(scope.root, ref.path)) return { source: 'project', path: portable(relative(scope.root, ref.path)) }
  throw new FileProblem('forbidden')
}

async function locate(scope: FileScope, ref: Entry) {
  const root = ref.source === 'project' ? scope.root : outputs(scope)
  if (!root || isAbsolute(ref.path) || (ref.path && !ref.path.split('/').every(permitted))) throw new FileProblem('forbidden')
  refuseGitInternals(ref.path)
  const absolute = await resolveRealInside(root, ref.path)
  const [base, target, privateRoot] = await Promise.all([realpath(root), realpath(absolute), realpath(scope.data)])
  // Even an absolute link written by an agent must stay in this particular session. An outputs
  // directory replaced by a symlink must not point into another session or the machine's data.
  if (ref.source === 'outputs') {
    if (base !== conversationOutputsDir(conversationOutputsRoot(privateRoot), scope.sessionId!)) throw new FileProblem('forbidden')
  } else if (inside(privateRoot, target) && !inside(join(privateRoot, 'worktrees'), base)) throw new FileProblem('forbidden')
  const canonical = portable(relative(base, target))
  if (!inside(base, target) || (canonical && !canonical.split('/').every(permitted))) throw new FileProblem('forbidden')
  return { target, absolute, privateRoot, base }
}

export async function checkFiles(scope: FileScope, paths: string[]): Promise<MachineFileResult> {
  const valid = await Promise.all(paths.map(async path => {
    try {
      const { target } = await find(scope, { source: 'reference', path })
      return (await lstat(target)).isFile()
    } catch { return false }
  }))
  return { kind: 'check', paths: paths.filter((_, index) => valid[index]) }
}

async function visibleEntry(scope: FileScope, { path, isDirectory }: WorkspaceEntry) {
  try {
    const { target } = await locate(scope, { source: 'project', path })
    const info = await lstat(target)
    return isDirectory ? info.isDirectory() : info.isFile()
  } catch { return false }
}

// A fuzzy index is a hint, not an access decision. Check both new suggestions and paths
// picked earlier against the current tree. Never pass an absolute path to the peer.
export async function searchFiles(scope: FileScope, request: Extract<MachineFileRequest, { kind: 'search' }>): Promise<MachineFileResult> {
  if (!scope.root) throw new FileProblem('forbidden')
  await locate(scope, { source: 'project', path: '' })
  const { entries, truncated } = request.purpose === 'mention'
    ? await searchWorkspaceEntries(scope.root, request.query, { limit: MENTION_RESULTS })
    : await searchTree(scope.root, request.query)
  const valid = await Promise.all(entries.map(entry => entry.path.length <= 4096 && visibleEntry(scope, entry)))
  return { kind: 'search', truncated, entries: entries.filter((_, i) => valid[i]).map(({ path, isDirectory }) => ({ path, isDirectory })) }
}

export async function mentionsAllowed(scope: FileScope, paths: string[]) {
  const valid = await Promise.all(paths.map(value => visibleEntry(scope, { path: value.replace(/\/$/, ''), isDirectory: value.endsWith('/') })))
  return valid.every(Boolean)
}

export async function listFiles(scope: FileScope, request: Extract<MachineFileRequest, { kind: 'list' }>): Promise<MachineFileResult> {
  const { source, path, offset } = request
  const root = source === 'outputs' ? outputs(scope) : scope.root
  if (!root) throw new FileProblem('forbidden')
  // Many sessions never produce a file. Browsing them must not create a directory.
  if (source === 'outputs' && !path && !(await lstat(root).catch(() => null))) {
    return { kind: 'list', source, path, offset, total: 0, entries: [] }
  }
  const { target, privateRoot, base } = await locate(scope, request)
  const { entries, total } = await listDirectory(root, path, {
    offset, limit: MACHINE_DIRECTORY_PAGE,
    includeTarget: link => (base === link || relative(base, link).split(sep).every(permitted))
      && (!inside(privateRoot, link) || inside(privateRoot, base)),
    include: name => permitted(name) && join(target, name) !== privateRoot && path.length + name.length + (path ? 1 : 0) <= 4096,
  })
  return { kind: 'list', source, path, offset, total, entries: entries.map(({ name, isDirectory }) => ({ name, isDirectory })) }
}

type EntryRequest = Extract<MachineFileRequest, { kind: 'create' | 'inspect' | 'delete' | 'move' }>

// The list carries names only. Take a version when the confirmation opens and verify it
// again immediately before the change, including the parent of an as-yet nonexistent path.
export async function changeEntry(scope: FileScope, request: EntryRequest): Promise<MachineFileResult> {
  const root = scope.root
  if (!root || !scope.writable) throw new FileProblem('forbidden')
  const { path } = request
  const destination = async (value: string) => {
    const parts = value.split('/')
    const name = parts.pop()!
    if (!permitted(name)) throw new FileProblem('forbidden')
    const parent = parts.join('/')
    const { target, absolute, privateRoot } = await locate(scope, { source: 'project', path: parent })
    const child = join(target, name)
    if (child === privateRoot || !(await lstat(target)).isDirectory()) throw new FileProblem('forbidden')
    const check = () => {
      scope.check()
      if (realpathSync(absolute) !== target) throw new FileProblem('changed')
      // Including dangling symbolic links, which stat() treats as a free name.
      if (lstatSync(child, { throwIfNoEntry: false })) throw new FileProblem('exists')
    }
    return { name, parent, check }
  }
  if (request.kind === 'create') {
    const { name, parent, check } = await destination(path)
    await createEntry(root, parent, name, request.directory ? 'directory' : 'file', check)
    return { kind: 'done' }
  }
  const { target, absolute, privateRoot, base } = await locate(scope, { source: 'project', path })
  if (!path || target === base || inside(target, privateRoot)) throw new FileProblem('forbidden')
  const info = await lstat(target)
  if (!info.isFile() && !info.isDirectory()) throw new FileProblem('forbidden')
  const current = () => versionOf(absolute, lstatSync(absolute, { bigint: true }))
  if (request.kind === 'inspect') return { kind: 'entry', path, directory: info.isDirectory(), version: current() }
  const check = () => {
    scope.check()
    if (realpathSync(absolute) !== target || current() !== request.version) throw new FileProblem('changed')
  }
  if (request.kind === 'delete') await deleteEntry(root, path, check)
  else {
    if (path === request.to) throw new FileProblem('invalid')
    const to = await destination(request.to)
    await moveEntry(root, path, request.to, () => { check(); to.check() })
  }
  return { kind: 'done' }
}

type Located = { source: MachineFile['source']; path: string; filename: string; target: string }
async function find(scope: FileScope, ref: MachineFileRef): Promise<Located> {
  if (ref.source === 'attachment') {
    const row = scope.attachments.get(ref.path)
    if (!scope.sessionId || !row || row.userId !== scope.userId || row.conversationId !== scope.sessionId
      || row.cardId || row.notificationId) throw new FileProblem('forbidden')
    const root = scope.attachments.root
    const target = await realpath(await resolveRealInside(root, relative(root, row.storagePath)))
    if (!inside(await realpath(root), target)) throw new FileProblem('forbidden')
    return { source: ref.source, path: row.id, target, filename: row.filename }
  }
  const entry = location(scope, ref)
  const { target } = await locate(scope, entry)
  return { ...entry, target, filename: basename(entry.path) }
}

// Unlike mtime alone this also changes for an atomic replacement or a same-sized edit whose
// original mtime was restored. The canonical host path never travels in the reply.
function versionOf(target: string, info: BigIntStats) {
  return createHash('sha256').update([target, info.dev, info.ino, info.size, info.ctimeNs, info.mtimeNs].join('\0')).digest('hex')
}

function describe(scope: FileScope, found: Located, info: BigIntStats, header: Buffer): MachineFile {
  const { source, path, filename, target } = found
  const sizeBytes = Number(info.size)
  const mimeType = sniffMimeType(header, filename)
  return { source, path, filename, sizeBytes, mimeType, version: versionOf(target, info),
    editable: scope.writable && source === 'project' && sizeBytes <= MAX_EDITABLE_BYTES && !header.includes(0) }
}

async function readBytes(handle: FileHandle, offset: number, length: number) {
  const bytes = Buffer.allocUnsafe(length)
  for (let done = 0; done < length;) {
    const { bytesRead } = await handle.read(bytes, done, length - done, offset + done)
    if (!bytesRead) throw new FileProblem('changed')
    done += bytesRead
  }
  return bytes
}

export async function readBytesOf(scope: FileScope, ref: MachineFileRef, offset: number, version?: string, forAttachment = false) {
  return readLocated(scope, await find(scope, ref), offset, version, forAttachment ? 'attachment' : 'block')
}

async function readLocated(scope: FileScope, found: Located, offset: number, version: string | undefined, mode: 'attachment' | 'block' | 'preview') {
  const forAttachment = mode === 'attachment'
  const preview = mode === 'preview'
  const { target } = found
  const entry = await lstat(target, { bigint: true })
  if (!entry.isFile() || !Number.isSafeInteger(Number(entry.size))) throw new FileProblem('missing')
  const size = Number(entry.size)
  if (forAttachment && size > MAX_ATTACHMENT_BYTES) throw new FileProblem('tooLarge')
  if ((offset && !version) || offset > size || (version && versionOf(target, entry) !== version)) throw new FileProblem('changed')
  const handle = await open(target, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0))
  try {
    const info = await handle.stat({ bigint: true })
    const stamp = versionOf(target, entry)
    if (!info.isFile() || versionOf(target, info) !== stamp || await realpath(target) !== target) throw new FileProblem('changed')
    // For an initial preview, a small local probe can spare an entire block over the network.
    const probe = (offset || preview) ? await readBytes(handle, 0, Math.min(8192, size)) : null
    const download = preview && probe && !canPreview(sniffMimeType(probe, found.filename), size, probe)
    const length = Math.min(forAttachment ? MAX_ATTACHMENT_BYTES : MACHINE_READ_BLOCK, size - offset)
    const data = probe && (download || (!offset && probe.length === length)) ? probe : await readBytes(handle, offset, length)
    const header = probe ?? data.subarray(0, 8192)
    if (versionOf(target, await handle.stat({ bigint: true })) !== stamp
      || versionOf(target, await lstat(target, { bigint: true })) !== stamp) throw new FileProblem('changed')
    return { data, file: describe(scope, found, info, header) }
  } finally { await handle.close() }
}

function canPreview(mime: string, size: number, header: Buffer) {
  return (INLINE_IMAGE_TYPES as readonly string[]).includes(mime)
    ? size <= MAX_ATTACHMENT_BYTES : size <= MAX_EDITABLE_BYTES && !header.includes(0)
}

export async function openFile(scope: FileScope, request: Extract<MachineFileRequest, { kind: 'open' }>): Promise<MachineFileResult> {
  const found = await find(scope, request)
  if (request.cachedVersion) {
    const info = await lstat(found.target, { bigint: true })
    if (info.isFile() && versionOf(found.target, info) === request.cachedVersion) {
      return { kind: 'unchanged', version: request.cachedVersion }
    }
  }
  const { data, file } = await readLocated(scope, found, 0, undefined, 'preview')
  if (!canPreview(file.mimeType, file.sizeBytes, data)) return { kind: 'download', file }
  return { kind: 'read', file, offset: 0, data: data.toString('base64') }
}

// Stage beside the destination for an atomic rename. Recheck access, canonical destination and
// version after writing the temporary file, with no asynchronous gap before committing the edit.
export async function writeText(scope: FileScope, path: string, version: string, bytes: Buffer) {
  if (!scope.writable || bytes.length > MAX_EDITABLE_BYTES || !isUtf8(bytes) || bytes.includes(0)) throw new FileProblem('invalid')
  const ref = { source: 'project' as const, path }
  const { target, absolute } = await locate(scope, ref)
  const info = await stat(target, { bigint: true })
  if (!info.isFile() || versionOf(target, info) !== version) throw new FileProblem('changed')
  if (Number(info.size) > MAX_EDITABLE_BYTES) throw new FileProblem('tooLarge')
  const previous = await readBytesOf(scope, ref, 0, version, true)
  if (!previous.file.editable || !isUtf8(previous.data) || previous.data.includes(0)) throw new FileProblem('invalid')
  await access(target, constants.W_OK)
  const temp = join(dirname(target), '.sillage-save-' + randomUUID())
  const handle = await open(temp, 'wx', 0o600)
  try {
    try {
      await handle.writeFile(bytes)
      await handle.chmod(Number(info.mode) & 0o777)
    } finally { await handle.close() }
    scope.check()
    if (realpathSync(absolute) !== target || versionOf(target, lstatSync(target, { bigint: true })) !== version) {
      throw new FileProblem('changed')
    }
    renameSync(temp, target)
    return describe(scope, { ...ref, filename: basename(path), target }, lstatSync(target, { bigint: true }), bytes.subarray(0, 8192))
  } catch (error) {
    await rm(temp, { force: true }).catch(() => {})
    throw error
  }
}
