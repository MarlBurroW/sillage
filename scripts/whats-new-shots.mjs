#!/usr/bin/env node
/**
 * Captures for the slides of the window shown after an update (apps/web/src/lib/whats-new-highlights.ts),
 * in both themes and both languages: `apps/web/public/whats-new/<version>/<id>-<theme>-<lang>.webp`.
 * With `--devblog`, also the release post's captures, at twice their size:
 * `site/screenshots/devblog-063/[fr/]<name>-<theme>.webp`.
 * Real screens only: a disposable instance with the demo seed, a fake Claude CLI written below that
 * plays a script, and a fake GitHub (scripts/fake-github.mjs), so no model runs, nothing is billed
 * and nothing reaches GitHub. Build apps/web first.
 *
 *   TZ=Europe/Paris faketime -f '@2026-12-21 08:50:00' node scripts/whats-new-shots.mjs [--devblog]
 *
 * libfaketime is optional: it only sets the morning the captures show. The story's evening and night
 * are written back into the instance before the captures, relative to that morning.
 */
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { existsSync } from 'node:fs'
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { createServer } from 'node:net'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import { translator } from './checks/harness.mjs'
import { startFakeGitHub } from './fake-github.mjs'

process.env.TZ ||= 'Europe/Paris'
const VERSION = '0.63.0'
const root = fileURLToPath(new URL('../', import.meta.url))
const serverDir = join(root, 'apps/server')
const webRoot = join(root, 'apps/web/dist')
const out = join(root, 'apps/web/public/whats-new', VERSION)
const devblog = join(root, 'site/screenshots/devblog-063')
const Database = createRequire(join(serverDir, 'package.json'))('better-sqlite3')
// Twice the width a slide shows its capture at on a large screen: sharp on dense displays.
const MAX_WIDTH = 1200
const QUALITY = 0.86
const THEMES = ['light', 'dark']
const LANGUAGES = ['en', 'fr']
const REPO = 'nimbus-weather/nimbus'
const NUMBER = 128
const BRANCH = 'feat/offline-forecast'
const data = await mkdtemp('/var/tmp/sillage-whats-new-shots-')
const children = []
// Whole windows and every crop as PNG, to look at before they replace the committed captures.
const review = process.env.WHATS_NEW_REVIEW

/** The story's words besides the interface's own. Commands and code stay in English. */
const COPY = {
  en: {
    title: 'Offline forecast',
    prompt: 'Keep the last forecast for offline use, then open a PR.',
    draft: 'Show the cache age in the city list too.',
    plan: 'I’ll keep each city’s last forecast in local storage and show it, with its age, when the network is down.',
    pullTitle: 'Keep the last forecast offline',
    pullBody: 'Cache each city’s last forecast and show it with its age when the network is down.',
    commit: 'Keep the last forecast per city for offline use',
    opened: `PR #${NUMBER} “Keep the last forecast offline” is open on \`${BRANCH}\`. Offline, Nimbus now shows each city’s last forecast with its age.`,
    woken: `CI failed on #${NUMBER}. Looking at the failing check.`,
    cause: 'The cache saves the time in local time, without a zone, so it reads back wrong on a runner in another time zone. I’ll store it in UTC.',
    fix: 'Store the cached forecast time in UTC',
    fixed: (sha) => `Fixed and pushed \`${sha}\`: the cache now stores the saved time in UTC, and all 10 tests pass. CI is running again on #${NUMBER}.`,
    does: {
      test: 'Run the test suite', push: 'Commit and push the branch', open: 'Open the pull request', checks: 'List the PR checks',
      log: 'Read the failed job log', zone: 'Run the tests in another time zone', fix: 'Commit and push the fix',
    },
  },
  fr: {
    title: 'Prévision hors ligne',
    prompt: 'Garde la dernière prévision pour le hors-ligne, puis ouvre une PR.',
    draft: 'Affiche aussi l’âge du cache dans la liste des villes.',
    plan: 'Je garde la dernière prévision de chaque ville dans le stockage local, et je l’affiche avec son âge quand le réseau ne répond pas.',
    pullTitle: 'Garder la dernière prévision hors ligne',
    pullBody: 'Garde la dernière prévision de chaque ville et l’affiche avec son âge quand le réseau ne répond pas.',
    commit: 'Garde la dernière prévision de chaque ville pour le hors-ligne',
    // Without the branch: in the dark theme, a wider text, the branch would wrap onto a third line.
    opened: `La PR #${NUMBER} « Garder la dernière prévision hors ligne » est ouverte. Hors ligne, Nimbus affiche maintenant la dernière prévision de chaque ville avec son âge.`,
    woken: `La CI a échoué sur #${NUMBER}. Je regarde le contrôle en échec.`,
    cause: 'Le cache enregistre l’heure en heure locale, sans fuseau : relue sur une machine d’un autre fuseau, elle est fausse. Je l’enregistre en UTC.',
    fix: 'Enregistre l’heure de la prévision en cache en UTC',
    fixed: (sha) => `Corrigé et poussé \`${sha}\` : le cache enregistre maintenant l’heure en UTC, et les 10 tests passent. La CI repart sur #${NUMBER}.`,
    does: {
      test: 'Lancer les tests', push: 'Committer et pousser la branche', open: 'Ouvrir la pull request', checks: 'Lister les contrôles de la PR',
      log: 'Lire le journal du job en échec', zone: 'Lancer les tests dans un autre fuseau', fix: 'Committer et pousser le correctif',
    },
  },
}

const CACHE_FILE = (savedAt) => `import type { Forecast } from './forecast'

const STORE = 'nimbus.lastForecast'

export interface CachedForecast extends Forecast {
  savedAt: string
}

export function rememberForecast(forecast: Forecast): void {
  const cached = readAll()
  cached[forecast.city] = { ...forecast, ${savedAt} }
  localStorage.setItem(STORE, JSON.stringify(cached))
}

export function lastKnownForecast(city: string): CachedForecast | null {
  return readAll()[city] ?? null
}

function readAll(): Record<string, CachedForecast> {
  try {
    return JSON.parse(localStorage.getItem(STORE) ?? '{}')
  } catch {
    return {}
  }
}
`
const LOCAL_TIME = 'savedAt: new Date().toLocaleString(\'sv-SE\')'
const UTC_TIME = 'savedAt: new Date().toISOString()'
const CACHE_TEST = `import { beforeEach, describe, expect, it, vi } from 'vitest'
import { lastKnownForecast, rememberForecast } from './forecast-cache'

const lyon = { city: 'Lyon', temperatureC: 6, summary: 'Light rain', fetchedAt: 0 }

describe('lastKnownForecast', () => {
  beforeEach(() => {
    localStorage.clear()
    vi.setSystemTime(new Date('2026-12-20T18:46:12Z'))
  })

  it('has nothing for a city never fetched', () => {
    expect(lastKnownForecast('Lyon')).toBeNull()
  })

  it('returns the last forecast of a city', () => {
    rememberForecast(lyon)
    expect(lastKnownForecast('Lyon')?.summary).toBe('Light rain')
  })

  it('keeps the time the forecast was saved', () => {
    rememberForecast(lyon)
    expect(lastKnownForecast('Lyon')?.savedAt).toBe('2026-12-20T18:46:12.000Z')
  })
})
`
const FALLBACK = {
  old: '  const response = await fetch(`${API_BASE}/forecast?city=${encodeURIComponent(city)}`)\n  if (!response.ok)',
  new: '  let response: Response\n  try {\n    response = await fetch(`${API_BASE}/forecast?city=${encodeURIComponent(city)}`)\n  } catch (error) {\n    const cached = lastKnownForecast(city)\n    if (cached) return { ...cached, fromCache: true }\n    throw error\n  }\n  if (!response.ok)',
}
const PASSING = ' ✓ src/lib/forecast-cache.test.ts (3 tests) 6ms\n ✓ src/lib/forecast.test.ts (7 tests) 9ms\n\n Test Files  2 passed (2)\n      Tests  10 passed (10)\n   Duration  1.21s'

/** The two turns the fake Claude plays: the evening's request, and the night's wake by Sillage. */
function story(lang) {
  const copy = COPY[lang]
  const bash = (command, description, result, hold) => ({ tool: { name: 'Bash', input: { command, description } }, result, hold })
  // Relative to the session's folder, as the thread then shows them: the worktree sits in the scratch data.
  const file = (name) => `src/lib/${name}`
  const run = `https://github.com/${REPO}/actions/runs/12890417`
  return [
    {
      match: copy.prompt,
      steps: [
        { text: copy.plan },
        { tool: { name: 'Write', input: { file_path: file('forecast-cache.ts'), content: CACHE_FILE(LOCAL_TIME) } }, result: 'File created successfully at: src/lib/forecast-cache.ts' },
        { tool: { name: 'Write', input: { file_path: file('forecast-cache.test.ts'), content: CACHE_TEST } }, result: 'File created successfully at: src/lib/forecast-cache.test.ts' },
        { tool: { name: 'Edit', input: { file_path: file('forecast.ts'), old_string: FALLBACK.old, new_string: FALLBACK.new } }, result: 'The file src/lib/forecast.ts has been updated.' },
        bash('pnpm test', copy.does.test, PASSING, 'composer'),
        bash(`git add -A && git commit -m "${copy.commit}" && git push -u origin ${BRANCH}`, copy.does.push,
          `[${BRANCH} {{sha1}}] ${copy.commit}\n 3 files changed, 52 insertions(+), 1 deletion(-)\nTo github.com:${REPO}.git\n * [new branch]      ${BRANCH} -> ${BRANCH}\nbranch '${BRANCH}' set up to track 'origin/${BRANCH}'.`, 'commit'),
        bash(`gh pr create --title "${copy.pullTitle}" --body "${copy.pullBody}"`, copy.does.open, `https://github.com/${REPO}/pull/${NUMBER}`),
        { text: copy.opened },
      ],
    },
    {
      match: '[Sillage · GitHub PR]',
      steps: [
        { text: copy.woken },
        bash(`gh pr checks ${NUMBER}`, copy.does.checks, `build\tpass\t52s\t${run}/job/36004112\ntest\tfail\t1m07s\t${run}/job/36004118`),
        bash('gh run view 12890417 --log-failed', copy.does.log,
          'test\tRun pnpm test\t FAIL  src/lib/forecast-cache.test.ts > lastKnownForecast > keeps the time the forecast was saved\n'
          + 'test\tRun pnpm test\tAssertionError: expected \'2026-12-20 13:46:12\' to be \'2026-12-20T18:46:12.000Z\'\n'
          + 'test\tRun pnpm test\t ❯ src/lib/forecast-cache.test.ts:24:46\n'
          + 'test\tRun pnpm test\t Test Files  1 failed | 1 passed (2)\n'
          + 'test\tRun pnpm test\t      Tests  1 failed | 9 passed (10)'),
        { text: copy.cause },
        { tool: { name: 'Edit', input: { file_path: file('forecast-cache.ts'), old_string: LOCAL_TIME, new_string: UTC_TIME } }, result: 'The file src/lib/forecast-cache.ts has been updated.' },
        bash('TZ=America/New_York pnpm test', copy.does.zone, PASSING),
        bash(`git commit -am "${copy.fix}" && git push`, copy.does.fix,
          `[${BRANCH} {{sha2}}] ${copy.fix}\n 1 file changed, 1 insertion(+), 1 deletion(-)\nTo github.com:${REPO}.git\n   {{sha1}}..{{sha2}}  ${BRANCH} -> ${BRANCH}`, 'fix'),
        { text: copy.fixed('{{sha2}}') },
      ],
    },
  ]
}

/**
 * Speaks the SDK's stream-json well enough for the story: a user message plays the first turn of
 * the script whose `match` it contains, one assistant message per step. A step's `hold` pauses
 * the turn before that tool's result until the scene releases it, so it can capture a running
 * turn or commit what the agent says it committed. `{{name}}` reads the scene's `vars`.
 */
const fakeClaude = (dir) => `#!${process.execPath}
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { createInterface } from 'node:readline'
import { setTimeout as delay } from 'node:timers/promises'
const args = process.argv.slice(2)
if (args.includes('--version')) { console.log('2.1.353 (Claude Code)'); process.exit(0) }
if (args[0] === 'auth') { console.log(JSON.stringify({ loggedIn: true, authMethod: 'api-key' })); process.exit(0) }
const dir = ${JSON.stringify(dir)}
const scripted = () => JSON.parse(readFileSync(dir + '/script.json', 'utf8'))
const fill = (value) => JSON.parse(JSON.stringify(value).replace(/\\{\\{(\\w+)\\}\\}/g, (whole, name) =>
  scripted().vars?.[name] ?? whole))
const send = (message) => process.stdout.write(JSON.stringify(message) + '\\n')
const session = 'whats-new-fixture'
const usage = { input_tokens: 1, output_tokens: 4, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 }
let id = 0
const assistant = (block) => {
  id += 1
  send({ type: 'assistant', parent_tool_use_id: null, session_id: session, uuid: 'a-' + id,
    message: { id: 'msg-' + id, model: 'claude-fixture', role: 'assistant', content: [block], usage } })
}
async function hold(name) {
  writeFileSync(dir + '/held-' + name, '')
  while (!(scripted().released ?? []).includes(name)) await delay(100)
}
async function play(text) {
  const turn = (scripted().turns ?? []).find((entry) => text.includes(entry.match))
  let last = ''
  for (const raw of turn?.steps ?? [{ text: '' }]) {
    await delay(150)
    if (raw.text !== undefined) {
      last = fill(raw.text)
      assistant({ type: 'text', text: last })
      continue
    }
    id += 1
    const call = 'toolu_' + id
    assistant({ type: 'tool_use', id: call, ...fill(raw.tool) })
    if (raw.hold) await hold(raw.hold)
    await delay(150)
    send({ type: 'user', parent_tool_use_id: null, session_id: session, uuid: 'u-' + id,
      message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: call, content: fill(raw.result), is_error: false }] } })
  }
  send({ type: 'result', subtype: 'success', is_error: false, result: last, session_id: session, uuid: 'r-' + id, total_cost_usd: 0, num_turns: 1, duration_ms: 1, usage })
}
for await (const line of createInterface({ input: process.stdin })) {
  const message = JSON.parse(line)
  if (message.type === 'control_request') {
    const { subtype } = message.request
    // Like 2.1.327+: what initialize carries is confirmed, or the SDK ends the session.
    const extra = subtype === 'initialize' ? { settings_applied: true, mcp_servers_applied: true }
      : subtype === 'get_context_usage' ? { totalTokens: 38400, maxTokens: 200000, percentage: 19 } : {}
    send({ type: 'control_response', response: { subtype: 'success', request_id: message.request_id,
      response: { commands: [], models: [], agents: [], mcpServers: [], added: [], removed: [], errors: {}, ...extra } } })
  } else if (message.type === 'user') {
    const content = message.message?.content
    const text = typeof content === 'string' ? content : (content ?? []).map((block) => block.text ?? '').join('\\n')
    send({ type: 'system', subtype: 'init', uuid: 'init-' + id, session_id: session, permissionMode: 'default', cwd: process.cwd(), tools: [], model: 'claude-fixture', mcp_servers: [], slash_commands: [] })
    await play(text)
  }
}
`

async function freePort() {
  const socket = createServer().listen(0, '127.0.0.1')
  await once(socket, 'listening')
  const port = socket.address().port
  await new Promise((resolve) => socket.close(resolve))
  return port
}
function run(args, env) {
  // Under libfaketime, every process starts at FAKETIME: a server started later, or restarted,
  // goes on from this script's clock instead.
  const clock = process.env.FAKETIME ? { FAKETIME: `@${new Date().toLocaleString('sv-SE')}` } : {}
  const child = spawn(process.execPath, args, { cwd: serverDir, env: { ...env, ...clock }, stdio: 'pipe' })
  child.diagnostics = ''
  children.push(child)
  for (const stream of [child.stdout, child.stderr]) stream.on('data', (chunk) => { child.diagnostics = (child.diagnostics + chunk).slice(-8000) })
  return child
}
async function ready(origin, child) {
  for (let i = 0; i < 300; i++) {
    if (child.exitCode !== null) throw Error(child.diagnostics)
    if (await fetch(`${origin}/api/health`).then((r) => r.ok).catch(() => false)) return
    await delay(100)
  }
  throw Error(child.diagnostics)
}
async function until(label, check, seconds = 15) {
  for (let i = 0; i < seconds * 10; i++) {
    const value = await check()
    if (value) return value
    await delay(100)
  }
  throw Error(`Timed out waiting for ${label}`)
}

/**
 * A disposable instance per language: the demo seed, Claude as the fake CLI above, GitHub as the
 * fake one, and Git unable to reach anything but local folders.
 */
async function startSillage(lang, github) {
  const dir = join(data, lang)
  const home = join(dir, 'home')
  await mkdir(home, { recursive: true })
  const fake = join(dir, 'claude')
  await writeFile(fake, fakeClaude(dir))
  await chmod(fake, 0o755)
  await writeFile(join(dir, 'script.json'), JSON.stringify({ turns: story(lang), released: [], vars: {} }))
  const config = join(dir, 'config.toml')
  await writeFile(config, `[agents.claude]\nbinary = ${JSON.stringify(fake)}\n`
    + ['codex', 'opencode', 'grok', 'antigravity', 'copilot'].map((agent) => `[agents.${agent}]\nenabled = false\n`).join(''))
  const port = await freePort()
  // A scratch home: nothing the instance does reaches the host's CLI sign-ins or settings.
  const env = {
    ...process.env, NODE_ENV: 'development', HOME: home, TMPDIR: '/var/tmp', SILLAGE_PORT: String(port), SILLAGE_HOST: '127.0.0.1',
    SILLAGE_CONFIG: config, SILLAGE_DATA_DIR: join(dir, 'server'), SILLAGE_WEB_ROOT: webRoot, SILLAGE_GITHUB_API_URL: github.url,
    GIT_ALLOW_PROTOCOL: 'file', GIT_CONFIG_NOSYSTEM: '1',
    GIT_AUTHOR_NAME: 'Alex', GIT_AUTHOR_EMAIL: 'alex@example.test', GIT_COMMITTER_NAME: 'Alex', GIT_COMMITTER_EMAIL: 'alex@example.test',
  }
  for (const name of ['SILLAGE_PROFILE', 'SILLAGE_HANDSHAKE_FD', 'SILLAGE_INSTALL_DIR', 'SILLAGE_UPDATE_CHANNEL', 'CLAUDE_CONFIG_DIR']) delete env[name]
  const origin = `http://127.0.0.1:${port}`
  const instance = {
    dir, env, origin,
    script: async (change) => {
      const path = join(dir, 'script.json')
      await writeFile(path, JSON.stringify(change(JSON.parse(await readFile(path, 'utf8')))))
    },
    held: (name) => until(`the agent to reach “${name}”`, () => existsSync(join(dir, `held-${name}`)), 30),
    release: (name) => instance.script((script) => ({ ...script, released: [...script.released, name] })),
    database: () => new Database(join(dir, 'server', 'sillage.db')),
    start: async () => {
      instance.server = run(['--import', 'tsx', 'src/main.ts'], env)
      await ready(origin, instance.server)
    },
    stop: async () => {
      if (instance.server.exitCode !== null) return
      instance.server.kill('SIGTERM')
      await once(instance.server, 'exit')
    },
  }
  await instance.start()
  // After the start, as the checks do: the seed's running session stays running.
  const seed = run(['--import', 'tsx', 'src/cli/demo-seed.ts'], env)
  assert.equal((await once(seed, 'exit'))[0], 0, seed.diagnostics)
  return instance
}

/** A signed-in context in the scene's language and theme, the account set to match. */
async function signedIn(browser, origin, { theme, lang, viewport }) {
  const context = await browser.newContext({ viewport, deviceScaleFactor: 2, colorScheme: theme, locale: lang === 'fr' ? 'fr-FR' : 'en-GB', timezoneId: process.env.TZ, serviceWorkers: 'block' })
  await context.addInitScript(({ lang, theme }) => {
    localStorage.setItem('sillage.locale', lang)
    localStorage.setItem('sillage.theme', theme)
  }, { lang, theme })
  assert.ok((await context.request.post(`${origin}/api/auth/login`, { data: { username: 'alex', password: 'sillage-demo' } })).ok())
  const api = async (method, url, body) => {
    const response = await context.request.fetch(`${origin}${url}`, { method, ...(body ? { data: body } : {}) })
    assert.ok(response.ok(), `${method} ${url}: ${response.status()} ${await response.text()}`)
    return response.status() === 204 ? null : response.json()
  }
  const settings = await api('GET', '/api/me/settings')
  // The account's theme wins over the browser's: set it there, keeping the rest of its look.
  const appearance = { ...(settings.appearance ?? { syntax: null, values: {} }), theme }
  await api('PATCH', '/api/me/settings', { appearance, onboarding: { ...settings.onboarding, pending: false }, whatsNew: { lastSeenVersion: VERSION, showAfterUpdate: false } })
  const page = await context.newPage()
  page.setDefaultTimeout(20_000)
  return { context, page, api }
}

/** Local time `days` from today's date at `clock` ('HH:MM:SS'). */
function at(days, clock) {
  const [hours, minutes, seconds] = clock.split(':').map(Number)
  const date = new Date()
  date.setDate(date.getDate() + days)
  date.setHours(hours, minutes, seconds, 0)
  return date.getTime()
}

/**
 * The story in one instance: the evening's request ends with PR #128, which Sillage watches; the
 * check `test` fails and wakes the session, whose fix goes green. `onComposer` runs while the
 * first turn holds on its tests. Then the instance is stopped and its times moved to the evening
 * and the night before, as the devblog tells it.
 */
async function playStory({ browser, lang, instance, github, onComposer }) {
  const copy = COPY[lang]
  const { context, api } = await signedIn(browser, instance.origin, { theme: 'light', lang, viewport: { width: 1280, height: 800 } })
  const nimbus = (await api('GET', '/api/projects')).find((entry) => entry.name === 'Nimbus')
  const git = (cwd, ...args) => execFileSync('git', args, { cwd, env: instance.env, encoding: 'utf8' }).trim()
  // The project's origin is on GitHub; pushes go to a local bare repository instead.
  const bare = join(instance.dir, 'origin.git')
  git(instance.dir, 'init', '-q', '--bare', bare)
  git(nimbus.workspacePath, 'remote', 'add', 'origin', `https://github.com/${REPO}.git`)
  git(nimbus.workspacePath, 'config', 'protocol.https.allow', 'never')
  git(nimbus.workspacePath, 'push', '-q', bare, 'main')
  await api('PUT', '/api/git-credentials', { host: 'github.com', token: 'fake-token' })
  const tree = await api('POST', `/api/projects/${nimbus.id}/worktrees`, { name: BRANCH })
  const settings = await api('GET', '/api/me/settings')
  const hero = (await api('GET', `/api/projects/${nimbus.id}/conversations`)).find((entry) => entry.agent === 'claude')
  const config = settings.agentDefaults?.claude ?? hero.config
  const push = () => {
    git(tree.path, 'push', '-q', bare, `HEAD:refs/heads/${BRANCH}`)
    git(tree.path, 'update-ref', `refs/remotes/origin/${BRANCH}`, 'HEAD')
    return git(tree.path, 'rev-parse', 'HEAD')
  }
  const checks = (test, build = test) => ({
    state: test === 'FAILURE' ? 'FAILURE' : test === 'SUCCESS' ? 'SUCCESS' : 'PENDING',
    contexts: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: [
      { id: `build-${pull.headRefOid}`, name: 'build', status: build === 'PENDING' ? 'IN_PROGRESS' : 'COMPLETED', conclusion: build === 'PENDING' ? null : build },
      { id: `test-${pull.headRefOid}`, name: 'test', status: test === 'PENDING' ? 'IN_PROGRESS' : 'COMPLETED', conclusion: test === 'PENDING' ? null : test },
    ] },
  })
  const pull = {
    number: NUMBER, isDraft: false, state: 'OPEN', createdAt: '', body: copy.pullBody,
    headRefName: BRANCH, headRefOid: '', baseRefName: 'main', author: { login: 'you' }, headRepository: { nameWithOwner: REPO },
    stack: null, isInMergeQueue: false, mergeable: 'MERGEABLE', mergeStateStatus: 'BLOCKED', reviewDecision: 'REVIEW_REQUIRED', statusCheckRollup: null,
  }
  github.addIssue({ number: NUMBER, title: copy.pullTitle, user: 'you', pull: true })

  const started = Date.now()
  const conversation = await api('POST', `/api/projects/${nimbus.id}/conversations`, {
    agent: 'claude', config, title: copy.title, worktreeId: tree.id,
    firstMessage: { clientMessageId: randomUUID(), text: copy.prompt },
  })
  await instance.held('composer')
  await onComposer({ nimbus, conversation })
  await instance.release('composer')

  // What the agent says it committed and pushed, really committed and pushed.
  await instance.held('commit')
  await writeFile(join(tree.path, 'src/lib/forecast-cache.ts'), CACHE_FILE(LOCAL_TIME))
  await writeFile(join(tree.path, 'src/lib/forecast-cache.test.ts'), CACHE_TEST)
  const forecast = join(tree.path, 'src/lib/forecast.ts')
  const source = await readFile(forecast, 'utf8')
  assert.ok(source.includes(FALLBACK.old), 'the seed’s forecast.ts has the line the agent edits')
  await writeFile(forecast, `import { lastKnownForecast } from './forecast-cache'\n\n${source.replace(FALLBACK.old, FALLBACK.new).replace('  fetchedAt: number\n', '  fetchedAt: number\n  fromCache?: boolean\n')}`)
  git(tree.path, 'add', '-A')
  git(tree.path, 'commit', '-q', '-m', copy.commit)
  Object.assign(pull, { headRefOid: push(), createdAt: new Date().toISOString() })
  pull.statusCheckRollup = checks('PENDING')
  github.pulls.set(NUMBER, pull)
  await instance.script((script) => ({ ...script, vars: { sha1: pull.headRefOid.slice(0, 7) } }))
  await instance.release('commit')

  const watches = async () => (await api('GET', `/api/pull-request-watches?conversationId=${conversation.id}`))
  const watch = await until('the watch to start on its own', async () => (await watches()).find((row) => row.checks === 'pending'), 30)
  assert.equal(watch.automatic, true)
  const idle = () => until('the turn to end', async () => (await api('GET', `/api/conversations/${conversation.id}`)).status === 'idle', 30)
  await idle()
  // The 15-second pass checks a watch every two minutes: ask for the next one now.
  const db = instance.database()
  const checkNow = () => db.prepare('UPDATE pull_request_watches SET next_check_at = 0 WHERE id = ?').run(watch.id)
  const history = (action) => until(`“${action}” in the watch history`, async () => (await watches())[0].history.some((entry) => entry.action === action), 40)

  // Overnight: `test` fails, and the watch wakes the session that opened the PR.
  pull.statusCheckRollup = checks('FAILURE', 'SUCCESS')
  checkNow()
  await history('woke')
  await instance.held('fix')
  await writeFile(join(tree.path, 'src/lib/forecast-cache.ts'), CACHE_FILE(UTC_TIME))
  git(tree.path, 'commit', '-q', '-am', copy.fix)
  pull.headRefOid = push()
  pull.statusCheckRollup = checks('PENDING')
  await instance.script((script) => ({ ...script, vars: { ...script.vars, sha2: pull.headRefOid.slice(0, 7) } }))
  await instance.release('fix')
  await idle()
  checkNow()
  await until('the new head to be seen', async () => (await watches())[0].head === pull.headRefOid, 40)
  pull.statusCheckRollup = checks('SUCCESS')
  checkNow()
  await history('notified')
  assert.equal(github.merges.length, 0, 'the merge stays with the person')
  db.close()
  await context.close()

  await instance.stop()
  backdate(instance, conversation.id, watch.id, started)
  await instance.start()
  return { nimbus, conversation }
}

/**
 * Moves the story's times to the evening (the request, 18:42) and the night (the wake, 02:14;
 * the green check, 02:31) before the morning the captures show; each turn lasts a few minutes.
 * Run with the server stopped: its caches and the thread's projection start from these times.
 */
function backdate(instance, conversationId, watchId, started) {
  const db = instance.database()
  try {
    db.transaction(() => {
      const rows = db.prepare("SELECT seq, ts, type, instr(payload, '[Sillage · GitHub PR]') > 0 AS wake FROM events WHERE conversation_id = ? ORDER BY seq").all(conversationId)
      const ends = rows.filter((row) => row.type === 'turn.completed')
      assert.equal(ends.length, 2, 'two turns')
      // The night starts with the turn Sillage opened to deliver the wake, or with its message.
      const wake = rows.find((row) => row.wake)
      const opened = rows.find((row) => row.type === 'turn.started' && row.seq > ends[0].seq && row.seq <= wake.seq) ?? wake
      const first = rows.filter((row) => row.seq < opened.seq)
      const second = rows.filter((row) => row.seq >= opened.seq)
      // Each turn lasts `minutes`; tool durations stretch with it.
      const span = (list, from, minutes) => {
        const [start, end] = [list[0].ts, list.at(-1).ts]
        const scale = (minutes * 60_000) / Math.max(1, end - start)
        db.prepare(`UPDATE events SET payload = json_set(payload, '$.durationMs', CAST(json_extract(payload, '$.durationMs') * ? AS INTEGER))
          WHERE conversation_id = ? AND seq BETWEEN ? AND ? AND json_extract(payload, '$.durationMs') IS NOT NULL`).run(scale, conversationId, list[0].seq, list.at(-1).seq)
        return (ts) => Math.round(from + (ts - start) * scale)
      }
      const evening = span(first.filter((row) => row.seq <= ends[0].seq), at(-1, '18:42:06'), 4.5)
      const night = span(second, at(0, '02:14:03'), 3.8)
      const move = db.prepare('UPDATE events SET ts = ? WHERE conversation_id = ? AND seq = ?')
      for (const row of first) move.run(evening(row.ts), conversationId, row.seq)
      for (const row of second) move.run(night(row.ts), conversationId, row.seq)
      db.prepare('DELETE FROM thread_projection_rows WHERE conversation_id = ?').run(conversationId)
      db.prepare('DELETE FROM thread_projections WHERE conversation_id = ?').run(conversationId)
      const end = night(second.at(-1).ts)
      db.prepare('UPDATE conversations SET created_at = ?, updated_at = ?, status_changed_at = ? WHERE id = ?')
        .run(evening(started), end, end, conversationId)

      const watch = db.prepare('SELECT history FROM pull_request_watches WHERE id = ?').get(watchId)
      const items = JSON.parse(watch.history).map((item) => ({
        ...item,
        // The watch writes `woke` just before the turn it opens: same minute as the wake's bubble.
        at: item.action === 'started' ? evening(item.at) : item.action === 'woke' ? at(0, '02:14:03') : at(0, '02:31:44'),
      }))
      const checked = Date.now() - 70_000
      // No check before the captures: the history and the last check stay as written.
      db.prepare('UPDATE pull_request_watches SET history = ?, created_at = ?, checked_at = ?, next_check_at = ? WHERE id = ?')
        .run(JSON.stringify(items), items[0].at, checked, Date.now() + 7 * 86_400_000, watchId)
      db.prepare("UPDATE notification_records SET created_at = ?, updated_at = ? WHERE kind = 'pullRequest' AND created_at >= ?")
        .run(at(0, '02:31:44'), at(0, '02:31:44'), started)
    })()
  } finally {
    db.close()
  }
}

/** Waits for the page to settle: fonts loaded, the pointer out of the way, animations over. */
async function settle(page) {
  await page.evaluate(() => document.fonts.ready)
  const { width, height } = page.viewportSize()
  await page.mouse.move(width - 4, height - 4)
  await delay(900)
}

/** Scrolls the thread that holds `locator` to its end, then lets the page settle. */
async function toEnd(locator) {
  await locator.evaluate((node) => {
    let scroller = node.parentElement
    while (scroller && !(scroller.scrollHeight > scroller.clientHeight && /auto|scroll/.test(getComputedStyle(scroller).overflowY))) scroller = scroller.parentElement
    if (scroller) scroller.scrollTop = scroller.scrollHeight
  })
  await settle(locator.page())
}

/** A page's rectangle, in CSS pixels, grown by `margin` and kept inside the viewport. */
async function region(page, rect, margin = 0) {
  const { width, height } = page.viewportSize()
  const x = Math.max(0, Math.floor(rect.x - margin))
  const y = Math.max(0, Math.floor(rect.y - margin))
  return { x, y, width: Math.min(width, Math.ceil(rect.x + rect.width + margin)) - x, height: Math.min(height, Math.ceil(rect.y + rect.height + margin)) - y }
}

/**
 * The element around `locator` whose text also holds `last`: a group of cards, a list. Its children
 * bound the rectangle, so the group's own padding stays out.
 */
function around(locator, last) {
  return locator.evaluate((node, last) => {
    let box = node
    while (box && !box.textContent.includes(last)) box = box.parentElement
    const rects = [...box.children].map((child) => child.getBoundingClientRect()).filter((rect) => rect.width && rect.height)
    const [left, top] = [Math.min(...rects.map((rect) => rect.left)), Math.min(...rects.map((rect) => rect.top))]
    const [right, bottom] = [Math.max(...rects.map((rect) => rect.right)), Math.max(...rects.map((rect) => rect.bottom))]
    return { x: left, y: top, width: right - left, height: bottom - top }
  }, last)
}

/** The smallest rectangle holding both. */
function union(a, b) {
  const [x, y] = [Math.min(a.x, b.x), Math.min(a.y, b.y)]
  return { x, y, width: Math.max(a.x + a.width, b.x + b.width) - x, height: Math.max(a.y + a.height, b.y + b.height) - y }
}

/**
 * The scenes captured in the morning, in one theme: `{ name: { png, size } }` with sizes in CSS
 * pixels. `slide:<id>` names a What's new slide, `review:<name>` a whole window kept for review,
 * any other name a devblog capture.
 */
async function morning({ browser, theme, lang, instance, story: { nimbus, conversation } }) {
  const t = translator(lang)
  const copy = COPY[lang]
  const shots = {}
  const take = async (name, page, clip) => {
    shots[name] = { png: await page.screenshot({ clip, animations: 'disabled' }), size: { width: clip.width, height: clip.height } }
  }
  const visit = async (viewport, path) => {
    const session = await signedIn(browser, instance.origin, { theme, lang, viewport })
    await session.page.goto(`${instance.origin}${path}`)
    return session
  }
  const whole = async (name, page) => take(`review:${name}`, page, { x: 0, y: 0, ...page.viewportSize() })

  /**
   * The conversation, its PR showing the green check. The thread opens at its end: the window grows
   * or shrinks until `top` sits `gap` pixels under the sticky header and branch bar. The crop spans
   * the conversation's column, header included: 56rem at least, or its buttons wrap onto a row of
   * their own.
   */
  const thread = async (width, top, gap) => {
    let height = 900
    const session = await visit({ width, height }, `/p/${nimbus.id}/c/${conversation.id}`)
    const { page } = session
    const badge = page.getByRole('button', { name: new RegExp(`#${NUMBER}`) }).first()
    await until('the PR badge to show the green check', async () => (await badge.getAttribute('aria-label').catch(() => null))?.includes(t('worktrees.pr.checks.success')))
    const changes = page.getByText(t('checkpoint.summary.one', { count: 1 }), { exact: true })
    await changes.waitFor()
    await settle(page)
    // The bar under the header that holds the branch and the PR: the first bordered ancestor.
    const bar = await badge.evaluate((node) => {
      let element = node
      while (element && getComputedStyle(element).borderBottomWidth === '0px') element = element.parentElement
      return element.getBoundingClientRect().bottom
    })
    // A resize keeps the scroll position: back to the thread's end each time.
    for (let attempt = 0; attempt < 5; attempt++) {
      await toEnd(changes)
      const shift = bar + gap - (await top(page).boundingBox()).y
      if (Math.abs(shift) < 2) break
      height = Math.round(height + shift)
      await page.setViewportSize({ width, height })
    }
    const column = await page.locator('main').boundingBox()
    const end = await changes.boundingBox()
    const composer = await page.locator('form').filter({ has: page.getByRole('textbox', { name: t('composer.placeholder.write') }) }).boundingBox()
    if (review) await page.screenshot({ path: join(review, `thread-${width}-${theme}-${lang}.png`) })
    assert.ok(end.y + end.height + 16 <= composer.y, `the thread's end (${end.y + end.height}) shows above the composer (${composer.y}), ${theme} ${lang}`)
    return { ...session, badge, clip: await region(page, { x: column.x, y: 0, width: column.width, height: end.y + end.height + 16 }) }
  }

  {
    // The whole story, from the evening's PR to the night's push.
    const { context, page, clip } = await thread(1280, (page) => page.locator('p').filter({ hasText: copy.pullTitle }).last(), 16)
    await take('pr-wake', page, clip)
    await context.close()
  }
  {
    // The slide: the wake under the header, the fix and push below it.
    const { context, page, badge, clip } = await thread(1280, (page) => page.locator('.sg-bubble').filter({ hasText: t('pr.history.woke') }), 56)
    await take('slide:pull-requests', page, clip)
    // The watch's details, from the PR number above the conversation.
    await badge.click()
    const dialog = page.getByRole('dialog')
    await dialog.getByText(t('pr.history'), { exact: true }).waitFor()
    await settle(page)
    await take('pr-history', page, await region(page, await dialog.boundingBox(), 40))
    await context.close()
  }
  {
    // Automations › Watched PRs: the list beside its column.
    const { context, page } = await visit({ width: 1100, height: 480 }, '/automations?tab=pulls')
    const details = page.getByRole('button', { name: t('pr.detail') }).first()
    await details.waitFor()
    await settle(page)
    await whole('watches', page)
    const rail = await page.locator('[data-nav-rail]').boundingBox()
    const list = await details.evaluate((node) => {
      const rect = node.closest('ul').getBoundingClientRect()
      return { x: rect.x, y: rect.y, width: rect.width, height: rect.height }
    })
    await take('pr-watches', page, await region(page, { x: rail.x + rail.width, y: 0, width: 1100 - rail.x - rail.width, height: list.y + list.height + 28 }))
    await context.close()
  }
  {
    // Project settings › Pull requests, at their defaults; then the autonomy levels open.
    const { context, page } = await visit({ width: 1280, height: 1180 }, `/p/${nimbus.id}?section=pullRequests`)
    await page.getByRole('switch', { name: t('pr.automatic') }).waitFor()
    await page.getByText(REPO, { exact: true }).waitFor()
    await settle(page)
    await whole('settings', page)
    const title = page.getByText(t('pr.title'), { exact: true }).last()
    // 20 pixels around the cards: the section's tabs stay out.
    await take('pr-settings', page, await region(page, await around(title, t('pr.event.closed')), 20))
    await page.getByRole('combobox', { name: t('pr.autonomy'), exact: true }).click()
    const options = page.getByRole('listbox')
    await options.waitFor()
    await settle(page)
    const card = await title.evaluate((node, last) => {
      let box = node
      while (box && !box.textContent.includes(last)) box = box.parentElement
      const rect = box.getBoundingClientRect()
      return { x: rect.x, y: rect.y, width: rect.width, height: rect.height }
    }, t('pr.autonomy'))
    await take('pr-autonomy', page, await region(page, union(card, await options.boundingBox()), 20))
    await context.close()
  }
  return shots
}

/**
 * Lays out a scene at twice its size, cut to `size` from its top left corner, and encodes it as
 * WebP, at most `maxWidth` wide.
 */
async function compose(browser, theme, size, { png, size: own }, { maxWidth = MAX_WIDTH, quality = QUALITY } = {}) {
  const page = await browser.newPage({ viewport: size, deviceScaleFactor: 2, colorScheme: theme })
  await page.setContent(`<body style="margin:0;position:relative;width:${size.width}px;height:${size.height}px;overflow:hidden"><img src="data:image/png;base64,${png.toString('base64')}" style="display:block;width:${own.width}px;height:${own.height}px"></body>`)
  await page.waitForFunction(() => [...document.images].every((image) => image.complete))
  const raw = await page.screenshot()
  const webp = await page.evaluate(async ({ base64, maxWidth, quality }) => {
    const bitmap = await createImageBitmap(await (await fetch(`data:image/png;base64,${base64}`)).blob())
    const scale = Math.min(1, maxWidth / bitmap.width)
    const canvas = new OffscreenCanvas(Math.round(bitmap.width * scale), Math.round(bitmap.height * scale))
    const context = canvas.getContext('2d')
    context.imageSmoothingQuality = 'high'
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
    const blob = await canvas.convertToBlob({ type: 'image/webp', quality })
    return [...new Uint8Array(await blob.arrayBuffer())]
  }, { base64: raw.toString('base64'), maxWidth, quality })
  await page.close()
  return Buffer.from(webp)
}

assert.ok(existsSync(join(webRoot, 'index.html')), 'Build apps/web first')
const withDevblog = process.argv.includes('--devblog')
let browser
const github = await startFakeGitHub({ seed: false, repo: REPO })
try {
  browser = await chromium.launch()
  await mkdir(out, { recursive: true })
  for (const lang of LANGUAGES) {
    const instance = await startSillage(lang, github)
    const composer = {}
    const story = await playStory({
      browser, lang, instance, github,
      // The first turn is running its tests: a draft typed, the composer offers Now and After this turn.
      onComposer: async ({ nimbus, conversation }) => {
        const t = translator(lang)
        for (const theme of THEMES) {
          const { context, page } = await signedIn(browser, instance.origin, { theme, lang, viewport: { width: 900, height: 720 } })
          await page.goto(`${instance.origin}/p/${nimbus.id}/c/${conversation.id}`)
          const field = page.getByRole('textbox', { name: t('composer.placeholder.write') }).first()
          await field.waitFor()
          await page.getByRole('button', { name: t('composer.steer.aria'), exact: true }).waitFor()
          await field.fill(COPY[lang].draft)
          // The draft brings Now and After this turn: in French the composer grows a row, and the
          // thread, shorter, stays where it was. Back to its end.
          const file = page.getByText('src/lib/forecast-cache.ts', { exact: true }).first()
          await toEnd(file)
          // From the agent's first file to the status line: the running tests, then the composer.
          const form = await page.locator('form').filter({ has: field }).boundingBox()
          const first = await file.boundingBox()
          const clip = await region(page, { x: form.x, y: first.y, width: form.width, height: 720 - first.y }, 20)
          composer[theme] = { png: await page.screenshot({ clip, animations: 'disabled' }), size: { width: clip.width, height: clip.height } }
          composer[`review:${theme}`] = { png: await page.screenshot({ animations: 'disabled' }), size: page.viewportSize() }
          await field.fill('')
          await delay(600)
          await context.close()
        }
      },
    })
    const shots = {}
    for (const theme of THEMES) {
      shots[theme] = { ...await morning({ browser, theme, lang, instance, story }), 'composer-turn': composer[theme], 'review:composer': composer[`review:${theme}`] }
    }
    for (const theme of THEMES) {
      for (const [name, shot] of Object.entries(shots[theme])) {
        if (review) {
          await mkdir(review, { recursive: true })
          await writeFile(join(review, `${name.replace(':', '-')}-${theme}-${lang}.png`), shot.png)
        }
        // One <picture> holds both themes, with one size: each is cut to the smaller of the two. The
        // dark theme's text is a little wider: a line more there would be cut off.
        const sizes = THEMES.map((other) => shots[other][name].size)
        const size = { width: Math.min(...sizes.map((one) => one.width)), height: Math.min(...sizes.map((one) => one.height)) }
        for (const one of sizes) assert.ok(one.width - size.width <= 4 && one.height - size.height <= 4, `${name} (${lang}) has one size per theme: ${JSON.stringify(sizes)}`)
        if (name.startsWith('slide:')) {
          const file = join(out, `${name.slice(6)}-${theme}-${lang}.webp`)
          await writeFile(file, await compose(browser, theme, size, shot))
          console.log(file)
        } else if (withDevblog && !name.startsWith('review:')) {
          const folder = lang === 'en' ? devblog : join(devblog, lang)
          await mkdir(folder, { recursive: true })
          const file = join(folder, `${name}-${theme}.webp`)
          await writeFile(file, await compose(browser, theme, size, shot, { maxWidth: Infinity, quality: 0.9 }))
          console.log(file)
        }
      }
    }
    await instance.stop()
  }
} finally {
  await browser?.close()
  await github.close()
  for (const child of children) if (child.exitCode === null) child.kill('SIGTERM')
  await rm(data, { recursive: true, force: true })
}
