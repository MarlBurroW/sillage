import { z } from 'zod'
import { MAX_ATTACHMENT_BYTES, MAX_EDITABLE_BYTES, MAX_MENTIONS_PER_MESSAGE } from './api.js'

// Keep requests below the LAN envelope (220 kB) even for a long UTF-8 path.
// Replies have a separate, larger allowance. Neither limit depends on the file size.
export const MACHINE_UPLOAD_BLOCK = 144 * 1024
export const MACHINE_READ_BLOCK = 768 * 1024
export const MACHINE_DIRECTORY_PAGE = 250
const integer = z.number().safe().int().nonnegative()
export const machineFilename = z.string().min(1).max(512).regex(/^[^/\\\x00-\x1f\x7f]+$/).refine(name => name !== '.' && name !== '..')
const filename = machineFilename
const path = z.string().max(4096).regex(/^[^\x00-\x1f\x7f]*$/)
const version = z.string().regex(/^[0-9a-f]{64}$/)
const data = (max: number) => z.string().max(Math.ceil(max / 3) * 4).regex(/^[A-Za-z0-9+/]*={0,2}$/)
const id = z.string().uuid()
const area = z.enum(['project', 'outputs'])
const source = z.enum(['project', 'outputs', 'attachment', 'reference'])
const ref = z.object({ source, path: path.min(1) })
export type MachineFileRef = z.infer<typeof ref>
export type MachineDirectory = { source: z.infer<typeof area>; path: string }

export const machineAttachmentProof = z.object({ id, proof: version })
export const machineAttachmentSchema = machineAttachmentProof.extend({
  filename, sizeBytes: integer.max(MAX_ATTACHMENT_BYTES), mimeType: z.string().max(128), inlineImage: z.boolean(), createdAt: integer,
})
export type MachineAttachment = z.infer<typeof machineAttachmentSchema>

// "reference" resolves an existing mention in a message on the owning host.
// A response always has a relative path (or an attachment ID), never a URL to fetch.
const relative = path.min(1).refine(value => !/^[a-zA-Z]:\//.test(value)
  && value.split('/').every(part => filename.safeParse(part).success))
export const machineMentions = z.array(path.min(1).refine(value =>
  relative.safeParse(value.endsWith('/') ? value.slice(0, -1) : value).success)).max(MAX_MENTIONS_PER_MESSAGE)
const file = z.object({
  source: z.enum(['project', 'outputs', 'attachment']), path: relative, filename, sizeBytes: integer,
  mimeType: z.string().max(128), version, editable: z.boolean(),
}).refine(value => value.source === 'attachment' ? id.safeParse(value.path).success : value.path.split('/').at(-1) === value.filename)
export type MachineFile = z.infer<typeof file>
const part = { transferId: id, offset: integer, data: data(MACHINE_UPLOAD_BLOCK) }
const references = z.array(path.min(1)).max(50).refine(paths => paths.join('').length <= 32_000)
const entry = { path: relative, version }
export const machineFileRequest = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('inspect'), path: relative }),
  z.object({ kind: z.literal('create'), path: relative, directory: z.boolean() }),
  z.object({ kind: z.literal('move'), ...entry, to: relative }),
  z.object({ kind: z.literal('delete'), ...entry }),
  z.object({ kind: z.literal('check'), paths: references }),
  z.object({ kind: z.literal('search'), purpose: z.enum(['mention', 'files']), query: z.string().max(512) }),
  z.object({ kind: z.literal('list'), source: area, path, offset: integer.max(10_000_000) }),
  ref.extend({ kind: z.literal('open'), cachedVersion: version.optional() }),
  ref.extend({ kind: z.literal('read'), offset: integer, version: version.optional() }),
  z.object({ kind: z.literal('write'), path: path.min(1), version, ...part, total: integer.max(MAX_EDITABLE_BYTES) }),
  z.object({ kind: z.literal('upload'), filename, ...part, total: integer.max(MAX_ATTACHMENT_BYTES) }),
  z.object({ kind: z.literal('cancel'), transferId: id }),
  z.object({ kind: z.literal('discard'), attachment: machineAttachmentProof }),
  z.object({ kind: z.literal('attach'), source: area, path: path.min(1), version: version.optional() }),
])
export type MachineFileRequest = z.infer<typeof machineFileRequest>

export const machineFileResult = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('entry'), ...entry, directory: z.boolean() }),
  z.object({ kind: z.literal('check'), paths: references }),
  z.object({ kind: z.literal('search'), entries: z.array(z.object({ path: relative, isDirectory: z.boolean() })).max(80),
    truncated: z.boolean() }),
  z.object({ kind: z.literal('list'), source: area, path, offset: integer, total: integer,
    entries: z.array(z.object({ name: filename, isDirectory: z.boolean() })).max(MACHINE_DIRECTORY_PAGE) }),
  z.object({ kind: z.literal('unchanged'), version }),
  z.object({ kind: z.literal('download'), file }),
  z.object({ kind: z.literal('read'), file, offset: integer, data: data(MACHINE_READ_BLOCK) }),
  z.object({ kind: z.literal('part'), transferId: id, next: integer }),
  z.object({ kind: z.literal('written'), file }),
  z.object({ kind: z.literal('attached'), attachment: machineAttachmentSchema }),
  z.object({ kind: z.literal('done') }),
  z.object({ kind: z.literal('error'), code: z.enum(['changed', 'missing', 'exists', 'forbidden', 'tooLarge', 'busy', 'invalid', 'failed']) }),
])
export type MachineFileResult = z.infer<typeof machineFileResult>
export type MachineFileProblem = Extract<MachineFileResult, { kind: 'error' }>['code']

// Never pass an actual host URL to a generic link, image or audio component.
export const MACHINE_ATTACHMENT_PREFIX = 'machine-attachment:'
export const machineFileBlock = z.object({
  type: z.literal('file'), name: filename, mimeType: z.string().max(128), sizeBytes: integer,
  url: z.string().startsWith(MACHINE_ATTACHMENT_PREFIX).refine(value => id.safeParse(value.slice(MACHINE_ATTACHMENT_PREFIX.length)).success),
})
