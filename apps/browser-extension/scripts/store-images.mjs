// Renders the Chrome Web Store's graphics from the Sillage mark: the store icon (the mark at 96 px
// in a 128 px square, as the store asks) and the small promo tile, which the store cannot localize.
// Screenshots are real captures, taken separately. Writes to `store/images/`; the PNGs are committed.
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { chromium } from 'playwright'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const out = join(root, 'store/images')
const font = pathToFileURL(join(root, 'static/fonts/archivo-latin.woff2')).href
const MARK = `<path d="M4 79C28 79 20 21 46 21H59C35 21 43 79 17 79Z"/>
<path d="M23 79C47 79 39 21 65 21H78C54 21 62 79 36 79Z"/>
<path d="M42 79C66 79 58 21 84 21H97C73 21 81 79 55 79Z"/>`
// The toolbar icon's wake, so the store and the toolbar show the same mark.
const GRADIENT = '<defs><linearGradient id="wake" x1="0" y1="1" x2="1" y2="0"><stop offset="0" stop-color="oklch(0.62 0.19 318)"/><stop offset="1" stop-color="oklch(0.64 0.19 358)"/></linearGradient></defs>'
const mark = (size) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="${size}" height="${size}" fill="url(#wake)">${GRADIENT}${MARK}</svg>`

const TILE = `<!doctype html><html><head><style>
@font-face { font-family: 'Archivo'; src: url('${font}') format('woff2'); font-weight: 100 900; font-stretch: 62% 125%; }
html, body { margin: 0; width: 440px; height: 280px; }
body { display: flex; align-items: center; gap: 26px; padding: 0 40px; box-sizing: border-box; overflow: hidden;
  background: radial-gradient(120% 140% at 0% 100%, oklch(0.3 0.08 318 / .55), transparent 60%), #0a1220;
  font-family: 'Archivo', sans-serif; color: #f2f0f5; }
svg { flex: none; }
h1 { margin: 0; font-size: 46px; font-weight: 650; font-stretch: 112%; letter-spacing: -.02em; line-height: 1; }
p { margin: 12px 0 0; font-size: 17px; line-height: 1.35; color: #b9b3c2; }
</style></head><body>${mark(104)}<div><h1>Sillage</h1><p>Your coding agents,<br>in your own browser</p></div></body></html>`

mkdirSync(out, { recursive: true })
const browser = await chromium.launch()
const page = await browser.newPage({ deviceScaleFactor: 1 })
await page.setViewportSize({ width: 128, height: 128 })
await page.setContent(`<style>html,body{margin:0;background:transparent}div{width:128px;height:128px;display:grid;place-items:center}</style><div>${mark(96)}</div>`)
await page.locator('div').screenshot({ path: join(out, 'icon-128.png'), omitBackground: true })
await page.setViewportSize({ width: 440, height: 280 })
// A file page, so the font loads from the extension's own copy.
const tile = join(out, '.tile.html')
writeFileSync(tile, TILE)
await page.goto(pathToFileURL(tile).href)
await page.evaluate(() => document.fonts.ready)
await page.screenshot({ path: join(out, 'promo-small-440x280.png') })
rmSync(tile)
await browser.close()
console.log(out)
