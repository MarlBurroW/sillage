import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fakeClaude } from './checks/fake-claude.mjs'
import { startStack, t } from './checks/harness.mjs'

// Dictation with the browser's own recognition: offered from the microphone to an administrator and
// to any other account, kept on the device, switched in the settings, and absent where the browser
// cannot. The recognition is a stand-in: headless Chromium has the interface and no service.

const shots = process.env.SILLAGE_SHOTS ?? join(tmpdir(), 'sillage-browser-dictation')
await mkdir(shots, { recursive: true })

// The host's Claude account has no place here, nor in the captures.
const claude = await mkdtemp(join(tmpdir(), 'sillage-claude-'))
const cli = await fakeClaude(claude)
const stack = await startStack({ config: cli.config, env: cli.env })
try {
  const { page, base } = stack
  await page.context().addInitScript(() => {
    if (sessionStorage.getItem('without')) {
      delete window.webkitSpeechRecognition
      delete window.SpeechRecognition
      return
    }
    window.SpeechRecognition = window.webkitSpeechRecognition = class {
      start() {
        window.recognition = this
        setTimeout(() => {
          if (window.refused) { this.onerror({ error: window.refused }); this.onend() } else this.onstart()
        }, 50)
      }
      stop() { setTimeout(() => this.onend?.(), 50) }
      abort() {}
      hears(...texts) { this.onresult({ results: texts.map((transcript) => [{ transcript }]) }) }
    }
  })
  const project = (await (await page.request.get(`${base}/api/projects`)).json()).find((entry) => entry.name === 'Nimbus')
  const draft = `/p/${project.id}/c/new?agent=claude`
  const field = page.locator('[data-composer-input]')
  const dictate = page.getByRole('button', { name: t('composer.dictate.start'), exact: true })
  const stop = page.getByRole('button', { name: t('composer.dictate.stop'), exact: true })
  const idle = page.locator(`button[aria-label="${t('composer.dictate.start')}"][aria-busy=false]`)
  const dialog = page.getByRole('dialog')
  const says = (...texts) => page.evaluate((heard) => window.recognition.hears(...heard), texts)
  const written = (text) => page.waitForFunction((wanted) => document.querySelector('[data-composer-input]').value === wanted, text)
  const shot = (name) => page.screenshot({ path: join(shots, `${name}.png`), animations: 'disabled' })
  const fits = async () => assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'the page scrolls sideways')

  // Any account may use its own browser: it is no provider of the instance.
  const asMember = async (route) => {
    const response = await route.fetch()
    const body = await response.json()
    await route.fulfill({ response, json: body.user ? { ...body, user: { ...body.user, isAdmin: false } } : { ...body, isAdmin: false } })
  }
  await page.route('**/api/auth/me', asMember)
  await page.goto(draft)
  await dictate.click()
  await dialog.getByText(t('voice.browser.offer', { company: 'Google' })).waitFor()
  await shot('member')
  await page.keyboard.press('Escape')
  await page.unroute('**/api/auth/me', asMember)

  // From the microphone to the first words in one choice.
  await page.reload()
  await field.fill('Alors ')
  await dictate.click()
  await dialog.getByRole('combobox', { name: t('voice.connect.provider.listening') }).click()
  await page.getByRole('option', { name: new RegExp(`^${t('voice.browser.title')}`) }).click()
  // The one spoken, whatever the interface's: French here, and English to be heard.
  await dialog.getByRole('combobox', { name: t('voice.option.language') }).click()
  await page.getByRole('option', { name: 'English', exact: true }).click()
  await dialog.getByRole('combobox', { name: t('voice.option.language') }).filter({ hasText: 'English' }).waitFor()
  await shot('choice')
  await dialog.getByRole('button', { name: t('voice.browser.use'), exact: true }).click()
  await stop.waitFor()
  await page.getByText(t('composer.dictate.listening', { language: 'English' })).waitFor()
  assert.match(await page.evaluate(() => window.recognition.lang), /^en-/)
  await says('ajoute un')
  await written('Alors ajoute un')
  await says('ajoute un bouton')
  await shot('dictating')
  await stop.click()
  await idle.waitFor()
  assert.equal(await field.inputValue(), 'Alors ajoute un bouton')

  // It stays on this device, and the next dictation asks for nothing.
  await field.fill('')
  await page.reload()
  await dictate.click()
  await stop.waitFor()
  await says('encore')
  await written('encore')
  await page.keyboard.press('Escape')
  await idle.waitFor()
  assert.equal(await field.inputValue(), 'encore')

  // A browser without its service says so, and leaves the field alone.
  await page.evaluate(() => { window.refused = 'network' })
  await dictate.click()
  await page.getByText(t('composer.dictate.browserFailed')).waitFor()
  assert.equal(await field.inputValue(), 'encore')
  await idle.waitFor()

  // Its switch is there with nothing else set up.
  await page.goto('/settings/voix')
  const choice = page.getByRole('switch', { name: t('voice.browser.row') })
  assert.equal(await choice.getAttribute('aria-checked'), 'true')
  await shot('settings')
  await page.setViewportSize({ width: 390, height: 844 })
  await fits()
  await shot('settings-phone')
  await choice.click()
  await page.goto(draft)
  await field.fill('')
  await dictate.click()
  await dialog.getByRole('heading', { name: t('voice.connect.title.dictation') }).waitFor()
  await fits()
  await shot('choice-phone')
  // A sheet there, that gives way to the words: they and the button that stops them hold in the width.
  await dialog.getByRole('combobox', { name: t('voice.connect.provider.listening') }).click()
  await page.getByRole('option', { name: new RegExp(`^${t('voice.browser.title')}`) }).click()
  await dialog.getByRole('button', { name: t('voice.browser.use'), exact: true }).click()
  await stop.waitFor()
  await dialog.waitFor({ state: 'detached' })
  await says('ajoute un bouton pour exporter la liste')
  await written('ajoute un bouton pour exporter la liste')
  await shot('dictating-phone')
  await fits()
  const { x, width, height } = await stop.boundingBox()
  // As the composer sizes it: 44 px high, and a little less wide on the narrowest phones.
  assert.ok(x >= 0 && x + width <= 390 && width >= 40 && height >= 44, `stop: ${x}, ${width}x${height}`)
  await stop.click()
  await idle.waitFor()

  // Nothing of it where the browser cannot, even once chosen on this device.
  await page.evaluate(() => { localStorage.setItem('sillage.dictation', 'browser'); sessionStorage.setItem('without', '1') })
  await page.reload()
  await dictate.click()
  await dialog.getByRole('combobox').click()
  await page.getByRole('option').first().waitFor()
  assert.equal(await page.getByRole('option', { name: new RegExp(`^${t('voice.browser.title')}`) }).count(), 0)
  await page.goto('/settings/voix')
  await page.getByRole('button', { name: t('voice.connect.title.dictation') }).waitFor()
  assert.equal(await choice.count(), 0)

  assert.deepEqual(stack.errors, [])
  console.log(`Browser dictation works (captures in ${shots})`)
} finally {
  await stack.stop()
  await rm(claude, { recursive: true, force: true })
}
