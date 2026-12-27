import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { startStack, translator } from './checks/harness.mjs'
import { startFakeGitHub } from './fake-github.mjs'
import { reviewableApi, samplePulls } from './fake-github-pulls.mjs'

/**
 * Pull requests read and answered in Sillage, against a fake GitHub: the rail's count, the three
 * lists, a project's own, a review with remarks on lines, an approval refused after new commits,
 * replies and a merge. Server in French and Desktop in English, beside the page and on a phone.
 * `PULLS_SHOTS=<folder>` keeps the captures.
 */
const shots = process.env.PULLS_SHOTS
const wide = { width: 1440, height: 900 }
const phone = { width: 390, height: 844 }
if (shots) await mkdir(shots, { recursive: true })

async function run(profile) {
  const lang = profile === 'desktop' ? 'en' : 'fr'
  const t = translator(lang)
  const api = reviewableApi(samplePulls(), { unreadable: ['acme/private'] })
  const github = await startFakeGitHub({ seed: false, reviewable: api })
  const stack = await startStack({ profile, locale: lang, viewport: wide, env: { SILLAGE_GITHUB_API_URL: github.url } })
  const { context, page } = stack
  page.setDefaultTimeout(10_000)
  const call = async (method, path, data) => {
    const response = await context.request.fetch(path, { method, data })
    assert.ok(response.ok(), `${method} ${path} ${response.status()} ${(await response.text()).slice(0, 300)}`)
    return response.status() === 204 ? null : response.json()
  }
  const capture = async (name) => {
    await page.evaluate(() => document.fonts.ready)
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `Layout overflow in ${name}`)
    if (shots) await page.screenshot({ path: join(shots, `${profile}-${name}.png`), animations: 'disabled' })
  }
  const button = (key, scope = page, params) => scope.getByRole('button', { name: t(key, params), exact: true })
  const tab = (key) => page.getByRole('tab', { name: new RegExp(`^${t(key)}( \\d+)?$`) })
  try {
    const settings = await call('GET', '/api/me/settings')
    await call('PATCH', '/api/me/settings', {
      interfaceLanguage: lang, onboarding: { ...settings.onboarding, completedAt: Date.now(), pending: false },
      appearance: { ...(settings.appearance ?? { syntax: null, values: {} }), theme: profile === 'desktop' ? 'light' : 'dark' },
    })
    const project = async (name, repo) => {
      const workspacePath = join(stack.data, name.toLowerCase())
      await mkdir(workspacePath)
      const git = (...args) => execFileSync('git', args, { cwd: workspacePath })
      git('init', '-q', '-b', 'main')
      if (repo) git('remote', 'add', 'origin', `https://github.com/${repo}.git`)
      return call('POST', '/api/projects', { name, workspacePath, visibility: 'private' })
    }
    const workshop = await project('Workshop', 'acme/workshop')
    await project('Billing', 'acme/billing')
    await project('Private', 'acme/private')
    const notes = await project('Notes', null)

    // Without a token: where to add one, and nothing asked of GitHub.
    await page.goto('/pulls')
    await page.getByText(t('pulls.connect.title')).first().waitFor()
    await call('PUT', '/api/git-credentials', { host: 'github.com', token: 'fake-token' })
    await page.reload()

    const rail = page.locator('[data-nav-space="pulls"]')
    await rail.getByText('4', { exact: true }).waitFor()
    const column = page.locator('[data-nav-column="pulls"]')
    const rows = (scope = column) => scope.locator('[data-pull]').evaluateAll((links) => links.map((link) => link.getAttribute('data-pull')))
    await column.locator('[data-pull]').first().waitFor()
    // Rows group by repository until the projects are known.
    await column.getByText('acme/workshop', { exact: true }).waitFor({ state: 'detached' })
    assert.deepEqual(await rows(), ['acme/billing#479', 'acme/workshop#482', 'acme/workshop#475', 'acme/infra#91'])
    for (const reason of ['requested', 'team', 'newCommits']) await column.getByText(t(`pulls.reason.${reason}`)).first().waitFor()
    await page.getByRole('main').getByText(t('pulls.pick')).waitFor()
    await capture('list')
    await tab('pulls.tab.mine').click()
    await column.getByText(t('pulls.note.approved'), { exact: true }).waitFor()
    assert.deepEqual(await rows(), ['acme/billing#481', 'acme/workshop#474'])
    await tab('pulls.tab.all').click()
    await column.getByText(t('pulls.unreadable', { repos: 'acme/private' })).waitFor()
    assert.equal((await rows()).length, 8)
    await button('pulls.search', column).click()
    await page.getByRole('searchbox', { name: t('pulls.search') }).fill('home')
    await column.locator('[data-pull="acme/workshop#470"]').waitFor()
    assert.equal((await rows()).length, 1)
    await button('pulls.search', column).click()
    await tab('pulls.tab.review').click()

    // Reading one: the discussion, then the files with what was already said on a line.
    await column.locator('[data-pull="acme/workshop#482"]').click()
    const main = page.getByRole('main')
    await main.getByText('Tested on staging').waitFor()
    assert.equal(await main.getByText('template').count(), 0, 'hidden comments stay hidden')
    await capture('discussion')
    await main.getByRole('button', { name: 'src/routes/login.ts:42' }).click()
    const login = main.locator('[data-pull-file="src/routes/login.ts"]')
    await login.getByText(t('pulls.thread.earlier')).waitFor()
    await login.getByText(/request\.ip.*the visitor/).waitFor()
    await main.getByText(t('pulls.file.noDiff')).first().waitFor({ state: 'attached' })

    // Two remarks, one on a removed line. They outlive a reload, unsent.
    const remark = async (name, text) => {
      await login.getByRole('button', { name, exact: true }).click()
      await login.getByRole('textbox', { name: t('review.remark.label') }).fill(text)
      await button('review.remark.add', login).click()
    }
    await remark(t('review.remark.on', { line: 44 }), 'Whole seconds, please.')
    await remark(t('review.remark.onRemoved', { line: 41 }), 'Keep this call last.')
    await main.getByText(t('pulls.pending.many', { count: 2 })).waitFor()
    await capture('files')
    await page.reload()
    await main.getByText(t('pulls.pending.many', { count: 2 })).waitFor()
    await main.getByText('Tested on staging').waitFor()
    assert.equal(api.writes.length, 0)

    await button('pulls.finish', main).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByText('Keep this call last.').waitFor()
    const verdict = (key) => dialog.getByRole('radio', { name: new RegExp(`^${t(key)}`) })
    await verdict('pulls.choice.requestChanges').click()
    assert.ok(await button('pulls.send.requestChanges', dialog).isDisabled(), 'GitHub wants a word with this verdict')
    await verdict('pulls.choice.approve').click()
    // Someone pushes while the dialog is open: nothing is approved unread.
    const read = api.list[0].head
    api.list[0].head = 'f'.repeat(40)
    await button('pulls.send.approve', dialog).click()
    await dialog.getByText(t('error.pull_request_moved')).waitFor()
    assert.equal(api.writes.length, 0)
    await verdict('pulls.choice.requestChanges').click()
    await dialog.getByRole('textbox').fill('Two details, then it is ready.')
    await capture('review')
    await button('pulls.send.requestChanges', dialog).click()
    await main.getByText(t('pulls.sent')).waitFor()
    const [{ body: review }] = api.writes
    assert.notEqual(review.commit_id, read, 'the new commit was read before this review left')
    assert.equal(review.event, 'REQUEST_CHANGES')
    assert.deepEqual(review.comments.map(({ line, side, body }) => [line, side, body]), [[41, 'LEFT', 'Keep this call last.'], [44, 'RIGHT', 'Whole seconds, please.']])
    // Answered: it leaves the list and the count at once.
    await rail.getByText('3', { exact: true }).waitFor()
    assert.ok(!(await rows()).includes('acme/workshop#482'))

    await main.getByRole('textbox', { name: t('pulls.comment.label') }).fill('Thanks!')
    await button('pulls.comment.send', main).click()
    await main.getByRole('article').getByText('Thanks!', { exact: true }).waitFor()
    const thread = main.locator('[data-pull-thread="t1"]')
    await button('pulls.reply.send', thread).click()
    await thread.getByRole('textbox', { name: t('pulls.reply.label') }).fill('Good point.')
    await button('pulls.reply.send', thread).click()
    await thread.getByRole('article').getByText('Good point.', { exact: true }).waitFor()
    assert.match(api.writes.at(-1).path, /\/comments\/9001\/replies$/)

    // A project's own list, from its column; a project outside GitHub has no such view.
    await page.goto(`/p/${workshop.id}/pulls`)
    const cell = page.locator('.nav-view-bar').getByRole('link', { name: t('pulls.title') })
    assert.equal(await cell.getAttribute('aria-current'), 'page')
    await main.locator('[data-pull="acme/workshop#475"]').waitFor()
    assert.equal(await main.getByText('Billing').count(), 0)
    await tab('pulls.tab.mine').click()
    await capture('project')
    await main.locator('[data-pull="acme/workshop#474"]').click()
    await page.waitForURL(`**/p/${workshop.id}/pulls/474`)
    assert.equal(await button('pulls.finish', main).count(), 0, 'nobody reviews their own work without a remark')
    await button('pulls.merge', main).click()
    await dialog.getByText(t('pulls.merge.text', { branch: 'feat/morning-digest', base: 'main' })).waitFor()
    await capture('merge')
    await button('pulls.merge', dialog).click()
    await main.getByText(t('worktrees.pr.merged'), { exact: true }).first().waitFor()
    assert.equal(api.writes.at(-1).body.sha, api.list.find(({ number }) => number === 474).head)
    await page.goto(`/p/${notes.id}`)
    await page.locator('.nav-view-bar').waitFor()
    await rail.getByText('3', { exact: true }).waitFor()
    assert.equal(await cell.count(), 0)

    // On a phone: the list is the page, and a pull request leads back to it.
    await page.setViewportSize(phone)
    await page.goto('/pulls')
    await main.locator('[data-pull="acme/infra#91"]').waitFor()
    await capture('phone-list')
    await main.locator('[data-pull="acme/infra#91"]').click()
    await tab('pulls.files').click()
    await main.locator('[data-pull-file="net/relay.ts"]').getByText('value').first().waitFor()
    await capture('phone-files')
    await button('pulls.finish', main).click()
    await dialog.getByRole('radiogroup').waitFor()
    await capture('phone-review')
    await verdict('pulls.choice.approve').click()
    await button('pulls.send.approve', dialog).click()
    await main.getByText(t('pulls.sent')).waitFor()
    await page.waitForFunction(() => !history.state?.sg?.depth)
    await main.locator('[data-back]').click()
    await page.waitForURL('**/pulls')
    await main.locator('[data-pull="acme/workshop#475"]').waitFor()
    assert.equal(await main.locator('[data-pull="acme/infra#91"]').count(), 0)

    // Switched off, it leaves the interface.
    await page.setViewportSize(wide)
    await call('PATCH', '/api/me/settings', { features: { pullRequests: false } })
    await page.goto(`/p/${workshop.id}`)
    await page.locator('.nav-view-bar').waitFor()
    assert.equal(await rail.count(), 0)
    assert.equal(await cell.count(), 0)
    assert.deepEqual(stack.errors, [])
    console.log(`OK ${profile}: lists, project view, review with line remarks, moved head, replies, merge, phone, switch.`)
  } catch (error) {
    if (shots) await page.screenshot({ path: join(shots, `${profile}-failure.png`) })
    console.error(profile, page.url(), (await page.locator('body').innerText()).slice(-1500))
    throw error
  } finally {
    await stack.stop()
    await github.close()
  }
}

const results = await Promise.allSettled(['server', 'desktop'].map(run))
for (const result of results) if (result.status === 'rejected') console.error(result.reason)
if (results.some((result) => result.status === 'rejected')) process.exit(1)
