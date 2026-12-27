import { CheckpointError, deleteRefs, type Repo } from '../checkpoints.js'
import { GitRunError, runGit } from '../platform/git-runner.js'

/** Commits a slow connection can bring; a first fetch of a busy repository is long. */
const FETCH_MS = 180_000

/**
 * Brings a pull request's last commit and its base into the clone, for as long as `use` runs.
 * GitHub keeps that commit in the base repository, a fork's too, so its author's own repository is
 * never contacted. Only objects arrive: no branch, no tree on disk, nothing to run.
 */
export async function withPullCommits<T>(
  repo: Repo,
  pull: { url: string; number: number; base: string },
  id: string,
  env: NodeJS.ProcessEnv,
  use: (refs: { head: string; base: string }) => Promise<T>,
): Promise<T> {
  const refs = { head: `refs/sillage/fetch/${id}/head`, base: `refs/sillage/fetch/${id}/base` }
  try {
    const fetched = await runGit(repo.top, [
      'fetch', '--quiet', '--no-tags', '--no-write-fetch-head', '--no-recurse-submodules', '--no-auto-maintenance', '--refmap=', pull.url,
      `+refs/pull/${pull.number}/head:${refs.head}`, `+refs/heads/${pull.base}:${refs.base}`,
    ], { mode: 'write', timeout: FETCH_MS, env }).catch((error: unknown) => {
      if (error instanceof GitRunError) throw new CheckpointError('review_fetch_failed', error.message)
      throw error
    })
    if (fetched.code !== 0) throw new CheckpointError('review_fetch_failed', 'GitHub did not give this pull request\'s commits.')
    return await use(refs)
  } finally {
    // What `use` keeps has its own references by now. A failure here leaves two refs behind.
    await deleteRefs(repo, `refs/sillage/fetch/${id}/`).catch(() => {})
  }
}
