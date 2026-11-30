import type { ProjectContributors } from '@sillage/protocol'

const CACHE_TTL_MS = 60 * 60 * 1000

/** Keep the last complete list on failures and coalesce simultaneous About visits. */
export class ContributorsChecker {
  private logins: string[] = []
  private checkedAt: number | null = null
  private unavailable = false
  private inflight: Promise<void> | null = null

  constructor(private readonly request: typeof fetch = fetch) {}

  async get(): Promise<ProjectContributors> {
    if (this.checkedAt === null || Date.now() - this.checkedAt >= CACHE_TTL_MS) {
      this.inflight ??= this.refresh().finally(() => { this.inflight = null })
      await this.inflight
    }
    return { logins: [...this.logins], unavailable: this.unavailable }
  }

  private async refresh(): Promise<void> {
    try {
      const logins: string[] = []
      // GitHub paginates contributors; use one deadline for the complete refresh.
      const signal = AbortSignal.timeout(10_000)
      for (let page = 1; ; page++) {
        const response = await this.request(`https://api.github.com/repos/MarlBurroW/sillage/contributors?per_page=100&page=${page}`, {
          headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'Sillage' },
          signal,
        })
        if (!response.ok) throw new Error(`GitHub HTTP ${response.status}`)
        const entries: unknown = await response.json()
        if (!Array.isArray(entries)) throw new Error('Invalid contributors response')
        for (const entry of entries) {
          if (!entry || typeof entry !== 'object' || typeof entry.login !== 'string' || typeof entry.type !== 'string') {
            throw new Error('Invalid contributor')
          }
          if (entry.type === 'User' && /^[a-z\d](?:[a-z\d-]*[a-z\d])?$/i.test(entry.login)) logins.push(entry.login)
        }
        if (entries.length < 100) break
      }
      this.logins = [...new Set(logins)]
      this.unavailable = false
    } catch {
      this.unavailable = true
    } finally {
      // Failed checks are cached too, so a rate limit does not trigger a retry storm.
      this.checkedAt = Date.now()
    }
  }
}
