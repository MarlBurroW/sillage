// Renders the toolbar icons from the Sillage mark: coloured while the browser is available to
// agents, grey while it is not. Run after changing the mark; the PNGs are committed.
import { mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'

const out = join(dirname(fileURLToPath(import.meta.url)), '../static/icons')
const MARK = `<path d="M4 79C28 79 20 21 46 21H59C35 21 43 79 17 79Z"/>
<path d="M23 79C47 79 39 21 65 21H78C54 21 62 79 36 79Z"/>
<path d="M42 79C66 79 58 21 84 21H97C73 21 81 79 55 79Z"/>`
const VARIANTS = { on: '#535cda', off: '#8a8da0' }

mkdirSync(out, { recursive: true })
const browser = await chromium.launch()
const page = await browser.newPage({ deviceScaleFactor: 1 })
for (const [name, color] of Object.entries(VARIANTS)) {
  for (const size of [16, 32, 48, 128]) {
    await page.setViewportSize({ width: size, height: size })
    await page.setContent(`<style>html,body{margin:0;background:transparent}</style>
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="${size}" height="${size}" fill="${color}">${MARK}</svg>`)
    await page.locator('svg').screenshot({ path: join(out, `${name}-${size}.png`), omitBackground: true })
  }
}
await browser.close()
