// Screenshots of the mockup at every step, desktop and phone, failing on console errors.
// Usage (from apps/web): node ../../docs/prototypes/storage-settings/check.mjs [base-url] [output-directory]
import { mkdir } from 'node:fs/promises'
import { chromium } from 'playwright'

const base = process.argv[2] ?? 'http://127.0.0.1:7504/'
const out = process.argv[3] ?? '/var/tmp/sillage-storage-settings-check'
await mkdir(out, { recursive: true })
const browser = await chromium.launch()
const errors = []
const seed = (state) => Object.entries(state).map(([key, value]) => `localStorage.setItem(${JSON.stringify(`storage.${key}`)}, ${JSON.stringify(JSON.stringify(value))});`).join('')

async function shot(name, { width, height, state = {}, touch = false, path = '', act, full = true }) {
  const context = await browser.newContext({ viewport: { width, height }, hasTouch: touch, isMobile: touch, deviceScaleFactor: 2 })
  await context.addInitScript(`localStorage.clear();${seed(state)}`)
  const page = await context.newPage()
  page.on('console', (message) => { if (message.type() === 'error') errors.push(`${name}: ${message.text()}`) })
  page.on('pageerror', (error) => errors.push(`${name}: ${error}`))
  await page.goto(base + path)
  await page.getByRole('heading', { name: 'Stockage', level: 1, exact: true }).waitFor({ timeout: 60_000 })
  await page.waitForTimeout(300)
  if (act) await act(page)
  if (full) {
    const tall = await page.evaluate(() => Math.max(...[...document.querySelectorAll('.overflow-y-auto')].map((node) => node.scrollHeight)))
    await page.setViewportSize({ width, height: Math.max(height, tall + 60) })
    await page.waitForTimeout(200)
  }
  await page.screenshot({ path: `${out}/${name}.png` })
  console.log(`${name}: ok`)
  await context.close()
}

for (const scenario of ['today', 'moving', 'moved', 'incremental']) await shot(scenario, { width: 1440, height: 900, state: { scenario } })
await shot('today-light', { width: 1440, height: 900, state: { theme: 'light' } })
await shot('desktop-edition', { width: 1440, height: 900, state: { edition: 'desktop', scenario: 'moved' } })
await shot('convert-dialog', { width: 1440, height: 900, full: false, state: { scenario: 'moved' }, act: (page) => page.getByRole('button', { name: 'Planifier la conversion…' }).click().then(() => page.waitForTimeout(300)) })
await shot('phone', { width: 390, height: 844, touch: true, path: '?embed=1', state: { scenario: 'today' } })
await browser.close()
if (errors.length) { console.error(errors.join('\n')); process.exit(1) }
