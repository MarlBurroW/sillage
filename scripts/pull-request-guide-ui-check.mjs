import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { chmod, copyFile, mkdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { disabledAgents, startStack, translator } from './checks/harness.mjs'
import { readerTool } from './checks/review-reader.mjs'
import { startFakeGitHub } from './fake-github.mjs'
import { reviewableApi, samplePulls } from './fake-github-pulls.mjs'

/**
 * The guided review of a pull request, without a model: a scripted Grok holds the reader's turn
 * open and the check publishes the guide through the real MCP server. The pull request comes from a
 * fork, in a local repository standing for github.com; its remarks leave with the files' ones.
 * Server in French and Desktop in English. `PULLS_SHOTS=<folder>` keeps the captures.
 */
const shots = process.env.PULLS_SHOTS
const wide = { width: 1440, height: 900 }
const phone = { width: 390, height: 844 }
if (shots) await mkdir(shots, { recursive: true })
const identity = { GIT_AUTHOR_NAME: 'Test', GIT_AUTHOR_EMAIL: 'test@example.org', GIT_COMMITTER_NAME: 'Test', GIT_COMMITTER_EMAIL: 'test@example.org' }
const LOGIN = ['export async function login(email: string, password: string) {', '  const user = await verify(email, password)', '  return user', '}', ''].join('\n')
const THROTTLE = [
  'const failures = new Map<string, { count: number; until?: number }>()', '',
  'export function registerFailure(key: string) {', '  const entry = failures.get(key) ?? { count: 0 }', '  entry.count += 1',
  '  if (entry.count >= 5) entry.until = Date.now() + 15 * 60_000', '  failures.set(key, entry)', '}', '',
].join('\n')

async function run(profile) {
  const desktop = profile === 'desktop'
  const lang = desktop ? 'en' : 'fr'
  const t = translator(lang)
  const list = samplePulls()
  const entry = list[0]
  const api = reviewableApi(list)
  const github = await startFakeGitHub({ seed: false, reviewable: api })
  const files = join(process.env.TMPDIR ?? '/tmp', `sillage-pull-guide-${process.pid}-${profile}`)
  const agent = join(files, 'grok.mjs')
  const home = join(files, 'home')
  await mkdir(join(home, '.grok/sessions'), { recursive: true })
  await writeFile(join(home, '.grok/config.toml'), '[cli]\n')
  await copyFile(join(import.meta.dirname, '../apps/server/test/fixtures/grok-agent.mjs'), agent)
  await chmod(agent, 0o700)
  const stack = await startStack({
    profile, locale: lang, viewport: wide,
    config: disabledAgents('claude', 'codex', 'opencode', 'antigravity', 'copilot') + `[agents.grok]\nbinary = ${JSON.stringify(agent)}\n`,
    env: {
      SILLAGE_GITHUB_API_URL: github.url, HOME: home, GROK_HOME: join(home, '.grok'), GIT_CONFIG_NOSYSTEM: '1',
      FIXTURE_NAMED_PROMPT: JSON.stringify({ match: 'acme/workshop#482', steps: [{ wait: 6000 }, { update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'OK.' } } }] }),
    },
  })
  const { context, page } = stack
  page.setDefaultTimeout(12_000)
  const call = async (method, path, data) => {
    const response = await context.request.fetch(path, { method, data })
    assert.ok(response.ok(), `${method} ${path} ${response.status()} ${(await response.text()).slice(0, 300)}`)
    return response.status() === 204 ? null : response.json()
  }
  const capture = async (name) => {
    await page.evaluate(() => document.fonts.ready)
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `Layout overflow in ${name}`)
    if (shots) await page.screenshot({ path: join(shots, `${profile}-guide-${name}.png`), animations: 'disabled' })
  }
  const main = page.getByRole('main')
  const button = (key, scope = main, params) => scope.getByRole('button', { name: t(key, params), exact: true })
  const tab = (key) => page.getByRole('tab', { name: new RegExp(`^${t(key)}( [\\d/]+)?$`) })
  try {
    const settings = await call('GET', '/api/me/settings')
    await call('PATCH', '/api/me/settings', {
      interfaceLanguage: lang, onboarding: { ...settings.onboarding, completedAt: Date.now(), pending: false },
      appearance: { ...(settings.appearance ?? { syntax: null, values: {} }), theme: desktop ? 'light' : 'dark' },
    })
    await call('PUT', '/api/git-credentials', { host: 'github.com', token: 'fake-token' })

    // The clone, its origin, and a pull request no branch of the origin holds.
    const workspacePath = join(stack.data, 'workshop')
    const origin = join(stack.data, 'origin/acme/workshop.git')
    const git = (cwd, ...args) => execFileSync('git', args, { cwd, env: { ...process.env, ...identity }, encoding: 'utf8' })
    await mkdir(join(workspacePath, 'src'), { recursive: true })
    await mkdir(origin, { recursive: true })
    git(origin, 'init', '-q', '--bare', '-b', 'main')
    git(workspacePath, 'init', '-q', '-b', 'main')
    await writeFile(join(workspacePath, 'src/login.ts'), LOGIN)
    git(workspacePath, 'add', '-A')
    git(workspacePath, 'commit', '-qm', 'Initial')
    git(workspacePath, 'push', '-q', origin, 'main')
    const fork = join(stack.data, 'fork')
    git(stack.data, 'clone', '-q', origin, fork)
    await writeFile(join(fork, 'src/throttle.ts'), THROTTLE)
    await writeFile(join(fork, 'src/login.ts'), LOGIN.replace('  const user', '  if (blockedFor(email) > 0) throw tooMany()\n  const user'))
    await writeFile(join(fork, 'src/index.ts'), "export * from './throttle'\n")
    git(fork, 'add', '-A')
    git(fork, 'commit', '-qm', 'Limit sign-in attempts')
    git(fork, 'push', '-q', 'origin', 'HEAD:refs/pull/482/head')
    entry.head = git(fork, 'rev-parse', 'HEAD').trim()
    Object.assign(entry.threads[0], { path: 'src/login.ts', line: 2 })
    entry.files = ['src/index.ts', 'src/login.ts', 'src/throttle.ts'].map((filename) => {
      const patch = git(fork, 'diff', 'HEAD~', 'HEAD', '--', filename).replace(/^[\s\S]*?(?=^@@)/m, '').trimEnd()
      const count = (sign) => patch.split('\n').filter((line) => line.startsWith(sign)).length
      return { filename, status: filename === 'src/login.ts' ? 'modified' : 'added', additions: count('+'), deletions: count('-'), patch }
    })
    // SSH, so that the rewrite below reaches the fetch and not what the project calls its origin.
    git(workspacePath, 'remote', 'add', 'origin', 'git@github.com:acme/workshop.git')
    git(workspacePath, 'config', `url.${join(stack.data, 'origin')}/.insteadOf`, 'https://github.com/')
    const project = await call('POST', '/api/projects', { name: 'Workshop', workspacePath, visibility: 'private' })

    // A repository Sillage has no clone of can be reviewed by hand, not by a reader.
    await page.goto('/pulls/acme/infra/91')
    await tab('review.title').click()
    await main.getByText(t('pulls.guide.noProject', { repo: 'acme/infra' })).waitFor()
    await capture('no-project')

    await page.goto('/pulls/acme/workshop/482')
    await tab('review.title').click()
    await main.getByText(t('pulls.guide.none')).waitFor()
    await capture('none')
    await button('review.launch.action').click()
    const dialog = page.getByRole('dialog', { name: t('review.title') })
    await button('review.launch.action', dialog).click()
    await main.getByRole('status').getByText(t('review.writing')).waitFor()
    await dialog.waitFor({ state: 'hidden' })
    await capture('writing')
    const guides = () => call('GET', '/api/pull-requests/acme/workshop/482/review-guides')
    const [writing] = await guides()
    assert.equal(writing.head, entry.head)
    assert.deepEqual(writing.files.map((file) => file.path).sort(), ['src/index.ts', 'src/login.ts', 'src/throttle.ts'])
    assert.equal(git(workspacePath, 'status', '--porcelain') + git(workspacePath, 'branch', '--list', '-a').trim(), '* main', 'the clone is as it was')

    const tool = readerTool({ env: stack.env, data: join(stack.data, 'data'), projectId: project.id })
    assert.match(await tool(writing.writerId, 'read_review_change', { path: 'src/login.ts' }), /2 \+ {3}if \(blockedFor/)
    assert.match(await tool(writing.writerId, 'read_review_change', { path: 'src/throttle.ts', whole: true }), /3 {3}export function registerFailure/)
    const words = desktop
      ? { core: 'Five failures lock the account for 15 minutes', why: 'Each failure is counted per key; the fifth sets an end date.', eye: 'The counter lives in memory: a restart resets it.', route: 'Sign-in checks the lock first', routeWhy: 'The password is no longer verified while the account is locked.', remark: 'Make the limit configurable.' }
      : { core: 'Cinq échecs bloquent le compte 15 minutes', why: 'Chaque échec est compté par clé ; le cinquième pose une date de fin.', eye: 'Le compteur vit en mémoire : un redémarrage le remet à zéro.', route: 'La connexion consulte le blocage en premier', routeWhy: 'Le mot de passe n’est plus vérifié tant que le compte est bloqué.', remark: 'Rends la limite réglable.' }
    await tool(writing.writerId, 'publish_review_guide', { steps: [
      { title: words.core, summary: words.why, attention: words.eye, excerpts: [{ path: 'src/throttle.ts', start: 3, end: 8 }] },
      { title: words.route, summary: words.routeWhy, excerpts: [{ path: 'src/login.ts', start: 1, end: 3 }] },
    ] })

    // Published: the page follows by itself, with what was already said on the quoted lines.
    const step = (name) => main.getByRole('button', { name })
    await step(words.core).waitFor()
    await main.getByText(words.eye).waitFor()
    await button('review.remark.on', main, { line: 6 }).click()
    await main.getByRole('textbox', { name: t('review.remark.label') }).fill(words.remark)
    await button('review.remark.add').click()
    await main.getByText(t('pulls.pending.one', { count: 1 })).waitFor()
    await capture('ready')
    await button('review.read.mark').click()
    await main.getByText(/request\.ip.*the visitor/).waitFor()
    await page.getByRole('tab', { name: `${t('review.title')} 1/3`, exact: true }).waitFor()
    await capture('step')

    // One set of remarks for the guide and the files, one review.
    await tab('pulls.files').click()
    await main.locator('[data-pull-file="src/throttle.ts"]').getByText(words.remark).waitFor()
    await page.setViewportSize(phone)
    await page.reload()
    await tab('review.title').click()
    await step(words.route).waitFor()
    await capture('phone')
    await button('pulls.finish').click()
    const finish = page.getByRole('dialog')
    await finish.getByText(words.remark).waitFor()
    await finish.getByRole('radio', { name: new RegExp(`^${t('pulls.choice.approve')}`) }).click()
    await button('pulls.send.approve', finish).click()
    await main.getByText(t('pulls.sent')).waitFor()
    const { body: review } = api.writes.at(-1)
    assert.deepEqual(review.comments.map(({ path, line, side, body }) => [path, line, side, body]), [['src/throttle.ts', 6, 'RIGHT', words.remark]])
    assert.equal(review.commit_id, entry.head)
    await page.setViewportSize(wide)

    // New commits: the guide says it is behind, and stays readable.
    entry.head = 'e'.repeat(40)
    await call('POST', '/api/pull-requests/refresh')
    await page.reload()
    await tab('review.title').click()
    await main.getByText(t('review.stale')).waitFor()
    await step(words.core).waitFor()
    await capture('stale')

    // Merged, there is nothing left to compare: only a guide already written stays.
    list.find(({ number }) => number === 91).state = 'MERGED'
    await page.goto('/pulls/acme/infra/91')
    await main.getByText(t('worktrees.pr.merged'), { exact: true }).waitFor()
    assert.equal(await tab('review.title').count(), 0)
    assert.deepEqual(stack.errors, [])
    console.log(`OK ${profile}: no project, launch, live guide, shared remarks, one review, new commits, phone.`)
  } catch (error) {
    if (shots) await page.screenshot({ path: join(shots, `${profile}-guide-failure.png`) })
    console.error(profile, page.url(), (await page.locator('body').innerText()).slice(-1500))
    throw error
  } finally {
    await stack.stop()
    await github.close()
    await rm(files, { recursive: true, force: true })
  }
}

const results = await Promise.allSettled(['server', 'desktop'].map(run))
for (const result of results) if (result.status === 'rejected') console.error(result.reason)
if (results.some((result) => result.status === 'rejected')) process.exit(1)
