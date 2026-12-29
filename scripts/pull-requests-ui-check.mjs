import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { startStack, translator } from './checks/harness.mjs'
import { installKeyboard } from './checks/keyboard.mjs'
import { startFakeGitHub } from './fake-github.mjs'
import { reviewableApi, samplePulls } from './fake-github-pulls.mjs'

/**
 * Pull requests read and answered in Sillage, against a fake GitHub: the rail's count, the three
 * lists, a project's own, a review with remarks on lines, an approval refused after new commits,
 * replies and a merge. Server in French and Desktop in English, beside the page and on a phone, under
 * a finger and with its keyboard up.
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
  const capture = async (name, seen = page) => {
    await seen.evaluate(() => document.fonts.ready)
    assert.ok(await seen.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `Layout overflow in ${name}`)
    if (shots) await seen.screenshot({ path: join(shots, `${profile}-${name}.png`), animations: 'disabled' })
  }
  const button = (key, scope = page, params) => scope.getByRole('button', { name: t(key, params), exact: true })
  /** The main key of the bar, whose name ends with what waits behind it. */
  const finish = (count) => page.getByRole('main').getByRole('button', { name: count ? `${t('pulls.finish')} ${count}` : t('pulls.finish'), exact: true })
  const tab = (key, scope = page) => scope.getByRole('tab', { name: new RegExp(`^${t(key)}( \\d+)?$`) })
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
    const main = page.getByRole('main')
    const column = page.locator('[data-nav-column="pulls"]')
    const rows = (scope = main) => scope.locator('[data-pull]').evaluateAll((links) => links.map((link) => link.getAttribute('data-pull')))
    // The page is the list, what is asked of the reader first, each expectation under its own name.
    await main.getByRole('heading', { name: t('pulls.reason.requested') }).waitFor()
    assert.deepEqual(await rows(), ['acme/workshop#482', 'acme/infra#91', 'acme/billing#479', 'acme/workshop#475'])
    for (const reason of ['requested', 'team', 'newCommits']) await main.getByRole('heading', { name: t(`pulls.reason.${reason}`) }).waitFor()
    await capture('list')

    // Its column keeps the list to one repository; the address holds the choice, and the search what is typed.
    const place = (name) => column.locator(`[data-pull-place="${name}"]`)
    await place('acme/infra').click()
    await page.waitForURL('**/pulls?repo=acme%2Finfra')
    await main.locator('[data-pull="acme/workshop#482"]').waitFor({ state: 'detached' })
    assert.deepEqual(await rows(), ['acme/infra#91'])
    assert.equal(await place('acme/infra').getAttribute('aria-current'), 'page')
    await place('').click()
    await tab('pulls.tab.mine').click()
    await main.getByRole('heading', { name: t('pulls.group.ready') }).waitFor()
    assert.deepEqual(await rows(), ['acme/billing#481', 'acme/workshop#474'])
    await tab('pulls.tab.all').click()
    await main.getByText(t('pulls.unreadable', { repos: 'acme/private' })).waitFor()
    assert.equal((await rows()).length, 8)
    const search = main.getByRole('searchbox', { name: t('pulls.search') })
    await search.fill('home')
    await main.locator('[data-pull="acme/workshop#482"]').waitFor({ state: 'detached' })
    assert.deepEqual(await rows(), ['acme/workshop#470'])
    await search.fill('nothing like it')
    await button('desk.state.clearSearch', main).click()
    assert.equal(await search.inputValue(), '')
    await tab('pulls.tab.review').click()

    // Reading one: the discussion beside the queue, then the files with what was already said on a line.
    await main.locator('[data-pull="acme/workshop#482"]').click()
    await main.getByText('Tested on staging').waitFor()
    assert.deepEqual(await rows(column), ['acme/workshop#482', 'acme/infra#91', 'acme/billing#479', 'acme/workshop#475'])
    assert.equal(await column.locator('[data-pull][aria-current="page"], [data-pull] [aria-current="page"]').count(), 1)
    assert.equal(await main.getByText('template').count(), 0, 'hidden comments stay hidden')
    await capture('discussion')
    await main.getByRole('button', { name: 'src/routes/login.ts:42' }).click()
    const login = main.locator('[data-pull-file="src/routes/login.ts"]')
    await login.getByText(/request\.ip.*the visitor/).waitFor()
    await main.getByText(t('pulls.file.noDiff')).first().waitFor({ state: 'attached' })

    // Two remarks, one on a removed line. They outlive a reload, unsent.
    const remark = async (line, text) => {
      await line.click()
      await login.getByRole('textbox', { name: t('review.remark.label') }).fill(text)
    }
    const line = (at) => login.locator(`.remark-line[${at}]`)
    await remark(line('data-line="44"'), 'Whole seconds, please.')
    await button('review.remark.add', login).click()
    // Return makes a line: what is written here ends on GitHub, so sending asks for Ctrl with it.
    const removed = line('data-line-before="41"')
    // A line is read by its code and by what became of it; what pressing it does comes after.
    const code = (await removed.evaluate((node) => node.children[3].textContent)).trim()
    assert.equal(await login.getByRole('button', { name: `${t('review.line.removed')} ${code}`, exact: true }).count(), 1)
    assert.equal(await removed.evaluate((node) => document.getElementById(node.getAttribute('aria-describedby')).getAttribute('aria-label')), t('review.remark.onRemoved', { line: 41 }))
    await remark(removed, 'Keep this call last.')
    await login.getByRole('textbox', { name: t('review.remark.label') }).press('Control+Enter')
    await main.getByText(t('pulls.pending.many', { count: 2 })).waitFor()
    await capture('files')
    await page.reload()
    await main.getByText(t('pulls.pending.many', { count: 2 })).waitFor()
    await main.getByText('Tested on staging').waitFor()
    assert.equal(api.writes.length, 0)

    await finish(2).click()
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
    const reply = thread.getByRole('textbox', { name: t('pulls.reply.label') })
    await reply.fill('Good')
    await reply.press('Enter')
    assert.equal(await reply.inputValue(), 'Good\n', 'Return alone publishes nothing')
    await reply.fill('Good point.')
    // Half-written, it waits in the open while one goes back to the code.
    await tab('pulls.files').click()
    await tab('pulls.talk').click()
    assert.equal(await reply.inputValue(), 'Good point.')
    await reply.press('Control+Enter')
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
    assert.equal(await finish().count(), 0, 'nobody reviews their own work without a remark')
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

    await onPhone({ stack, api, t, button, tab, capture, workshop })

    // Switched off, it leaves the interface, as soon as the settings are read.
    await call('PATCH', '/api/me/settings', { features: { pullRequests: false } })
    await page.goto(`/p/${workshop.id}`)
    await page.locator('.nav-view-bar').waitFor()
    await rail.waitFor({ state: 'detached' })
    await cell.waitFor({ state: 'detached' })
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

/** The list is the page there, and a pull request a page of its own that leads back to it. */
async function onPhone({ stack, api, t, button, tab, capture, workshop }) {
  const context = await stack.newContext({ viewport: phone, hasTouch: true, isMobile: true })
  const page = await context.newPage()
  page.on('pageerror', (error) => stack.errors.push(error.message))
  page.setDefaultTimeout(10_000)
  await installKeyboard(page)
  const main = page.getByRole('main')
  const dialog = page.getByRole('dialog')
  const path = () => new URL(page.url()).pathname
  const keyboard = 336
  const keys = (height) => page.evaluate((px) => window.keyboard(px), height)
  const aboveKeys = async (node, what) => {
    // It settles with the movement of the keyboard.
    const end = phone.height - keyboard
    await page.waitForFunction(([element, limit]) => element.getBoundingClientRect().bottom <= limit, [await node.elementHandle(), end]).catch(() => assert.fail(`${what} is under the keyboard`))
  }
  /** Each step shows the page above: a sheet's own entry in the history goes first. */
  const back = async (to) => {
    await page.waitForFunction(() => !history.state?.sg?.depth)
    await main.locator('[data-back]').tap()
    await page.waitForURL(`**${to}`)
  }
  try {
    await page.goto('/pulls')
    await main.locator('[data-pull="acme/infra#91"]').waitFor()
    await capture('phone-list', page)
    await main.locator('[data-pull="acme/infra#91"]').tap()

    // Its parts are in the bar; the title joins the number there once it has left the page.
    const bar = main.locator('[data-screen-header]')
    await tab('pulls.files', bar).waitFor()
    assert.equal(await bar.getByRole('tab').count(), 3)
    const comment = main.getByRole('textbox', { name: t('pulls.comment.label') })
    await comment.tap()
    await keys(keyboard)
    await comment.fill('Which rule')
    await comment.press('Enter')
    assert.equal(await comment.inputValue(), 'Which rule\n', 'Return makes a line under a finger')
    await aboveKeys(comment, 'The comment')
    await aboveKeys(button('pulls.comment.send', main), 'Its button')
    assert.ok(!(await button('pulls.finish', main).isVisible()), 'nothing lies over what is typed')
    await capture('phone-comment', page)
    await keys(0)

    // Code goes to the next line rather than out of the screen, under the name of its file.
    await tab('pulls.files', bar).tap()
    const file = main.locator('[data-pull-file="net/relay.ts"]')
    await file.getByText('value').first().waitFor()
    assert.ok(await file.evaluate((node) => [node, ...node.querySelectorAll('*')].every((part) => part.scrollWidth <= Math.max(part.clientWidth, 1) || getComputedStyle(part).overflowX === 'visible' || getComputedStyle(part).textOverflow === 'ellipsis')), 'no line scrolls sideways')
    await capture('phone-files', page)

    // A remark is written in a sheet, all of it above the keyboard.
    await button('review.remark.on', file, { line: 2 }).tap()
    await dialog.getByText('net/relay.ts').waitFor()
    const field = dialog.getByRole('textbox', { name: t('review.remark.label') })
    assert.ok(await field.evaluate((node) => node === document.activeElement), 'the keyboard comes with the sheet')
    await keys(keyboard)
    await field.fill('Only from the office?')
    await aboveKeys(field, 'The remark')
    await aboveKeys(button('review.remark.add', dialog), 'Its button')
    await capture('phone-remark', page)
    await button('review.remark.add', dialog).tap()
    await keys(0)
    await file.getByText('Only from the office?').waitFor()
    await main.getByText(t('pulls.pending.one', { count: 1 })).waitFor()

    // What was being written waited in the discussion.
    await tab('pulls.talk', bar).tap()
    assert.equal(await comment.inputValue(), 'Which rule\n')
    await comment.fill('')

    await button('toolbar.more', bar).tap()
    await page.getByRole('menuitem', { name: t('pulls.github') }).waitFor()
    assert.equal(await page.getByRole('menuitem', { name: t('pulls.card.link') }).count(), 0, 'no board without a project')
    await page.keyboard.press('Escape')

    await button('pulls.finish', main).tap()
    await dialog.getByText('Only from the office?').waitFor()
    await capture('phone-review', page)
    await dialog.getByRole('radio', { name: new RegExp(`^${t('pulls.choice.approve')}`) }).tap()
    await button('pulls.send.approve', dialog).tap()
    await main.getByText(t('pulls.sent')).waitFor()
    assert.deepEqual(api.writes.at(-1).body.comments.map(({ line, body }) => [line, body]), [[2, 'Only from the office?']])
    await back('/pulls')
    await main.locator('[data-pull="acme/workshop#475"]').waitFor()
    assert.equal(await main.locator('[data-pull="acme/infra#91"]').count(), 0)

    // One's own: merging is under the thumb, and there is nothing to review.
    await main.getByRole('tab', { name: new RegExp(`^${t('pulls.tab.mine')}`) }).tap()
    await main.locator('[data-pull="acme/billing#481"]').tap()
    await button('pulls.merge', main).waitFor()
    assert.equal(await button('pulls.finish', main).count(), 0)
    await capture('phone-mine', page)

    // Opened by its address, each page still has the one above it.
    const own = `/p/${workshop.id}/pulls`
    const linked = await context.newPage()
    await linked.goto(`${own}/475`)
    for (const above of [own, `/p/${workshop.id}/sessions`]) {
      await linked.getByRole('main').locator('[data-back]').tap()
      await linked.waitForURL(`**${above}`)
    }
    await linked.close()

    // Nothing there: the sentence, and the chevron.
    await page.goto('/pulls/acme/workshop/9999')
    await main.getByText(t('error.pull_requests_not_found')).waitFor()
    await back('/pulls')
    assert.equal(path(), '/pulls')
  } catch (error) {
    if (shots) await page.screenshot({ path: join(shots, `${stack.profile}-phone-failure.png`) })
    console.error(stack.profile, 'phone', page.url(), (await page.locator('body').innerText()).slice(-1500))
    throw error
  } finally {
    await context.close()
  }
}

const results = await Promise.allSettled(['server', 'desktop'].map(run))
for (const result of results) if (result.status === 'rejected') console.error(result.reason)
if (results.some((result) => result.status === 'rejected')) process.exit(1)
