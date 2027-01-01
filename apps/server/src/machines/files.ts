import { createHmac, timingSafeEqual } from 'node:crypto'
import type { machineGrants } from '@sillage/db'
import {
  MACHINE_DIRECTORY_PAGE, MACHINE_READ_BLOCK, MACHINE_UPLOAD_BLOCK,
  type MachineAction, type MachineFileRequest, type MachineFileResult, type MachineReply,
} from '@sillage/protocol'
import { unauthorized } from '../errors.js'
import { FileProblem, changeEntry, checkFiles, fileFailure, listFiles, openFile, readBytesOf, searchFiles, writeText, type FileScope } from './file-access.js'

type Grant = typeof machineGrants.$inferSelect
type FileAction = Extract<MachineAction, { action: 'file' }>
type Post = Extract<MachineAction, { action: 'postFiles' }>
type Block = Extract<MachineFileRequest, { kind: 'upload' | 'write' }>
type PartialFile = { grantId: string; scope: string; bytes: Buffer; next: number; expiry: NodeJS.Timeout }
const memoryBudget = 64 * 1024 * 1024

// Validate the association on the receiving side too. In particular a host may not supply
// a URL, a different attachment, a different block or an absolute path for the next operation.
export function matchesFileReply(action: FileAction, reply: MachineReply<'file'>) {
  const { request } = action
  const { result } = reply
  if (action.sessionId !== reply.sessionId || action.projectId !== reply.projectId || action.worktreeId !== reply.worktreeId) return false
  switch (result.kind) {
    case 'error': return true
    case 'entry': return request.kind === 'inspect' && request.path === result.path
    case 'check': return request.kind === 'check' && result.paths.every(path => request.paths.includes(path))
    case 'search': return request.kind === 'search' && (request.purpose === 'mention' || result.entries.every(entry => !entry.isDirectory))
    case 'list': return request.kind === 'list' && request.source === result.source && request.path === result.path
      && request.offset === result.offset && result.entries.length === Math.min(MACHINE_DIRECTORY_PAGE, Math.max(0, result.total - result.offset))
    case 'unchanged': return request.kind === 'open' && request.cachedVersion === result.version
    case 'download': return request.kind === 'open' && (request.source === 'reference' ? result.file.source !== 'attachment'
      : request.source === result.file.source && request.path === result.file.path)
    case 'read': {
      const file = result.file
      if (request.kind !== 'open' && request.kind !== 'read') return false
      return (request.kind === 'open' ? result.offset === 0 : request.offset === result.offset
          && (!request.version || request.version === file.version))
        && result.offset <= file.sizeBytes
        && (request.source === 'reference' ? file.source !== 'attachment' : request.source === file.source && request.path === file.path)
        && Buffer.byteLength(result.data, 'base64') === Math.min(file.sizeBytes - result.offset, MACHINE_READ_BLOCK)
    }
    case 'part': return (request.kind === 'upload' || request.kind === 'write') && request.transferId === result.transferId
      && result.next === request.offset + MACHINE_UPLOAD_BLOCK && result.next < request.total
    case 'attached': return request.kind === 'attach' || (request.kind === 'upload' && request.filename === result.attachment.filename
      && request.total === result.attachment.sizeBytes && request.offset + MACHINE_UPLOAD_BLOCK >= request.total)
    case 'written': return request.kind === 'write' && request.path === result.file.path && result.file.source === 'project'
      && result.file.sizeBytes === request.total && request.offset + MACHINE_UPLOAD_BLOCK >= request.total
    case 'done': return ['cancel', 'discard', 'create', 'move', 'delete'].includes(request.kind)
  }
}

export class MachineFiles {
  private readonly transfers = new Map<string, PartialFile>()
  constructor(private readonly key: Buffer) {}

  private forget(id: string) {
    const partial = this.transfers.get(id)
    if (partial) clearTimeout(partial.expiry)
    this.transfers.delete(id)
  }

  revoke(grantId: string) {
    for (const [id, part] of this.transfers) if (part.grantId === grantId) this.forget(id)
  }

  // Possessing a link does not confer access to a user's other unsent files, even in the same
  // account. A retry can prove the original selection after a restart, without a second upload.
  private proof(grant: Grant, projectId: string | null, sessionId: string | null, id: string) {
    return createHmac('sha256', this.key).update(JSON.stringify(['attachment-v1', grant.id, projectId, sessionId, id])).digest('hex')
  }

  verify(grant: Grant, { message, attachments, mentions = [] }: Post) {
    if ((!attachments.length && (!mentions.length || !message.text)) || new Set(mentions).size !== mentions.length
        || !mentions.every(path => message.text.includes('@' + path))) throw unauthorized()
    if (!grant.files || !grant.writable || new Set(attachments.map(file => file.id)).size !== attachments.length) throw unauthorized()
    for (const { id, proof } of attachments) {
      const expected = this.proof(grant, message.projectId, 'id' in message ? message.id : null, id)
      if (!timingSafeEqual(Buffer.from(proof), Buffer.from(expected))) throw unauthorized()
    }
    return attachments.map(file => file.id)
  }

  // Keep incomplete transfers out of the project and the attachments store. A bounded reservation,
  // an exact block size and an idle timeout bound memory even for a disconnected client.
  private accept(grant: Grant, action: FileAction, request: Block, root: string | null) {
    const { transferId, offset, total, data } = request
    const id = grant.id + ':' + transferId
    const scope = JSON.stringify([action.projectId, action.sessionId, action.worktreeId, root, total, request.kind,
      request.kind === 'upload' ? request.filename : [request.path, request.version]])
    const chunk = Buffer.from(data, 'base64')
    if ((total > 0 && offset >= total) || chunk.length !== Math.min(total - offset, MACHINE_UPLOAD_BLOCK) || chunk.toString('base64') !== data) throw new FileProblem('invalid')
    let partial = this.transfers.get(id)
    if (!partial && offset === 0) {
      const held = [...this.transfers.values()]
      if (held.length >= 24 || held.filter(entry => entry.grantId === grant.id).length >= 5
        || held.reduce((sum, entry) => sum + entry.bytes.length, total) > memoryBudget) throw new FileProblem('busy')
      partial = { grantId: grant.id, scope, bytes: Buffer.alloc(total), next: 0,
        expiry: setTimeout(() => this.forget(id), 60_000).unref() }
      this.transfers.set(id, partial)
    }
    if (!partial || partial.next !== offset || partial.scope !== scope) throw new FileProblem('invalid')
    partial.expiry.refresh()
    chunk.copy(partial.bytes, offset)
    partial.next += chunk.length
    if (partial.next !== total) return { kind: 'part' as const, transferId, next: partial.next }
    // Reject a repeated final block, including a zero-byte upload, while the write is in flight.
    clearTimeout(partial.expiry)
    partial.next = -1
    return { kind: 'complete' as const, bytes: partial.bytes, id }
  }

  private async save(grant: Grant, action: FileAction, scope: FileScope, filename: string, content: Buffer): Promise<MachineFileResult> {
    scope.check()
    const attachment = await scope.attachments.save({ userId: scope.userId, filename, content })
    try { scope.check() } catch (error) {
      await scope.attachments.remove(attachment.id)
      throw error
    }
    return { kind: 'attached', attachment: { ...attachment, proof: this.proof(grant, action.projectId, action.sessionId, attachment.id) } }
  }

  private async execute(grant: Grant, action: FileAction, scope: FileScope): Promise<MachineFileResult> {
    const { request } = action
    if (request.kind === 'check') return checkFiles(scope, request.paths)
    if (request.kind === 'search') return searchFiles(scope, request)
    if (request.kind === 'list') return listFiles(scope, request)
    if (request.kind === 'open') return openFile(scope, request)
    if (request.kind === 'read') {
      const { file, data } = await readBytesOf(scope, request, request.offset, request.version)
      return { kind: 'read', file, offset: request.offset, data: data.toString('base64') }
    }
    if (!grant.writable) throw new FileProblem('forbidden')
    if (request.kind === 'inspect' || request.kind === 'create' || request.kind === 'move' || request.kind === 'delete') {
      if (!grant.access.includes('entries')) throw new FileProblem('forbidden')
      return changeEntry(scope, request)
    }
    if (request.kind === 'cancel') {
      // A completed transfer still owns its reservation while the filesystem write runs.
      const id = grant.id + ':' + request.transferId
      if (this.transfers.get(id)?.next !== -1) this.forget(id)
      return { kind: 'done' }
    }
    if (request.kind === 'discard') {
      const { id, proof } = request.attachment
      if (this.proof(grant, action.projectId, action.sessionId, id) !== proof) throw new FileProblem('forbidden')
      if (scope.attachments.listClaimable(grant.userId, [id]).length) await scope.attachments.remove(id)
      return { kind: 'done' }
    }
    if (request.kind === 'attach') {
      const { file, data } = await readBytesOf(scope, request, 0, request.version, true)
      return this.save(grant, action, scope, file.filename, data)
    }
    const part = this.accept(grant, action, request, scope.root)
    if (part.kind === 'part') return part
    try {
      if (request.kind === 'upload') return await this.save(grant, action, scope, request.filename, part.bytes)
      return { kind: 'written', file: await writeText(scope, request.path, request.version, part.bytes) }
    } finally { this.forget(part.id) }
  }

  async respond(grant: Grant, action: FileAction, scope: FileScope): Promise<MachineReply<'file'>> {
    if (!grant.files) throw unauthorized()
    const { projectId, sessionId, worktreeId } = action
    const result = await this.execute(grant, action, scope).catch(fileFailure)
    scope.check()
    return { projectId, sessionId, worktreeId, result }
  }
}
