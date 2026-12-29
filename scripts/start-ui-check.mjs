import assert from 'node:assert/strict'
import { existsSync, writeFileSync } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { disabledAgents, startStack, t } from './checks/harness.mjs'
import { chooseProjectsFolder } from './checks/new-project.mjs'

/**
 * Where something starts, on a desk: home, a new conversation, one from a card, a new project. The
 * field stands at one place through all of them and is never drawn again by a choice; what was chosen
 * is there when one comes back; the first message takes the worktree of its card with it; a refusal
 * gives everything back. Two CLIs that only answer `--version`: no model is called.
 * `pnpm test:start-ui`. SILLAGE_UI_SHOTS keeps the screenshots.
 */
const shots = process.env.SILLAGE_UI_SHOTS
const stack = await startStack({
  config: (data) => ['claude', 'codex'].map((agent) => {
    // Before the server, which looks for them once, at its start.
    writeFileSync(join(data, agent), '#!/bin/sh\n[ "$1" = "--version" ] && echo 2.1.358 && exit 0\nexit 1\n', { mode: 0o755 })
    return `[agents.${agent}]\nbinary = "${join(data, agent)}"\n`
  }).join('') + disabledAgents('opencode', 'grok', 'antigravity', 'copilot'),
})
const { page, context, data, base } = stack
page.setDefaultTimeout(15_000)

const request = async (method, path, body) => {
  const answer = await context.request[method](path, { headers: { origin: base }, data: body })
  assert.ok(answer.ok(), `${method} ${path}: ${answer.status()} ${await answer.text()}`)
  return answer.json()
}
const shot = async (name) => { if (shots) await page.screenshot({ path: join(shots, `${name}.png`), animations: 'disabled' }) }
const frame = page.locator('main .sg-composer-frame')
const field = page.locator('main [data-composer-input]')
const send = page.getByRole('button', { name: 'Envoyer le message', exact: true })
const choice = (value) => page.locator(`main [role=radio][data-choice="${value}"]`)
const chosen = (group) => page.getByRole('radiogroup', { name: group, exact: true }).locator('[aria-checked=true]').getAttribute('data-choice')
const caret = () => page.evaluate(() => document.activeElement?.matches('[data-composer-input], [data-start-field]') ?? false)
/** The field where every one of these pages has it. */
let place
const stands = async (where) => {
  const box = await frame.boundingBox()
  place ??= box
  assert.deepEqual([box.x, box.y, box.width], [place.x, place.y, place.width], `${where}: the field stands elsewhere`)
}

try {
  const settings = await request('get', '/api/me/settings')
  const workspaces = join(data, 'workspaces')
  await mkdir(workspaces)
  await request('patch', '/api/me/settings', { onboarding: { ...settings.onboarding, pending: false }, projectsDir: workspaces })
  const projects = await request('get', '/api/projects')
  const nimbus = projects.find((one) => one.name === 'Nimbus')
  const other = projects.find((one) => one.id !== nimbus.id)

  // 1. A new conversation: one writes at once, and no choice moves the field.
  const draft = `/p/${nimbus.id}/c/new`
  await page.goto(`${draft}?agent=claude`)
  await choice('codex').waitFor()
  await page.waitForFunction(() => document.activeElement?.matches('[data-composer-input]'))
  await stands('a new conversation')
  const { height } = page.viewportSize()
  assert.ok(place.y > height * 0.25 && place.y + place.height < height * 0.75, `in the middle of the page: ${JSON.stringify(place)}`)
  await page.keyboard.type('Un texte qui reste')
  await choice('codex').click()
  assert.equal(await caret(), true, 'a press on an agent leaves the caret in the field')
  await stands('another agent')
  await shot('draft')
  // What a sign in the text calls up has the room above the field, whatever the height of the window.
  const size = page.viewportSize()
  await page.setViewportSize({ width: 1180, height: 640 })
  await page.keyboard.type(' @')
  await page.locator('[data-suggestions] [role=option]').first().waitFor()
  const [list, bar] = await Promise.all([page.locator('[data-suggestions]').boundingBox(), page.locator('main header').boundingBox()])
  assert.ok(list.y >= bar.y + bar.height, `the list goes under the bar: ${JSON.stringify({ list, bar })}`)
  await page.keyboard.press('Escape')
  for (let i = 0; i < 2; i++) await page.keyboard.press('Backspace')
  await page.setViewportSize(size)

  // A name being given survives an Escape, like the message.
  for (const [key, words] of [['[data-start-tree]', 'essai-du-soir'], ['[data-start-topic]', 'Un sujet']]) {
    const typed = page.locator('.start-pop-form input').first()
    for (const again of [false, true]) {
      await page.locator(key).click()
      await page.locator('[data-start-create]').click()
      await typed.waitFor()
      assert.equal(await typed.inputValue(), again ? words : '')
      await typed.fill(again ? '' : words)
      for (let i = 0; i < 2; i++) await page.keyboard.press('Escape')
      await typed.waitFor({ state: 'detached' })
      await page.locator('.start-pop').waitFor({ state: 'detached' })
    }
  }

  // 2. What was chosen is there when one comes back, by the page or by a reload; the text as well.
  const topic = page.locator('[data-start-topic]')
  await topic.click()
  await page.getByRole('option', { name: t('shell.topics.newFor') }).click()
  await page.keyboard.type('Essais')
  await page.keyboard.press('Enter')
  await topic.getByText('Essais', { exact: true }).waitFor()
  await page.getByRole('toolbar').getByRole('link', { name: t('draft.board'), exact: true }).click()
  await page.waitForURL(`**/p/${nimbus.id}/board`)
  await field.waitFor({ state: 'detached' })
  await page.goBack()
  await choice('codex').waitFor()
  assert.equal(await chosen('Agent'), 'claude', 'the address asks for an agent: it wins')
  await page.goto(draft)
  await topic.getByText('Essais', { exact: true }).waitFor()
  assert.equal(await field.inputValue(), 'Un texte qui reste')

  // 3. Home, by the logo: the same field, the projects above it, and what is chosen there stays.
  await page.locator('[data-nav-rail]').getByRole('button', { name: new RegExp(`^${t('start.home')}`) }).click()
  await page.waitForURL('**/home')
  await choice(other.id).click()
  await page.getByRole('heading', { name: t('start.question.project', { project: other.name }) }).waitFor()
  await stands('home')
  await choice('none').click()
  await page.getByRole('heading', { name: t('start.question.discussion') }).waitFor()
  assert.equal(await page.locator('[data-start-tree], [data-start-topic]').count(), 0, 'no worktree nor topic outside a project')
  await stands('home, without a project')
  await shot('home')
  await page.reload()
  await choice('none').waitFor()
  assert.equal(await chosen(t('start.home.projects')), 'none')

  // A window narrowed to a phone has no home: the text goes to a conversation of the same project, and stays there.
  await choice(other.id).click()
  await field.fill('Tapé à l’accueil')
  await page.setViewportSize({ width: 507, height: size.height })
  await page.waitForURL(`**/p/${other.id}/c/new`)
  const written = page.locator('[data-composer-input]:visible')
  await written.waitFor()
  assert.equal(await written.inputValue(), 'Tapé à l’accueil')
  await page.setViewportSize(size)
  // The phone's page leaves and the desktop's comes in a moment later: in between, there is no field to measure.
  await page.waitForFunction((x) => document.querySelector('main .sg-composer-frame')?.getBoundingClientRect().x === x, place.x)
  await stands('back from a narrow window')
  assert.equal(await field.inputValue(), 'Tapé à l’accueil')
  await field.fill('')

  // 4. From a card: it stands in the field with the sentence that hands it over, which one can change. It
  // goes in the project's folder unless a worktree is asked for, which its name is proposed to.
  const { cards = [] } = await request('get', `/api/projects/${nimbus.id}/cards`).then((answer) => (Array.isArray(answer) ? { cards: answer } : answer))
  const card = cards.find((one) => one.columnType !== 'done' && !one.conversations?.some((session) => session.worktreeId))
  assert.ok(card, 'the seed has a card without a worktree')
  await page.goto(`${draft}?agent=claude&card=${card.number}`)
  const tray = page.locator('[data-start-card]')
  await tray.getByText(card.title, { exact: true }).waitFor()
  await stands('from a card')
  const sentence = `${t('draft.card.prompt', { number: card.number }).replace('card:', '#')} `
  assert.equal(await field.inputValue(), sentence, 'what leaves is read before it does')
  assert.equal(await send.isEnabled(), true, 'a card is something to send')
  const root = page.locator('[data-start-tree]').getByText(t('worktree.root.label'), { exact: true })
  await root.waitFor()
  await tray.getByRole('button', { name: t('draft.card.detach') }).click()
  await tray.waitFor({ state: 'detached' })
  await stands('without its card')
  assert.equal(await field.inputValue(), '', 'its sentence goes with it')
  await page.reload()
  await tray.waitFor()
  await field.fill(`${sentence}Commence par les tests.`)
  await tray.getByRole('button', { name: t('draft.card.detach') }).click()
  await tray.waitFor({ state: 'detached' })
  assert.equal(await field.inputValue(), `${sentence}Commence par les tests.`, 'one somebody wrote in stays')
  await field.fill('')
  await page.reload()
  await tray.waitFor()

  // 5. Refused: the field comes back with the text, and what was typed meanwhile.
  await page.route(`**/api/projects/${nimbus.id}/conversations`, async (route) => {
    if (route.request().method() !== 'POST') return route.continue()
    await new Promise((resolve) => { setTimeout(resolve, 700) })
    await route.fulfill({ status: 500, json: { error: { code: 'ui_test_failure', message: 'Refus simulé' } } })
  })
  await field.fill('Vas-y')
  await field.press('Enter')
  await page.keyboard.type('et ensuite')
  assert.equal(await field.inputValue(), 'et ensuite', 'one goes on typing')
  await page.getByRole('alert').getByText('Refus simulé').waitFor()
  await stands('after a refusal')
  assert.equal(await field.inputValue(), 'Vas-y\net ensuite')
  await tray.waitFor()
  await page.unroute(`**/api/projects/${nimbus.id}/conversations`)

  // 6. Sent, in a worktree asked for under the name its card proposes: it is never said to be missing on the way.
  await page.locator('[data-start-tree]').click()
  await page.getByText(t('worktree.new'), { exact: true }).click()
  const branchField = page.getByLabel(t('worktree.branch.label'), { exact: true })
  await branchField.waitFor()
  const branch = await branchField.inputValue()
  assert.match(branch, new RegExp(`/${card.number}-`), 'the name of the card is proposed')
  await page.getByRole('button', { name: t('worktree.create.action'), exact: true }).click()
  await page.locator('[data-start-tree]').getByText(branch, { exact: true }).waitFor()
  await page.evaluate((missing) => {
    window.__missing = 0
    new MutationObserver(() => { if (document.querySelector('main header')?.innerText.includes(missing)) window.__missing++ }).observe(document.body, { childList: true, subtree: true, characterData: true })
  }, t('worktrees.conversation.missing'))
  await field.press('Enter')
  await page.waitForURL(/\/c\/[0-9a-f-]{36}$/)
  await page.locator('main header').getByText(branch, { exact: true }).waitFor()
  assert.equal(await page.evaluate(() => window.__missing), 0)
  const made = await request('get', `/api/conversations/${page.url().split('/').at(-1)}`)
  assert.equal(made.card?.id, card.id)
  assert.ok((await request('get', `/api/projects/${nimbus.id}/worktrees`)).some((one) => one.id === made.worktreeId && one.name === branch))

  // Someone who leaves while the first message goes is not called back; what they typed since waits in its field.
  await page.goto(`${draft}?agent=claude`)
  const slow = `**/api/projects/${nimbus.id}/conversations`
  let created
  await page.route(slow, async (route) => {
    if (route.request().method() !== 'POST') return route.continue()
    await new Promise((resolve) => { setTimeout(resolve, 900) })
    const answer = await route.fetch()
    created = await answer.json()
    await route.fulfill({ response: answer })
  })
  await field.fill('Parti avant la réponse')
  await field.press('Enter')
  await page.keyboard.type('et la suite')
  await page.getByRole('toolbar').getByRole('link', { name: t('draft.board'), exact: true }).click()
  await page.waitForURL(`**/p/${nimbus.id}/board`)
  await page.waitForResponse((answer) => answer.request().method() === 'POST' && answer.url().endsWith(`/projects/${nimbus.id}/conversations`))
  await page.waitForTimeout(400)
  assert.equal(new URL(page.url()).pathname, `/p/${nimbus.id}/board`, 'one stays where one went')
  await page.unroute(slow)
  await page.goto(`/p/${nimbus.id}/c/${(created.conversation ?? created).id}`)
  await field.waitFor()
  assert.equal(await field.inputValue(), 'et la suite')

  // 7. A new project, at the same place. A name that is taken says what is there, and opens it.
  const create = page.getByRole('button', { name: t('projects.create.submit') })
  const name = page.getByLabel(t('start.new.name'), { exact: true })
  await mkdir(join(workspaces, 'carnet'))
  await writeFile(join(workspaces, 'carnet', 'notes.md'), 'Notes\n')
  await page.goto('/projects/new')
  await page.waitForFunction(() => document.activeElement?.matches('[data-start-field]'))
  await stands('a new project')
  await page.keyboard.type('Carnet')
  await page.getByText(t('start.new.taken', { path: join(workspaces, 'carnet') }), { exact: true }).waitFor()
  assert.equal(await create.getAttribute('aria-disabled'), 'true')
  await stands('a name that is taken')
  await page.getByRole('button', { name: t('projects.create.nested.useExisting') }).click()
  assert.equal(await chosen(t('projects.create.mode')), 'existing')
  const folder = page.getByLabel(t('projects.create.workspacePath'), { exact: true })
  assert.equal(await folder.inputValue(), join(workspaces, 'carnet'))
  assert.equal(await name.inputValue(), 'Carnet')

  // 8. A folder found by the start of its name, with the keyboard alone.
  await mkdir(join(workspaces, 'carnet', 'sources'))
  await folder.fill(join(workspaces, 'car'))
  const found = page.locator('.start-found [role=option]')
  await found.filter({ hasText: 'carnet' }).waitFor()
  await folder.press('ArrowDown')
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('ArrowRight')
  await found.filter({ hasText: 'sources' }).waitFor()
  await stands('looking for a folder')
  await shot('new-project')
  await page.keyboard.press('Escape')
  assert.equal(await caret(), true, 'Escape gives the field back, and closes nothing')

  // 9. In a projects folder that is not there yet: made with the project, whose first conversation opens.
  await choice('new').click()
  await chooseProjectsFolder(page, join(data, 'ailleurs'))
  assert.equal(existsSync(join(data, 'ailleurs')), false)
  await name.fill('Station météo')
  await create.click()
  await page.waitForURL(/\/p\/[^/]+\/c\/new$/)
  assert.ok(existsSync(join(data, 'ailleurs', 'station-meteo')))
  await page.waitForFunction(() => document.activeElement?.matches('[data-composer-input]'))
  await stands('the first conversation of a project')

  // 10. A clone shows how far it is, then leads to its project.
  let percent = 43
  await page.route('**/api/projects/clone', (route) => route.fulfill({ status: 202, json: { id: 'one', status: 'running', phase: null, percent: null, error: null, projectId: null } }))
  await page.route('**/api/projects/clone/one', (route) => route.fulfill({ json: { id: 'one', status: percent === 100 ? 'done' : 'running', phase: 'Réception des objets', percent, error: null, projectId: percent === 100 ? nimbus.id : null } }))
  await page.goto('/projects/new?mode=clone')
  await page.waitForFunction(() => document.activeElement?.matches('[data-start-field]'))
  await page.keyboard.type('https://git.example.org/meteo/tuiles.git')
  assert.equal(await page.getByLabel(t('clone.directory'), { exact: true }).inputValue(), 'tuiles')
  await page.keyboard.press('Enter')
  await page.getByText('Réception des objets, 43 %', { exact: true }).waitFor()
  await stands('a clone')
  await shot('clone')
  percent = 100
  await page.waitForURL(`**/p/${nimbus.id}/c/new`)

  // 11. On a tablet, the page opens without calling the keyboard up.
  const tablet = await (await stack.newContext({ viewport: { width: 820, height: 1180 }, hasTouch: true })).newPage()
  await tablet.goto('/projects/new')
  await tablet.locator('[data-start-field]').waitFor()
  assert.equal(await tablet.evaluate(() => document.activeElement === document.body), true)

  assert.deepEqual(stack.errors, [])
  console.log('Starting pages: one field at one place, choices kept, card, refusal, first message, new project.')
} finally {
  await stack.stop()
}
