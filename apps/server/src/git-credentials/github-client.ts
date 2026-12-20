import { operationalEnv } from '../config.js'

const PER_PAGE = 100
/** Boards can truncate at this limit. A decision about a merge needs complete data. */
const MAX_PAGES = 10

/**
 * Codes are translated by the interface; `transient` determines whether retries help. `scope`
 * tells a refusal of one issue (locked, deleted, invalid content) from one that concerns the
 * whole link (token, rate limits, GitHub down): only the first may undo a card's local edit.
 * `retryAfterMs` is GitHub's own estimate of when to try again.
 */
export class GitHubError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly transient = false,
    readonly scope: 'issue' | 'link' = 'issue',
    readonly retryAfterMs: number | null = null,
  ) {
    super(message)
    this.name = 'GitHubError'
  }
}

/** Secondary limits answer 403 or 429 with `retry-after`, or only say so in the message. */
const SECONDARY_LIMIT = /secondary rate limit|abuse detection/i
/** Wait applied when GitHub reports a limit without saying for how long. */
const DEFAULT_RETRY_MS = 60_000

export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>

export class GitHubClient {
  constructor(
    private readonly token: string,
    protected readonly repo: string,
    private readonly fetcher: FetchLike = fetch,
  ) {}

  protected async paginate<T>(path: string, params: Record<string, string>, requireAll = false): Promise<T[]> {
    const all: T[] = []
    for (let page = 1; page <= MAX_PAGES; page++) {
      const query = new URLSearchParams({ ...params, per_page: String(PER_PAGE), page: String(page) })
      const batch = await this.call<T[]>('GET', `${path}?${query}`)
      all.push(...batch)
      if (batch.length < PER_PAGE) break
      if (requireAll && page === MAX_PAGES) throw new GitHubError('board_github_incomplete', 'The result was truncated.')
    }
    return all
  }

  protected async call<T>(method: string, path: string, body?: unknown, version = '2022-11-28', acceptedStatus?: number): Promise<T> {
    let response: Response
    try {
      // `SILLAGE_GITHUB_API_URL` for UI checks using local fake GitHub servers: demonstrations must never reach real GitHub.
      response = await this.fetcher(`${operationalEnv().githubApiUrl}${path}`, {
        method,
        headers: {
          authorization: `Bearer ${this.token}`,
          accept: 'application/vnd.github+json',
          'x-github-api-version': version,
          'user-agent': 'sillage',
          ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(20_000),
      })
    } catch {
      throw new GitHubError('board_github_unreachable', 'GitHub could not be reached.', true, 'link')
    }
    if (response.ok || response.status === acceptedStatus) return (await response.json()) as T

    if (response.status === 401) throw new GitHubError('board_github_token_rejected', 'GitHub rejected the token.', false, 'link')
    if (response.status === 403 || response.status === 429) {
      const limited = await rateLimit(response)
      if (limited !== null) throw new GitHubError('board_github_rate_limited', 'GitHub rate limit reached.', true, 'link', limited)
    }
    if (response.status === 403) throw new GitHubError('board_github_forbidden', 'GitHub refused the request.')
    if (response.status === 404) throw new GitHubError('board_github_not_found', 'Repository or issue not found.')
    if (response.status === 410) throw new GitHubError('board_github_issues_disabled', 'Issues are disabled on this repository.')
    if (response.status === 422) throw new GitHubError('board_github_invalid', 'GitHub refused the content.')
    throw new GitHubError('board_github_unreachable', `GitHub answered ${response.status}.`, response.status >= 500, response.status >= 500 ? 'link' : 'issue')
  }
}

/** Milliseconds to wait when a 403 or 429 is a rate limit, primary or secondary; null when it is a real refusal. */
async function rateLimit(response: Response): Promise<number | null> {
  const retryAfter = Number(response.headers.get('retry-after'))
  if (Number.isFinite(retryAfter) && retryAfter > 0) return retryAfter * 1000
  if (response.headers.get('x-ratelimit-remaining') === '0') {
    const reset = Number(response.headers.get('x-ratelimit-reset')) * 1000
    return Number.isFinite(reset) && reset > Date.now() ? reset - Date.now() : DEFAULT_RETRY_MS
  }
  if (response.status === 429) return DEFAULT_RETRY_MS
  const message = await response.text().catch(() => '')
  return SECONDARY_LIMIT.test(message) ? DEFAULT_RETRY_MS : null
}
