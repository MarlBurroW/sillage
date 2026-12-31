import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fakeClaude } from './checks/fake-claude.mjs'
import { startStack, t } from './checks/harness.mjs'

// A refusal moves the session to a fallback model: the composer names the model that answers, keeps
// it through another setting, goes back or keeps it for good, on a computer and on a phone.
const root = join(import.meta.dirname, '..')
const shots = join(root, '.artifacts')
const require = createRequire(join(root, 'apps/server/package.json'))
const folder = await mkdtemp(join(tmpdir(), 'sillage-model-fallback-ui-'))
const cli = await fakeClaude(folder)
let stack
try {
  await mkdir(shots, { recursive: true })
  stack = await startStack({ config: cli.config, env: cli.env })
  const Sqlite = require('better-sqlite3')
  const db = new Sqlite(join(stack.data, 'data/sillage.db'))
  const workspace = join(folder, 'nimbus')
  await mkdir(workspace)
  const { id: projectId } = db.prepare('SELECT id FROM projects WHERE name = ?').get('Nimbus')
  db.prepare('UPDATE projects SET workspace_path = ? WHERE id = ?').run(workspace, projectId)
  const { id } = db.prepare("SELECT id FROM conversations WHERE project_id = ? AND agent = 'claude' AND worktree_id IS NULL AND archived_at IS NULL LIMIT 1").get(projectId)
  // The seeded native session exists nowhere: the fake starts its own.
  db.prepare("UPDATE conversations SET agent_session_id = NULL, status = 'idle', config = json_set(config, '$.model', 'default', '$.effort', 'medium') WHERE id = ?").run(id)
  const savedModel = () => JSON.parse(db.prepare('SELECT config FROM conversations WHERE id = ?').get(id).config).model

  const { page } = stack
  const chip = page.locator('.composer-model')
  const stay = t('composer.fallback.stay', { model: 'Opus 5' })
  const leave = t('composer.fallback.leave', { model: 'Opus 5.6' })
  const send = async (on, text) => {
    const field = on.locator('textarea[data-composer-input]')
    await field.fill(text)
    await field.press('Control+Enter')
    if (await field.inputValue()) await field.press('Enter')
  }
  await page.goto(`/p/${projectId}/c/${id}`)
  await chip.waitFor()
  assert.equal(await page.locator('[data-stand-in]').count(), 0)

  await send(page, 'FLAGGED question')
  await page.locator('.composer-model[data-stand-in]').waitFor({ timeout: 20_000 })
  await page.waitForFunction(() => /^Opus 5(?!\.)/.test(document.querySelector('.composer-model')?.innerText ?? ''), null, { timeout: 10_000 })
  await chip.click()
  const notice = page.locator('[data-stand-in-notice]')
  await notice.waitFor()
  assert.match(await notice.innerText(), /Opus 5\.6.*biologie.*Opus 5/s)
  await page.waitForTimeout(400)
  await page.screenshot({ path: join(shots, 'model-fallback-desktop.png') })

  // Another setting leaves the fallback alone. The slider is a native range or a Radix one: both take arrows.
  await page.locator('.set-effort [role="slider"], .set-effort input[type="range"]').first().press('ArrowRight')
  await page.waitForTimeout(1500)
  assert.equal(await page.locator('.composer-model[data-stand-in]').count(), 1)

  await notice.getByRole('button', { name: leave }).click()
  await page.locator('.composer-model:not([data-stand-in])').waitFor()
  assert.equal(await notice.count(), 0)
  assert.equal(savedModel(), 'default')
  await page.keyboard.press('Escape')

  // On a phone, where the chip opens every setting.
  for (let i = 0; i < 100 && db.prepare('SELECT status FROM conversations WHERE id = ?').get(id).status !== 'idle'; i++) await page.waitForTimeout(100)
  await send(page, 'FLAGGED again')
  await page.locator('.composer-model[data-stand-in]').waitFor({ timeout: 20_000 })
  const phone = await stack.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
  const small = await phone.newPage()
  await small.goto(`/p/${projectId}/c/${id}`)
  const phoneChip = small.locator('.composer-chip[data-stand-in]')
  // At rest the phone's composer is the field alone: its settings come with the keyboard.
  await small.locator('textarea[data-composer-input]').tap()
  await phoneChip.waitFor({ timeout: 8000 })
  await phoneChip.click()
  const phoneNotice = small.locator('[data-stand-in-notice]')
  await phoneNotice.waitFor()
  await small.waitForTimeout(500)
  await small.screenshot({ path: join(shots, 'model-fallback-phone.png') })
  await phoneNotice.getByRole('button', { name: stay }).click()
  await small.locator('.composer-chip:not([data-stand-in])').first().waitFor({ state: 'attached' })
  await page.locator('.composer-model:not([data-stand-in])').waitFor()
  for (let i = 0; i < 50 && savedModel() !== 'claude-opus-5'; i++) await page.waitForTimeout(100)
  assert.equal(savedModel(), 'claude-opus-5')
  await page.waitForFunction(() => /^Opus 5(?!\.)/.test(document.querySelector('.composer-model')?.innerText ?? ''), null, { timeout: 10_000 })
  assert.deepEqual(stack.errors, [])
  db.close()
  console.log('model fallback: desktop and phone OK')
} catch (error) {
  for (const [index, open] of (stack?.browser?.contexts().flatMap((context) => context.pages()) ?? []).entries()) await open.screenshot({ path: join(shots, `model-fallback-failure-${index}.png`) }).catch(() => {})
  throw error
} finally {
  await stack?.stop()
  await rm(folder, { recursive: true, force: true })
}
