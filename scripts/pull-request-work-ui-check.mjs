import assert from 'node:assert/strict'
import { chmod, copyFile, mkdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { forkedPull } from './checks/forked-pull.mjs'
import { disabledAgents, startStack, translator } from './checks/harness.mjs'
import { startFakeGitHub } from './fake-github.mjs'
import { reviewableApi, samplePulls } from './fake-github-pulls.mjs'

/**
 * A pull request handed to an agent and tied to cards, without a model: a scripted Grok receives
 * the first message in a real worktree on the pull request's commit. Server in French, on a
 * desktop then a phone; Desktop in English. `PULLS_SHOTS=<folder>` keeps the captures.
 */
const shots = process.env.PULLS_SHOTS
const wide = { width: 1440, height: 900 }
const phone = { width: 390, height: 844 }
if (shots) await mkdir(shots, { recursive: true })

async function run(profile) {
  const desktop = profile === 'desktop'
  const lang = desktop ? 'en' : 'fr'
  const t = translator(lang)
  const list = samplePulls()
  const entry = list[0]
  entry.association = 'NONE'
  const api = reviewableApi(list)
  const github = await startFakeGitHub({ seed: false, reviewable: api })
  const files = join(process.env.TMPDIR ?? '/tmp', `sillage-pull-work-${process.pid}-${profile}`)
  const agent = join(files, 'grok.mjs')
  const home = join(files, 'home')
  await mkdir(join(home, '.grok/sessions'), { recursive: true })
  await writeFile(join(home, '.grok/config.toml'), '[cli]\n')
  await copyFile(join(import.meta.dirname, '../apps/server/test/fixtures/grok-agent.mjs'), agent)
  await chmod(agent, 0o700)
  const stack = await startStack({
    profile, locale: lang, viewport: wide,
    config: disabledAgents('claude', 'codex', 'opencode', 'antigravity', 'copilot') + `[agents.grok]\nbinary = ${JSON.stringify(agent)}\n`,
    env: { SILLAGE_GITHUB_API_URL: github.url, HOME: home, GROK_HOME: join(home, '.grok'), GIT_CONFIG_NOSYSTEM: '1' },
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
    if (shots) await page.screenshot({ path: join(shots, `${profile}-work-${name}.png`), animations: 'disabled' })
  }
  const main = page.getByRole('main')
  const button = (key, scope = main, params) => scope.getByRole('button', { name: t(key, params), exact: true })
  const panel = page.getByRole('dialog', { name: t('pulls.handoff') })
  const links = main.locator('[data-pull-links]')
  try {
    const settings = await call('GET', '/api/me/settings')
    await call('PATCH', '/api/me/settings', {
      interfaceLanguage: lang, onboarding: { ...settings.onboarding, completedAt: Date.now(), pending: false },
      appearance: { ...(settings.appearance ?? { syntax: null, values: {} }), theme: desktop ? 'light' : 'dark' },
    })
    await call('PUT', '/api/git-credentials', { host: 'github.com', token: 'fake-token' })
    const { workspacePath, git } = await forkedPull(stack.data, entry, { '.claude/settings.json': '{ "hooks": {} }\n' })
    const project = await call('POST', '/api/projects', { name: 'Workshop', workspacePath, visibility: 'private' })
    const existing = await call('POST', `/api/projects/${project.id}/cards`, { title: desktop ? 'Protect sign-in' : 'Protéger la connexion' })
    const sessions = async () => (await call('GET', '/api/pull-requests/acme/workshop/482/links')).sessions
    const firstMessage = async (id) => {
      for (let i = 0; i < 60; i++) {
        const sent = (await call('GET', `/api/conversations/${id}/events`)).entries.find(({ event }) => event.type === 'message.completed' && event.role === 'user')
        if (sent) return sent.event.blocks.map((block) => block.text).join('')
        await delay(200)
      }
      throw new Error('The session got no first message.')
    }

    // A repository without a project: the panel says what is missing.
    await page.goto('/pulls/acme/infra/91')
    await button('pulls.handoff').click()
    await panel.getByText(t('pulls.handoff.noProject', { repo: 'acme/infra' })).waitFor()
    await panel.getByRole('link', { name: t('pulls.guide.addProject') }).waitFor()

    // Linked to a card already on the board.
    await page.goto('/pulls/acme/workshop/482')
    await button('pulls.card.link', links).click()
    const picker = page.getByRole('dialog', { name: t('pulls.card.link') })
    await picker.getByRole('button', { name: t('pulls.card.new') }).waitFor()
    await capture('card-picker')
    await picker.getByRole('button', { name: new RegExp(existing.title) }).click()
    await links.getByRole('link', { name: new RegExp(existing.title) }).waitFor()

    // Tried: the warnings first, then a session in a worktree on the very commit.
    await button('pulls.handoff').click()
    await panel.getByText(t('pulls.handoff.outsider', { author: 'camille' })).waitFor()
    await panel.getByText('.claude/settings.json').waitFor()
    await panel.getByRole('textbox', { name: t('board.launch.instruction') }).fill(desktop ? 'Check it behind a proxy.' : 'Vérifie derrière un proxy.')
    await capture('handoff')
    await button('board.launch.submit', panel).click()
    await panel.waitFor({ state: 'hidden' })
    const tried = t('pulls.handoff.session.test', { title: `#482 ${entry.title}` })
    await links.getByRole('link', { name: tried }).waitFor()
    await capture('launched')
    const [session] = await sessions()
    const detail = await call('GET', `/api/conversations/${session.id}`)
    assert.equal(detail.card?.id ?? detail.cardId, existing.id, 'the session works for the card of the pull request')
    const trees = await call('GET', `/api/projects/${project.id}/worktrees`)
    assert.deepEqual(trees.map(({ name }) => name), ['pr-482'])
    assert.equal(git(trees[0].path, 'rev-parse', 'HEAD').trim(), entry.head)
    assert.equal(git(workspacePath, 'status', '--porcelain'), '')
    const text = await firstMessage(session.id)
    assert.ok(text.includes('https://github.com/acme/workshop/pull/482') && text.includes('proxy') && text.includes(t('pulls.handoff.prompt.rules')), text)
    assert.ok(!text.includes('15 minutes'), 'the author\'s description is not in the message')

    // A remark not sent yet becomes what the agent corrects, and stays in the review.
    const words = desktop ? 'Make the limit configurable.' : 'Rends la limite réglable.'
    await page.getByRole('tab', { name: new RegExp(`^${t('pulls.files')}`) }).click()
    await main.locator('[data-pull-file="src/throttle.ts"]').getByRole('button', { name: t('review.remark.on', { line: 6 }), exact: true }).click()
    await main.getByRole('textbox', { name: t('review.remark.label') }).fill(words)
    await button('review.remark.add').click()
    await page.setViewportSize(phone)
    await button('pulls.handoff').click()
    await panel.getByRole('radio', { name: t('pulls.handoff.fix') }).click()
    assert.ok(await panel.getByRole('checkbox', { name: t('pulls.handoff.remarks.one') }).isChecked())
    await capture('phone-handoff')
    await button('board.launch.submit', panel).click()
    await panel.waitFor({ state: 'hidden' })
    await links.getByRole('link', { name: t('pulls.handoff.session.fix', { title: `#482 ${entry.title}` }) }).waitFor()
    await main.getByText(t('pulls.pending.one', { count: 1 })).waitFor()
    await capture('phone')
    const [fix] = await sessions()
    const asked = await firstMessage(fix.id)
    assert.ok(asked.includes('src/throttle.ts:6') && asked.includes(words), asked)
    // Another card is one tap further there, and the card shows its pull request on its own page.
    await button('toolbar.more').click()
    await page.getByRole('menuitem', { name: t('pulls.card.link') }).click()
    await picker.getByRole('button', { name: t('pulls.card.new') }).waitFor()
    await picker.getByRole('button', { name: t('common.close') }).click()
    await picker.waitFor({ state: 'detached' })
    await links.getByRole('link', { name: new RegExp(existing.title) }).click()
    const listed = page.locator('[data-card-screen]').getByRole('region', { name: t('pulls.title') })
    await listed.getByText(t('worktrees.pr.open'), { exact: true }).waitFor()
    await capture('phone-card')
    await listed.getByRole('link', { name: new RegExp(entry.title) }).click()
    await page.waitForURL('**/pulls/acme/workshop/482')
    await links.waitFor()
    await page.setViewportSize(wide)

    // From the card: the pull request with its state, another one linked, then unlinked.
    await links.getByRole('link', { name: new RegExp(existing.title) }).click()
    const section = page.getByRole('region', { name: t('pulls.title') })
    await section.getByRole('link', { name: new RegExp(entry.title) }).waitFor()
    await section.getByText(t('worktrees.pr.open'), { exact: true }).waitFor()
    await button('pulls.card.add', section).click()
    await page.getByRole('dialog', { name: t('pulls.card.add') }).getByRole('button', { name: /#475/ }).click()
    await section.getByRole('link', { name: /#475/ }).waitFor()
    await capture('card')
    await button('pulls.card.unlink', section, { number: 475 }).click()
    await section.getByRole('link', { name: /#475/ }).waitFor({ state: 'detached' })

    // Its own card, created from the page, without an issue on GitHub.
    await page.goto('/pulls/acme/workshop/475')
    await button('pulls.card.link', links).click()
    await picker.getByRole('button', { name: t('pulls.card.new') }).click()
    await links.getByRole('link', { name: /calendar dates/ }).waitFor()
    const cards = await call('GET', `/api/projects/${project.id}/cards`)
    assert.deepEqual(cards.find((card) => /calendar/.test(card.title)).pulls.map(({ repo, number, linked }) => [repo, number, linked]), [['acme/workshop', 475, true]])
    assert.deepEqual(api.writes, [], 'nothing was published on GitHub')

    // Merged: nothing left to hand over.
    list.find(({ number }) => number === 475).state = 'MERGED'
    await call('POST', '/api/pull-requests/refresh')
    await page.reload()
    await main.getByText(t('worktrees.pr.merged'), { exact: true }).waitFor()
    assert.equal(await button('pulls.handoff').count(), 0)
    assert.deepEqual(stack.errors, [])
    console.log(`OK ${profile}: no project, card linked and created, warnings, worktree, remarks, card panel, phone.`)
  } catch (error) {
    if (shots) await page.screenshot({ path: join(shots, `${profile}-work-failure.png`) })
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
