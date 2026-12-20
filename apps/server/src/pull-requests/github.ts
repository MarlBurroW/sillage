import { z } from 'zod'
import { findSessionMarkers, type PullRequestChecks, type PullRequestEvent } from '@sillage/protocol'
import { GitHubError, GitHubClient, type FetchLike } from '../git-credentials/github-client.js'

/** One rollup covers both check runs and commit statuses. Use GitHub's latest contexts for
 * this PR (including reruns), never a green result from the previous head. */
const query = `query SillagePullRequest($owner:String!, $name:String!, $number:Int!, $after:String) {
  viewer { login }
  repository(owner:$owner, name:$name) {
    nameWithOwner
    pullRequest(number:$number) {
      number state isDraft createdAt body baseRefName headRefName headRefOid headRepository { nameWithOwner }
      isInMergeQueue stack { id } mergeable mergeStateStatus reviewDecision
      author { login }
      statusCheckRollup {
        state
        contexts(first:100, after:$after) {
          pageInfo { endCursor hasNextPage }
          nodes {
            ... on CheckRun { id name status conclusion }
            ... on StatusContext { id context state }
          }
        }
      }
    }
  }
}`

const checkSchema = z.union([
  z.object({ id: z.string(), name: z.string(), status: z.string(), conclusion: z.string().nullable() }),
  z.object({ id: z.string(), context: z.string(), state: z.string() }),
])
const actor = z.object({ login: z.string() }).nullable()
const repository = z.object({ nameWithOwner: z.string() })
const pullSchema = z.object({
  number: z.number(), state: z.enum(['OPEN', 'MERGED', 'CLOSED']), isDraft: z.boolean(), createdAt: z.string(), body: z.string(),
  baseRefName: z.string(), headRefName: z.string(), headRefOid: z.string(), headRepository: repository.nullable(),
  isInMergeQueue: z.boolean(), stack: z.object({ id: z.string() }).nullable(), mergeable: z.string(), mergeStateStatus: z.string(),
  reviewDecision: z.string().nullable(), author: actor,
  statusCheckRollup: z.object({
    state: z.string(),
    contexts: z.object({
      pageInfo: z.object({ hasNextPage: z.boolean(), endCursor: z.string().nullable() }),
      nodes: z.array(checkSchema),
    }),
  }).nullable(),
})
const responseSchema = z.object({
  data: z.object({ viewer: z.object({ login: z.string() }), repository: repository.extend({ pullRequest: pullSchema }) }),
})
const feedbackSchema = z.object({
  id: z.number(), body: z.string().nullish(), user: actor, state: z.string().optional(),
  submitted_at: z.string().nullish(), created_at: z.string().optional(), html_url: z.string(),
})
const reviewSchema = feedbackSchema.extend({
  state: z.enum(['PENDING', 'COMMENTED', 'DISMISSED', 'APPROVED', 'CHANGES_REQUESTED']),
})
type Check = z.infer<typeof checkSchema>
type Pull = z.infer<typeof pullSchema>
type Feedback = z.infer<typeof feedbackSchema>
export interface Remark {
  key: string
  event: Extract<PullRequestEvent, 'comment' | 'inline' | 'changesRequested' | 'approved'>
  at: number
  link: string
  author: string
  text: string
}

export interface PullRead {
  pull: Pull
  isAuthor: boolean
  checks: PullRequestChecks
  failures: string[]
  changesRequested: boolean
  /** A request from this session or account still blocks a merge but cannot trigger a loop. */
  silentRequest?: boolean
  remarks: Remark[]
}

/** One success must be real. An empty, skipped-only or incomplete rollup cannot authorize a merge. */
export function assessChecks(state: string | undefined, nodes: Check[]): Pick<PullRead, 'checks' | 'failures'> {
  const failures: string[] = []
  let pending = false
  let passed = false
  for (const check of nodes) {
    const verdict = 'state' in check ? check.state : check.status === 'COMPLETED' ? check.conclusion : 'PENDING'
    if (verdict === 'SUCCESS') passed = true
    else if (['ERROR', 'FAILURE', 'TIMED_OUT', 'STARTUP_FAILURE', 'CANCELLED', 'ACTION_REQUIRED', 'STALE'].includes(verdict ?? '')) {
      failures.push(check.id)
    } else if (verdict !== 'SKIPPED' && verdict !== 'NEUTRAL') pending = true
  }
  const checks = failures.length ? 'failure' : !nodes.length && !state ? 'none' :
    pending || state === 'PENDING' || state === 'EXPECTED' ? 'pending' :
      passed && state === 'SUCCESS' ? 'success' : 'unknown'
  return { checks, failures: failures.sort() }
}

/** A comment does not supersede a review. A later approval or dismissal does. GitHub may
 * have no reviewDecision on a repository without a mandatory review rule. */
export function feedback(reviews: Feedback[], comments: Feedback[], inline: Feedback[], viewer: string, author?: string) {
  const decisions = new Map<string, Feedback>()
  const remarks: Remark[] = []
  const add = (kind: string, event: Remark['event'], item: Feedback) => {
    const login = item.user?.login
    if (!login || login.toLowerCase() === viewer.toLowerCase() || login.toLowerCase() === author?.toLowerCase() || findSessionMarkers(item.body ?? '').length) return
    const at = Date.parse(item.submitted_at ?? item.created_at ?? '')
    if (!Number.isFinite(at)) return
    remarks.push({
      key: `${kind}:${item.id}`, event, at, author: login, link: item.html_url, text: (item.body ?? '').slice(0, 1200),
    })
  }
  for (const item of reviews) {
    if (item.state === 'PENDING') continue
    const user = item.user?.login.toLowerCase() ?? `deleted-${item.id}`
    if (item.state === 'APPROVED' || item.state === 'CHANGES_REQUESTED' || item.state === 'DISMISSED') decisions.set(user, item)
    if (item.state === 'COMMENTED' && item.body?.trim()) add('review', 'comment', item)
  }
  for (const item of decisions.values()) {
    if (item.state === 'APPROVED') add('review', 'approved', item)
    if (item.state === 'CHANGES_REQUESTED') add('review', 'changesRequested', item)
  }
  for (const item of comments) add('comment', 'comment', item)
  for (const item of inline) add('inline', 'inline', item)
  const changesRequested = [...decisions.values()].some((item) => item.state === 'CHANGES_REQUESTED')
  return { remarks, changesRequested }
}

const mergeResult = z.object({
  status: z.enum(['pending', 'merged', 'enqueued', 'failed']),
  details: z.object({ uuid: z.string().uuid().optional(), expected_head_sha: z.string().optional(), bypass_rules: z.boolean().optional() }).nullish(),
})
export type MergeResult = z.infer<typeof mergeResult>
export interface PullClient {
  read(number: number): Promise<PullRead>
  merge(number: number, head: string): Promise<MergeResult>
  mergeResult(number: number, id: string): Promise<MergeResult>
}

const API_VERSION = '2026-03-10'
export class GitHubPulls extends GitHubClient implements PullClient {
  async read(number: number): Promise<PullRead> {
    const [owner, name] = this.repo.split('/')
    const checks: Check[] = []
    let after: string | null = null
    let head: string | null = null
    for (;;) {
      const result = await this.call<{ errors?: { type?: string }[] }>('POST', '/graphql', {
        query, variables: { owner, name, number, after },
      })
      // GraphQL can return data and errors together. Partial success is not a green check.
      if (result.errors?.length) {
        if (result.errors.some((e) => e.type === 'RATE_LIMITED')) {
          throw new GitHubError('board_github_rate_limited', 'GitHub rate limit reached.', true, 'link', 60_000)
        }
        const denied = result.errors.some((e) => e.type === 'FORBIDDEN' || e.type === 'NOT_FOUND')
        throw new GitHubError(denied ? 'board_github_forbidden' : 'board_github_unreachable', 'GitHub could not read this PR.', !denied)
      }
      const { data } = responseSchema.parse(result)
      const pr = data.repository.pullRequest
      if (data.repository.nameWithOwner.toLowerCase() !== this.repo || pr.number !== number || (head && head !== pr.headRefOid)) {
        throw new GitHubError('board_github_unreachable', 'Pull request changed during polling.', true)
      }
      const isAuthor = pr.author?.login.toLowerCase() === data.viewer.login.toLowerCase()
      if (pr.state !== 'OPEN') return { pull: pr, isAuthor, checks: 'unknown', failures: [], changesRequested: false, remarks: [] }
      const rollup = pr.statusCheckRollup
      if (rollup) checks.push(...rollup.contexts.nodes)
      if (rollup?.contexts.pageInfo.hasNextPage) {
        const next = rollup.contexts.pageInfo.endCursor
        if (!next || next === after || checks.length > 10_000) throw new Error('Incomplete GitHub status rollup')
        after = next
        head = pr.headRefOid
        continue
      }

      const path = `/repos/${this.repo}`
      const all = async (suffix: string) => this.paginate(path + suffix, {}, true)
      const feedbacks = feedback(
        z.array(reviewSchema).parse(await all(`/pulls/${number}/reviews`)),
        z.array(feedbackSchema).parse(await all(`/issues/${number}/comments`)),
        z.array(feedbackSchema).parse(await all(`/pulls/${number}/comments`)),
        data.viewer.login, pr.author?.login,
      )
      return {
        pull: pr, isAuthor, ...assessChecks(rollup?.state, checks), ...feedbacks,
        changesRequested: feedbacks.changesRequested || pr.reviewDecision === 'CHANGES_REQUESTED',
        silentRequest: feedbacks.changesRequested && !feedbacks.remarks.some((item) => item.event === 'changesRequested'),
      }
    }
  }

  /** Omit merge_method: GitHub chooses the repository default, including its queue if present. */
  async merge(number: number, head: string): Promise<MergeResult> {
    return mergeResult.parse(await this.call('PUT', `/repos/${this.repo}/pulls/${number}/merge-async`, {
      sha: head, merge_action: 'default', bypass_rules: false,
    }, API_VERSION, 409))
  }

  async mergeResult(number: number, id: string): Promise<MergeResult> {
    return mergeResult.parse(await this.call('GET', `/repos/${this.repo}/pulls/${number}/merge-async/${id}`, undefined, API_VERSION))
  }
}

/** Store only small responses to conditional reads. A cache entry belongs to a single account
 * and token version. Never reuse a previous user's private comments, even for the same URL. */
export class ReviewCache {
  private entries = new Map<string, { etag: string; json: string }>()
  constructor(private readonly fetcher: FetchLike) {}

  forAccount(account: string, signal: AbortSignal): FetchLike {
    return async (url, init) => {
      const headers = new Headers(init?.headers)
      const key = `${account}:${url}`
      const previous = init?.method === 'GET' ? this.entries.get(key) : undefined
      if (previous) headers.set('if-none-match', previous.etag)
      const response = await this.fetcher(url, {
        ...init, headers, signal: init?.signal ? AbortSignal.any([signal, init.signal]) : signal,
      })
      if (response.status === 304 && previous) return new Response(previous.json)
      const etag = response.headers.get('etag')
      if (init?.method !== 'GET' || !response.ok || !etag || url.includes('/merge-async/')) return response
      const json = await response.text()
      this.entries.delete(key)
      if (json.length < 64_000) {
        if (this.entries.size >= 128) this.entries.delete(this.entries.keys().next().value!)
        this.entries.set(key, { etag, json })
      }
      return new Response(json)
    }
  }
}
