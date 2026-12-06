// Points Git at the versioned hooks in .githooks (user-guide reminder, no AI co-author trailers),
// so every clone gets them with `pnpm install`. Silent outside a Git checkout (Docker build, a
// release tarball), and leaves alone a hooks path someone chose for themselves.
import { execFileSync } from 'node:child_process'

const git = (...args) => execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()

try {
  if (git('rev-parse', '--is-inside-work-tree') !== 'true') process.exit(0)
} catch {
  process.exit(0)
}
let current = ''
try {
  current = git('config', '--get', 'core.hooksPath')
} catch {
  // Unset: the default .git/hooks.
}
if (current && current !== '.githooks') process.exit(0)
if (!current) git('config', 'core.hooksPath', '.githooks')
