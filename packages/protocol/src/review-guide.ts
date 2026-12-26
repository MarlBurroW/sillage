import { z } from 'zod'
import { agentConfigSchema } from './agent-config.js'
import type { AgentKind, CheckpointFile } from './events.js'
import type { PullRequestRef } from './pull-requests.js'

/**
 * Guided review (card 361): an agent that did not write the change reads it and orders it into
 * steps, most important first. The agent only points at lines: the code shown always comes from Git.
 */
export const MAX_REVIEW_STEPS = 12
export const MAX_REVIEW_EXCERPTS = 8
/** Longer excerpts stop being a pointer and become the file's diff again. */
export const MAX_REVIEW_EXCERPT_LINES = 60

const reviewPath = z.string().min(1).max(1000)

export const reviewExcerptSchema = z.object({
  path: reviewPath,
  start: z.number().int().min(1),
  end: z.number().int().min(1),
  /** `old` points at removed lines, numbered as before the change. */
  side: z.enum(['new', 'old']).default('new'),
})
export type ReviewExcerpt = z.infer<typeof reviewExcerptSchema>

export const reviewStepSchema = z.object({
  title: z.string().trim().min(1).max(140),
  summary: z.string().trim().min(1).max(1500),
  /** What deserves a closer look, when something does. */
  attention: z.string().trim().max(600).nullish().transform((value) => value || null),
  excerpts: z.array(reviewExcerptSchema).max(MAX_REVIEW_EXCERPTS).default([]),
  /** Files the step covers without quoting them. */
  files: z.array(reviewPath).max(1000).default([]),
})

export const publishReviewGuideSchema = z.object({ steps: z.array(reviewStepSchema).min(1).max(MAX_REVIEW_STEPS) })

export type ReviewStep = z.infer<typeof reviewStepSchema> & {
  /** Added by Sillage for changed files the guide forgot; the interface words it. */
  rest?: boolean
}

export const REVIEW_GUIDE_STATES = ['writing', 'ready', 'failed'] as const
export type ReviewGuideState = (typeof REVIEW_GUIDE_STATES)[number]

/** `turn`: what one turn changed. `branch`: everything a worktree has beyond the default branch, uncommitted files included. */
export const reviewTargetSchema = z.discriminatedUnion('scope', [
  z.object({ scope: z.literal('turn'), turnKey: z.string().regex(/^[0-9a-f-]{8,64}$/) }),
  z.object({ scope: z.literal('branch'), path: z.string().min(1).max(4096) }),
])
export type ConversationReviewTarget = z.infer<typeof reviewTargetSchema>
/** Someone's pull request: it belongs to no conversation, but to the account that reads it. */
export type PullReviewTarget = { scope: 'pull' } & PullRequestRef
export type ReviewTarget = ConversationReviewTarget | PullReviewTarget

/** A pull request is named by the address: only the reader is left to choose. */
export const createPullReviewGuideBodySchema = z.object({
  /** CLI, model and account of the reader. Sillage replaces its permissions: it only reads. */
  config: agentConfigSchema,
  /** Title of the reading session, in the interface's language. */
  title: z.string().trim().min(1).max(200),
})
export type CreatePullReviewGuideBody = z.input<typeof createPullReviewGuideBodySchema>

export const createReviewGuideBodySchema = createPullReviewGuideBodySchema.extend({ target: reviewTargetSchema })
export type CreateReviewGuideBody = z.input<typeof createReviewGuideBodySchema>

export const readReviewStepsBodySchema = z.object({
  read: z.array(z.number().int().min(0).max(MAX_REVIEW_STEPS)).max(MAX_REVIEW_STEPS + 1),
})

export interface ReviewGuideDto {
  id: string
  /** Null for a pull request. */
  conversationId: string | null
  /** The reading session, null once deleted. */
  writerId: string | null
  target: ReviewTarget
  /** Branch reviewed and the base it is compared with; null for a turn. */
  branch: string | null
  base: string | null
  /** A pull request's commit when the guide was asked for: another one means it moved since. */
  head: string | null
  agent: AgentKind
  model: string
  state: ReviewGuideState
  /** Why no guide came, as the reading session said it; null when it just ended without one. */
  error: string | null
  files: CheckpointFile[]
  steps: ReviewStep[]
  /** Indexes of the steps marked as read. */
  read: number[]
  createdAt: number
}

export interface ReviewGuideDetailDto extends ReviewGuideDto {
  /**
   * The branch moved since the guide was written. A turn never does: it is a snapshot. For a pull
   * request, only GitHub knows: compare `head`.
   */
  stale: boolean
}
