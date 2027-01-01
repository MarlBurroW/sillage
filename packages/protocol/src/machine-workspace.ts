import { z } from 'zod'
import { previewPathSchema } from './previews.js'
import { gitAreaSchema, gitChangeKindSchema, gitOperationSchema } from './git.js'

const count = z.number().safe().int().nonnegative()
const hash = z.string().regex(/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/)
const revision = z.string().regex(/^[0-9a-f]{64}$/)
const shortHash = z.string().regex(/^[0-9a-f]{4,64}$/)
const path = z.string().min(1).max(4096).refine(value =>
  !/^[a-zA-Z]:[\\/]/.test(value) && !/[\0\\]/.test(value)
  && value.split('/').every(part => part && part !== '..' && part !== '.' && part.toLowerCase() !== '.git'))
const change = z.object({
  path, oldPath: path.nullable(), kind: gitChangeKindSchema, added: count.nullable(), removed: count.nullable(),
})
const changes = z.array(change).max(5000)

export const machineGitRequest = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('status') }),
  z.object({ kind: z.literal('history'), skip: count.max(1_000_000) }),
  z.object({ kind: z.literal('show'), hash }),
  z.object({ kind: z.literal('diff'), path, area: gitAreaSchema }),
  z.object({ kind: z.literal('stage'), path, revision }),
  z.object({ kind: z.literal('unstage'), path, revision }),
  z.object({ kind: z.literal('commit'), revision, message: z.string().trim().min(1).max(8192).refine(value => !value.includes('\0')) }),
])
export type MachineGitRequest = z.infer<typeof machineGitRequest>

export const machineGitResult = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('status'), revision, head: hash.nullable(), branch: z.string().max(4096).nullable(),
    ahead: count, behind: count, operation: gitOperationSchema.nullable(), staged: changes, unstaged: changes, conflicted: changes,
  }),
  z.object({ kind: z.literal('history'), hasMore: z.boolean(), commits: z.array(z.object({
    hash, shortHash, author: z.string().max(512), ts: count, subject: z.string().max(2048),
  })).max(50) }),
  z.object({ kind: z.literal('patch'), patch: z.string().max(512 * 1024), truncated: z.boolean() }),
  z.object({ kind: z.literal('updated'), shortHash: shortHash.optional() }),
  z.object({ kind: z.literal('error'), code: z.enum(['noRepo', 'changed', 'operation', 'tooLarge', 'failed']) }),
])
export type MachineGitResult = z.infer<typeof machineGitResult>

export function writesGit(request: MachineGitRequest) {
  return request.kind === 'commit' || request.kind === 'stage' || request.kind === 'unstage'
}

export const machineTerminalRequest = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('list') }),
  z.object({ kind: z.literal('open') }),
  z.object({ kind: z.literal('close'), id: z.string().uuid() }),
])
export const machineTerminalResult = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('terminals'), opened: z.string().uuid().optional(),
    items: z.array(z.object({ id: z.string().uuid(), title: z.string().max(512), alive: z.boolean() })).max(100) }),
  z.object({ kind: z.literal('error'), code: z.enum(['missing', 'limit', 'failed']) }),
])
export type MachineTerminalResult = z.infer<typeof machineTerminalResult>

export const machinePreview = z.object({
  port: z.number().int().min(1).max(65535), identity: revision,
  label: z.string().max(512), path: previewPathSchema.nullable(), from: z.enum(['session', 'terminal']),
})
export type MachinePreview = z.infer<typeof machinePreview>
export const machinePreviewList = z.array(machinePreview).max(128)
