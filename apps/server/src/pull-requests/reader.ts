import { z } from 'zod'
import type {
  PullRequestChecks, PullRequestCheckDto, PullRequestDetailDto, PullRequestEntryDto, PullRequestFileDto, PullRequestFilesDto,
  PullRequestReason, PullRequestSummaryDto, PullRequestVerdict,
} from '@sillage/protocol'
import { GitHubClient, GitHubError, type FetchLike } from '../git-credentials/github-client.js'

/**
 * What a person needs from GitHub to read pull requests and answer them, across repositories. The
 * watches (`github.ts`) read one at a time, in the depth an unattended merge requires; here lists
 * must stay cheap, and a partial answer is worth showing.
 */

/** Per list. Beyond, GitHub's own page is the better tool. */
const LIST = 50
/** GitHub resolves a check rollup per row: too many repositories in one query time out. */
const REPOS_PER_QUERY = 5
const MAX_FILES = 1000

const SUMMARY = `fragment Summary on PullRequest {
  number title url isDraft createdAt updatedAt additions deletions changedFiles baseRefName headRefName headRefOid
  mergeable reviewDecision viewerDidAuthor author { login } repository { nameWithOwner }
  comments { totalCount } statusCheckRollup { state }
  reviewRequests(first:20) { nodes { requestedReviewer { __typename ... on User { login } } } }
  viewerLatestReview { state commit { oid } }
}`

const INBOX = `query SillagePullInbox($requested:String!, $reviewed:String!, $mine:String!) {
  viewer { login }
  requested: search(query:$requested, type:ISSUE, first:${LIST}) { nodes { ...Summary } }
  reviewed: search(query:$reviewed, type:ISSUE, first:${LIST}) { nodes { ...Summary } }
  mine: search(query:$mine, type:ISSUE, first:${LIST}) { nodes { ...Summary } }
}
${SUMMARY}`

const DETAIL = `query SillagePullDetail($owner:String!, $name:String!, $number:Int!) {
  viewer { login }
  repository(owner:$owner, name:$name) {
    viewerPermission
    pullRequest(number:$number) {
      ...Summary
      state body authorAssociation
      reviews(last:100) { pageInfo { hasPreviousPage } nodes { id state body submittedAt url author { login } } }
      discussion: comments(last:100) { pageInfo { hasPreviousPage } nodes { id body createdAt url author { login } } }
      reviewThreads(last:100) {
        pageInfo { hasPreviousPage }
        nodes {
          id isResolved path line diffSide
          comments(first:50) { nodes { id fullDatabaseId body createdAt url author { login } } }
        }
      }
      statusCheckRollup {
        state
        contexts(first:100) {
          nodes {
            __typename
            ... on CheckRun { name status conclusion detailsUrl }
            ... on StatusContext { context state targetUrl }
          }
        }
      }
    }
  }
}
${SUMMARY}`

const actor = z.object({ login: z.string() }).nullable()
const summarySchema = z.object({
  number: z.number(), title: z.string(), url: z.string(), isDraft: z.boolean(), createdAt: z.string(), updatedAt: z.string(),
  additions: z.number(), deletions: z.number(), changedFiles: z.number(),
  baseRefName: z.string(), headRefName: z.string(), headRefOid: z.string(),
  mergeable: z.string(), reviewDecision: z.string().nullable(), viewerDidAuthor: z.boolean(),
  author: actor, repository: z.object({ nameWithOwner: z.string() }), comments: z.object({ totalCount: z.number() }),
  statusCheckRollup: z.object({ state: z.string() }).nullable(),
  reviewRequests: z.object({
    nodes: z.array(z.object({ requestedReviewer: z.object({ __typename: z.string(), login: z.string().optional() }).nullable() }).nullable()),
  }).nullable(),
  viewerLatestReview: z.object({ state: z.string(), commit: z.object({ oid: z.string() }).nullable() }).nullable(),
})
type Summary = z.infer<typeof summarySchema>

const page = <T extends z.ZodTypeAny>(node: T) => z.object({ pageInfo: z.object({ hasPreviousPage: z.boolean() }), nodes: z.array(node) })
const said = { id: z.string(), body: z.string(), url: z.string(), author: actor }
const detailSchema = summarySchema.extend({
  state: z.enum(['OPEN', 'MERGED', 'CLOSED']),
  body: z.string(),
  authorAssociation: z.string(),
  reviews: page(z.object({ ...said, state: z.string(), submittedAt: z.string().nullable() })),
  discussion: page(z.object({ ...said, createdAt: z.string() })),
  reviewThreads: page(z.object({
    id: z.string(), isResolved: z.boolean(), path: z.string(), line: z.number().nullable(), diffSide: z.string(),
    comments: z.object({ nodes: z.array(z.object({ ...said, createdAt: z.string(), fullDatabaseId: z.coerce.number().nullable() })) }),
  })),
  statusCheckRollup: z.object({
    state: z.string(),
    contexts: z.object({
      nodes: z.array(z.object({
        __typename: z.string(),
        name: z.string().optional(), status: z.string().optional(), conclusion: z.string().nullish(), detailsUrl: z.string().nullish(),
        context: z.string().optional(), state: z.string().optional(), targetUrl: z.string().nullish(),
      }).nullable()),
    }),
  }).nullable(),
})

const fileSchema = z.object({
  filename: z.string(), previous_filename: z.string().optional(), status: z.string(),
  additions: z.number(), deletions: z.number(), patch: z.string().optional(),
})

interface GraphError { type?: string; path?: (string | number)[] }
interface GraphResult { data?: Record<string, unknown> | null; errors?: GraphError[] }

const CHECKS: Record<string, PullRequestChecks> = {
  SUCCESS: 'success', FAILURE: 'failure', ERROR: 'failure', PENDING: 'pending', EXPECTED: 'pending',
}

/**
 * Whether this pull request still awaits the viewer. The search index lags behind a review just
 * published, while the requests on the pull request itself do not: they decide. A team is told
 * apart by its type alone, since its name needs a scope most tokens lack.
 */
function reasonOf(pull: Summary, viewer: string): PullRequestReason | null {
  if (pull.viewerDidAuthor) return null
  const asked = (pull.reviewRequests?.nodes ?? []).map((node) => node?.requestedReviewer)
  if (asked.some((reviewer) => reviewer?.login?.toLowerCase() === viewer.toLowerCase())) return 'requested'
  const last = pull.viewerLatestReview
  // An approval stands until its author asks again; remarks are waiting to see what became of them.
  if (last && last.state !== 'APPROVED' && last.state !== 'PENDING' && last.commit && last.commit.oid !== pull.headRefOid) return 'newCommits'
  if (last && last.commit?.oid === pull.headRefOid) return null
  return asked.some((reviewer) => reviewer?.__typename === 'Team') ? 'team' : null
}

export function summaryOf(pull: Summary, viewer: string): PullRequestSummaryDto {
  return {
    repo: pull.repository.nameWithOwner, number: pull.number, title: pull.title, url: pull.url,
    author: pull.author?.login ?? null, mine: pull.viewerDidAuthor, draft: pull.isDraft,
    createdAt: Date.parse(pull.createdAt), updatedAt: Date.parse(pull.updatedAt),
    added: pull.additions, removed: pull.deletions, files: pull.changedFiles, comments: pull.comments.totalCount,
    base: pull.baseRefName, branch: pull.headRefName,
    checks: pull.statusCheckRollup ? CHECKS[pull.statusCheckRollup.state] ?? 'unknown' : 'none',
    conflict: pull.mergeable === 'CONFLICTING',
    decision: pull.reviewDecision === 'APPROVED' ? 'approved' : pull.reviewDecision === 'CHANGES_REQUESTED' ? 'changesRequested'
      : pull.reviewDecision === 'REVIEW_REQUIRED' ? 'reviewRequired' : null,
    reason: reasonOf(pull, viewer),
    projectId: null,
  }
}

/** Templates and bots leave HTML comments in what they write; GitHub hides them too. */
const visible = (body: string) => body.replace(/<!--[\s\S]*?-->/g, '').trim()

const VERDICTS = { APPROVED: 'approved', CHANGES_REQUESTED: 'changesRequested', DISMISSED: 'dismissed', COMMENTED: 'commented' } as const

function entriesOf(pull: z.infer<typeof detailSchema>): PullRequestEntryDto[] {
  const entries: PullRequestEntryDto[] = pull.discussion.nodes.map((item) => ({
    kind: 'comment', id: item.id, author: item.author?.login ?? null, at: Date.parse(item.createdAt), url: item.url, body: visible(item.body),
  }))
  for (const item of pull.reviews.nodes) {
    const verdict = VERDICTS[item.state as keyof typeof VERDICTS]
    const body = visible(item.body)
    // A bare « commented » only carries line remarks, which show as threads.
    if (!verdict || !item.submittedAt || (verdict === 'commented' && !body)) continue
    entries.push({ kind: 'review', id: item.id, author: item.author?.login ?? null, at: Date.parse(item.submittedAt), url: item.url, verdict, body })
  }
  for (const thread of pull.reviewThreads.nodes) {
    const first = thread.comments.nodes[0]
    if (!first) continue
    entries.push({
      kind: 'thread', id: thread.id, author: first.author?.login ?? null, at: Date.parse(first.createdAt), url: first.url,
      path: thread.path, line: thread.line, side: thread.diffSide === 'LEFT' ? 'old' : 'new', resolved: thread.isResolved,
      replyTo: first.fullDatabaseId,
      comments: thread.comments.nodes.map((item) => ({ id: item.id, author: item.author?.login ?? null, at: Date.parse(item.createdAt), body: visible(item.body) })),
    })
  }
  return entries.sort((a, b) => a.at - b.at)
}

function checkRunsOf(pull: z.infer<typeof detailSchema>): PullRequestCheckDto[] {
  return (pull.statusCheckRollup?.contexts.nodes ?? []).flatMap((node) => {
    const name = node?.name ?? node?.context
    if (!node || !name) return []
    const verdict = node.state ?? (node.status === 'COMPLETED' ? node.conclusion : 'PENDING')
    const state = verdict === 'SUCCESS' ? 'success' : verdict === 'SKIPPED' || verdict === 'NEUTRAL' ? 'skipped'
      : verdict === 'PENDING' || verdict === 'EXPECTED' ? 'pending' : 'failure'
    const url = node.detailsUrl ?? node.targetUrl ?? null
    // Anyone who can post a status chooses its address.
    return [{ name, state, url: url && /^https?:\/\//.test(url) ? url : null } satisfies PullRequestCheckDto]
  })
}

const FILE_KINDS: Record<string, PullRequestFileDto['kind']> = { added: 'added', copied: 'added', removed: 'deleted', renamed: 'renamed' }

export class PullRequestReader extends GitHubClient {
  /** Set by any answer from which an organization's single sign-on left results out. */
  hiddenBySso = false

  constructor(token: string, repo = '', fetcher: FetchLike = fetch) {
    super(token, repo, async (url, init) => {
      const response = await fetcher(url, init)
      if (response.headers.get('x-github-sso')) this.hiddenBySso = true
      return response
    })
  }

  /** GraphQL answers with what it could read beside its errors; only an empty answer is a failure. */
  private async query(query: string, variables: Record<string, unknown>): Promise<{ data: Record<string, unknown>; errors: GraphError[] }> {
    const result = await this.call<GraphResult>('POST', '/graphql', { query, variables })
    const errors = result.errors ?? []
    if (errors.some((error) => error.type === 'RATE_LIMITED')) {
      throw new GitHubError('board_github_rate_limited', 'GitHub rate limit reached.', true, 'link', 60_000)
    }
    if (!result.data) throw new GitHubError('board_github_unreachable', 'GitHub could not answer.', true)
    return { data: result.data, errors }
  }

  /** Rows it cannot make sense of are left out: a list must survive one odd pull request. */
  private rows(value: unknown, viewer: string): PullRequestSummaryDto[] {
    const nodes = (value as { nodes?: unknown[] } | null)?.nodes ?? []
    return nodes.flatMap((node) => {
      const parsed = summarySchema.safeParse(node)
      return parsed.success ? [summaryOf(parsed.data, viewer)] : []
    })
  }

  async inbox(): Promise<{ toReview: PullRequestSummaryDto[]; mine: PullRequestSummaryDto[] }> {
    const open = 'is:open is:pr archived:false sort:updated-desc'
    const { data } = await this.query(INBOX, {
      requested: `${open} review-requested:@me`, reviewed: `${open} reviewed-by:@me -author:@me`, mine: `${open} author:@me`,
    })
    const viewer = z.object({ login: z.string() }).parse(data.viewer).login
    const seen = new Set<string>()
    const toReview = [...this.rows(data.requested, viewer), ...this.rows(data.reviewed, viewer)].filter((pull) => {
      const key = `${pull.repo}#${pull.number}`
      if (pull.reason === null || seen.has(key)) return false
      return seen.add(key)
    })
    return { toReview: toReview.sort((a, b) => b.updatedAt - a.updatedAt), mine: this.rows(data.mine, viewer) }
  }

  async open(repos: string[]): Promise<{ pulls: PullRequestSummaryDto[]; unreadable: string[]; truncated: string[] }> {
    const batches = Array.from({ length: Math.ceil(repos.length / REPOS_PER_QUERY) }, (_, index) => repos.slice(index * REPOS_PER_QUERY, (index + 1) * REPOS_PER_QUERY))
    const found = { pulls: [] as PullRequestSummaryDto[], unreadable: [] as string[], truncated: [] as string[] }
    for (const batch of batches) {
      const variables = Object.fromEntries(batch.flatMap((repo, index) => {
        const [owner, name] = repo.split('/')
        return [[`o${index}`, owner], [`n${index}`, name]]
      }))
      const { data } = await this.query(`query SillageOpenPulls(${batch.map((_, index) => `$o${index}:String!, $n${index}:String!`).join(', ')}) {
        viewer { login }
        ${batch.map((_, index) => `r${index}: repository(owner:$o${index}, name:$n${index}) {
          pullRequests(first:${LIST}, states:OPEN, orderBy:{ field:UPDATED_AT, direction:DESC }) { totalCount nodes { ...Summary } }
        }`).join('\n')}
      }\n${SUMMARY}`, variables)
      const viewer = z.object({ login: z.string() }).parse(data.viewer).login
      batch.forEach((repo, index) => {
        const pulls = (data[`r${index}`] as { pullRequests?: { totalCount: number } } | null)?.pullRequests
        if (!pulls) { found.unreadable.push(repo); return }
        found.pulls.push(...this.rows(pulls, viewer))
        if (pulls.totalCount > LIST) found.truncated.push(repo)
      })
    }
    found.pulls.sort((a, b) => b.updatedAt - a.updatedAt)
    return found
  }

  async detail(number: number): Promise<PullRequestDetailDto> {
    const [owner, name] = this.repo.split('/')
    const { data } = await this.query(DETAIL, { owner, name, number })
    const repository = data.repository as { viewerPermission: string | null; pullRequest: unknown } | null
    if (!repository?.pullRequest) throw new GitHubError('board_github_not_found', 'Pull request not found.')
    const pull = detailSchema.parse(repository.pullRequest)
    const viewer = z.object({ login: z.string() }).parse(data.viewer).login
    return {
      ...summaryOf(pull, viewer),
      state: pull.state === 'OPEN' ? 'open' : pull.state === 'MERGED' ? 'merged' : 'closed',
      head: pull.headRefOid, body: visible(pull.body), checkRuns: checkRunsOf(pull), entries: entriesOf(pull),
      truncated: [pull.reviews, pull.discussion, pull.reviewThreads].some((list) => list.pageInfo.hasPreviousPage),
      canMerge: ['ADMIN', 'MAINTAIN', 'WRITE'].includes(repository.viewerPermission ?? ''),
      outsider: !pull.viewerDidAuthor && !['OWNER', 'MEMBER', 'COLLABORATOR'].includes(pull.authorAssociation),
    }
  }

  async head(number: number): Promise<string> {
    const pull = await this.call<unknown>('GET', `/repos/${this.repo}/pulls/${number}`)
    return z.object({ head: z.object({ sha: z.string() }) }).parse(pull).head.sha
  }

  async files(number: number): Promise<PullRequestFilesDto> {
    const [head, list] = await Promise.all([
      this.head(number),
      this.paginate<unknown>(`/repos/${this.repo}/pulls/${number}/files`, {}),
    ])
    return {
      head,
      truncated: list.length >= MAX_FILES,
      files: z.array(fileSchema).parse(list).map((file) => ({
        path: file.filename, oldPath: file.previous_filename ?? null, kind: FILE_KINDS[file.status] ?? 'modified',
        added: file.additions, removed: file.deletions, patch: file.patch ?? null,
      })),
    }
  }

  async comment(number: number, body: string, replyTo?: number): Promise<void> {
    await this.call('POST', replyTo
      ? `/repos/${this.repo}/pulls/${number}/comments/${replyTo}/replies`
      : `/repos/${this.repo}/issues/${number}/comments`, { body })
  }

  /** One review, so that its author gets one message, anchored to the commit that was read. */
  async review(number: number, review: { head: string; verdict: PullRequestVerdict; body: string; remarks: { path: string; line: number; side: 'old' | 'new'; body: string }[] }): Promise<void> {
    await this.call('POST', `/repos/${this.repo}/pulls/${number}/reviews`, {
      commit_id: review.head,
      event: review.verdict === 'approve' ? 'APPROVE' : review.verdict === 'requestChanges' ? 'REQUEST_CHANGES' : 'COMMENT',
      ...(review.body ? { body: review.body } : {}),
      comments: review.remarks.map(({ path, line, side, body }) => ({ path, line, side: side === 'old' ? 'LEFT' : 'RIGHT', body })),
    })
  }
}
