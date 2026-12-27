import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { setTimeout as delay } from 'node:timers/promises'
import { startStack, t } from './checks/harness.mjs'
import { installKeyboard } from './checks/keyboard.mjs'
import { fingerOn } from './checks/touch.mjs'

/*
 * The tool panel on a phone: a page over the conversation, its tabs under the thumb, a way back that
 * goes through what was opened before it closes the panel, and Git as a list to check. The commit
 * is made on a real repository.
 */
const stack = await startStack()
const shots = process.env.SILLAGE_UI_SHOTS
const errors = []
const until = async (what, check, timeoutMs = 15_000) => {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    const value = await check()
    if (value) return value
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${what}`)
    await delay(100)
  }
}
const settled = () => delay(450)

try {
  const context = await stack.newContext({ viewport: { width: 440, height: 894 }, hasTouch: true, isMobile: true })
  await context.request.patch('/api/me/settings', { data: { whatsNew: { lastSeenVersion: null, showAfterUpdate: false } } })
  const conversations = await (await context.request.get('/api/conversations')).json()
  const hero = conversations.find((entry) => entry.title === 'Add offline caching for forecasts')
  const repo = async () => (await context.request.get(`/api/conversations/${hero.id}/git/status`)).json()
  const { cwd } = await repo()
  const git = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim()
  const page = await context.newPage()
  page.on('pageerror', (error) => errors.push(error.message))
  await installKeyboard(page)
  const shot = (name) => shots && page.screenshot({ path: `${shots}/phone-panel-${name}.png` })
  const finger = await fingerOn(page)
  const panel = page.locator('[data-panel="workspace"]')
  const strip = panel.locator('[data-panel-strip]')
  const slot = (tab) => strip.getByRole('button', { name: new RegExp(`^${t(`panel.tab.${tab}`)}`) })
  const title = () => panel.locator('.screen-bar-title').filter({ visible: true }).last().textContent()
  const titled = (what) => until(`« ${what} » at the top`, async () => (await title()).includes(what))
  const chevron = panel.locator('[data-back]').filter({ visible: true }).last()
  const closed = () => until('the conversation', async () => await panel.evaluateAll((nodes) => nodes.every((node) => node.inert || !node.getClientRects().length)))
  const open = async () => {
    await page.getByRole('button', { name: t('conversation.panel.open'), exact: true }).first().tap()
    await strip.waitFor()
    await settled()
  }

  await page.goto(`/p/${hero.projectId}/c/${hero.id}`)
  await page.locator('[data-thread-scroller]').waitFor()
  const address = new URL(page.url()).pathname

  // A page: the whole screen, one bar at the top, its tabs at the bottom, nothing of the panel beside them.
  await open()
  await titled(t('panel.tab.files'))
  await shot('files')
  const layout = await panel.evaluate((node) => {
    const box = (element) => { const { left, top, width, height } = element.getBoundingClientRect(); return [left, top, width, height].map(Math.round) }
    const tabs = [...node.querySelectorAll('.panel-strip-tab')]
    return { panel: box(node), bar: box(node.querySelector('[data-screen-header]')), strip: box(node.querySelector('[data-panel-strip]')), tabs: tabs.map((tab) => box(tab)), named: tabs.every((tab) => tab.getAttribute('aria-label')) }
  })
  assert.deepEqual(layout.panel, [0, 0, 440, 894])
  assert.deepEqual([layout.bar[1], layout.bar[3]], [0, 44], 'one bar of 44 px at the top')
  assert.equal(layout.strip[1] + layout.strip[3], 894, 'the tabs along the bottom edge')
  assert.ok(layout.tabs.every(([, , width, height]) => width >= 44 && height >= 44) && layout.named, JSON.stringify(layout.tabs))
  assert.ok(layout.tabs.length <= 7)

  // What does not fit is one tap further, and lights « Plus » once open.
  const more = strip.getByRole('button', { name: t('toolbar.more'), exact: true })
  await more.tap()
  await page.getByRole('dialog').getByRole('button', { name: t('panel.tab.mcp'), exact: true }).tap()
  await titled(t('panel.tab.mcp'))
  assert.equal(await more.getAttribute('data-active'), 'true')

  // A file opens over the tree. The chevron and Back go through what was opened, then close the panel.
  await slot('files').tap()
  await titled(t('panel.tab.files'))
  await panel.locator('[data-tree-path="package.json"]').tap()
  await titled('package.json')
  await settled()
  await chevron.tap()
  await titled(t('panel.tab.files'))
  await panel.locator('[data-tree-path="package.json"]').tap()
  await titled('package.json')
  await page.goBack()
  await titled(t('panel.tab.files'))
  await page.goBack()
  await closed()
  assert.equal(new URL(page.url()).pathname, address, 'Back closes the panel, not the conversation')

  // Git: the branch and its files, each with its box, in two groups.
  await open()
  await slot('git').tap()
  await panel.locator('[data-git-branch]', { hasText: 'feat/offline-cache' }).waitFor()
  await until('the files out of the commit', async () => await panel.locator('.git-file').count() >= 2)
  await settled()
  const group = (key) => panel.getByRole('region', { name: t(key), exact: true })
  const row = (path) => panel.locator(`.git-file[data-path="${path}"]`)
  const box = (path) => row(path).getByRole('checkbox')
  const file = 'src/lib/forecast.ts'
  assert.equal(await group('git.changes.in').count(), 0)
  await box(file).tap()
  assert.equal(await box(file).getAttribute('aria-checked'), 'true', 'the box answers at once')
  await group('git.changes.in').locator(`[data-path="${file}"]`).waitFor()
  assert.deepEqual((await repo()).repo.staged.map((change) => change.path), [file])
  assert.equal(Math.round((await row(file).boundingBox()).height), 52, 'a file is a line of the lists')
  await shot('git')
  await box(file).tap()
  await group('git.changes.in').waitFor({ state: 'detached' })
  await panel.getByRole('button', { name: t('git.changes.putAllIn'), exact: true }).tap()
  await group('git.changes.out').waitFor({ state: 'detached' })
  await panel.getByRole('button', { name: t('git.changes.takeAllOut'), exact: true }).tap()
  await group('git.changes.in').waitFor({ state: 'detached' })

  // Its name shows the change in a sheet, a hold what can be done with it.
  await row(file).locator('.git-file-open').tap()
  const sheet = page.locator('.sg-sheet')
  await sheet.getByText('lastKnownForecast').first().waitFor()
  await settled()
  await shot('diff')
  await sheet.getByRole('button', { name: t('mockup.open'), exact: true }).tap()
  await titled('forecast.ts')
  await page.goBack()
  await panel.locator('[data-git-branch]').waitFor()
  await finger.hold(row(file).locator('.git-file-open'))
  const menu = page.getByRole('menu')
  for (const key of ['git.changes.see', 'git.changes.open', 'git.changes.putIn', 'git.changes.discard']) await menu.getByRole('menuitem', { name: t(key), exact: true }).waitFor()
  await page.goBack()
  await menu.waitFor({ state: 'detached' })
  await panel.locator('[data-git-branch]').waitFor()

  // The message rides the keyboard, the tabs make room for it, and the commit is a real one.
  await box(file).tap()
  await group('git.changes.in').waitFor()
  const message = panel.getByRole('textbox', { name: t('git.commit.message'), exact: true })
  await message.tap()
  await page.evaluate(() => window.keyboard(336))
  await until('the tabs away', () => strip.isHidden())
  await message.pressSequentially('Un commit du téléphone')
  await settled()
  await shot('commit')
  const dock = await panel.locator('.git-dock').boundingBox()
  assert.ok(Math.abs(dock.y + dock.height - (894 - 336)) <= 1, `the message sits on the keyboard: ${JSON.stringify(dock)}`)
  await panel.getByRole('button', { name: t('git.commit.submit'), exact: true }).tap()
  await page.evaluate(() => window.keyboard(0))
  await until('the commit', () => git('log', '-1', '--format=%s') === 'Un commit du téléphone')
  assert.equal(git('show', '--name-only', '--format=', 'HEAD'), file, 'only what was checked')
  await group('git.changes.in').waitFor({ state: 'detached' })
  await strip.waitFor()

  // Everything else that is done to a repository is behind « ⋯ », a page for each list.
  const others = panel.getByRole('button', { name: t('git.action.more'), exact: true })
  await others.tap()
  await sheet.waitFor()
  for (const key of ['git.action.fetch', 'git.action.pull', 'git.branches.title', 'git.stash.title', 'git.commit.amend', 'git.action.pullMerge', 'git.action.pullRebase', 'git.action.stash', 'git.changes.discardOut', 'git.action.pushForce']) {
    assert.equal(await sheet.getByRole('button', { name: new RegExp(`^${t(key).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`) }).count() > 0, true, `${t(key)} is in the menu`)
  }
  await settled()
  await shot('more')
  await sheet.getByRole('button', { name: t('git.branches.title'), exact: true }).tap()
  await sheet.getByText('feat/radar-prefetch', { exact: true }).waitFor()
  await page.goBack()
  await sheet.waitFor({ state: 'detached' })

  // The history, and a commit with its files: a page over the list, which Back returns to.
  await panel.getByRole('tab', { name: t('panel.tab.history'), exact: true }).tap()
  await panel.locator('[data-git-select]', { hasText: 'Un commit du téléphone' }).tap()
  const commit = panel.locator('[data-git-inspector]')
  await commit.getByRole('heading', { name: 'Un commit du téléphone', exact: true }).waitFor()
  await settled()
  await shot('one-commit')
  await commit.locator(`.git-file[data-path="${file}"]`).tap()
  await sheet.getByText('lastKnownForecast').first().waitFor()
  await page.goBack()
  await sheet.waitFor({ state: 'detached' })
  await page.goBack()
  await commit.waitFor({ state: 'detached' })
  await panel.locator('[data-git-select]').first().waitFor()

  // Sideways and small, nothing is wider than the screen and the message stays in reach.
  await panel.getByRole('tab', { name: new RegExp(`^${t('git.changes.title')}`) }).tap()
  for (const size of [{ width: 894, height: 440 }, { width: 360, height: 640 }]) {
    await page.setViewportSize(size)
    await settled()
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0)
    const send = await panel.locator('.git-dock').boundingBox()
    const bar = await strip.boundingBox()
    assert.ok(send.y > 100 && send.y + send.height <= bar.y + 1, `${size.width} px: ${JSON.stringify(send)}`)
  }

  assert.deepEqual(errors, [])
  console.log('phone panel: ok')
} finally {
  await stack.stop()
}
