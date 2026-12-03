// Renders the toolbar icons from the Sillage mark: in the wake gradient of Sillage's default
// theme while the browser is available to agents, grey while it is not. Mid-light colours, so
// both read on light and dark toolbars. Run after changing the mark; the PNGs are committed.
import { mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'

const out = join(dirname(fileURLToPath(import.meta.url)), '../static/icons')
const MARK = `<path d="M4 79C28 79 20 21 46 21H59C35 21 43 79 17 79Z"/>
<path d="M23 79C47 79 39 21 65 21H78C54 21 62 79 36 79Z"/>
<path d="M42 79C66 79 58 21 84 21H97C73 21 81 79 55 79Z"/>`
const GRADIENT = '<defs><linearGradient id="wake" x1="0" y1="1" x2="1" y2="0"><stop offset="0" stop-color="oklch(0.62 0.19 318)"/><stop offset="1" stop-color="oklch(0.64 0.19 358)"/></linearGradient></defs>'
const VARIANTS = { on: { fill: 'url(#wake)', defs: GRADIENT }, off: { fill: '#8a848c', defs: '' } }

mkdirSync(out, { recursive: true })
const browser = await chromium.launch()
const page = await browser.newPage({ deviceScaleFactor: 1 })
for (const [name, { fill, defs }] of Object.entries(VARIANTS)) {
  for (const size of [16, 32, 48, 128]) {
    await page.setViewportSize({ width: size, height: size })
    await page.setContent(`<style>html,body{margin:0;background:transparent}</style>
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="${size}" height="${size}" fill="${fill}">${defs}${MARK}</svg>`)
    await page.locator('svg').screenshot({ path: join(out, `${name}-${size}.png`), omitBackground: true })
  }
}
await browser.close()
