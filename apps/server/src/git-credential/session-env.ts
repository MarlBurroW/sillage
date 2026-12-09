import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { AgentKind } from '@sillage/protocol'
import type { Paths } from '../config.js'
import { GITHUB_HOST } from '../git-credentials/github.js'
import type { GitCredentialStore } from '../git-credentials/store.js'
import { credentialHelperCommand } from './helper.js'

/**
 * Forge access for the commands an agent runs, from the git credentials its account connected in
 * Sillage.
 *
 * Git: Sillage's helper is appended through `GIT_CONFIG_*`, after the repository's and the user's
 * own helpers. Only clones made by Sillage carried it in `.git/config`, so in a project opened on an
 * existing folder an agent's `git push` had no access at all. Appending rather than writing it into
 * the repository leaves alone a user who set up git themselves (`gh auth setup-git`, a keychain):
 * their helpers still answer first. The helper reads the token when git asks, so a GitHub
 * connection made after the session started works at once.
 *
 * GitHub CLI: `gh` reads no git helper, only `GH_TOKEN` or its own sign-in. The token goes in
 * `GH_TOKEN` when neither the server's environment nor a `gh auth login` on the machine already
 * provides one: those stay in charge, with whatever scopes their owner chose. Read at launch, so a
 * session started before the connection gets it at its next start. Copilot is left out: it takes
 * `GH_TOKEN` as its own sign-in, which would decide which plan pays (see `copilot/launch.ts`).
 */
export function sessionGitEnv({
  paths,
  ownerId,
  agent,
  credentials,
  env = process.env,
  ghSignedIn = ghHasGitHubSignIn,
}: {
  paths: Pick<Paths, 'data' | 'database'>
  ownerId: string
  agent: AgentKind
  credentials: Pick<GitCredentialStore, 'resolve'> | null
  env?: NodeJS.ProcessEnv
  ghSignedIn?: (env: NodeJS.ProcessEnv) => boolean
}): Record<string, string> {
  // Entries the server's environment already declares keep their numbers; ours goes after them.
  const declared = Number.parseInt(env.GIT_CONFIG_COUNT ?? '', 10)
  const index = Number.isInteger(declared) && declared > 0 ? declared : 0
  const result: Record<string, string> = {
    GIT_CONFIG_COUNT: String(index + 1),
    [`GIT_CONFIG_KEY_${index}`]: 'credential.helper',
    [`GIT_CONFIG_VALUE_${index}`]: credentialHelperCommand(paths, ownerId),
  }
  if (!credentials || !ghReceivesSillageToken(agent, env, ghSignedIn)) return result
  const github = credentials.resolve(ownerId, GITHUB_HOST)
  if (github) result.GH_TOKEN = github.token
  return result
}

/** Whether a session's `gh` takes its token from the account's Git access: nothing else gives it one, and the CLI is not Copilot (see above). */
export function ghReceivesSillageToken(agent: AgentKind, env: NodeJS.ProcessEnv = process.env, ghSignedIn = ghHasGitHubSignIn): boolean {
  return agent !== 'copilot' && !env.GH_TOKEN && !env.GITHUB_TOKEN && !ghSignedIn(env)
}

/** Whether `gh auth login` was run for github.com on this machine: its `hosts.yml` then lists the host, wherever the token itself is kept. */
export function ghHasGitHubSignIn(env: NodeJS.ProcessEnv): boolean {
  const dir = env.GH_CONFIG_DIR
    || (env.XDG_CONFIG_HOME ? join(env.XDG_CONFIG_HOME, 'gh') : null)
    || (process.platform === 'win32' && env.APPDATA ? join(env.APPDATA, 'GitHub CLI') : join(homedir(), '.config', 'gh'))
  try {
    return /^github\.com:/m.test(readFileSync(join(dir, 'hosts.yml'), 'utf8'))
  } catch {
    return false
  }
}
