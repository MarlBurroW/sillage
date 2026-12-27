import { z } from 'zod'
import type { CardLinkDto } from './cards.js'
import type { AgentKind } from './events.js'
import type { PullRequestChecks } from './pull-request-watch.js'

/**
 * Pull requests as their reader sees them: what awaits their review, their own, and what is open in
 * their projects. Following one on behalf of a session is another matter (`pull-request-watch.ts`).
 */

/** GitHub's own rules for the two halves of a repository's name. */
export const pullRequestRefSchema = z.object({
  owner: z.string().regex(/^[a-z\d][a-z\d-]{0,38}$/i),
  name: z.string().regex(/^(?!\.{1,2}$)[a-z\d_.-]{1,100}$/i),
  number: z.coerce.number().int().min(1).max(9_999_999_999),
})
export type PullRequestRef = z.infer<typeof pullRequestRefSchema>

export type PullRequestDecision = 'approved' | 'changesRequested' | 'reviewRequired'
/** Why a pull request awaits this person: asked by name, through a team, or changed since they reviewed it. */
export type PullRequestReason = 'requested' | 'team' | 'newCommits'

export interface PullRequestSummaryDto {
  /** `owner/name`, in GitHub's own case. */
  repo: string
  number: number
  title: string
  url: string
  /** Null for a deleted account. */
  author: string | null
  mine: boolean
  draft: boolean
  createdAt: number
  updatedAt: number
  added: number
  removed: number
  files: number
  comments: number
  base: string
  branch: string
  checks: PullRequestChecks
  conflict: boolean
  decision: PullRequestDecision | null
  reason: PullRequestReason | null
  /** The project working in this repository, among those the account may read. */
  projectId: string | null
}

interface PullRequestSource {
  /** Without a github.com token there is nothing to read, and everything below is empty. */
  connected: boolean
  /** An organization's single sign-on hid results: the token must be authorized for it. */
  hiddenBySso: boolean
}

export interface PullRequestInboxDto extends PullRequestSource {
  toReview: PullRequestSummaryDto[]
  mine: PullRequestSummaryDto[]
  /** Projects whose repository is on GitHub: only those have pull requests to show. */
  projects: string[]
}

export interface OpenPullRequestsDto extends PullRequestSource {
  /** The project's repository when one was asked for; null without a GitHub origin. */
  repo: string | null
  pulls: PullRequestSummaryDto[]
  /** Repositories of the account's projects the token cannot read. */
  unreadable: string[]
  /** Repositories with more open pull requests than the list holds. */
  truncated: string[]
}

export interface PullRequestCheckDto { name: string; state: 'success' | 'failure' | 'pending' | 'skipped'; url: string | null }

export type PullRequestEntryDto = { id: string; author: string | null; at: number; url: string } & (
  | { kind: 'comment'; body: string }
  | { kind: 'review'; verdict: 'commented' | 'approved' | 'changesRequested' | 'dismissed'; body: string }
  | {
    kind: 'thread'
    path: string
    /** Null once the change moved away from it. */
    line: number | null
    side: 'old' | 'new'
    resolved: boolean
    /** What an answer to the thread refers to. */
    replyTo: number | null
    comments: { id: string; author: string | null; at: number; body: string }[]
  }
)

export interface PullRequestDetailDto extends PullRequestSummaryDto {
  state: 'open' | 'merged' | 'closed'
  /** The commit being read: a review says which one it is about. */
  head: string
  body: string
  checkRuns: PullRequestCheckDto[]
  /** Oldest first. */
  entries: PullRequestEntryDto[]
  /** Older entries GitHub holds and this list does not. */
  truncated: boolean
  canMerge: boolean
  /** GitHub does not count its author among the repository's people. */
  outsider: boolean
}

/** What of Sillage works on a pull request, among what the account may read. */
export interface PullRequestLinksDto {
  cards: (CardLinkDto & { projectId: string })[]
  /** Sessions started in one of its worktrees, archived ones aside, newest first. */
  sessions: { id: string; projectId: string; title: string; agent: AgentKind; worktree: string }[]
}

export const linkPullRequestCardBodySchema = z.object({ cardId: z.string().uuid() }).strict()

/** The worktree an agent starts in: the pull request's own commit, on a local branch. */
export interface PullRequestWorktreeDto { projectId: string; worktreeId: string; branch: string; head: string }

/**
 * Files a CLI obeys or runs as soon as it opens the folder: instructions, settings, hooks, MCP
 * servers. A pull request changing them speaks to the agent before the person does.
 */
const AGENT_FILES = /(^|\/)(\.(claude|codex|opencode|grok|gemini|copilot|agents|antigravity|husky|githooks)\/|\.mcp\.json$|opencode\.jsonc?$|\.github\/(copilot-instructions\.md$|instructions\/|hooks\/|agents\/)|(CLAUDE(\.local)?|AGENTS(\.override)?|GEMINI|SILLAGE)\.md$)/i
export const isAgentFile = (path: string): boolean => AGENT_FILES.test(path)

export interface PullRequestFileDto {
  path: string
  oldPath: string | null
  kind: 'added' | 'modified' | 'deleted' | 'renamed'
  added: number
  removed: number
  /** Hunks only. Null for a binary file, or one GitHub finds too large to show. */
  patch: string | null
}
export interface PullRequestFilesDto { head: string; files: PullRequestFileDto[]; truncated: boolean }

/** GitHub's limit on a comment. */
export const MAX_PULL_REQUEST_COMMENT_CHARS = 65_536
const comment = z.string().trim().min(1).max(MAX_PULL_REQUEST_COMMENT_CHARS)
const head = z.string().regex(/^[0-9a-f]{40,64}$/)

export const commentPullRequestBodySchema = z.object({
  body: comment,
  /** `replyTo` of a thread; without it, the comment joins the discussion. */
  replyTo: z.number().int().positive().optional(),
}).strict()
export type CommentPullRequestBody = z.infer<typeof commentPullRequestBodySchema>

export const PULL_REQUEST_VERDICTS = ['comment', 'approve', 'requestChanges'] as const
export type PullRequestVerdict = (typeof PULL_REQUEST_VERDICTS)[number]

export const reviewPullRequestBodySchema = z.object({
  head,
  verdict: z.enum(PULL_REQUEST_VERDICTS),
  body: z.string().trim().max(MAX_PULL_REQUEST_COMMENT_CHARS).default(''),
  remarks: z.array(z.object({
    path: z.string().min(1).max(4096),
    line: z.number().int().positive(),
    side: z.enum(['old', 'new']),
    body: comment,
  }).strict()).max(200).default([]),
}).strict().refine(
  // GitHub refuses the others without a word: an approval alone speaks for itself.
  (review) => review.verdict === 'approve' || review.body !== '' || (review.verdict === 'comment' && review.remarks.length > 0),
  { message: 'Write a message.', path: ['body'] },
)
export type ReviewPullRequestBody = z.input<typeof reviewPullRequestBodySchema>

export const mergePullRequestBodySchema = z.object({ head }).strict()
export interface MergePullRequestResult { status: 'merged' | 'queued' | 'pending' }
