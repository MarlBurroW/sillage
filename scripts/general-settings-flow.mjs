import assert from 'node:assert/strict'
import { join } from 'node:path'

/** The General page on the settings check's disposable profiles: the language of this device, the account's zone and clock. */
export async function checkGeneral(context, origin, width, profile, shots) {
  const page = await context.newPage()
  page.setDefaultTimeout(15_000)
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  const save = async (action, wanted) => {
    const response = page.waitForResponse((r) => r.url().endsWith('/api/me/settings') && r.request().method() === 'PATCH')
    await action()
    const settings = await (await response).json()
    for (const [key, value] of Object.entries(wanted)) assert.equal(settings[key], value)
  }
  const now = page.getByRole('listitem').filter({ hasText: "Format de l'heure" }).locator('time')
  const zone = page.getByRole('button', { name: /^Fuseau horaire: / })
  await page.goto(`${origin}/settings/general`)
  await page.getByRole('heading', { name: 'Général', exact: true }).waitFor()

  await page.getByRole('radio', { name: 'English', exact: true }).click()
  await page.getByRole('heading', { name: 'General', exact: true }).waitFor()
  await page.getByRole('radio', { name: 'Français', exact: true }).click()
  await page.getByRole('heading', { name: 'Général', exact: true }).waitFor()

  // Half an hour off its neighbours: the clock on screen can only be Kolkata's, which Chromium calls Calcutta.
  await zone.click()
  await page.getByRole('dialog').getByRole('textbox').fill('kolkata')
  await page.screenshot({ animations: 'disabled', path: join(shots, `${profile}-${width}-time-zone.png`) })
  await save(() => page.keyboard.press('Enter'), { timeZone: 'Asia/Calcutta' })
  await page.getByRole('button', { name: 'Fuseau horaire: Kolkata', exact: true }).waitFor()
  await save(() => page.getByRole('radio', { name: '24 h', exact: true }).click(), { clock: '24h' })
  const there = new Intl.DateTimeFormat('fr', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: 'Asia/Kolkata' })
  // The minute may turn while it is read.
  await now.filter({ hasText: new RegExp(`(${there.format(Date.now())}|${there.format(Date.now() + 60_000)})$`) }).waitFor()
  await save(() => page.getByRole('radio', { name: '12 h', exact: true }).click(), { clock: '12h' })
  await now.filter({ hasText: /[AP]M$/i }).waitFor()
  await page.screenshot({ animations: 'disabled', path: join(shots, `${profile}-${width}-general-settings.png`) })
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))

  // The list opens on Kolkata, far from the first choice: « Automatique ».
  await zone.click()
  await page.locator('[data-choice="Asia/Calcutta"]').waitFor()
  await page.getByRole('dialog').getByRole('textbox').press('ArrowDown')
  await save(() => page.keyboard.press('Enter'), { timeZone: null })
  await save(() => page.getByRole('radio', { name: 'Automatique', exact: true }).click(), { clock: null })
  assert.deepEqual(errors, [])
  await page.close()
}
