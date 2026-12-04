// Renders the Chrome Web Store's graphics: the store icon (the mark at 96 px in a 128 px square, as
// the store asks), the small promo tile, which the store cannot localize, and two 1280 × 800
// screenshots of the built extension's own pages (the frame on a tab an agent holds, the link
// page) with a stand-in for the `chrome` API. The Settings screenshot comes from
// `scripts/user-browser-ui-check.mjs`. Run after `build.mjs`; writes to the website's `extension/`
// folder, where the listing's fill script fetches them from (`store/listing.md`).
import { once } from 'node:events'
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { dirname, extname, join, normalize } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { chromium } from 'playwright'
import { popupChromeStub } from '../../../scripts/extension-popup-stub.mjs'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const out = join(root, '../../site/extension')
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
await page.close()

// The built extension, served as Chrome would load its pages: module scripts need http.
const dist = join(root, 'dist')
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.json': 'application/json', '.woff2': 'font/woff2' }
const server = createServer(async (request, response) => {
  const path = normalize(decodeURIComponent(new URL(request.url, 'http://x').pathname)).replace(/^([/\\])+/, '')
  try {
    response.writeHead(200, { 'content-type': TYPES[extname(path)] ?? 'application/octet-stream' }).end(await readFile(join(dist, path)))
  } catch {
    response.writeHead(404).end()
  }
}).listen(0, '127.0.0.1')
await once(server, 'listening')
const base = `http://127.0.0.1:${server.address().port}`
const messages = JSON.parse(readFileSync(join(dist, '_locales/en/messages.json'), 'utf8'))
const shot = { viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1, colorScheme: 'light' }

// An agent's tab: the user's own site, framed in Sillage's colours, with the pill to take it back.
const tab = await browser.newPage(shot)
await tab.addInitScript(() => { window.chrome = { runtime: { sendMessage: async () => {} } } })
await tab.goto(`${base}/popup.html`)
await tab.evaluate(async ({ session, takeBack }) => {
  document.head.innerHTML = '<style>html,body{width:auto;margin:0;background:#f6f7f9;font:15px/1.5 system-ui,sans-serif;color:#1d2330}header{display:flex;align-items:center;justify-content:space-between;padding:18px 48px;background:#fff;border-bottom:1px solid #e3e6eb}header b{font-size:18px;color:#0f5f4a}nav a{margin-left:28px;color:#4a5363;text-decoration:none}main{max-width:900px;margin:48px auto;padding:0 32px}h1{font-size:28px;margin:0 0 6px}p{color:#5b6475;margin:0 0 28px}table{width:100%;border-collapse:collapse;background:#fff;border:1px solid #e3e6eb;border-radius:10px;overflow:hidden}th,td{text-align:left;padding:14px 20px;border-bottom:1px solid #eef0f3}th{font-size:13px;color:#6b7383;background:#fafbfc}td:last-child{text-align:right}a.pdf{color:#0f5f4a;font-weight:600;text-decoration:none}</style>'
  const rows = [['December 2026', 'INV-2026-12', '€84.20'], ['November 2026', 'INV-2026-11', '€91.75'], ['October 2026', 'INV-2026-10', '€78.40'], ['September 2026', 'INV-2026-09', '€62.10'], ['August 2026', 'INV-2026-08', '€58.90']]
  document.body.innerHTML = `<header><b>Northwind Energy</b><nav><a>Contracts</a><a>Invoices</a><a>Meter readings</a><a>Account</a></nav></header><main><h1>Your invoices</h1><p>Download the invoices of your electricity contract.</p><table><thead><tr><th>Period</th><th>Invoice</th><th>Amount</th><th></th></tr></thead><tbody>${rows.map(([period, id, amount]) => `<tr><td>${period}</td><td>${id}</td><td>${amount}</td><td><a class="pdf">Download PDF</a></td></tr>`).join('')}</tbody></table></main>`
  const { overlayInPage } = await import('/page.js')
  const { oklchHex } = await import('/color.js')
  // The colours the extension's worker computes for Sillage's default hue.
  overlayInPage(true, session, takeBack, { from: oklchHex(0.66, 0.18, 318), to: oklchHex(0.66, 0.18, 358), ground: oklchHex(0.2, 0.02, 318) })
}, { session: 'Gather this quarter’s invoices', takeBack: messages.takeBack.message })
await tab.waitForTimeout(1500)
await tab.screenshot({ path: join(out, 'screenshot-1-agent-tab.png') })
await tab.close()

// The page Sillage opens to link a browser installed from the store.
const link = await browser.newPage(shot)
await link.addInitScript(popupChromeStub, { state: { local: {}, session: {} }, messages, tabs: {} })
await link.goto(`${base}/link.html#instance=https%3A%2F%2Fsillage.example.com&ticket=${'k'.repeat(32)}`)
await link.locator('#confirm-view').waitFor()
await link.evaluate(() => document.fonts.ready)
await link.screenshot({ path: join(out, 'screenshot-2-link.png') })
await link.close()

server.close()
await browser.close()
console.log(out)
