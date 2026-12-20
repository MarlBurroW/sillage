/** Minimal GitHub API for board issue/comment reads and writes. Injectable `fetch` lets tests simulate GitHub. */

import { GitHubClient } from '../git-credentials/github-client.js'
export { GitHubError as BoardGitHubError, type FetchLike } from '../git-credentials/github-client.js'

export interface GitHubIssue {
  number: number
  html_url: string
  title: string
  body: string | null
  state: 'open' | 'closed'
  state_reason: string | null
  labels: Array<{ name: string } | string>
  user: { login: string } | null
  comments: number
  created_at: string
  updated_at: string
  closed_at: string | null
  /** Present on pull requests, also returned by the issues API. */
  pull_request?: unknown
}

export interface GitHubComment {
  id: number
  html_url: string
  body: string | null
  user: { login: string } | null
  created_at: string
  updated_at: string
  issue_url: string
}

export interface GitHubRepoInfo {
  full_name: string
  has_issues: boolean
  permissions?: { push?: boolean; triage?: boolean }
}

export interface GitHubPullRequest {
  number: number
  html_url: string
  state: 'open' | 'closed'
  draft: boolean
  merged_at: string | null
  head: { sha: string; ref: string; repo: { full_name: string } | null }
  base: { ref: string; repo: { full_name: string } }
}

export class GitHubIssues extends GitHubClient {
  repoInfo(): Promise<GitHubRepoInfo> {
    return this.call<GitHubRepoInfo>('GET', `/repos/${this.repo}`)
  }

  listPullRequests(head: string): Promise<GitHubPullRequest[]> {
    return this.paginate<GitHubPullRequest>(`/repos/${this.repo}/pulls`, {
      state: 'all', head, sort: 'updated', direction: 'desc',
    })
  }

  async checks(sha: string): Promise<'pending' | 'success' | 'failure' | null> {
    const [status, checks] = await Promise.all([
      this.call<{ state: string; total_count: number }>('GET', `/repos/${this.repo}/commits/${sha}/status`),
      this.call<{ total_count: number; check_runs: { status: string; conclusion: string | null }[] }>(
        'GET', `/repos/${this.repo}/commits/${sha}/check-runs?per_page=100`,
      ),
    ])
    if (!status.total_count && !checks.total_count) return null
    if ((status.total_count && ['failure', 'error'].includes(status.state)) ||
      checks.check_runs.some((check) => ['failure', 'cancelled', 'timed_out', 'action_required', 'startup_failure', 'stale'].includes(check.conclusion ?? ''))) return 'failure'
    if ((status.total_count && status.state === 'pending') || checks.total_count > checks.check_runs.length ||
      checks.check_runs.some((check) => check.status !== 'completed')) return 'pending'
    return 'success'
  }

  /** Issues excluding pull requests, oldest modification first. */
  async listIssues(query: { state: 'open' | 'closed' | 'all'; labels?: string; since?: string }): Promise<GitHubIssue[]> {
    const params: Record<string, string> = { state: query.state, sort: 'updated', direction: 'asc' }
    if (query.labels) params.labels = query.labels
    if (query.since) params.since = query.since
    const all = await this.paginate<GitHubIssue>(`/repos/${this.repo}/issues`, params)
    return all.filter((issue) => issue.pull_request === undefined)
  }

  getIssue(number: number): Promise<GitHubIssue> {
    return this.call<GitHubIssue>('GET', `/repos/${this.repo}/issues/${number}`)
  }

  createIssue(body: { title: string; body: string; labels?: string[] }): Promise<GitHubIssue> {
    return this.call<GitHubIssue>('POST', `/repos/${this.repo}/issues`, body)
  }

  updateIssue(
    number: number,
    body: { title?: string; body?: string; state?: 'open' | 'closed'; state_reason?: string; labels?: string[] },
  ): Promise<GitHubIssue> {
    return this.call<GitHubIssue>('PATCH', `/repos/${this.repo}/issues/${number}`, body)
  }

  /** Repository comments modified since `since`, one request for the entire board. */
  listRepoComments(since: string): Promise<GitHubComment[]> {
    return this.paginate<GitHubComment>(`/repos/${this.repo}/issues/comments`, { since, sort: 'updated', direction: 'asc' })
  }

  listIssueComments(number: number): Promise<GitHubComment[]> {
    return this.paginate<GitHubComment>(`/repos/${this.repo}/issues/${number}/comments`, {})
  }

  createComment(number: number, body: string): Promise<GitHubComment> {
    return this.call<GitHubComment>('POST', `/repos/${this.repo}/issues/${number}/comments`, { body })
  }
}

export function labelNames(issue: GitHubIssue): string[] {
  return issue.labels.map((label) => (typeof label === 'string' ? label : label.name))
}

/** Issue number parsed from a comment's `issue_url`. */
export function commentIssueNumber(comment: GitHubComment): number | null {
  const match = /\/issues\/(\d+)$/.exec(comment.issue_url)
  return match ? Number(match[1]) : null
}
