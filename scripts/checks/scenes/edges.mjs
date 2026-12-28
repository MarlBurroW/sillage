import { chmodSync, copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { reviewableApi, samplePulls } from '../../fake-github-pulls.mjs'
import { startFakeGitHub } from '../../fake-github.mjs'

/**
 * What a Sillage under test finds around itself: agents' CLIs, GitHub, git's SSH and the machine's
 * services. Without them a trial instance shows what this machine really runs and signs in to: the
 * private apps of its owner in the services, their CLIs in the settings, and nothing where the demo
 * has no account.
 *
 *   const edges = await prepareEdges(folder)
 *   … start the server with `edges.config` in its config.toml and `edges.env` in its environment
 *
 * `folder` keeps the stand-ins and what they answer; seed.mjs writes the services in it.
 */

const fixtures = join(import.meta.dirname, '../../../apps/server/test/fixtures')
const quote = (text) => `'${text.replaceAll("'", "'\\''")}'`

/** The repositories of the demo's projects, on the fake GitHub. */
export const REPOS = { nimbus: 'acme/nimbus', 'atlas-api': 'acme/atlas-api', docs: 'acme/docs' }

/** The pull requests to read, in the repositories the demo has. */
export function scenePulls() {
  const repos = { 'acme/workshop': REPOS.nimbus, 'acme/billing': REPOS['atlas-api'] }
  return samplePulls().map((entry) => Object.assign(entry, { repo: repos[entry.repo] ?? entry.repo }))
}

/** `github: 0` picks a free port. `github: null` starts none: another process does (index.mjs). */
export async function prepareEdges(folder, { github = 0 } = {}) {
  const bin = join(folder, 'bin')
  mkdirSync(bin, { recursive: true })
  const command = (name, script) => {
    const path = join(bin, name)
    writeFileSync(path, `#!/bin/sh\n${script}\n`)
    chmodSync(path, 0o755)
    return path
  }
  const node = (name, script) => command(name, `exec ${quote(process.execPath)} ${quote(script)} "$@"`)
  // The fixtures of the server's tests write what they receive beside themselves: a copy each.
  const fixture = (name, file) => {
    mkdirSync(join(folder, name), { recursive: true })
    copyFileSync(join(fixtures, file), join(folder, name, file))
    return node(name, join(folder, name, file))
  }

  const binaries = {
    claude: node('claude', join(import.meta.dirname, 'claude.mjs')),
    codex: node('codex', join(import.meta.dirname, 'codex.mjs')),
    grok: fixture('grok', 'grok-agent.mjs'),
    copilot: fixture('copilot', 'copilot-agent.mjs'),
    opencode: fixture('opencode', 'opencode2-server.mjs'),
    // Left out on purpose: the CLI that is not installed yet is a state of the pages too.
    antigravity: join(bin, 'agy_acp_server.par'),
  }

  // The agents an administrator adds are launched by their own command (seed.mjs).
  mkdirSync(join(folder, 'acp'), { recursive: true })
  copyFileSync(join(fixtures, 'acp-agent.mjs'), join(folder, 'acp', 'acp-agent.mjs'))

  // Only the apps Sillage lists are played; the rest of systemd is this machine's own.
  const services = join(folder, 'services.json')
  writeFileSync(services, '[]')
  for (const name of ['systemctl', 'journalctl']) {
    command(name, `case "$*" in
  *sillage-app-*) exec ${quote(process.execPath)} ${quote(join(import.meta.dirname, 'services.mjs'))} ${quote(services)} ${name} "$@" ;;
  *) PATH=$(printf %s "$PATH" | sed ${quote(`s|${bin}:||`)}); exec ${name} "$@" ;;
esac`)
  }

  // `git@github.com:acme/nimbus.git` leads to a bare repository of the folder, and nowhere else.
  const origins = join(folder, 'origins')
  mkdirSync(origins, { recursive: true })
  command('ssh', `for last; do :; done
name=$(printf %s "$last" | sed "s/.*'\\(.*\\)'.*/\\1/")
case "$last" in
  git-upload-pack*) exec git upload-pack ${quote(origins)}/"$name" ;;
  git-receive-pack*) exec git receive-pack ${quote(origins)}/"$name" ;;
  *) echo 'Hi you! You have authenticated, but GitHub does not provide shell access.' >&2; exit 1 ;;
esac`)

  const hub = github === null ? null : await startFakeGitHub({ port: github, repo: REPOS.nimbus, reviewable: reviewableApi(scenePulls()) })
  return {
    folder, bin, services, origins,
    config: Object.entries(binaries).map(([agent, path]) => `[agents.${agent}]\nbinary = ${JSON.stringify(path)}\n`).join(''),
    env: { PATH: `${bin}:${process.env.PATH}`, ...(hub ? { SILLAGE_GITHUB_API_URL: hub.url } : {}) },
    stop: async () => { await hub?.close() },
  }
}

/** The machine's services, as services.mjs answers them. */
export const writeServices = (folder, units) => writeFileSync(join(folder, 'services.json'), JSON.stringify(units, null, 1))
export const readServices = (folder) => JSON.parse(readFileSync(join(folder, 'services.json'), 'utf8'))
