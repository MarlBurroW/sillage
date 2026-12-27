import { createHash } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { projects, type Db } from '@sillage/db'
import type {
  CommentPullRequestBody, MergePullRequestResult, OpenPullRequestsDto, PullRequestDetailDto, PullRequestFilesDto,
  PullRequestInboxDto, PullRequestRef, PullRequestSummaryDto, ReviewPullRequestBody,
} from '@sillage/protocol'
import { conflict, DomainError } from '../errors.js'
import { GitHubError, type FetchLike } from '../git-credentials/github-client.js'
import type { GitCredentialStore } from '../git-credentials/store.js'
import { mapLimited } from '../lifecycle/map-limited.js'
import { readableProjectsFilter, requireReadableProject } from '../projects/access.js'
import { originRepo } from './discovery.js'
import { GitHubPulls } from './github.js'
import { PullRequestReader } from './reader.js'

/** Several tabs and the rail ask for the same lists; GitHub counts every one. */
const FRESH_MS = 30_000
/** A project's origin hardly ever changes, and asking Git for each one costs a process. */
const ORIGIN_MS = 5 * 60_000
const MERGE_CHECKS = 6

interface Options { fetcher?: FetchLike; now?: () => number; mergeDelayMs?: number }

/**
 * Pull requests for a person to read and answer, always with their own github.com token: what they
 * see is what GitHub shows them, and a review is published under their name.
 */
export class PullRequestInbox {
  private readonly lists = new Map<string, { at: number; value: Promise<unknown> }>()
  private readonly origins = new Map<string, { at: number; value: Promise<string | null> }>()
  private readonly now: () => number

  constructor(
    private readonly db: Db,
    private readonly credentials: Pick<GitCredentialStore, 'resolve'>,
    private readonly options: Options = {},
  ) {
    this.now = options.now ?? Date.now
  }

  async inbox(userId: string): Promise<PullRequestInboxDto> {
    const { byRepo, all: projects } = await this.repositories(userId)
    const token = this.token(userId)
    if (!token) return { connected: false, hiddenBySso: false, toReview: [], mine: [], projects }
    const { inbox, hiddenBySso } = await this.cached(userId, token, 'inbox', async () => {
      const reader = this.reader(token)
      const inbox = await reader.inbox()
      return { inbox, hiddenBySso: reader.hiddenBySso }
    })
    return { connected: true, hiddenBySso, toReview: withProjects(inbox.toReview, byRepo), mine: withProjects(inbox.mine, byRepo), projects }
  }

  /** Every open pull request of the account's projects, or of one. */
  async open(userId: string, projectId?: string): Promise<OpenPullRequestsDto> {
    const project = projectId ? requireReadableProject(this.db, projectId, userId, { archived: 'include' }) : null
    const repo = project ? await this.origin(project.workspacePath) : null
    const token = this.token(userId)
    if (!token) return { connected: false, hiddenBySso: false, repo, pulls: [], unreadable: [], truncated: [] }
    const { byRepo } = await this.repositories(userId)
    const repos = project ? (repo ? [repo] : []) : [...byRepo.keys()].sort()
    const { found, hiddenBySso } = await this.cached(userId, token, `open:${repos.join(',')}`, async () => {
      const reader = this.reader(token)
      const found = await reader.open(repos)
      return { found, hiddenBySso: reader.hiddenBySso }
    })
    return { connected: true, hiddenBySso, repo, ...found, pulls: withProjects(found.pulls, byRepo) }
  }

  async detail(userId: string, ref: PullRequestRef): Promise<PullRequestDetailDto> {
    const detail = await this.act(userId, ref, (reader) => reader.detail(ref.number))
    return withProjects([detail], (await this.repositories(userId)).byRepo)[0]!
  }

  files(userId: string, ref: PullRequestRef): Promise<PullRequestFilesDto> {
    return this.act(userId, ref, (reader) => reader.files(ref.number))
  }

  async comment(userId: string, ref: PullRequestRef, { body, replyTo }: CommentPullRequestBody): Promise<void> {
    await this.act(userId, ref, (reader) => reader.comment(ref.number, body, replyTo))
    this.forget(userId)
  }

  async review(userId: string, ref: PullRequestRef, review: Required<ReviewPullRequestBody>): Promise<void> {
    await this.act(userId, ref, async (reader) => {
      // Remarks stay true of the commit they quote. An approval covers what will be merged.
      if (review.verdict === 'approve' && await reader.head(ref.number) !== review.head) {
        throw conflict('pull_request_moved', 'New commits arrived since you read this pull request.')
      }
      await reader.review(ref.number, review)
    })
    this.forget(userId)
  }

  /** GitHub applies the repository's own rules and method, its queue included. */
  async merge(userId: string, ref: PullRequestRef, head: string): Promise<MergePullRequestResult> {
    const result = await this.act(userId, ref, async (reader, client) => {
      if (await reader.head(ref.number) !== head) throw conflict('pull_request_moved', 'New commits arrived since you read this pull request.')
      let answer = await client.merge(ref.number, head)
      const id = answer.details?.uuid
      for (let i = 0; i < MERGE_CHECKS && answer.status === 'pending' && id; i++) {
        await delay(this.options.mergeDelayMs ?? 1000)
        answer = await client.mergeResult(ref.number, id)
      }
      return answer
    })
    this.forget(userId)
    if (result.status === 'failed') throw conflict('pull_request_merge_refused', 'GitHub refused the merge.')
    return { status: result.status === 'enqueued' ? 'queued' : result.status }
  }

  private token(userId: string): string | undefined {
    try {
      return this.credentials.resolve(userId, 'github.com')?.token
    } catch {
      // An unreadable key reads as no access: the page then leads to where a token is set.
      return undefined
    }
  }

  private reader(token: string, repo?: string) {
    return new PullRequestReader(token, repo, this.options.fetcher)
  }

  private async act<T>(userId: string, ref: PullRequestRef, run: (reader: PullRequestReader, client: GitHubPulls) => Promise<T>): Promise<T> {
    const token = this.token(userId)
    if (!token) throw conflict('pull_requests_no_token', 'Add a GitHub token first.')
    const repo = `${ref.owner}/${ref.name}`
    return refusing(() => run(this.reader(token, repo), new GitHubPulls(token, repo.toLowerCase(), this.options.fetcher)))
  }

  /** One request for everyone who asks at once. A failure is not kept: the next one tries again. */
  private cached<T>(userId: string, token: string, list: string, load: () => Promise<T>): Promise<T> {
    const key = `${userId}:${createHash('sha256').update(token).digest('hex').slice(0, 16)}:${list}`
    const now = this.now()
    for (const [other, entry] of this.lists) if (now - entry.at > FRESH_MS) this.lists.delete(other)
    const known = this.lists.get(key)
    if (known) return known.value as Promise<T>
    const value = refusing(load)
    this.lists.set(key, { at: now, value })
    value.catch(() => { if (this.lists.get(key)?.value === value) this.lists.delete(key) })
    return value
  }

  /** The next read asks GitHub again. */
  forget(userId: string): void {
    for (const key of this.lists.keys()) if (key.startsWith(`${userId}:`)) this.lists.delete(key)
  }

  private origin(path: string): Promise<string | null> {
    const known = this.origins.get(path)
    if (known && this.now() - known.at < ORIGIN_MS) return known.value
    const value = originRepo(path).catch(() => null)
    this.origins.set(path, { at: this.now(), value })
    return value
  }

  /** Two projects may share a repository: the account's own comes first, then the oldest. */
  private async repositories(userId: string): Promise<{ byRepo: Map<string, string>; all: string[] }> {
    const rows = this.db.select({ id: projects.id, path: projects.workspacePath, ownerId: projects.ownerId }).from(projects)
      .where(readableProjectsFilter(userId, { includeArchived: false })).orderBy(projects.createdAt).all()
      .sort((a, b) => Number(b.ownerId === userId) - Number(a.ownerId === userId))
    const repos = await mapLimited(rows, 8, async (row) => ({ id: row.id, repo: await this.origin(row.path) }))
    const byRepo = new Map<string, string>()
    for (const { id, repo } of repos) if (repo && !byRepo.has(repo)) byRepo.set(repo, id)
    return { byRepo, all: repos.flatMap(({ id, repo }) => (repo ? [id] : [])) }
  }
}

function withProjects<T extends PullRequestSummaryDto>(pulls: T[], owners: Map<string, string>): T[] {
  return pulls.map((pull) => ({ ...pull, projectId: owners.get(pull.repo.toLowerCase()) ?? null }))
}

const REFUSALS: Record<string, string> = {
  board_github_token_rejected: 'pull_requests_token_rejected',
  board_github_rate_limited: 'pull_requests_rate_limited',
  board_github_forbidden: 'pull_requests_forbidden',
  board_github_not_found: 'pull_requests_not_found',
  board_github_invalid: 'pull_requests_invalid',
}

/** GitHub's refusals in this screen's words: the shared codes speak of boards and issues. */
async function refusing<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run()
  } catch (error) {
    if (!(error instanceof GitHubError)) throw error
    throw new DomainError(REFUSALS[error.code] ?? 'pull_requests_unreachable', error.message, { status: error.code === 'board_github_not_found' ? 404 : 502 })
  }
}
