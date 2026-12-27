import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { chmod, copyFile, mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { DEMO_LOGIN, disabledAgents, freePort, startStack, translator, waitReady } from './checks/harness.mjs'
import { startFakeGitHub } from './fake-github.mjs'

// A real session and poller, a scripted Grok ACP process and a fake GitHub. All pushes go
// to a disposable local bare repo. Even a background Git refresh cannot leave this machine.
const root = join(import.meta.dirname, '..')
const web = join(root, 'apps/web')
const stack = await startStack({ server: false, web: 'none' })
const shots = process.env.PR_WATCH_SHOTS
const repo = 'acme/nimbus'
const url = `https://github.com/${repo}/pull/42`
const github = await startFakeGitHub({ seed: false, repo })
const wide = { width: 1440, height: 1110 }
const phone = { width: 360, height: 800 }
const active = []
const errors = []

async function until(label, check) {
  for (let i = 0; i < 120; i++) {
    const value = await check()
    if (value) return value
    await delay(100)
  }
  throw new Error(`Timed out waiting for ${label}`)
}

function openPull(match) {
  const name = 'run_terminal_command'
  const meta = { 'x.ai/tool': { version: 1, name, kind: 'execute', namespace: 'grok_build' } }
  return JSON.stringify({ match, steps: [
    { update: { sessionUpdate: 'tool_call', title: name, toolCallId: 'pr', rawInput: { command: 'gh pr create --fill' }, _meta: meta } },
    { update: { sessionUpdate: 'tool_call_update', toolCallId: 'pr', status: 'completed',
      rawOutput: { type: 'Bash', output: [...Buffer.from(url + '\n')], output_for_prompt: url } } },
    { update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'PR #42' } } },
  ] })
}

async function instance(profile, webRoot) {
  const desktop = profile === 'desktop'
  const prompt = desktop ? 'Open the pull request for offline forecasts.' : 'Ouvre la PR pour les prévisions hors ligne.'
  const dir = join(stack.data, profile)
  const agent = join(dir, 'grok.mjs')
  const home = join(dir, 'home')
  const grok = join(home, '.grok')
  const workspacePath = join(dir, 'nimbus')
  await mkdir(join(grok, 'sessions'), { recursive: true })
  await mkdir(workspacePath)
  await copyFile(join(root, 'apps/server/test/fixtures/grok-agent.mjs'), agent)
  await chmod(agent, 0o700)
  await writeFile(join(grok, 'config.toml'), '[cli]\n')
  const config = join(dir, 'config.toml')
  await writeFile(config, disabledAgents('claude', 'codex', 'opencode', 'antigravity', 'copilot')
    + `[agents.grok]\nbinary = ${JSON.stringify(agent)}\n`)
  const port = await freePort()
  const env = {
    ...stack.env, HOME: home, GROK_HOME: grok, SILLAGE_PROFILE: profile, SILLAGE_PORT: String(port),
    SILLAGE_WEB_ROOT: webRoot, SILLAGE_CONFIG: config, SILLAGE_DATA_DIR: join(dir, 'data'),
    FIXTURE_NAMED_PROMPT: openPull(prompt), SILLAGE_GITHUB_API_URL: github.url, GIT_ALLOW_PROTOCOL: 'file', GIT_CONFIG_NOSYSTEM: '1',
    GIT_AUTHOR_NAME: 'Test', GIT_AUTHOR_EMAIL: 'test@example.org', GIT_COMMITTER_NAME: 'Test', GIT_COMMITTER_EMAIL: 'test@example.org',
  }
  delete env.SILLAGE_HANDSHAKE_FD
  if (desktop) env.SILLAGE_HANDSHAKE_FD = '3'
  const server = stack.run(profile, ['--import', 'tsx', 'src/main.ts'], { env, stdio: desktop ? ['pipe', 'pipe', 'pipe', 'pipe'] : 'pipe' })
  const handshake = desktop ? await new Promise((resolve, reject) => {
    let line = ''
    server.stdio[3].on('data', (chunk) => { line += chunk; if (line.includes('\n')) resolve(JSON.parse(line.split('\n')[0])) })
    server.once('exit', () => reject(new Error(server.diagnostics)))
  }) : null
  const baseURL = `http://127.0.0.1:${handshake?.port ?? port}`
  await waitReady(`${baseURL}/api/health`, server)
  if (!desktop) {
    const seed = stack.run('seed', ['--import', 'tsx', 'src/cli/demo-seed.ts'], { env })
    assert.equal((await once(seed, 'exit'))[0], 0, seed.diagnostics)
  }
  const lang = desktop ? 'en' : 'fr'
  const t = translator(lang)
  const context = await stack.browser.newContext({ baseURL, viewport: wide, locale: desktop ? 'en-US' : 'fr-FR', serviceWorkers: 'block' })
  await context.addInitScript((lang) => localStorage.setItem('sillage.locale', lang), lang)
  if (desktop) await context.addCookies([{ name: 'sillage_session', value: handshake.session, url: baseURL }])
  else await stack.signIn(context, DEMO_LOGIN)
  const page = await context.newPage()
  active.push({ page, profile })
  page.on('pageerror', (e) => errors.push(e.message))
  page.setDefaultTimeout(12_000)
  const api = async (method, path, data) => {
    const response = await context.request.fetch(path, { method, data })
    assert.ok(response.ok(), `${method} ${path} ${response.status()} ${(await response.text()).slice(0, 400)}`)
    return response.status() === 204 ? null : response.json()
  }
  assert.equal((await api('GET', '/api/system/instance')).profile, profile)
  const settings = await api('GET', '/api/me/settings')
  await api('PATCH', '/api/me/settings', {
    interfaceLanguage: lang, onboarding: { ...settings.onboarding, completedAt: Date.now(), pending: false },
    appearance: { ...(settings.appearance ?? { syntax: null, values: {} }), theme: desktop ? 'light' : 'dark' },
  })
  const git = (...args) => execFileSync('git', args, { cwd: workspacePath, env, encoding: 'utf8' }).trim()
  const remote = join(dir, 'origin.git')
  git('init', '-q', '--bare', remote)
  git('init', '-q', '-b', 'fix/forecast')
  git('config', 'protocol.https.allow', 'never')
  git('remote', 'add', 'origin', `https://github.com/${repo}.git`)
  git('commit', '--allow-empty', '-q', '-m', 'Handle offline forecasts')
  git('push', '-q', remote, 'HEAD:refs/heads/fix/forecast')
  const project = await api('POST', '/api/projects', { name: 'Nimbus Mobile', workspacePath, visibility: 'private' })
  const policyPath = `/api/projects/${project.id}/pull-requests`
  const projectPage = `/p/${project.id}?section=pullRequests`
  const queries = '/api/pull-request-watches'
  const button = (key, scope = page) => scope.getByRole('button', { name: t(key), exact: true })
  const combo = (key) => page.getByRole('combobox', { name: t(key), exact: true })
  const choose = async (key, value) => {
    await combo(key).click()
    await page.getByRole('option', { name: t(value), exact: true }).click()
  }
  const capture = async (name) => {
    await page.evaluate(() => document.fonts.ready)
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `Layout overflow in ${name}`)
    if (shots) await page.screenshot({ path: join(shots, `${profile}-${name}.png`), animations: 'disabled' })
  }
  const automatic = page.getByRole('switch', { name: t('pr.automatic') })
  await page.goto(projectPage)
  await page.getByText(t('pr.needsAccess'), { exact: false }).first().waitFor()
  await api('PUT', '/api/git-credentials', { host: 'github.com', token: 'fake-token' })
  await page.reload()
  await automatic.waitFor()
  assert.equal(await automatic.getAttribute('aria-checked'), 'true')
  assert.equal(await combo('pr.autonomy').innerText(), t('pr.autonomy.push'))
  for (const event of ['failed', 'conflict', 'changesRequested', 'comment', 'inline', 'approved', 'passed', 'dequeued', 'merged', 'closed']) {
    assert.equal(await combo(`pr.event.${event}`).innerText(), t(['failed', 'conflict', 'changesRequested'].includes(event) ? 'pr.reaction.wake' : 'pr.reaction.notify'))
  }
  await capture('settings')
  await automatic.click()
  await until('automatic off', async () => !(await api('GET', policyPath)).settings.automatic)
  await automatic.click()
  await until('automatic on', async () => (await api('GET', policyPath)).settings.automatic)
  await choose('pr.event.inline', 'pr.reaction.ignore')
  await until('custom reaction', async () => (await api('GET', policyPath)).settings.reactions.inline === 'ignore')
  await page.setViewportSize(phone)
  await page.reload()
  await automatic.waitFor()
  await capture('settings-phone')
  assert.equal(await combo('pr.event.inline').innerText(), t('pr.reaction.ignore'))
  await choose('pr.autonomy', 'pr.autonomy.merge')
  await button('dialog.cancel').click()
  assert.equal((await api('GET', policyPath)).settings.autonomy, 'push')

  const pull = {
    number: 42, isDraft: false, state: 'OPEN', createdAt: new Date().toISOString(), body: '',
    headRefName: 'fix/forecast', headRefOid: git('rev-parse', 'HEAD'), baseRefName: 'main',
    author: { login: 'you' }, headRepository: { nameWithOwner: repo }, stack: null,
    isInMergeQueue: false, mergeable: 'MERGEABLE', mergeStateStatus: 'CLEAN', reviewDecision: null,
    statusCheckRollup: { state: 'SUCCESS', contexts: {
      nodes: [{ id: 'check-1', name: 'Test', status: 'COMPLETED', conclusion: 'SUCCESS' }],
      pageInfo: { hasNextPage: false, endCursor: null },
    } },
  }
  github.addIssue({ number: 42, title: 'Handle offline forecasts', user: 'you', pull: true })
  github.pulls.set(42, pull)
  github.merges.length = 0
  const conversation = await api('POST', `/api/projects/${project.id}/conversations`, {
    agent: 'grok', config: settings.agentDefaults.grok, title: desktop ? 'Handle offline forecasts' : 'Prévisions hors ligne',
    firstMessage: { clientMessageId: randomUUID(), text: prompt },
  })
  const sessionPage = `/p/${project.id}/c/${conversation.id}`
  const watch = async () => (await api('GET', queries)).find((item) => item.conversationId === conversation.id)
  await until('automatic discovery', async () => (await watch())?.checks === 'success')
  assert.equal((await watch()).automatic, true)
  assert.equal(github.merges.length, 0)
  await until('notification kept', async () => JSON.stringify(await api('GET', '/api/notifications')).includes('pullRequest'))

  await page.goto(sessionPage)
  // On a phone the watch is a row of the « Session » sheet.
  await page.locator('[data-session-line] [data-toolbar-more]').click()
  const badge = page.locator('[data-session-sheet]').getByRole('button', { name: /#42/ })
  await badge.click()
  const dialog = page.getByRole('dialog')
  await dialog.getByText(t('pr.history.auto')).waitFor()
  await capture('history-phone')
  await button('pr.pause', dialog).click()
  await button('pr.resume', dialog).waitFor()
  pull.statusCheckRollup.state = 'FAILURE'
  pull.statusCheckRollup.contexts.nodes[0].conclusion = 'FAILURE'
  await button('pr.resume', dialog).click()
  await until('automatic wake', async () => (await watch()).history.some((entry) => entry.action === 'woke'))
  await page.keyboard.press('Escape')
  // Only the second CLI turn can include this header. The reply never comes from a paid model.
  await until('CLI received the mandate', async () => (await readFile(join(dir, 'rpc.jsonl'), 'utf8')).includes('push only to the PR head branch'))
  await page.getByText(t('pr.prompt')).waitFor()
  await until('live CI state', async () => (await badge.getAttribute('aria-label'))?.includes(t('worktrees.pr.checks.failure')))
  await capture('wake-phone')
  await page.keyboard.press('Escape')
  await page.locator('[data-session-sheet]').waitFor({ state: 'hidden' })
  await page.setViewportSize(wide)
  await capture('wake')
  assert.equal(github.merges.length, 0)

  // Simulate the agent's push with a new commit on the fixture branch. GitHub now reports green.
  await writeFile(join(workspacePath, 'forecast.txt'), 'cache hit\n')
  git('add', 'forecast.txt')
  git('commit', '-q', '-m', 'Fix the offline test')
  git('push', '-q', remote, 'HEAD:refs/heads/fix/forecast')
  pull.headRefOid = git('rev-parse', 'HEAD')
  assert.equal(git('--git-dir', remote, 'rev-parse', 'refs/heads/fix/forecast'), pull.headRefOid)
  pull.statusCheckRollup.state = 'SUCCESS'
  Object.assign(pull.statusCheckRollup.contexts.nodes[0], { id: 'check-2', conclusion: 'SUCCESS' })
  await page.goto(projectPage)
  await choose('pr.autonomy', 'pr.autonomy.merge')
  await button('pr.merge.confirm').click()
  await until('merge enabled', async () => (await api('GET', policyPath)).settings.autonomy === 'merge')
  await page.getByRole('link', { name: t('pr.watches'), exact: true }).click()
  await page.getByRole('tab', { name: t('pr.watches'), selected: true }).waitFor()
  await button('pr.detail').click()
  await button('pr.pause', dialog).click()
  await button('pr.resume', dialog).click()
  await until('merge queue', async () => (await watch()).merge === 'queued')
  assert.deepEqual(github.merges, [{ sha: pull.headRefOid, merge_action: 'default', bypass_rules: false }])
  await dialog.getByText(t('pr.merge.queued'), { exact: true }).waitFor()
  await page.keyboard.press('Escape')
  await page.getByRole('tabpanel', { name: t('pr.watches') }).getByText(t('pr.merge.queued'), { exact: true }).waitFor()
  const column = page.locator('[data-sidebar-watches]')
  await column.getByRole('link', { name: /#42/ }).waitFor()
  assert.equal(await column.getByRole('link', { name: /#42/ }).getAttribute('href'), sessionPage)
  const dismiss = button('toast.later')
  if (await dismiss.isVisible()) await dismiss.click()
  const search = button('pr.search')
  await search.click()
  const field = page.getByRole('searchbox', { name: t('pr.search') })
  await field.fill('forecast')
  await column.getByRole('link', { name: /#42/ }).waitFor()
  await field.fill('no-match')
  await column.getByText(t('schedule.column.noResults')).waitFor()
  await search.click()
  await column.getByRole('link', { name: /#42/ }).waitFor()
  await capture('watches')
  await page.setViewportSize(phone)
  await capture('watches-phone')
  // The row is the button there: what it leads to (the PR, its session, its project) is in the window.
  await page.getByRole('tabpanel', { name: t('pr.watches') }).getByRole('button', { name: /#42/ }).click()
  await dialog.getByRole('link', { name: /#42/ }).waitFor()
  assert.equal(await dialog.locator(`a[href="${sessionPage}"]`).count(), 1)
  await capture('details-phone')
  await button('pr.stop', dialog).click()
  await button('pr.stop', page.getByRole('dialog', { name: t('pr.stop.title') })).click()
  await until('stopped', async () => (await watch()).state === 'stopped')
  await page.keyboard.press('Escape')

  await api('PATCH', policyPath, { automatic: false, autonomy: 'analyze' })
  await page.setViewportSize(wide)
  await page.goto(sessionPage)
  await button('conversation.panel.open').click()
  const panel = page.locator('[data-panel="workspace"]')
  await button('panel.tab.git', panel).click()
  await button('pr.watch', panel).click()
  await dialog.getByLabel(t('pr.watchUrl')).fill('https://github.com/other/example/pull/42')
  await button('pr.start', dialog).click()
  await dialog.getByText(t('error.pr_watch_repo')).waitFor()
  await dialog.getByLabel(t('pr.watchUrl')).fill(url)
  await button('pr.start', dialog).click()
  await button('pr.pause', dialog).waitFor()
  assert.equal((await watch()).automatic, false)
  assert.equal(github.merges.length, 1)
  await capture('manual')
  await api('PATCH', '/api/me/settings', { features: { pullRequestWatch: false } })
  assert.equal((await watch()).state, 'paused')
  assert.equal((await watch()).issue, 'disabled')
  await page.goto(projectPage)
  await page.getByRole('navigation', { name: t('project.navigation') }).waitFor()
  assert.equal(await page.getByRole('link', { name: t('project.section.pullRequests'), exact: true }).count(), 0)
  await api('PATCH', '/api/me/settings', { features: { pullRequestWatch: true } })
  assert.equal((await watch()).state, 'paused')

  // A dirty checkout blocks the wake. An independent comment from the same
  // check should still be announced, alongside the reason for the pause.
  await writeFile(join(workspacePath, 'forecast.txt'), 'unsaved local work\n')
  pull.statusCheckRollup.state = 'FAILURE'
  Object.assign(pull.statusCheckRollup.contexts.nodes[0], { id: 'check-3', conclusion: 'FAILURE' })
  github.addComment(42, 'Please keep this example in the guide.', 'lee')
  await api('PATCH', `${queries}/${(await watch()).id}`, { action: 'resume' })
  const alert = async () => (await api('GET', '/api/notifications')).notifications.find((n) =>
    n.data?.kind === 'pullRequest' && n.data.issue === 'workspace')
  const notification = await until('pause with a new comment', alert)
  assert.deepEqual(notification.data.events, ['comment'])
  assert.equal(notification.repeatCount, 1)
  assert.ok((await api('GET', '/api/notifications')).notifications.some((n) =>
    n.data?.kind === 'pullRequest' && n.data.events.includes('passed')), 'CI news is still in the inbox')
  assert.equal((await watch()).state, 'paused')
  await page.goto(`/notifications/${notification.id}`)
  const details = page.locator('[data-notification-detail="pullRequest"]')
  await details.waitFor()
  assert.ok((await details.innerText()).includes(t('pr.event.comment')))
  assert.ok((await details.innerText()).includes(t('pr.issue.workspace')))
  await capture('notification')
  await context.close()
  server.kill('SIGTERM')
  await once(server, 'exit')
  console.log(`OK ${profile}: owner rules, automatic and manual tracking, real runner wake, local push, queue, pause and stop on phone and desktop.`)
}

try {
  if (shots) await mkdir(shots, { recursive: true })
  const webRoot = process.env.PR_WATCH_WEB_ROOT ?? join(stack.data, 'web')
  if (!process.env.PR_WATCH_WEB_ROOT) {
    const build = stack.run('private web build', [join(web, 'node_modules/vite/bin/vite.js'), 'build', '--outDir', webRoot],
      { cwd: web, env: { ...stack.env, NODE_ENV: 'production' } })
    assert.equal((await once(build, 'exit'))[0], 0, build.diagnostics)
  }
  for (const profile of ['server', 'desktop']) await instance(profile, webRoot)
  assert.deepEqual(errors, [])
} catch (error) {
  for (const { page, profile } of active) {
    if (page.isClosed()) continue
    if (shots) await page.screenshot({ path: join(shots, `${profile}-failure.png`) })
    console.error((await page.locator('body').innerText()).slice(-1800))
  }
  for (const child of stack.processes) if (child.diagnostics && child.exitCode === null) console.error(child.diagnostics.slice(-2200))
  throw error
} finally {
  await stack.stop()
  await github.close()
}
