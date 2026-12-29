import { z } from 'zod'
import { createProjectBodySchema } from './api.js'
import type { MemoryFileDto } from './memory.js'

export interface PersonalWorkspaceDto {
  id: string
  name: string
  path: string
  createdAt: number
  conversations: { id: string; title: string }[]
}

export interface PersonalMemoryChangeDto {
  id: string
  file: string
  before: string | null
  after: string | null
  conversationId: string | null
  createdAt: number
}

export interface PersonalMemoryDto {
  mode: 'sillage'
  dir: string
  files: MemoryFileDto[]
  importedFrom: null
  canEdit: true
  changes: PersonalMemoryChangeDto[]
}

const continuation = z.object({
  project: createProjectBodySchema,
  /** Start the next turn only when a next action is explicitly supplied. */
  prompt: z.string().trim().min(1).max(40_000).optional(),
  /** Only selected files are copied. Personal memory always stays behind. */
  files: z.array(z.string().min(1).max(1024)).max(100).default([]),
})

export const continueInProjectBodySchema = z.union([
  continuation.extend({ mode: z.literal('move'), allowShared: z.boolean().optional() }),
  // Older clients supplied only a brief. Never infer consent to share their history.
  continuation.extend({ mode: z.literal('brief').optional(), brief: z.string().trim().min(1).max(40_000) }),
])
