import assert from 'node:assert/strict'
import { once } from 'node:events'
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { mkdir, readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { extname, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import { AGENT_CAPABILITIES } from '../packages/protocol/src/capabilities.ts'
import { articleFiles } from './site-devblog.mjs'

// Serve the site at the root of an address, as usesillage.dev does, without touching the running application.
const site = fileURLToPath(new URL('../site/', import.meta.url))
const repository = fileURLToPath(new URL('../', import.meta.url))
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.webp': 'image/webp', '.png': 'image/png', '.woff2': 'font/woff2', '.mp4': 'video/mp4', '.vtt': 'text/vtt', '.jpg': 'image/jpeg' }
const server = createServer(async (request, response) => {
  try {
    const pathname = decodeURIComponent(new URL(request.url, 'http://test').pathname)
    const file = resolve(site, pathname.slice(1) || 'index.html')
    if (!file.startsWith(site.endsWith(sep) ? site : site + sep)) throw new Error('Outside site')
    // Read before answering: a missing file must still be able to answer 404.
    const body = await readFile(file)
    // A cold seek needs a byte range, as on Pages. Chromium requests the rest of the film.
    const range = extname(file) === '.mp4' && /^bytes=(\d+)-$/.exec(request.headers.range ?? '')
    if (range) {
      const start = Number(range[1])
      response.writeHead(206, {
        'Content-Type': 'video/mp4',
        'Accept-Ranges': 'bytes',
        'Content-Range': `bytes ${start}-${body.length - 1}/${body.length}`,
        'Content-Length': body.length - start,
      }).end(body.subarray(start))
    } else response.writeHead(200, { 'Content-Type': types[extname(file)] || 'application/octet-stream' }).end(body)
  } catch {
    // Like GitHub Pages: any missing address under the site answers with its 404 page.
    const missing = await readFile(resolve(site, '404.html')).catch(() => 'Not found')
    response.writeHead(404, { 'Content-Type': 'text/html' }).end(missing)
  }
})
server.listen(0, '127.0.0.1')
await once(server, 'listening')
const base = `http://127.0.0.1:${server.address().port}/`
const api = 'https://api.github.com/repos/MarlBurroW/sillage/releases/latest'
const releases = 'https://github.com/MarlBurroW/sillage/releases/'
const packages = ['win-x64.exe', 'mac-arm64.dmg', 'linux-amd64.deb', 'linux-arm64.deb', 'linux-x86_64.AppImage', 'linux-arm64.AppImage']
const release = { tag_name: 'v99.1.0', html_url: `${releases}tag/v99.1.0`, assets: packages.map((suffix) => ({ name: `Sillage-v99.1.0-${suffix}`, size: 99 * 1048576, browser_download_url: `${releases}download/v99.1.0/Sillage-v99.1.0-${suffix}` })) }
const posts = await articleFiles()
const pages = ['index.html', 'features.html', 'agents.html', 'download.html', 'docs.html', 'changelog.html', 'security.html', 'extension-privacy.html', 'devblog.html', ...posts.map(({ page }) => page)]
const diagnostics = []
const assets = new Set()
const internalLinks = new Set()
const screenshots = process.env.SILLAGE_SITE_SHOTS
let browser

async function openPage(file = 'index.html', options = {}, { fallback = false, gate, missing = false } = {}) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, reducedMotion: 'reduce', ...options })
  await context.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: async (text) => { window.copiedCommand = text } } })
  })
  const page = await context.newPage()
  page.on('pageerror', (error) => diagnostics.push(`${file}: ${error.message}`))
  page.on('console', (message) => {
    if (message.type() !== 'error') return
    if (fallback && message.text().includes('net::ERR_FAILED')) return
    // The browser reports the 404 status of a missing page it was asked to open.
    if (missing && message.text().includes('status of 404')) return
    diagnostics.push(`${file}: ${message.text()}`)
  })
  page.on('requestfailed', (request) => {
    // A theme switch or a closing page cancels images still loading (net::ERR_ABORTED); every local
    // asset is fetched again at the end and must answer 200, so a missing file is still caught.
    if (request.url() !== api && request.failure()?.errorText !== 'net::ERR_ABORTED') diagnostics.push(`Request failed: ${request.url()}`)
  })
  await page.route(api, async (route) => {
    if (gate) await gate
    return fallback ? route.abort('failed') : route.fulfill({ json: release })
  })
  await page.goto(new URL(file, base).href)
  await page.evaluate(() => document.fonts.ready)
  return page
}

async function checkPage(page, file, width, colorScheme) {
  assert.equal(await page.locator('h1').count(), 1, `${file}: one main heading`)
  assert.ok((await page.locator('h1').textContent()).trim())
  assert.ok(await page.locator('meta[name="description"]').getAttribute('content'))
  assert.equal(await page.locator('html').getAttribute('data-theme'), colorScheme)
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${file}: horizontal overflow at ${width}px/${colorScheme}`)
  const problems = await page.evaluate(() => {
    const ids = [...document.querySelectorAll('[id]')].map((element) => element.id)
    const duplicateIds = ids.filter((id, index) => ids.indexOf(id) !== index)
    const unnamed = [...document.querySelectorAll('button, input:not([type="hidden"]), select')].filter((element) => {
      if (!element.getClientRects().length || getComputedStyle(element).visibility === 'hidden') return false
      return !(element.getAttribute('aria-label') || element.getAttribute('aria-labelledby') || element.labels?.length || element.textContent.trim() || element.getAttribute('title'))
    }).map((element) => element.outerHTML)
    const unlabelledImages = [...document.querySelectorAll('img')].filter((element) => !element.hasAttribute('alt')).map((element) => element.src)
    return { duplicateIds, unnamed, unlabelledImages }
  })
  assert.deepEqual(problems, { duplicateIds: [], unnamed: [], unlabelledImages: [] }, `${file}: basic accessibility`)
  const menu = page.locator('[data-menu-toggle]')
  // The closed bar is one row: brand, language, theme and actions side by side.
  assert.ok((await page.locator('.topbar').boundingBox()).height < 72, `${file}: the top bar fits one row at ${width}px`)
  if (width <= 850) {
    assert.ok(await page.locator('#site-nav').isHidden())
    await menu.click()
    assert.ok(await page.locator('#site-nav').isVisible())
    await page.keyboard.press('Escape')
    assert.equal(await menu.getAttribute('aria-expanded'), 'false')
    assert.ok(await menu.evaluate((element) => element === document.activeElement))
  } else assert.ok(await menu.isHidden())
  if (screenshots && width !== 320) {
    await mkdir(screenshots, { recursive: true })
    await page.screenshot({ path: `${screenshots}/${file.replace('.html', '')}-${colorScheme}-${width}.png`, fullPage: true })
  }
}

async function checkTheme(page, file, theme) {
  const surfaces = await page.evaluate(() => {
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 1
    const context = canvas.getContext('2d', { willReadFrequently: true })
    const rgba = (color) => {
      context.clearRect(0, 0, 1, 1)
      context.fillStyle = color
      context.fillRect(0, 0, 1, 1)
      return [...context.getImageData(0, 0, 1, 1).data]
    }
    const luminance = ([red, green, blue]) => [red, green, blue].map((channel) => {
      const value = channel / 255
      return value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4
    }).reduce((sum, value, index) => sum + value * [.2126, .7152, .0722][index], 0)
    const selectors = 'body, .topbar, main > section, footer, [role="tabpanel"], .shot, .command, .rows, .facts, .catalog-topics, .catalog-controls, .catalog-search input, .edition-filter select, .package-group, table, dialog[open], .viewer-toolbar'
    return [...document.querySelectorAll(selectors)].filter((element) => element.getClientRects().length).map((element) => {
      const ancestors = []
      for (let current = element; current; current = current.parentElement) ancestors.unshift(current)
      const background = ancestors.reduce((result, current) => {
        const color = rgba(getComputedStyle(current).backgroundColor)
        const opacity = color[3] / 255
        return result.map((channel, index) => color[index] * opacity + channel * (1 - opacity))
      }, [255, 255, 255])
      return { label: element.id || element.className || element.tagName, brightness: luminance(background) }
    })
  })
  for (const surface of surfaces) {
    assert.ok(theme === 'light' ? surface.brightness > .5 : surface.brightness < .16,
      `${file}: ${surface.label} must follow ${theme} theme (background luminance ${surface.brightness.toFixed(3)})`)
  }
  assert.equal(await page.locator('[data-demo], [data-demo-task], [data-demo-step], [data-demo-next], [data-handoff-demo], [data-handoff-play]').count(), 0, `${file}: reconstructed product simulations have been removed`)
  await checkCaptureTheme(page, theme)
  if (file.includes('devblog')) {
    const cover = page.locator('.devblog-cover img').first()
    await cover.evaluate((image) => image.decode())
    assert.ok((await cover.evaluate((image) => image.currentSrc)).endsWith(`-${theme}.svg`), `${file}: cover follows the theme`)
  }
  const intro = page.locator('.page-intro')
  if (await intro.count()) {
    const [scene, subject] = await intro.evaluate((el) => ['::before', '::after'].map((part) => {
      const style = getComputedStyle(el, part)
      return [style.backgroundImage, style.backgroundPositionY, style.animationName]
    }))
    assert.ok(scene[0].includes(`art/signs-${theme}.svg`), `${file}: page heading follows the selected theme`)
    assert.equal(subject[0], scene[0])
    assert.equal(parseFloat(subject[1]) - parseFloat(scene[1]), 60, 'The moving subject matches the landscape')
    assert.equal(scene[2], 'none')
    if (await page.evaluate(() => matchMedia('(prefers-reduced-motion: reduce)').matches)) {
      assert.equal(subject[2], 'none')
    }
  }
}

async function checkSkyTransition(page) {
  const reveal = await page.waitForFunction(() => document.getAnimations().find(
    (animation) => animation.effect?.pseudoElement === '::view-transition-new(root)' && animation.playState === 'running',
  ))
  // Sample the handoff itself. Waiting for the snapshot to disappear would miss a single frame of the old theme.
  const [target, radius] = await reveal.evaluate(async (animation) => {
    const last = animation.effect.getKeyframes().at(-1)
    await animation.finished
    const snapshot = getComputedStyle(document.documentElement, animation.effect.pseudoElement)
    return [parseFloat(last['--echo-radius']), parseFloat(snapshot.getPropertyValue('--echo-radius'))]
  })
  assert.ok(radius >= target - 1, `The sky mask must stay open after the ripple ends (${radius}px vs ${target}px)`)
  await page.waitForFunction(() => !document.documentElement.hasAttribute('data-theme-switching'))
}

async function checkCaptureTheme(page, theme) {
  const images = page.locator('picture img[src*="screenshots/"]:visible')
  for (const image of await images.all()) {
    await image.evaluate(async (element) => { element.loading = 'eager'; await element.decode() })
    assert.ok((await image.evaluate((element) => element.currentSrc)).endsWith(`-${theme}.webp`), 'Real captures follow the selected theme')
  }
}

async function collectResources(page) {
  const references = await page.evaluate(() => ({
    assets: [...document.querySelectorAll('img, source, video, script[src], link[rel="stylesheet"], link[rel="preload"], link[rel="icon"], link[rel="apple-touch-icon"]')].flatMap((element) => ['src', 'srcset', 'poster', 'data-poster', 'href'].flatMap((attribute) => (element.getAttribute(attribute) || '').split(',').map((value) => value.trim().split(/\s+/)[0]).filter(Boolean))),
    links: [...document.querySelectorAll('a[href]')].map((element) => element.getAttribute('href')),
  }))
  for (const reference of references.assets) assets.add(new URL(reference, page.url()).href)
  for (const reference of references.links) {
    const url = new URL(reference, page.url())
    if (url.origin === new URL(base).origin) internalLinks.add(url.href)
  }
}

async function checkDownloads(page) {
  assert.equal(await page.locator('[data-asset]').count(), packages.length)
  for (const suffix of packages) {
    assert.equal(await page.locator(`[data-asset="${suffix}"]`).getAttribute('href'), `${releases}download/v99.1.0/Sillage-v99.1.0-${suffix}`)
    for (const size of await page.locator(`[data-asset-size="${suffix}"]`).all()) assert.equal(await size.textContent(), `99\u00a0${isFrench(page) ? 'Mo' : 'MB'}`, 'Package sizes follow the release')
  }
}

const releaseResolved = (page) => page.waitForFunction((href) => document.querySelector('[data-asset="win-x64.exe"]')?.href === href, `${releases}download/v99.1.0/Sillage-v99.1.0-win-x64.exe`)

async function checkTabs(page, firstId, lastId, nextId) {
  const first = page.locator(`#${firstId}`)
  await first.focus()
  const orientation = await first.locator('..').getAttribute('aria-orientation')
  await page.keyboard.press(orientation === 'vertical' ? 'ArrowDown' : 'ArrowRight')
  assert.equal(await page.locator(`#${nextId}`).getAttribute('aria-selected'), 'true')
  await page.keyboard.press('End')
  assert.equal(await page.locator(`#${lastId}`).getAttribute('aria-selected'), 'true')
  await page.keyboard.press('Home')
  assert.equal(await first.getAttribute('aria-selected'), 'true')
}

// The folder of the page under test: '' for English, 'fr/' for French.
const folderOf = (page) => new URL(page.url()).pathname.slice(1).replace(/[^/]*$/, '')
const isFrench = (page) => folderOf(page) === 'fr/'

async function checkEditionArt(page, theme) {
  const cabins = page.locator('.cabin img')
  assert.equal(await cabins.count(), 2, 'Desktop and Server share the lake')
  for (const illustration of await cabins.all()) {
    await illustration.scrollIntoViewIfNeeded()
    await illustration.evaluate((image) => image.decode())
    assert.ok((await illustration.evaluate((image) => image.currentSrc)).endsWith(`art/cabin-${theme}.svg`))
  }
}

async function checkTraces(page) {
  const paths = page.locator('.hero-trace > g:first-child path')
  await page.locator('.hero-trace').waitFor({ state: 'attached' })
  const width = page.viewportSize().width
  if (width <= 760) assert.equal(await paths.count(), 0, 'Traces stay inside the lake on phones')
  if (width >= 1024) assert.equal(await paths.count(), 6, 'The wake reaches each agent link')
  const tabs = await page.locator('#gallery .tabs').boundingBox()
  const clear = await paths.evaluateAll((items, y) => items.every((path) => path.getBoundingClientRect().bottom + 8 < y), tabs.y)
  assert.ok(clear, `Traces stay clear of the gallery at ${width}px`)
}

async function checkHome(page) {
  // The theme, sail and canvas share one coordinate system.
  const wake = page.locator('canvas[data-wake]')
  assert.equal(await wake.getAttribute('data-wake-ready'), '')
  assert.equal(await wake.getAttribute('aria-hidden'), 'true')
  assert.ok(await wake.evaluate((canvas) => {
    const { data } = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height)
    for (let index = 3; index < data.length; index += 4) if (data[index]) return true
    return false
  }), 'The wake draws its water')
  const lake = page.locator('.lake')
  const bounds = await lake.boundingBox()
  assert.ok(Math.abs(bounds.width / bounds.height - 1000 / 660) < .01, 'The illustration keeps its original proportions')
  const themeName = await page.locator('html').getAttribute('data-theme')
  await lake.locator(`:scope > svg[data-theme="${themeName}"] [data-boat]`).waitFor({ state: 'attached' })
  assert.equal(await lake.getAttribute('aria-hidden'), 'true')
  assert.equal(await lake.locator('[data-night]').isVisible(), themeName === 'dark')
  assert.equal(await lake.locator('[data-day]').isVisible(), themeName === 'light')
  await checkTraces(page)
  assert.ok((await wake.boundingBox()).height < bounds.height * .35)
  if (await page.evaluate(() => matchMedia('(prefers-reduced-motion: reduce)').matches)) {
    const unchanged = await wake.evaluate(async (canvas) => {
      const before = canvas.toDataURL()
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
      return canvas.toDataURL() === before
    })
    assert.ok(unchanged, 'The water stays still under reduced motion')
    assert.ok(await lake.evaluate((el) => !el.getAnimations({ subtree: true }).length))
    assert.equal(await page.locator('.hero-trace [data-pulse]').count(), 0)
  }
  // The capabilities: illustrated tiles whose links lead to the catalog, and the catalog's names drifting above them.
  const tiles = page.locator('.bento .tile')
  assert.equal(await tiles.count(), 7, 'Six capabilities and the way to the catalog')
  assert.equal(await page.locator('.bento .tile-art svg').count(), 6, 'Each capability has its drawing')
  assert.equal(await page.locator('.tile-art [data-zoom], .tile-art img').count(), 0, 'The drawings are diagrams, not captures or interface mock-ups')
  const featureLinks = await page.locator('.tile-links a').evaluateAll((links) => links.map((link) => link.getAttribute('href')))
  assert.equal(new Set(featureLinks).size, featureLinks.length, 'Each tile link names a different feature')
  const catalog = await page.evaluate(async () => {
    const html = await (await fetch('features.html')).text()
    const doc = new DOMParser().parseFromString(html, 'text/html')
    return [...doc.querySelectorAll('[data-feature] .feature-title')].map((title) => {
      const copy = title.cloneNode(true)
      copy.querySelectorAll('.edition-label').forEach((label) => label.remove())
      return copy.textContent.replace(/\s+/g, ' ').trim()
    })
  })
  const drifting = await page.locator('.current').evaluateAll((rows) => rows.map((row) => [...row.children].map((run) => [...run.children].map((name) => name.textContent.replace(/\s+/g, ' ').trim()))))
  for (const [first, second] of drifting) assert.deepEqual(first, second, 'Each current holds its names twice, for a seamless loop')
  assert.deepEqual(drifting.flatMap(([run]) => run).sort(), [...catalog].sort(), 'The currents name the features of the catalog: run node scripts/site-currents.mjs')
  // The closing tile counts what the tiles leave out, and names the catalog's size.
  const closing = await page.locator('.tile-catalog').textContent()
  assert.ok(closing.includes(String(catalog.length)), 'The closing tile names the number of features')
  assert.ok(closing.includes(String(catalog.length - featureLinks.length)), 'The closing tile counts the features the tiles do not name')
  // Off screen the drawings wait; each starts its story once in view, and the count runs up to the catalog's size.
  const lanes = page.locator('.tile-art').first()
  const playing = () => lanes.evaluate((art) => art.getAnimations({ subtree: true }).filter((animation) => animation.playState === 'running').length)
  if (!await page.evaluate(() => matchMedia('(prefers-reduced-motion: reduce)').matches)) {
    await page.evaluate(() => scrollTo(0, 0))
    await page.waitForFunction(() => !document.querySelector('.tile-art').hasAttribute('data-running'))
    assert.equal(await playing(), 0, 'A drawing off screen waits')
    await lanes.scrollIntoViewIfNeeded()
    await page.waitForFunction(() => document.querySelector('.tile-art').hasAttribute('data-running'))
    assert.ok(await playing() > 0, 'A drawing in view tells its story')
  }
  await page.locator('.tile-catalog').scrollIntoViewIfNeeded()
  await page.waitForFunction((total) => document.querySelector('.tile-figure span').textContent === total, String(catalog.length))
  assert.equal(await page.locator('#how .flow a').count(), 4)
  for (const [selector, pseudo, asset] of [
    ['.flow a', '::before', `art/route-${themeName}.svg`],
    ['.tile-figure i', null, `art/kit-${themeName}.svg`],
  ]) {
    await page.locator(selector).first().scrollIntoViewIfNeeded()
    await page.waitForFunction((target) => document.querySelector(target).closest('[data-art-ready]') !== null, selector)
    const sources = await page.locator(selector).evaluateAll((objects, part) => objects.map((object) => {
      const style = getComputedStyle(object, part)
      return [style.backgroundImage, style.backgroundPosition]
    }), pseudo)
    assert.equal(new Set(sources.map(([, position]) => position)).size, 4)
    assert.ok(sources.every(([image]) => image.includes(asset)), asset)
  }
  const harbour = page.locator('.harbour')
  await harbour.scrollIntoViewIfNeeded()
  await page.locator('.harbour[data-art-ready]').waitFor()
  const layers = await harbour.evaluate((el) => [null, '::before', '::after'].map((part) => {
    const style = getComputedStyle(el, part)
    return [style.backgroundImage, style.backgroundPosition]
  }))
  assert.ok(layers.every(([url]) => url.includes(`art/harbour-${themeName}.svg`)))
  assert.equal(new Set(layers.map(([, position]) => position)).size, 3)
  await page.evaluate(() => scrollTo(0, 0))
  await checkEditionArt(page, themeName)
  const phone = page.viewportSize().width <= 600
  for (const view of ['conversation', 'board', 'code', 'activity', 'usage']) {
    await page.locator(`#tab-${view}`).click()
    assert.ok(await page.locator(`#preview-${view}`).isVisible())
    await checkCaptureTheme(page, themeName)
    const visible = page.locator(`#preview-${view} .shot:visible`)
    const pair = page.viewportSize().width >= 960
    assert.deepEqual(await visible.evaluateAll((buttons) => buttons.map((el) => el.dataset.layout)),
      pair ? ['computer', 'phone'] : [phone ? 'phone' : 'computer'])
    const capture = visible.first().locator('img')
    assert.equal(await capture.evaluate((image) => image.currentSrc.includes('-mobile-')), phone, 'Phones use the real narrow layout')
    if (phone) assert.deepEqual(await capture.evaluate((image) => [image.naturalWidth, image.naturalHeight]), [480, 712])
  }
  await checkTabs(page, 'tab-conversation', 'tab-usage', 'tab-board')
  const trigger = page.locator('#preview-conversation [data-zoom]:visible').first()
  const dialog = page.locator('[data-zoom-dialog]')
  await trigger.locator('img').evaluate((image) => image.decode())
  const theme = await page.locator('html').getAttribute('data-theme')
  assert.ok((await trigger.locator('img').evaluate((image) => image.currentSrc)).endsWith(`-${theme}.webp`), 'Product captures follow the selected theme')
  await trigger.click()
  assert.ok(await dialog.isVisible())
  await checkTheme(page, 'index.html (capture viewer)', theme)
  await dialog.locator('[data-zoom-image]').evaluate((image) => image.decode())
  assert.equal(await dialog.locator('[data-zoom-image]').getAttribute('src'), await trigger.locator('img').evaluate((image) => image.currentSrc))
  assert.ok((await dialog.locator('[data-zoom-title]').textContent()).trim())
  await dialog.locator('[data-zoom-size]').click()
  assert.equal(await dialog.locator('[data-zoom-size]').getAttribute('aria-pressed'), 'true')
  const zoomed = await dialog.locator('[data-zoom-image]').evaluate(async (image) => {
    await image.decode()
    return { url: image.src, width: image.offsetWidth, frame: image.parentElement.clientWidth }
  })
  assert.ok(zoomed.url.endsWith(`hero${phone ? '-mobile' : ''}-2x-${theme}.webp`))
  assert.ok(zoomed.width > zoomed.frame, 'Zoom enlarges the capture even on 1x displays')
  await dialog.locator('.zoom-viewport').evaluate((element) => element.scrollTo(300, 300))
  await dialog.locator('[data-zoom-size]').click()
  assert.equal(await dialog.getAttribute('data-actual-size'), null)
  assert.equal(await dialog.locator('.zoom-viewport').evaluate((element) => element.scrollLeft + element.scrollTop), 0)
  await page.keyboard.press('Escape')
  await dialog.waitFor({ state: 'hidden' })
  assert.ok(await trigger.evaluate((element) => element === document.activeElement), 'Zoom restores focus')
  await trigger.click()
  await page.keyboard.press('ArrowLeft')
  assert.equal(await dialog.locator('[data-zoom-position]').textContent(), '5 / 5')
  await dialog.locator('[data-zoom-next]').click()
  await page.keyboard.press('ArrowRight')
  await page.waitForFunction(() => document.querySelector('[data-zoom-image]').src.includes('/board-'))
  await dialog.locator('[data-zoom-image]').evaluate((image) => image.decode())
  await dialog.locator('[data-zoom-size]').click()
  await page.keyboard.press('ArrowLeft')
  assert.equal(await dialog.locator('[data-zoom-position]').textContent(), '2 / 5', 'Zoomed captures keep the arrow keys for panning')
  await page.keyboard.press('Escape')
  await page.waitForFunction(() => document.activeElement.matches('#preview-board [data-zoom]'))
  assert.equal(await page.locator('#tab-board').getAttribute('aria-selected'), 'true')
  await page.goto(`${base}${folderOf(page)}index.html#preview-usage`)
  assert.ok(await page.locator('#preview-usage').isVisible(), 'Screenshot deep links reveal the correct panel')
}

async function checkSharedCapture() {
  // A phone can receive a computer screenshot link even though the page only
  // shows its narrow layout. A tap zooms into the selected detail on the 2x file.
  const page = await openPage('fr/index.html#preview-board-computer', {
    viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true,
  })
  const viewer = page.locator('.gallery-viewer[open]')
  const image = viewer.locator('[data-zoom-image]')
  await image.waitFor()
  await image.evaluate((img) => img.decode())
  assert.equal(await viewer.getAttribute('data-layout'), 'computer')
  assert.ok(await page.locator('#preview-board-computer').isHidden())
  const box = await image.boundingBox()
  await image.tap({ position: { x: box.width * .72, y: box.height / 2 } })
  await page.waitForFunction(() => {
    const img = document.querySelector('[data-zoom-image]')
    const frame = img.parentElement
    return img.complete && img.src.includes('board-2x-') &&
      Math.abs((frame.scrollLeft + frame.clientWidth / 2) / img.clientWidth - .72) < .02
  })
  await viewer.locator('[data-zoom-size]').tap()
  await viewer.locator('[data-zoom-next]').tap()
  await viewer.locator('[data-view="phone"]').tap()
  await viewer.locator('[data-zoom-share]').tap()
  assert.equal(await page.evaluate(() => window.copiedCommand), base + 'fr/index.html#preview-code-phone')
  await page.reload()
  await viewer.waitFor()
  assert.equal(await viewer.getAttribute('data-layout'), 'phone')
  await viewer.locator('[data-dialog-close]').tap()
  await page.waitForFunction(() => document.activeElement.id === 'preview-code-phone')
  assert.equal(new URL(page.url()).hash, '#preview-code')
  assert.ok((await page.locator('[data-lang-switch]').getAttribute('href')).endsWith('#preview-code'))
  // Pasting a link to a different panel while already on the page can
  // leave the browser at its previous position if the target was hidden.
  await page.evaluate(() => {
    scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' })
    location.hash = 'preview-activity'
  })
  await page.locator('#preview-activity').waitFor()
  await page.waitForFunction(() => {
    const tabs = document.querySelector('#gallery .tabs').getBoundingClientRect()
    return tabs.top >= document.querySelector('.topbar').getBoundingClientRect().bottom && tabs.bottom < innerHeight
  })
  await page.context().close()
}

async function checkDelayedCapture() {
  const page = await openPage('index.html', { viewport: { width: 550, height: 840 } })
  const viewer = page.locator('.gallery-viewer')
  const image = viewer.locator('[data-zoom-image]')
  await page.locator('#preview-conversation [data-zoom]:visible').click()
  await image.waitFor()
  await viewer.locator('[data-zoom-size]').click()
  assert.ok(await image.evaluate(async (img) => {
    await img.decode()
    return img.clientWidth > img.parentElement.clientWidth
  }), 'Zoom enlarges the mobile capture even in a frame wider than 480px')
  let release
  const gate = new Promise((resolve) => { release = resolve })
  await page.route('**/board-mobile-*.webp', async (route) => {
    await gate
    await route.continue()
  })
  await viewer.locator('[data-zoom-next]').click()
  await viewer.locator('[data-zoom-message]').waitFor()
  assert.ok(await image.isHidden(), 'The previous capture never appears with the new title')
  await viewer.locator('[data-zoom-next]').click()
  await image.waitFor()
  release()
  await page.locator('#preview-board .handset img').evaluate((img) => img.decode())
  assert.ok((await image.getAttribute('src')).includes('panel-git-mobile-'), 'A late response cannot replace the active capture')
  await page.context().close()
}

// A native swipe can finish on a non-cancelable touchend. Synthetic touch
// events alone miss that case, and cannot check scrolling or accidental taps.
async function checkSwipes() {
  const page = await openPage('fr/index.html', {
    viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2,
  })
  const session = await page.context().newCDPSession(page)
  const shot = page.locator('.gallery [data-zoom]:visible')
  const dialog = page.locator('.gallery-viewer')
  const viewport = dialog.locator('.zoom-viewport')
  const swipe = async (target, dx, dy = 0) => {
    const box = await target.boundingBox()
    for (let step = 0; step <= 6; step++) {
      const offset = step / 6 - .5
      await session.send('Input.dispatchTouchEvent', {
        type: step ? 'touchMove' : 'touchStart',
        touchPoints: [{ x: box.x + box.width / 2 + offset * dx, y: box.y + box.height / 2 + offset * dy }],
      })
    }
    // Hold the finger still before lifting it. Otherwise this is a fling,
    // and Chromium consumes the next tap to stop the inertia.
    await page.waitForTimeout(140)
    await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  }
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  const lake = page.locator('.lake')
  await lake.locator('[data-boat]').waitFor({ state: 'attached' })
  await swipe(lake, 0, -104)
  await page.waitForFunction(() => scrollY > 0)
  assert.equal(await lake.locator('[data-gust]').count(), 0, 'Scrolling across the sail is not a tap')
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await shot.evaluate((el) => el.scrollIntoView({ block: 'center', behavior: 'instant' }))
  await swipe(shot, -160)
  await page.locator('#preview-board').waitFor()
  assert.ok(await dialog.isHidden())
  await shot.tap()
  await dialog.waitFor()
  await swipe(viewport, -160)
  await page.waitForFunction(() => document.querySelector('[data-zoom-image]').src.includes('/panel-git-mobile-2x-'))
  await dialog.locator('[data-zoom-size]').tap()
  await page.locator('[data-actual-size]').waitFor()
  await swipe(viewport, -160)
  await page.waitForFunction(() => document.querySelector('.zoom-viewport').scrollLeft > 0)
  assert.equal(await dialog.locator('[data-zoom-position]').textContent(), '3 / 5')
  await dialog.locator('[data-dialog-close]').tap()
  await dialog.waitFor({ state: 'hidden' })
  const before = await page.evaluate(() => scrollY)
  await swipe(shot, 8, -120)
  await page.waitForFunction((y) => scrollY > y, before)
  assert.ok(await page.locator('#preview-code').isVisible())
  await page.context().close()
}

async function checkDownloadPage(page) {
  await checkEditionArt(page, await page.locator('html').getAttribute('data-theme'))
  await page.evaluate(() => scrollTo(0, 0))
  const folder = folderOf(page)
  await releaseResolved(page)
  await checkDownloads(page)
  assert.match(await page.locator('.page-intro-meta [href^="changelog.html#v"]').textContent(), /^v\d+\.\d+\.\d+$/, 'The download page names the latest release')
  assert.equal(await page.locator('[aria-labelledby$="-requirements-title"]').count(), 2, 'Both editions list their requirements')
  if (page.viewportSize().width === 390) {
    const first = await page.locator('.package-link').first().boundingBox()
    assert.ok(first.y + first.height <= 844, 'The first download fits the initial phone screen')
  }
  for (const platform of ['mac', 'windows', 'linux', 'all']) {
    await page.locator(`[data-platform="${platform}"]`).click()
    assert.equal(await page.locator(`[data-platform="${platform}"]`).getAttribute('aria-pressed'), 'true')
    for (const group of await page.locator('[data-platform-group]').all()) {
      assert.equal(await group.isVisible(), platform === 'all' || await group.getAttribute('data-platform-group') === platform)
    }
    assert.equal(await page.locator('[data-platform-note]:visible').count(), platform === 'all' ? 6 : 2)
    assert.equal(new URL(page.url()).searchParams.get('platform'), platform === 'all' ? null : platform)
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `Platform filter ${platform} fits the page`)
  }
  const comparison = page.locator('.comparison-scroll')
  assert.ok(await comparison.evaluate((node) => node.scrollWidth <= node.clientWidth), 'Both columns fit without horizontal scrolling')
  await page.goto(`${base}${folder}download.html?platform=linux#install-desktop`)
  assert.equal(await page.locator('[data-platform="linux"]').getAttribute('aria-pressed'), 'true')
  assert.equal(await page.locator('.package-link:visible').count(), 4)
  const copyInstall = page.locator('.install-share button')
  await copyInstall.click()
  assert.equal(await page.evaluate(() => window.copiedCommand), base + folder + 'download.html?platform=linux#install-desktop')
  await checkTabs(page, 'edition-desktop-tab', 'edition-server-tab', 'edition-server-tab')
  await page.locator('#edition-server-tab').click()
  assert.equal(new URL(page.url()).hash, '#install')
  await copyInstall.click()
  assert.equal(await page.evaluate(() => window.copiedCommand), base + folder + 'download.html#install')
  for (const link of await page.locator('[data-lang-switch], [data-lang-menu] a').all()) {
    assert.ok((await link.getAttribute('href')).endsWith('download.html?platform=linux#install'))
  }
  assert.ok(await page.locator('#install-command').isVisible())
  await checkTheme(page, 'download.html (Server)', await page.locator('html').getAttribute('data-theme'))
  await page.locator('[data-copy]').click()
  assert.equal(await page.evaluate(() => window.copiedCommand), (await page.locator('#install-command').textContent()).trim())
  assert.match(await page.locator('#copy-status').textContent(), /cop(ied|ié)/i)
  for (const hash of ['install', 'install-desktop']) {
    await page.goto(`${base}${folder}download.html#${hash}`)
    assert.ok(await page.locator(`#${hash}`).isVisible(), `Deep link selects #${hash}`)
    const tabs = await page.locator('.editions > .tabs').boundingBox()
    assert.ok(tabs.y >= (await page.locator('.topbar').boundingBox()).height && tabs.y < 150,
      'Deep links keep the edition switch visible below the header')
  }
}

async function checkPair(page, first, second, onlyDifferences = false) {
  const matrix = page.locator('.agent-matrix')
  const rows = await matrix.locator('tbody tr').evaluateAll((items) => items.map((row) => ({
    name: row.dataset.capability, hidden: row.hidden, different: row.hasAttribute('data-different'),
    values: [...row.querySelectorAll('td')].map((cell) => cell.hasAttribute('data-supported')),
  })))
  assert.equal(rows.length, 7)
  const expected = rows.map(({ name }) => [AGENT_CAPABILITIES[first][name], AGENT_CAPABILITIES[second][name]])
  assert.deepEqual(rows.map(({ values }) => values), expected, 'The same answers in the chosen order')
  const different = expected.map(([a, b]) => a !== b)
  assert.deepEqual(rows.map((row) => row.different), different)
  assert.deepEqual(rows.map((row) => row.hidden), different.map((value) => onlyDifferences && !value))
  assert.equal(await page.locator('.compare-tools [data-total]').textContent(), String(different.filter(Boolean).length))
  assert.deepEqual(await matrix.locator('select').evaluateAll((fields) =>
    fields.map((field) => [field.value, field.querySelector('option:disabled').value])), [[first, second], [second, first]])
  assert.ok(await matrix.evaluate((table) => table.scrollWidth <= table.clientWidth))
}

async function checkAgentLinks() {
  const page = await openPage('index.html', { viewport: { width: 320, height: 800 } })
  await page.locator('.roster a[href*="?pair="]').click()
  await page.locator('.agent-matrix[data-pair]').waitFor()
  await checkPair(page, 'claude', 'codex')
  await page.locator('.agent-matrix select').first().selectOption('copilot')
  await page.locator('.agent-matrix select').last().selectOption('opencode')
  await page.locator('.compare-tools input').check()
  await checkPair(page, 'copilot', 'opencode', true)
  const path = 'agents.html?pair=copilot,opencode&diff=1#compare'
  await page.locator('.compare-tools .copy-link').click()
  assert.equal(await page.evaluate(() => window.copiedCommand), base + path)
  await page.locator('[data-lang-switch]').click()
  await page.waitForURL(base + 'fr/' + path)
  await checkPair(page, 'copilot', 'opencode', true)
  await page.locator('[data-mode="all"]').click()
  assert.equal(await page.locator('.agent-matrix tbody td:visible').count(), 42)
  assert.equal(new URL(page.url()).search, '')
  await page.locator('[data-mode="pair"]').click()
  await checkPair(page, 'copilot', 'opencode', true)
  await page.locator('[data-mode="all"]').click()
  await page.locator('#agent-tab-grok').click()
  await page.locator('[data-mode="pair"]').click()
  await checkPair(page, 'grok', 'claude')
  await page.evaluate(() => {
    navigator.clipboard.writeText = async () => { throw new Error('Permission denied') }
    document.execCommand = () => false
  })
  const share = page.locator('.compare-tools .copy-link')
  await share.click()
  assert.equal(await page.evaluate(() => String(getSelection())), base + 'fr/agents.html?pair=grok,claude#compare')
  await page.keyboard.press('Escape')
  assert.ok(await share.evaluate((button) => document.activeElement === button))
  await page.locator('.compare-tools .share-status').waitFor({ state: 'hidden' })
  for (const pair of ['codex,codex', 'bad,codex', 'claude,codex,grok']) {
    await page.goto(base + 'agents.html?pair=' + pair + '&diff=1#compare')
    assert.equal(await page.locator('.agent-matrix tbody td:visible').count(), 42)
  }
  await page.context().close()
}

async function checkAgents(page) {
  const folder = folderOf(page)
  // The comparison must follow the same capability switches as the app.
  const matrix = page.locator('.agent-matrix')
  const agents = await matrix.locator('thead a').evaluateAll((links) => links.map((link) => link.hash.slice('#agent-'.length)))
  assert.deepEqual([...agents].sort(), Object.keys(AGENT_CAPABILITIES).sort())
  const capabilities = await matrix.locator('tbody tr').evaluateAll((rows) =>
    rows.map((row) => [row.dataset.capability, [...row.querySelectorAll('td')].map((cell) => cell.hasAttribute('data-supported'))]))
  assert.equal(new Set(capabilities.map(([name]) => name)).size, 7)
  for (const [name, values] of capabilities) {
    assert.deepEqual(values, agents.map((agent) => AGENT_CAPABILITIES[agent][name]), name)
  }
  assert.ok(await matrix.evaluate((table) => table.scrollWidth <= table.clientWidth), 'All six columns fit together')
  await checkTabs(page, 'agent-tab-claude', 'agent-tab-copilot', 'agent-tab-codex')
  for (const agent of agents) {
    await page.locator(`#agent-tab-${agent}`).click()
    assert.ok(await page.locator(`#agent-${agent}`).isVisible())
    assert.equal(new URL(page.url()).hash, `#agent-${agent}`)
    assert.equal(await page.locator('[data-emblem]').getAttribute('href'), `#mark-${agent}`)
    assert.equal(await matrix.locator('[aria-current]').getAttribute('href'), `#agent-${agent}`)
    assert.ok((await page.locator('[data-lang-switch]').getAttribute('href')).endsWith(`#agent-${agent}`))
    await checkTheme(page, `agents.html (${agent})`, await page.locator('html').getAttribute('data-theme'))
  }
  await matrix.locator('[href="#agent-codex"]').click()
  await page.locator('#agent-codex').waitFor()
  assert.equal(await page.locator('#agent-tab-codex').getAttribute('aria-selected'), 'true')
  await page.goto(`${base}${folder}agents.html#agent-opencode`)
  assert.ok(await page.locator('#agent-opencode').isVisible(), 'Agent deep links reveal their panel')
  await page.waitForFunction(() => document.querySelector('.agent-tabs .tabs').getBoundingClientRect().top >= document.querySelector('.topbar').getBoundingClientRect().bottom)
}

async function checkCatalog(page) {
  const folder = folderOf(page)
  const term = (await page.locator('#checkpoints .feature-title').textContent()).split(/\s+/).sort((a, b) => b.length - a.length)[0].toLowerCase()
  const all = await page.locator('[data-feature]').count()
  assert.ok(all >= 50, 'The full catalog contains the documented feature inventory')
  assert.equal(await page.locator('[data-feature]:visible').count(), all)
  const targets = await page.locator('[data-feature]').evaluateAll((rows) =>
    rows.map((row) => [row.id, row.querySelector('.feature-guide')?.pathname]))
  const lang = folder === 'fr/' ? 'fr' : 'en'
  for (const [id, path] of targets) {
    const guide = guideIndex.pages.find(({ slug }) => path === `/${folder}guide/${slug}.html`)
    assert.ok(guide?.[lang].features.includes(id), `#${id}: ${path} should lead to a guide that covers the feature`)
  }
  const topics = await page.locator('[data-feature-category]').evaluateAll((groups) => groups.map((group) => group.id))
  assert.deepEqual(await page.locator('.catalog-topics a').evaluateAll((links) => links.map((link) => link.dataset.category)), topics)
  assert.deepEqual(await page.locator('#feature-topic option').evaluateAll((options) => options.map((option) => option.value)), ['all', ...topics])
  await page.locator('#feature-search').fill(lang === 'fr' ? 'dictee' : 'dictation')
  assert.ok(await page.locator('#dictation .feature-guide').isVisible())
  assert.ok(await page.evaluate(() => !CSS.highlights || CSS.highlights.get('search-match')?.size > 0), 'Search marks the accented spelling')
  await page.locator('#feature-search').press('Escape')
  assert.equal(await page.locator('#feature-search').inputValue(), '')
  await page.locator('#feature-search').fill(term)
  assert.ok(await page.locator('#checkpoints').isVisible())
  assert.equal(await page.locator('#checkpoints').getAttribute('open'), '')
  assert.ok(await page.locator('[data-feature]:visible').count() < all)
  assert.equal(new URL(page.url()).searchParams.get('q'), term)
  await page.locator('[data-clear-search]').click()
  assert.equal(await page.locator('[data-feature]:visible').count(), all)
  await page.locator('#feature-edition').selectOption('desktop')
  assert.equal(await page.locator('[data-feature][data-editions="server"]:visible').count(), 0)
  await page.locator('.catalog-topics [data-category="automation"]').click()
  assert.equal(new URL(page.url()).hash, '#automation')
  assert.equal(await page.locator('#feature-topic').inputValue(), 'automation')
  assert.ok((await page.locator('[data-lang-switch]').getAttribute('href')).endsWith('?edition=desktop#automation'))
  assert.equal(await page.locator('[data-feature-category]:visible').count(), 1)
  await page.goBack()
  assert.equal(await page.locator('#feature-edition').inputValue(), 'desktop')
  assert.ok(await page.locator('[data-feature-category]:visible').count() > 1, 'Back restores the previous catalog category')
  await page.locator('#feature-topic').selectOption('code')
  assert.equal(await page.locator('#code').isVisible(), true)
  assert.equal(await page.locator('.catalog-topics [aria-current]').getAttribute('href'), '#code')
  await page.locator('#feature-search').fill('there is no such feature 98347')
  assert.ok(await page.locator('[data-catalog-empty]').isVisible())
  assert.equal(await page.locator('[data-feature]:visible').count(), 0)
  await page.locator('[data-catalog-empty] [data-reset-filters]').click()
  assert.equal(await page.locator('[data-feature]:visible').count(), all)
  assert.equal(await page.locator('#feature-edition').inputValue(), 'all')
  await page.goto(`${base}${folder}features.html?q=no-match&edition=server#checkpoints`)
  assert.ok(await page.locator('#checkpoints').isVisible())
  assert.equal(await page.locator('#checkpoints').getAttribute('open'), '')
  assert.equal(await page.locator('#feature-search').inputValue(), '')
  assert.equal(await page.locator('#feature-edition').inputValue(), 'all', 'Permanent feature links override incompatible filters')
  assert.ok((await page.locator('[data-lang-menu] a').getAttribute('href')).endsWith('#checkpoints'))
  await page.waitForFunction(() => document.getElementById('checkpoints').getBoundingClientRect().top >= document.querySelector('.catalog-controls').getBoundingClientRect().bottom)
}

async function checkChangelog(page) {
  const folder = folderOf(page)
  const entries = page.locator('.release-entry')
  assert.ok(await entries.count() >= 40, 'The changelog lists the releases')
  assert.equal(await page.locator('.release-latest').count(), 1)
  assert.equal(await entries.first().locator('.release-latest').count(), 1, 'The newest release comes first')
  for (const id of await entries.evaluateAll((items) => items.map((item) => item.id))) assert.match(id, /^v\d+\.\d+\.\d+$/)
  for (const href of await page.locator('.changelog-jump a').evaluateAll((links) => links.map((link) => link.getAttribute('href')))) {
    assert.equal(await page.locator(href.replace(/^#/, '[id="') + '"]').count(), 1, `Month link ${href} has a target`)
  }
  const folded = page.locator('.release-more').first()
  assert.equal(await folded.getAttribute('open'), null)
  await folded.locator('summary').click()
  assert.equal(await folded.getAttribute('open'), '')
  assert.ok(await folded.locator('.release-notes').isVisible())
  const text = await page.locator('.changelog-list').textContent()
  if (isFrench(page)) {
    assert.match(await page.locator('.changelog-stats').textContent(), /^\d+ versions depuis le /)
    assert.equal(await page.locator('.release-language').count(), 0, 'Every release has French notes')
  } else {
    assert.doesNotMatch(text, /\b(Nouveautés|désormais|Comparaison complète|What's Changed)\b/, 'Notes first published in French read in English')
    assert.match(await page.locator('.changelog-stats').textContent(), /^\d+ releases since /)
  }
  // Search: "/" focuses the field; a word keeps the releases that mention it, in the URL too.
  const total = await entries.count()
  const versions = await entries.evaluateAll((items) => items.map((item) => item.id))
  const since = page.locator('#release-since')
  assert.deepEqual(await since.locator('option').evaluateAll((options) => options.map((option) => option.value)), ['', ...versions])
  await since.selectOption(versions[3])
  assert.deepEqual(await page.locator('.release-entry:visible').evaluateAll((items) => items.map((item) => item.id)), versions.slice(0, 3))
  const plotted = await page.locator('.release-days:visible i').evaluateAll((days) =>
    days.reduce((count, day) => count + Number(day.style.getPropertyValue('--releases')), 0))
  assert.equal(plotted, 3, 'Monthly charts reflect the filtered notes')
  assert.ok((await page.locator('[data-lang-switch]').getAttribute('href')).endsWith('?since=' + versions[3]))
  await since.selectOption(versions[0])
  assert.equal(await page.locator('.release-entry:visible').count(), 0)
  assert.ok(await page.locator('[data-changelog-empty] h2').last().isVisible(), 'Latest release is already up to date')
  await page.goBack()
  assert.equal(await since.inputValue(), versions[3])
  await since.selectOption('')
  await page.locator('body').click({ position: { x: 5, y: 5 } })
  await page.keyboard.press('/')
  assert.equal(await page.evaluate(() => document.activeElement?.id), 'release-search')
  await page.keyboard.type('copilot')
  const kept = await page.locator('.release-entry:visible').count()
  assert.ok(kept > 0 && kept < total, `The changelog search keeps the releases that mention a word (${kept} of ${total})`)
  for (const entry of await page.locator('.release-entry:visible').all()) assert.match(await entry.textContent(), /copilot/i)
  assert.equal(new URL(page.url()).searchParams.get('q'), 'copilot')
  await page.keyboard.type(' zzqxw')
  assert.ok(await page.locator('[data-changelog-empty]').isVisible(), 'A search without result says so')
  await page.locator('[data-changelog-empty] [data-reset-search]').click()
  assert.equal(await page.locator('.release-entry:visible').count(), total)
  await page.goto(`${base}${folder}changelog.html?q=copilot`)
  assert.equal(await page.locator('.release-entry:visible').count(), kept, 'A search link opens filtered')
  await page.goto(`${base}${folder}changelog.html#v0.40.0`)
  assert.ok(await page.locator('[id="v0.40.0"]').isVisible(), 'Release links reach their entry')
  assert.ok(await page.locator('[id="v0.40.0"] .release-notes').isVisible(), 'Direct links unfold old notes')
  await page.goto(`${base}${folder}changelog.html?since=${versions[0]}#v0.40.0`)
  assert.ok(await page.locator('[id="v0.40.0"] .release-notes').isVisible(), 'A stale version filter cannot hide a shared release')
  assert.equal(new URL(page.url()).hash, '#v0.40.0')
  assert.equal(await since.inputValue(), '')
}

const guideIndex = JSON.parse(readFileSync(resolve(site, 'guide/index.json'), 'utf8'))

async function checkDocs(page) {
  assert.equal(await page.locator('#start .steps li').count(), 6)
  const paths = await page.locator('a[href*="guide/"]').evaluateAll((links) => links.map((link) => link.pathname))
  for (const path of paths) assert.ok(path.startsWith(`/${folderOf(page)}guide/`), `Guide link changes language: ${path}`)
  // The index of the user guide lists every page, in the order of its sections.
  const guides = await page.locator('.guide-entry').evaluateAll((links) => links.map((link) => link.getAttribute('href')))
  assert.deepEqual(guides, guideIndex.sections.flatMap((section) => section.pages).map((slug) => `guide/${slug}.html`), 'The docs page lists the guide')
  assert.ok(await page.evaluate(() => performance.getEntriesByType('resource').every(({ name }) => !name.endsWith('/guide/search.json'))))
  await page.locator('.guide-search-open').click()
  const input = page.locator('.guide-query input')
  const results = page.locator('#guide-results a')
  await results.first().waitFor()
  assert.equal(await page.locator('.guide-search-status').getAttribute('data-section'), 'start')
  assert.equal(await input.evaluate((field) => document.activeElement === field), true)
  await input.press('ArrowDown')
  assert.equal(await results.nth(1).getAttribute('aria-selected'), 'true')
  await input.fill('nomatchxyz')
  assert.equal(await results.count(), 0)
  assert.equal(await input.getAttribute('aria-activedescendant'), null)
  await input.fill(isFrench(page) ? 'projet' : 'project')
  assert.ok((await results.first().getAttribute('href')).endsWith('/guide/projects.html'))
  assert.equal(await results.first().getAttribute('data-section'), 'projects')
  await input.fill('kanban')
  assert.ok((await results.first().getAttribute('href')).endsWith('/guide/board.html'))
  await input.fill(isFrench(page) ? 'activer l acces a distance' : 'turn on remote access')
  assert.ok((await results.first().getAttribute('href')).includes('/guide/remote-access.html#'))
  await input.press('Escape')
  assert.ok(await page.locator('.guide-search').isHidden())
}

async function checkGuideSearch(folder) {
  const page = await openPage(folder + 'guide/remote-access.html')
  const input = page.locator('.guide-query input')
  const selected = page.locator('#guide-results [aria-selected="true"]')
  const index = base + folder + 'guide/search.json'
  // An unavailable index should leave a route to the topics and allow a retry.
  await page.route(index, (route) => route.fulfill({ json: [] }), { times: 1 })
  await page.keyboard.press('Control+k')
  await page.locator('.guide-search-status').filter({ hasText: /indisponible|unavailable/ }).waitFor()
  assert.equal(await page.locator('.guide-browse').evaluate((a) => a.href), base + folder + 'docs.html#guides')
  await input.press('Escape')
  await page.keyboard.press('Control+k')
  await input.fill(folder ? 'activer l acces a distance' : 'turn on remote access')
  await selected.waitFor()
  const heading = new URL(await selected.getAttribute('href'))
  assert.equal(heading.pathname, new URL(page.url()).pathname)
  assert.ok(heading.hash)
  await input.press('Enter')
  await page.waitForURL(heading.href)
  assert.ok(await page.locator(heading.hash).isVisible())
  assert.ok(await page.locator('.guide-search').isHidden())
  await page.keyboard.press('Control+k')
  await input.fill('kanban')
  await input.press('Enter')
  await page.waitForURL(base + folder + 'guide/board.html')
  assert.ok(await page.evaluate(() => performance.getEntriesByType('resource').every(({ name }) => name.startsWith(location.origin + '/'))),
    'Reading the guide does not contact a third party')
  await page.context().close()
}

/** A guide page: the guide's list marks it, its facts come first, and the switch leads to its translation. */
async function checkGuidePage(page, slug, french, width) {
  // On a phone the list is folded above the page: it opens from its summary.
  if (width <= 850) {
    assert.ok(await page.locator('.guide-nav-side').isHidden(), `guide/${slug}: one list at a time`)
    await page.locator('.guide-nav-fold > summary').click()
  }
  const current = page.locator('.guide-nav-groups a[aria-current="page"]:visible')
  assert.equal(await current.count(), 1, `guide/${slug}: the guide's list marks the page`)
  assert.equal(await current.getAttribute('href'), `${slug}.html`)
  assert.equal(await page.locator('.guide-card .guide-card-meta').count(), 1, `guide/${slug}: who and editions beside the title`)
  assert.equal(await page.locator('[data-lang-switch]').getAttribute('href'), french ? `../../guide/${slug}.html` : `../fr/guide/${slug}.html`, `guide/${slug}: language switch`)
  assert.equal(await page.locator('link[rel="canonical"]').getAttribute('href'), `https://usesillage.dev/${french ? 'fr/' : ''}guide/${slug}.html`)
  assert.equal(await page.locator('link[rel="alternate"][type="text/markdown"]').getAttribute('href'), `${slug}.md`)
  assert.equal(await page.locator('.guide-body .ui-path').filter({ hasText: '{{' }).count(), 0, `guide/${slug}: unresolved label`)
  for (const sample of await page.locator('.guide-body pre').all()) {
    const id = await sample.getAttribute('id')
    await page.locator(`[data-copy="#${id}"]`).click()
    assert.equal(await page.evaluate(() => window.copiedCommand), (await sample.textContent()).trimEnd())
    assert.ok(await sample.evaluate((pre) => pre.scrollWidth <= pre.clientWidth))
  }
}

async function checkGuideChapters() {
  const page = await openPage('fr/features.html#checkpoints', { viewport: { width: 390, height: 844 } })
  await page.locator('#checkpoints .feature-guide').click()
  await page.waitForURL('**/fr/guide/files-editor-git.html#checkpoints-autour-de-chaque-tour')
  const menu = page.locator('.guide-section-fold')
  const toggle = menu.locator('summary')
  await toggle.click()
  await page.keyboard.press('Escape')
  assert.equal(await menu.getAttribute('open'), null)
  await toggle.click()
  await menu.locator('a[href="#editer-un-fichier"]').click()
  assert.equal(await menu.getAttribute('open'), null)
  await page.locator('[data-lang-switch]').click()
  await page.waitForURL('**/guide/files-editor-git.html#edit-a-file')
  await page.waitForFunction(() => document.querySelector(':target').getBoundingClientRect().top >= document.querySelector('.guide-nav').getBoundingClientRect().bottom)
  await page.locator('.guide-card-toggle').click()
  assert.ok(await page.locator('.guide-card-meta').isVisible())
  await page.context().close()
}

async function checkDevblog(folder) {
  const page = await openPage(folder + 'devblog.html')
  const stories = page.locator('.devblog-list h2 a')
  const paths = await stories.evaluateAll((links) => links.map((link) => link.pathname))
  assert.deepEqual(new Set(paths), new Set(posts.map((post) => `/${folder}${post.page}`)))
  const feed = await page.locator('.devblog-masthead a[type="application/atom+xml"]').evaluate(async (link) => {
    const response = await fetch(link)
    const doc = new DOMParser().parseFromString(await response.text(), 'application/xml')
    return [...doc.querySelectorAll('entry link')].map((item) => new URL(item.getAttribute('href')).pathname)
  })
  assert.deepEqual(feed, paths, 'The localized Atom feed follows the index')
  for (const file of ['devblog.html', ...posts.map(({ page }) => page)]) {
    const html = await readFile(resolve(site, folder, file), 'utf8')
    const card = html.match(/property="og:image" content="https:\/\/usesillage.dev\/([^"]+)"/)[1]
    assert.ok(existsSync(resolve(site, card)), `Missing devblog social card: ${card}`)
  }
  await stories.first().click()
  await page.waitForURL(base + paths[0].slice(1))
  const firstChapter = page.locator('[data-devblog-toc] a').first()
  const hash = await firstChapter.getAttribute('href')
  await firstChapter.click()
  await page.waitForURL(`**/${paths[0].slice(1)}${hash}`)
  await page.locator('[data-lang-switch]').click()
  await page.waitForURL(`**/${folder ? '' : 'fr/'}${paths[0].split('/').pop()}${hash}`)
  assert.equal(await page.locator('html').getAttribute('lang'), folder ? 'en' : 'fr')
  await page.context().close()
}

async function checkChapters(page, file) {
  const security = file === 'security.html'
  const ids = security ? ['stays', 'leaves', 'access', 'agents', 'sharing', 'updates', 'report']
    : ['does', 'reads', 'keeps', 'permissions', 'control', 'contact']
  const links = page.locator('.chapter-links a')
  assert.deepEqual(await links.evaluateAll((items) => items.map((item) => item.hash.slice(1))), ids)
  const picker = page.locator('.chapter-nav select')
  const small = page.viewportSize().width <= 1150
  assert.equal(await picker.isVisible(), small)
  const hash = '#' + ids[1]
  if (small) await picker.selectOption(hash)
  else await links.nth(1).click()
  await page.waitForFunction((id) => document.querySelector('.chapter-links a[aria-current]')?.hash === id, hash)
  assert.equal(await picker.inputValue(), hash)
  assert.ok((await page.locator('[data-lang-switch]').getAttribute('href')).endsWith(file + hash))
  if (security) {
    assert.equal(await page.locator('.requests .column-label').first().isVisible(), page.viewportSize().width <= 700)
    assert.ok(await page.locator('.requests').evaluate((table) => table.getBoundingClientRect().right <= innerWidth))
  }
}

// Repository links must name a file that exists, and a heading when they carry an anchor.
const slug = (heading) => heading.trim().toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, '').replace(/\s/g, '-')
function checkRepositoryLink(href) {
  const match = href.match(/^https:\/\/github\.com\/MarlBurroW\/sillage\/(?:blob|tree)\/main\/([^#?]+)(?:#(.+))?$/)
  if (!match) return
  const path = resolve(repository, decodeURIComponent(match[1]))
  assert.ok(existsSync(path), `Repository link to a missing file: ${href}`)
  if (!match[2] || !path.endsWith('.md')) return
  const anchors = readFileSync(path, 'utf8').split('\n').filter((line) => /^#{1,6}\s/.test(line)).map((line) => slug(line.replace(/^#+\s*/, '')))
  assert.ok(anchors.includes(decodeURIComponent(match[2])), `Repository link to a missing heading: ${href}`)
}

async function checkLanguage(page, file, french) {
  const lang = await page.locator('html').getAttribute('lang')
  assert.equal(lang, french ? 'fr' : 'en', `${file}: page language`)
  if (file === '404.html') return
  const name = file === 'index.html' ? '' : file
  const toggle = page.locator('[data-lang-switch]')
  const anchor = file !== 'docs.html' && pages.includes(file) ? new URL(page.url()).hash : ''
  assert.equal(await toggle.getAttribute('href'), (french ? `../${file}` : `fr/${file}`) + anchor, `${file}: language switch`)
  assert.equal(await toggle.getAttribute('hreflang'), french ? 'en' : 'fr')
  assert.equal(await page.locator('link[rel="canonical"]').getAttribute('href'), `https://usesillage.dev/${french ? 'fr/' : ''}${name}`)
  for (const [hreflang, prefix] of [['en', ''], ['fr', 'fr/'], ['x-default', '']]) {
    assert.equal(await page.locator(`link[rel="alternate"][hreflang="${hreflang}"]`).getAttribute('href'), `https://usesillage.dev/${prefix}${name}`, `${file}: ${hreflang} alternate`)
  }
}

try {
  execFileSync(process.execPath, [fileURLToPath(new URL('./site-art.mjs', import.meta.url)), '--check'])
  console.log('PASS both themes built from the same artwork')
  // The French pages must be built from the current English ones, with every text translated.
  try {
    execFileSync(process.execPath, [fileURLToPath(new URL('./site-i18n.mjs', import.meta.url)), '--check'], { stdio: 'pipe' })
  } catch (error) {
    throw new Error(`site/fr is out of date or incomplete:\n${error.stdout}${error.stderr}`)
  }
  console.log('PASS French pages built from the English ones, every text translated')
  try {
    execFileSync(process.execPath, [fileURLToPath(new URL('./site-guide.mjs', import.meta.url)), '--check'], { stdio: 'pipe' })
  } catch (error) {
    throw new Error(`The user guide is out of date or invalid:\n${error.stdout}${error.stderr}`)
  }
  console.log('PASS user guide built from its sources, translations current')
  browser = await chromium.launch({ chromiumSandbox: true })
  for (const folder of ['', 'fr/']) await checkDevblog(folder)
  console.log('PASS devblog index, feeds, social cards and links to the same section in both languages')
  for (const file of pages) {
    for (const width of [1440, 390, 320]) for (const colorScheme of ['light', 'dark']) {
      const page = await openPage(file, { viewport: { width, height: 1000 }, colorScheme })
      await checkPage(page, file, width, colorScheme)
      await checkTheme(page, file, colorScheme)
      if (width === 1440 && colorScheme === 'light') await collectResources(page)
      await page.locator('[data-theme-toggle]').click()
      const switchedTheme = colorScheme === 'light' ? 'dark' : 'light'
      assert.equal(await page.locator('html').getAttribute('data-theme'), switchedTheme)
      await checkTheme(page, file, switchedTheme)
      if (file === 'index.html') await checkHome(page)
      if (file === 'download.html') await checkDownloadPage(page)
      if (file === 'agents.html') await checkAgents(page)
      if (file === 'features.html') await checkCatalog(page)
      if (file === 'changelog.html') await checkChangelog(page)
      if (file === 'docs.html') await checkDocs(page)
      if (file === 'security.html' || file === 'extension-privacy.html') await checkChapters(page, file)
      if (width === 1440 && colorScheme === 'light') await checkLanguage(page, file, false)
      console.log(`PASS ${file} ${width}px ${colorScheme}: layout, accessible controls, navigation, theme, interactions`)
      await page.context().close()
    }
  }

  for (const file of pages) {
    for (const width of [1440, 390, 320]) for (const colorScheme of ['light', 'dark']) {
      const french = `fr/${file}`
      const page = await openPage(french, { viewport: { width, height: 1000 }, colorScheme })
      await checkPage(page, french, width, colorScheme)
      await checkTheme(page, french, colorScheme)
      await checkLanguage(page, file, true)
      if (width === 1440 && colorScheme === 'light') await collectResources(page)
      if (file === 'index.html') await checkHome(page)
      if (file === 'download.html') await checkDownloadPage(page)
      if (file === 'agents.html') await checkAgents(page)
      if (file === 'features.html') await checkCatalog(page)
      if (file === 'changelog.html') await checkChangelog(page)
      if (file === 'docs.html') await checkDocs(page)
      if (file === 'security.html' || file === 'extension-privacy.html') await checkChapters(page, file)
      console.log(`PASS ${french} ${width}px ${colorScheme}: layout, language, theme, interactions`)
      await page.context().close()
    }
  }

  // Every guide page in both languages on a computer, a few on a phone in the dark theme.
  const guideSlugs = guideIndex.pages.map((entry) => entry.slug)
  for (const slug of guideSlugs) {
    for (const french of [false, true]) {
      const file = `${french ? 'fr/' : ''}guide/${slug}.html`
      const phone = guideSlugs.indexOf(slug) % 9 === 0
      for (const [width, colorScheme] of phone ? [[1440, 'light'], [390, 'dark']] : [[1440, 'light']]) {
        const page = await openPage(file, { viewport: { width, height: 1000 }, colorScheme })
        await checkPage(page, file, width, colorScheme)
        await checkTheme(page, file, colorScheme)
        await checkGuidePage(page, slug, french, width)
        if (width === 1440) await collectResources(page)
        await page.context().close()
      }
    }
  }
  console.log(`PASS ${guideSlugs.length} guide pages in English and French: layout, theme, list, language, links`)
  for (const folder of ['', 'fr/']) await checkGuideSearch(folder)
  await checkGuideChapters()
  console.log('PASS local guide search, retry, mobile chapter navigation and translated heading links')

  // The switch leads to the same page in the other language, and back.
  const switching = await openPage('download.html', { viewport: { width: 1440, height: 1000 } })
  await switching.locator('[data-lang-switch]').click()
  await switching.waitForURL('**/fr/download.html')
  assert.equal(await switching.locator('html').getAttribute('lang'), 'fr')
  await switching.locator('[data-lang-switch]').click()
  await switching.waitForURL('**/download.html')
  assert.equal(await switching.locator('html').getAttribute('lang'), 'en')
  await switching.context().close()
  console.log('PASS language switch to the same page and back')

  const choices = await openPage('download.html?platform=linux#install-desktop')
  await choices.locator('#edition-server-tab').click()
  await choices.locator('[data-lang-switch]').click()
  await choices.waitForURL('**/fr/download.html?platform=linux#install')
  assert.ok(await choices.locator('#install-command').isVisible())
  await choices.locator('#edition-desktop-tab').click()
  assert.equal(await choices.locator('.package-link:visible').count(), 4)
  await choices.locator('[data-platform="windows"]').click()
  await choices.locator('[data-lang-menu] a').click()
  await choices.waitForURL('**/download.html?platform=windows#install-desktop')
  assert.equal(await choices.locator('[data-platform-group]:visible').getAttribute('data-platform-group'), 'windows')
  await choices.context().close()
  console.log('PASS edition and platform preserved across languages')

  await checkAgentLinks()
  console.log('PASS agent comparison, filters, share links and languages')

  const navigation = await openPage('index.html', { viewport: { width: 390, height: 844 }, colorScheme: 'light' })
  assert.ok(await navigation.evaluate(() => performance.getEntriesByType('resource').every(({ name }) => !/\/art\/(route|flow|kit)-(light|dark)\.svg$/.test(name))),
    'The offscreen sheets wait for the reader to approach them')
  await navigation.locator('[data-theme-toggle]').click()
  for (const file of ['features.html', 'agents.html', 'docs.html', 'devblog.html', 'changelog.html', 'download.html']) {
    await navigation.locator('[data-menu-toggle]').click()
    const icon = await navigation.locator('#site-nav a').first().evaluate((el) => getComputedStyle(el, '::before').backgroundImage)
    assert.ok(icon.includes('art/nav-dark.svg'), 'Mobile navigation follows the selected theme')
    await navigation.locator(`#site-nav a[href="${file}"]`).click()
    // The menu folds once the new page's script has run.
    await navigation.waitForURL(`**/${file}`)
    await navigation.locator('.topbar[data-enhanced]').waitFor({ state: 'attached' })
    assert.equal(await navigation.locator('html').getAttribute('data-theme'), 'dark', 'Theme persists between pages')
    assert.ok(await navigation.locator('#site-nav').isHidden())
    assert.equal(await navigation.locator('#site-nav [aria-current="page"]').getAttribute('href'), file)
  }
  await navigation.locator('.topbar .brand').click()
  await navigation.waitForURL('**/index.html')
  assert.equal(new URL(navigation.url()).pathname, '/index.html')
  assert.equal(await navigation.locator('#site-nav [aria-current="page"]').count(), 0)
  await navigation.setViewportSize({ width: 667, height: 375 })
  await navigation.evaluate(() => {
    scrollTo(0, 300)
    document.querySelector('[data-menu-toggle]').focus({ preventScroll: true })
  })
  await navigation.keyboard.press('Enter')
  assert.ok(await navigation.locator('#site-nav a').first().evaluate((item) => item === document.activeElement))
  const menuLinks = await navigation.locator('#site-nav a').count()
  for (let i = 1; i < menuLinks; i++) await navigation.keyboard.press('Tab')
  assert.ok(await navigation.locator('#site-nav a').last().evaluate((item) => item === document.activeElement && item.getBoundingClientRect().bottom <= innerHeight))
  await navigation.keyboard.press('Escape')
  assert.equal(await navigation.evaluate(() => scrollY), 300, 'The mobile menu preserves the reading position')
  await navigation.locator('[data-menu-toggle]').click()
  await navigation.setViewportSize({ width: 1440, height: 1000 })
  await navigation.waitForFunction(() => document.querySelector('[data-menu-toggle]').getAttribute('aria-expanded') === 'false')
  assert.ok((await navigation.locator('.topbar').boundingBox()).height < 100)
  await navigation.context().close()
  console.log('PASS cross-page mobile navigation, theme persistence and desktop menu reset')
  await checkSwipes()
  await checkSharedCapture()
  await checkDelayedCapture()
  for (const width of [1440, 800, 390, 320]) {
    const page = await openPage('fr/index.html', { viewport: { width, height: 900 } })
    const viewer = page.locator('.gallery-viewer')
    const phone = width >= 960 || width <= 600
    const layout = phone ? 'phone' : 'computer'
    const other = phone ? 'computer' : 'phone'
    await page.locator('#preview-conversation [data-layout="' + layout + '"]').click()
    const verify = async (choice) => {
      await page.locator('[data-zoom-image]').waitFor()
      assert.equal(await viewer.getAttribute('data-layout'), choice)
      assert.equal(await viewer.locator('[data-view][aria-pressed="true"]').getAttribute('data-view'), choice)
      assert.equal((await viewer.locator('img').getAttribute('src')).includes('-mobile-'), choice === 'phone')
      assert.ok(await viewer.locator('.viewer-toolbar').evaluate((el) => el.scrollWidth <= el.clientWidth))
    }
    await verify(layout)
    await viewer.locator('[data-zoom-next]').click()
    await verify(layout)
    await viewer.locator('[data-view="' + other + '"]').click()
    await verify(other)
    assert.equal(await viewer.locator('[data-zoom-position]').textContent(), '2 / 5')
    await page.keyboard.press('Escape')
    await page.waitForFunction(() => document.activeElement.matches('#preview-board button') && document.activeElement.offsetWidth > 0)
    await page.context().close()
  }
  console.log('PASS paired captures, device switching, paging and focus on return')
  console.log('PASS swiping across captures, zoomed panning, vertical scrolling and delayed captures')

  // Between the phone and desktop layouts the gallery stacks: the film link follows the capture.
  for (const width of [768, 600]) {
    const tablet = await openPage('index.html', { viewport: { width, height: 1000 } })
    const capture = await tablet.locator('#preview-conversation').boundingBox()
    const film = await tablet.locator('.gallery .film-link').boundingBox()
    assert.ok(film.y > capture.y + capture.height - 1, `Film link under the capture at ${width}px`)
    assert.ok(await tablet.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `index.html fits at ${width}px`)
    await tablet.context().close()
  }
  console.log('PASS gallery order at tablet widths')
  for (const [width, height] of [[1440, 768], [1024, 940], [960, 940], [768, 940]]) {
    for (const file of ['index.html', 'fr/index.html']) {
      const page = await openPage(file, { viewport: { width, height } })
      await checkTraces(page)
      await page.context().close()
    }
  }

  // Phone widths between the test matrix's sizes, where longer French labels wrap first.
  for (const file of ['download.html', 'fr/download.html']) for (const width of [360, 414, 480, 600, 768, 851, 960]) {
    const narrow = await openPage(file, { viewport: { width, height: 800 } })
    assert.ok((await narrow.locator('.topbar').boundingBox()).height < 72, `${file}: the top bar fits one row at ${width}px`)
    assert.ok(await narrow.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${file}: fits at ${width}px`)
    await narrow.context().close()
  }
  console.log('PASS one-row top bar in both languages from 360 to 960px')

  // Two films share one dialog: the narrated tour and the two-minute film. A link plays its own
  // film and shows only that one; a direct address opens it without playing.
  for (const width of [1440, 390]) {
    const page = await openPage('index.html', { viewport: { width, height: 1000 } })
    const dialog = page.locator('[data-film-dialog]')
    const paused = (name) => page.evaluate((film) => document.querySelector(`video[data-film="${film}"]`).paused, name)
    for (const [name, other] of [['tour', 'film'], ['film', 'tour']]) {
      await page.locator(`a[data-film-open="${name}"]`).first().click()
      await dialog.waitFor({ state: 'visible' })
      await page.waitForFunction((film) => !document.querySelector(`video[data-film="${film}"]`).paused, name)
      assert.ok(await dialog.locator(`video[data-film="${name}"]`).isVisible(), `The ${name} link shows its film at ${width}px`)
      assert.ok(await dialog.locator(`video[data-film="${other}"]`).isHidden(), `The ${name} link hides the other film at ${width}px`)
      assert.ok(await dialog.locator(`[data-film-title="${name}"]`).isVisible(), `The dialog names the ${name}`)
      assert.ok(await dialog.locator(`[data-film-title="${other}"]`).isHidden())
      assert.equal(await dialog.locator('.tour-tools').isVisible(), name === 'tour')
      assert.equal(await dialog.locator('.tour-position').isVisible(), name === 'tour')
      assert.ok(await paused(other), `Only the ${name} plays`)
      await page.keyboard.press('Escape')
      await dialog.waitFor({ state: 'hidden' })
      await page.waitForFunction((film) => document.querySelector(`video[data-film="${film}"]`).paused, name)
    }
    for (const name of ['film', 'tour']) {
      await page.goto(`${base}index.html#${name}`)
      await dialog.waitFor({ state: 'visible' })
      assert.ok(await dialog.locator(`video[data-film="${name}"]`).isVisible())
      assert.ok(await paused(name), `The #${name} address does not autoplay`)
      await dialog.locator('[data-dialog-close]').click()
      await page.evaluate(() => { location.hash = '#top' })
      await page.evaluate((hash) => { location.hash = hash }, `#${name}`)
      await dialog.waitFor({ state: 'visible' })
      assert.ok(await paused(name))
      await dialog.locator('[data-dialog-close]').click()
      await dialog.waitFor({ state: 'hidden' })
    }
    await page.context().close()
  }
  // The French page plays the French narration, with French captions and its own still.
  {
    const french = await openPage('fr/index.html')
    const tour = french.locator('video[data-film="tour"]')
    assert.match(await tour.locator('source').getAttribute('src'), /film\/fr\/tour\.mp4$/)
    assert.equal(await tour.locator('track').getAttribute('srclang'), 'fr')
    assert.match(await tour.locator('track').getAttribute('src'), /film\/fr\/tour\.vtt$/)
    assert.match(await tour.getAttribute('data-poster'), /film\/fr\/tour-poster\.jpg$/)
    const english = await openPage('index.html')
    assert.match(await english.locator('video[data-film="tour"] source').getAttribute('src'), /^film\/tour\.mp4$/)
    assert.equal(await english.locator('video[data-film="tour"] track').getAttribute('srclang'), 'en')
    // Jump from cold and again after playback. Each narration has its own edit.
    for (const [page, times] of [[english, [35, 121, 249, 399]], [french, [32, 119, 241, 389]]]) {
      const chapters = page.locator('[data-chapter]')
      assert.equal(await chapters.count(), times.length)
      for (const [index, time] of times.entries()) {
        await chapters.nth(index).click()
        await page.waitForFunction((start) => {
          const video = document.querySelector('[data-film="tour"]')
          return !video.paused && !video.seeking && video.readyState >= 2 && video.currentTime >= start && video.currentTime < start + 3
        }, time)
        await page.keyboard.press('Escape')
        await page.locator('[data-film-dialog]').waitFor({ state: 'hidden' })
      }
      // Follow the native caption track into a search, a seek and a shared
      // address. The two voiceovers reach the same subject at different times.
      const search = page.locator('.tour-find input')
      const video = page.locator('video[data-film="tour"]')
      const cues = page.locator('.tour-cues button:visible')
      const dialog = page.locator('[data-film-dialog]')
      for (const chapter of await chapters.evaluateAll((items) => items.map((item) => item.dataset.chapter))) {
        for (const ext of ['webp', 'mp4']) assert.ok(existsSync(resolve(site, 'film', page === french ? 'fr' : '', `chapter-${chapter}.${ext}`)))
      }
      await page.goto(page.url() + '#tour=42')
      await dialog.waitFor()
      await page.waitForFunction(() => document.querySelector('[data-film="tour"]').readyState > 0)
      assert.deepEqual(await video.evaluate((el) => [el.paused, el.currentTime]), [true, 42])
      assert.equal(await dialog.locator('.tour-scenes button').count(), 5)
      await dialog.locator('.tour-wave input').press('ArrowRight')
      assert.equal(await video.evaluate((el) => el.currentTime), 43)
      await dialog.locator('.tour-scenes button').nth(2).click()
      await page.waitForFunction((start) => {
        const video = document.querySelector('[data-film="tour"]')
        return !video.paused && video.currentTime >= start && video.currentTime <= start + 3
      }, times[1])
      await page.keyboard.press('/')
      await cues.first().waitFor()
      assert.ok(await cues.count() > 100)
      assert.equal(await cues.and(page.locator('[tabindex="0"]')).count(), 1)
      assert.equal(await video.evaluate((el) => el.textTracks[0].mode), 'hidden')
      assert.equal(await search.evaluate((el) => document.activeElement === el), true)
      await search.fill('xyz_no_match')
      assert.ok(await dialog.locator('.tour-empty').isVisible())
      await search.fill(page === french ? 'telephone' : 'phone')
      assert.equal(await cues.count(), 3)
      await search.press('ArrowDown')
      await page.keyboard.press('End')
      assert.ok(await cues.last().evaluate((el) => document.activeElement === el))
      await page.keyboard.press('Home')
      await page.keyboard.press('Enter')
      const moment = await video.evaluate((el) => {
        el.pause()
        return Math.floor(el.currentTime)
      })
      const expected = await video.evaluate((el) => Math.floor([...el.textTracks[0].cues].find((cue) => /phone/i.test(cue.text)).startTime))
      assert.ok(moment >= expected && moment <= expected + 1)
      await dialog.locator('.tour-share').click()
      assert.equal(await page.evaluate(() => window.copiedCommand), page.url().split('#')[0] + '#tour=' + moment)
      await search.press('Escape')
      assert.ok(await dialog.isVisible())
      assert.equal(await search.inputValue(), '')
      assert.equal(await dialog.locator('.tour-cues button[aria-current]').count(), 1)
      await page.keyboard.press('Escape')
      await dialog.waitFor({ state: 'hidden' })
      assert.ok(!await page.evaluate(() => performance.getEntriesByType('resource').some((item) => /chapter-.*\.mp4/.test(item.name))))
    }
    await french.context().close()
    await english.context().close()
  }
  console.log('PASS shared timestamps, keyboard transcript search, caption seeks and tour chapters in both languages, playback, pause on close and direct links without autoplay')

  // A second chapter can be picked before even the first byte of the film arrives.
  {
    const page = await openPage('index.html')
    const gate = Promise.withResolvers()
    await page.route('**/film/tour.mp4', async (route) => {
      await gate.promise
      await route.continue()
    })
    await page.locator('[data-chapter="parallel"]').click()
    await page.locator('.tour-scenes button').nth(3).click()
    assert.equal(await page.locator('.tour-share [data-time]').textContent(), '4:09')
    assert.equal(await page.locator('.tour-scenes [aria-current] span').textContent(), '4:09')
    await page.locator('.tour-share').click()
    assert.equal(await page.evaluate(() => window.copiedCommand), page.url() + '#tour=249')
    gate.resolve()
    await page.waitForFunction(() => {
      const video = document.querySelector('[data-film="tour"]')
      return !video.paused && video.readyState >= 2 && video.currentTime >= 249 && video.currentTime < 252
    })
    await page.context().close()
  }
  console.log('PASS a slow tour shows, copies and plays the last requested chapter')

  {
    const page = await openPage('fr/index.html', { viewport: { width: 390, height: 844 }, hasTouch: true })
    const video = page.locator('[data-film="tour"]')
    await video.evaluate((film) => {
      film.addEventListener('seeking', () => requestAnimationFrame(() => film.pause()), { once: true })
    })
    await page.locator('[data-chapter="parallel"]').tap()
    await page.waitForFunction(() => {
      const film = document.querySelector('[data-film="tour"]')
      return film.paused && !film.seeking && film.readyState >= 2
    })
    assert.equal(await video.evaluate((film) => Math.floor(film.currentTime)), 119)
    await page.locator('#text-tab').tap()
    const search = page.locator('.tour-find input')
    await search.fill('telephone')
    const result = page.locator('.tour-cues button:visible').first()
    await result.waitFor()
    // Headless Chromium has no software keyboard. Only the visual viewport
    // shrinks in this case, and the browser may pan to the focused field.
    for (const [width, height, available] of [[390, 844, 490], [568, 320, 131]]) {
      await page.setViewportSize({ width, height })
      await page.evaluate((visible) => {
        Object.defineProperty(visualViewport, 'height', { value: visible, configurable: true })
        Object.defineProperty(visualViewport, 'offsetTop', { value: 38, configurable: true })
        visualViewport.dispatchEvent(new Event('resize'))
      }, available)
      for (const item of [search, result, page.locator('[data-film-dialog] [data-dialog-close]')]) {
        const box = await item.boundingBox()
        assert.ok(box && box.y >= 38 && box.y + box.height <= 38 + available, 'Search, first result and close button stay above the keyboard')
      }
    }
    await result.tap()
    await page.waitForFunction(() => Math.abs(document.querySelector('[data-film="tour"]').currentTime - 170) < 2)
    await page.context().close()
  }
  console.log('PASS pausing during a cold seek and searching above the mobile keyboard in both orientations')

  const animated = await openPage('index.html', { reducedMotion: 'no-preference' })
  await animated.locator('.hero-trace').waitFor({ state: 'attached' })
  // Time-based animations only: scroll-driven ones follow the reader and never finish on their own.
  await animated.evaluate(() => Promise.all(document.getAnimations().filter((animation) => animation.timeline === document.timeline && animation.effect?.getTiming().iterations !== Infinity).map((animation) => animation.finished.catch(() => {}))))
  assert.equal(await animated.locator('h1').evaluate((element) => getComputedStyle(element).opacity), '1', 'The headline is fully visible after its entrance')
  assert.equal(await animated.locator('.gallery').evaluate((element) => getComputedStyle(element).opacity), '1', 'Real captures are fully visible')
  // Moving over the water draws a ripple, even after the initial shimmer has stopped.
  const water = animated.locator('[data-wake]')
  const bounds = await water.boundingBox()
  await animated.mouse.move(bounds.x + bounds.width * .88, bounds.y + bounds.height * .85)
  await animated.waitForFunction(() => {
    const canvas = document.querySelector('[data-wake]')
    const context = canvas.getContext('2d')
    const strip = context.getImageData(canvas.width * .88 - 64, canvas.height * .85 - 1, 128, 3).data
    return strip.some((value, i) => i % 4 === 3 && value > 20)
  })
  const badge = animated.locator('.lake [data-insignia]')
  const original = await badge.innerHTML()
  const agent = animated.locator('.hero-agents a').nth(1)
  const legend = animated.locator('.hero-agents p')
  const activePath = animated.locator('.hero-trace [data-active-route]')
  const position = (await agent.boundingBox()).x
  await agent.hover()
  assert.equal(await legend.getAttribute('data-agent'), 'Codex')
  assert.equal(await activePath.count(), 1)
  assert.equal(await animated.locator('.lake [data-branches] [data-selected]').count(), 1)
  assert.equal((await agent.boundingBox()).x, position)
  const agentMark = await agent.locator('svg').innerHTML()
  assert.equal(await badge.locator('svg').innerHTML(), agentMark)
  await animated.mouse.move(0, 0)
  assert.equal(await badge.innerHTML(), original)
  assert.equal(await legend.getAttribute('data-agent'), null)
  assert.equal(await activePath.count(), 0)
  await agent.focus()
  assert.equal(await legend.getAttribute('data-agent'), 'Codex')
  assert.equal(await badge.locator('svg').innerHTML(), agentMark)
  await animated.emulateMedia({ reducedMotion: 'reduce' })
  await animated.waitForFunction(() => document.querySelector('.lake [data-boat]') && !document.querySelector('.hero-trace [data-pulse]'))
  assert.equal(await badge.locator('svg').innerHTML(), agentMark, 'The focused agent stays on the sail when motion is turned off')
  assert.equal(await activePath.count(), 1, 'The connection still reads without the pulse')
  const sky = animated.locator('[data-daylight]')
  await sky.focus()
  await animated.keyboard.press('Enter')
  await animated.locator('.lake svg[data-theme="dark"]').waitFor()
  assert.equal(await sky.getAttribute('aria-label'), await animated.locator('[data-theme-toggle]').getAttribute('aria-label'))
  assert.equal(await animated.locator('html[data-theme-switching]').count(), 0, 'No animated theme switch with reduced motion')
  await animated.emulateMedia({ reducedMotion: 'no-preference' })
  await sky.click()
  await checkSkyTransition(animated)
  await animated.locator('.lake svg[data-theme="light"]').waitFor()
  await checkHome(animated)
  await animated.locator('[data-chapter="parallel"]').hover()
  await animated.locator('.chapter-preview').waitFor()
  assert.ok(await animated.locator('.chapter-preview').evaluate((clip) => clip.muted && clip.currentSrc.endsWith('/chapter-parallel.mp4')))
  assert.ok(await animated.locator('video[data-film="tour"]').evaluate((video) => video.paused))
  await animated.mouse.move(0, 0)
  await animated.locator('.chapter-preview').waitFor({ state: 'detached' })
  const stops = animated.locator('.flow a')
  const moored = (x) => animated.waitForFunction((position) => {
    const boat = document.querySelector('.flow-route .traveller')
    return Math.abs(new DOMMatrix(getComputedStyle(boat).transform).e - position) < 1
  }, x)
  await stops.nth(1).hover()
  await moored(540)
  // Tabbing past a stationary pointer should take the boat to the focused link.
  await stops.nth(2).focus()
  await animated.keyboard.press('Shift+Tab')
  await animated.keyboard.press('Shift+Tab')
  await moored(180)
  await animated.keyboard.press('Tab')
  await animated.keyboard.press('Tab')
  await moored(900)
  await animated.goto(`${base}features.html`)
  await animated.locator('.catalog-topics [data-category]').nth(2).focus()
  assert.equal(await animated.locator('.bearing').evaluate((node) => node.style.getPropertyValue('--bearing')), '90deg')
  await animated.goto(`${base}agents.html`)
  await checkAgents(animated)
  await animated.context().close()
  console.log('PASS real screenshot navigation and agent panels with standard motion preferences')

  const touch = await openPage('fr/index.html', { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, reducedMotion: 'no-preference' })
  await touch.locator('.lake [data-boat]').waitFor({ state: 'attached' })
  await touch.locator('[data-daylight]').tap()
  await checkSkyTransition(touch)
  await touch.locator('.lake svg[data-theme="dark"]').waitFor()
  assert.ok(await touch.evaluate(() => localStorage.getItem('sillage-site-theme') === 'dark'))
  const boat = await touch.locator('.lake').boundingBox()
  await touch.touchscreen.tap(boat.x + boat.width / 2, boat.y + boat.height / 2)
  await touch.locator('.lake [data-gust]').waitFor({ state: 'attached' })
  assert.equal(await touch.evaluate(() => scrollY), 0)
  await touch.locator('.hero-agents a').first().tap()
  await touch.waitForURL('**/fr/agents.html#agent-claude')
  await touch.waitForFunction(() => !document.documentElement.hasAttribute('data-carry'))
  // The progress boat must fit even before the scroll timeline starts.
  // A transiently wider document makes Chromium abort the return transition.
  await touch.addInitScript(() => {
    addEventListener('pagereveal', () => { window.revealWidth = innerWidth })
  })
  await touch.goBack()
  await touch.locator('.lake [data-boat]').waitFor({ state: 'attached' })
  assert.equal(await touch.evaluate(() => window.revealWidth ?? innerWidth), 390)
  await touch.waitForFunction(() => !document.documentElement.hasAttribute('data-carry'))
  assert.ok(await touch.locator('.hero-agents a').first().isVisible())
  await touch.context().close()
  console.log('PASS agent links, wake and sail with mouse, keyboard, touch and reduced motion')

  let releaseReady
  const delayed = await openPage('download.html', {}, { gate: new Promise((resolve) => { releaseReady = resolve }) })
  assert.equal(await delayed.locator('[data-asset="win-x64.exe"]').getAttribute('href'), `${releases}latest/download/Sillage-win-x64.exe`)
  releaseReady()
  await releaseResolved(delayed)
  await checkDownloads(delayed)
  await delayed.context().close()
  const fallback = await openPage('download.html', {}, { fallback: true })
  for (const suffix of packages) {
    assert.equal(await fallback.locator(`[data-asset="${suffix}"]`).getAttribute('href'), `${releases}latest/download/Sillage-${suffix}`)
    assert.match(await fallback.locator(`[data-asset-size="${suffix}"]`).textContent(), /^\d+\u00a0MB$/, 'Without the API, the sizes written at deployment remain')
  }
  await fallback.context().close()
  console.log('PASS release resolution, delayed API response and offline release fallback')

  for (const file of pages) for (const colorScheme of ['light', 'dark']) {
    const page = await openPage(file, { javaScriptEnabled: false, colorScheme, viewport: { width: 390, height: 844 } })
    await checkTheme(page, `${file} (no JavaScript)`, colorScheme)
    assert.ok(await page.locator('#site-nav').isVisible())
    assert.ok(await page.locator('[data-menu-toggle]').isHidden())
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${file}: no-JavaScript layout fits the viewport`)
    for (const panel of await page.getByRole('tabpanel').all()) assert.ok(await panel.isVisible(), `${file}: all panels remain readable without JavaScript`)
    if (file === 'index.html') {
      // Without the dialog the tour plays in the page; the short film stays one link away.
      assert.ok(await page.locator('#film video[data-film="tour"]').isVisible())
      assert.equal(await page.locator('video[data-film="tour"]').getAttribute('controls'), '')
      assert.ok(await page.locator('#film video[data-film="film"]').isHidden())
      assert.ok(await page.locator('.film-also a[href$="sillage-film.mp4"]').isVisible())
      assert.equal(await page.locator('canvas[data-wake]').getAttribute('data-wake-ready'), null)
      assert.ok(await page.locator('[data-daylight]').isHidden())
      assert.ok(await page.locator('.harbour').evaluate((el, theme) =>
        getComputedStyle(el).backgroundImage.includes(`art/harbour-${theme}.svg`), colorScheme))
      assert.ok(await page.locator('.lake').evaluate((el, theme) =>
        getComputedStyle(el).backgroundImage.endsWith('art/lake.svg' + (theme === 'dark' ? '#wake-night' : '') + '")'), colorScheme))
    }
    if (file === 'download.html') {
      assert.ok(await page.locator('#install-command').isVisible())
      for (const suffix of packages) assert.ok(await page.locator(`[data-asset="${suffix}"]`).isVisible())
      assert.ok(await page.locator('[data-platform-filter]').isHidden())
    }
    if (file === 'docs.html') {
      assert.equal(await page.locator('.guide-entry:visible').count(), guideIndex.pages.length)
      assert.ok(await page.locator('.guide-search-open').isHidden())
    }
    if (file === 'features.html') {
      assert.equal(await page.locator('[data-feature]:visible').count(), await page.locator('[data-feature]').count())
      assert.ok(await page.locator('[data-catalog-controls]').isHidden())
      await page.locator('#checkpoints summary').click()
      assert.equal(await page.locator('#checkpoints').getAttribute('open'), '')
    }
    await page.context().close()
  }
  for (const file of pages) {
    const page = await openPage(`fr/${file}`, { javaScriptEnabled: false, colorScheme: 'light', viewport: { width: 390, height: 844 } })
    await checkTheme(page, `fr/${file} (no JavaScript)`, 'light')
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `fr/${file}: no-JavaScript layout fits the viewport`)
    await page.context().close()
  }
  console.log(`PASS all ${pages.length} pages without JavaScript in both themes, and in French, including captures, features and package links`)

  // Scripts allowed but main.js unreachable: the page takes back its "js" class and reads like the no-script one.
  {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } })
    const page = await context.newPage()
    await page.route('**/main.js*', (route) => route.abort('failed'))
    await page.route(api, (route) => route.abort('failed'))
    await page.goto(new URL('download.html', base).href)
    await page.waitForFunction(() => !document.documentElement.classList.contains('js'))
    assert.ok(await page.locator('#site-nav').isVisible(), 'Without main.js the navigation stays in view')
    for (const panel of await page.getByRole('tabpanel').all()) assert.ok(await panel.isVisible(), 'Without main.js every panel is listed')
    assert.ok(await page.locator('.editions > .tabs').isHidden(), 'Without main.js the tab strip is not offered')
    await context.close()
    console.log('PASS fallback to the no-script layout when main.js cannot load')
  }

  // The hero loads in parallel with the film script and both palettes are
  // already in the drawing. A late script or a second tap cannot interrupt it.
  {
    const page = await browser.newPage({ colorScheme: 'light', reducedMotion: 'reduce' })
    const gate = Promise.withResolvers()
    const main = Promise.withResolvers()
    const requests = []
    await page.route('**/main.js*', async (route) => {
      await main.promise
      await route.continue()
    })
    page.on('request', (request) => {
      if (request.url().includes('/art/lake')) requests.push(request.url())
    })
    await page.route(api, (route) => route.fulfill({ json: release }))
    await page.route('**/tour.js*', async (route) => {
      await gate.promise
      await route.continue()
    })
    await page.goto(base + 'fr/index.html', { waitUntil: 'commit' })
    const lake = page.locator('.lake > svg[data-lake]')
    const boat = await lake.locator('[data-boat]').elementHandle()
    assert.ok(await lake.locator('[data-day]').isVisible())
    assert.ok(await page.locator('[data-daylight]').isDisabled(), 'The lake paints before the controls arrive')
    main.resolve()
    await page.locator('.topbar[data-enhanced]').waitFor()
    const toggle = page.locator('[data-theme-toggle]')
    await toggle.click()
    await toggle.click()
    await page.locator('[data-daylight]').click()
    assert.ok(await lake.locator('[data-night]').isVisible())
    assert.ok(await boat.evaluate((el) => el.isConnected), 'The original boat stays mounted')
    gate.resolve()
    await page.waitForLoadState('load')
    assert.deepEqual(requests, [base + 'art/lake.svg'])
    assert.equal(await page.locator('.hero-trace').count(), 1)
    await page.context().close()
    console.log('PASS the lake renders before main.js, works before the tour and uses one drawing across themes')
  }

  // A failed enhancement must still leave a complete illustration.
  {
    const page = await browser.newPage({ colorScheme: 'dark' })
    await page.route(api, (route) => route.abort('failed'))
    await page.route('**/art/lake.svg', (route) => route.request().resourceType() !== 'image'
      ? route.abort('failed') : route.continue())
    await page.goto(base)
    await page.waitForFunction(() => getComputedStyle(document.querySelector('.lake')).backgroundImage.includes('art/lake.svg#wake-night'))
    assert.equal(await page.locator('.lake svg').count(), 0)
    await page.context().close()
    console.log('PASS static lake when the interactive SVG cannot be loaded')
  }

  // With scripts, the first paint already has one panel per tab group and the folded menu: nothing jumps.
  {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } })
    const page = await context.newPage()
    await page.addInitScript(() => {
      window.layoutShift = 0
      new PerformanceObserver((list) => { for (const entry of list.getEntries()) if (!entry.hadRecentInput) window.layoutShift += entry.value }).observe({ type: 'layout-shift', buffered: true })
    })
    await page.route(api, (route) => route.fulfill({ json: release }))
    for (const file of ['index.html', 'download.html', 'features.html', 'docs.html', 'guide/board.html']) {
      await page.goto(new URL(file, base).href)
      await page.waitForLoadState('load')
      await page.waitForTimeout(400)
      const shift = await page.evaluate(() => window.layoutShift)
      assert.ok(shift < 0.02, `${file}: the page does not jump while it loads (layout shift ${shift.toFixed(3)})`)
    }
    await context.close()
    console.log('PASS no layout shift while the home, download, feature and documentation pages load')
  }

  // A missing address answers with the site's own 404 page, styled and with working links.
  for (const colorScheme of ['light', 'dark']) {
    const missing = await openPage('some/old/address.html', { colorScheme, viewport: { width: 390, height: 844 } }, { missing: true })
    assert.match(await missing.locator('h1').textContent(), /not found/i)
    await checkTheme(missing, '404.html', colorScheme)
    assert.equal(await missing.locator('.not-found-links a').count(), 4)
    await missing.locator('.not-found-links a[href="features.html"]').click()
    assert.equal(new URL(missing.url()).pathname, '/features.html', 'Links on the 404 page start from the site')
    await missing.context().close()
  }
  console.log('PASS custom 404 page at any depth, in both themes')

  const missingFrench = await openPage('fr/une/vieille/adresse.html', { viewport: { width: 390, height: 844 } }, { missing: true })
  await missingFrench.waitForURL('**/fr/404.html')
  assert.equal(await missingFrench.locator('html').getAttribute('lang'), 'fr', 'A missing French address shows the French 404 page')
  assert.equal(await missingFrench.locator('.not-found-links a').count(), 4)
  await missingFrench.locator('.not-found-links a[href="features.html"]').click()
  assert.equal(new URL(missingFrench.url()).pathname, '/fr/features.html', 'Links on the French 404 page stay in French')
  await missingFrench.context().close()
  console.log('PASS French 404 page for missing French addresses')

  for (const asset of [...assets]) {
    const url = new URL(asset)
    if (url.origin !== new URL(base).origin) continue
    const response = await fetch(url)
    assert.equal(response.status, 200, `Missing asset: ${asset}`)
    if (url.pathname.endsWith('.css')) {
      for (const match of (await response.text()).matchAll(/url\(['"]?([^)'"\s]+)['"]?\)/g)) {
        const reference = new URL(match[1], url)
        if (reference.origin === new URL(base).origin) {
          assert.equal((await fetch(reference)).status, 200, `Missing CSS asset: ${reference}`)
        }
      }
    }
  }
  for (const link of internalLinks) {
    const url = new URL(link)
    const response = await fetch(url)
    assert.equal(response.status, 200, `Broken internal link: ${link}`)
    if (url.hash && url.hash !== '#') {
      const html = await response.text()
      const id = decodeURIComponent(url.hash.slice(1))
      assert.ok(html.includes(`id="${id}"`) || html.includes(`id='${id}'`), `Missing link target: ${link}`)
    }
  }
  const repositoryLinks = new Set()
  for (const file of [...pages, ...pages.map((page) => `fr/${page}`)]) {
    for (const match of (await readFile(resolve(site, file), 'utf8')).matchAll(/href="(https:\/\/github\.com\/MarlBurroW\/sillage\/(?:blob|tree)\/main\/[^"]+)"/g)) repositoryLinks.add(match[1].replaceAll('&amp;', '&'))
  }
  for (const href of repositoryLinks) checkRepositoryLink(href)
  console.log(`PASS ${repositoryLinks.size} links into the repository name existing files and headings`)
  assert.deepEqual(diagnostics, [], 'Unexpected browser errors')
  console.log(`PASS ${internalLinks.size} internal links and all local images, fonts, styles and scripts on the site`)
} finally {
  await browser?.close()
  await new Promise((done) => server.close(done))
}
