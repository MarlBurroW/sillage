// Screenshots of the mockup at desktop and phone sizes, failing on console errors.
// Usage: node check.mjs [base-url] [output-directory]
import { mkdir } from 'node:fs/promises'
import { chromium } from 'playwright'

const base = process.argv[2] ?? 'http://127.0.0.1:7503/'
const out = process.argv[3] ?? '/var/tmp/sillage-resources-tab-check'
await mkdir(out, { recursive: true })

const browser = await chromium.launch()
const errors = []
const seed = (state) => Object.entries(state).map(([key, value]) => `localStorage.setItem(${JSON.stringify(`resources.${key}`)}, ${JSON.stringify(JSON.stringify(value))});`).join('')

async function shot(name, { width, height, state = {}, touch = false, path = '', act, full = true }) {
  const context = await browser.newContext({ viewport: { width, height }, hasTouch: touch, isMobile: touch, deviceScaleFactor: 2 })
  await context.addInitScript(`localStorage.clear();${seed(state)}`)
  const page = await context.newPage()
  page.on('console', (message) => { if (message.type() === 'error') errors.push(`${name}: ${message.text()}`) })
  page.on('pageerror', (error) => errors.push(`${name}: ${error}`))
  await page.goto(base + path)
  await page.waitForSelector('#res-consumers')
  await page.waitForTimeout(400)
  if (act) await act(page)
  // The page scrolls inside its own panel: grow the viewport to the panel's height for a full capture.
  if (full) {
    const tall = await page.evaluate(() => Math.max(...[...document.querySelectorAll('.overflow-y-auto')].map((node) => node.scrollHeight)))
    await page.setViewportSize({ width, height: Math.max(height, tall + 80) })
    await page.waitForTimeout(200)
  }
  await page.screenshot({ path: `${out}/${name}.png` })
  console.log(`${name}: ok`)
  await context.close()
}

await shot('now-dark', { width: 1440, height: 900, state: { theme: 'dark' } })
await shot('pressure-dark', { width: 1440, height: 900, state: { theme: 'dark', scenario: 'pressure' } })
await shot('now-light', { width: 1440, height: 900, state: { theme: 'light' } })
await shot('member', { width: 1440, height: 900, state: { theme: 'dark', role: 'member', scenario: 'pressure' } })
await shot('desktop-edition', { width: 1440, height: 900, state: { theme: 'dark', edition: 'desktop' } })
await shot('disk-dialog', { width: 1440, height: 900, full: false, state: { theme: 'dark' }, act: (page) => page.getByRole('button', { name: 'Détail' }).click().then(() => page.waitForTimeout(300)) })
await shot('phone', { width: 390, height: 844, touch: true, path: '?embed=1', state: { theme: 'dark', scenario: 'pressure' } })

await browser.close()
if (errors.length) { console.error(errors.join('\n')); process.exit(1) }
