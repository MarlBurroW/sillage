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
const capabilityCount = 13
const pages = ['index.html', 'features.html', 'agents.html', 'download.html', 'docs.html', 'changelog.html', 'security.html', 'extension-privacy.html', 'devblog.html', ...posts.map(({ page }) => page)]
const diagnostics = []
const assets = new Set()
const internalLinks = new Set()
const screenshots = process.env.SILLAGE_SITE_SHOTS
let browser

async function openPage(file = 'index.html', options = {}, { fallback = false, gate, missing = false, init } = {}) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, reducedMotion: 'reduce', ...options })
  if (init) await context.addInitScript(init)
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

async function checkStudio(page, theme) {
  const view = page.locator('.studio')
  await view.scrollIntoViewIfNeeded()
  if (await page.locator('html.js').count()) await page.locator('.studio[data-art-ready]').waitFor()
  const asset = await view.evaluate((el) => getComputedStyle(el, '::before').backgroundImage)
  assert.ok(asset.endsWith('art/studio.svg' + (theme === 'dark' ? '#night' : '') + '")'), asset)
  const buttons = page.locator('.install-way .button')
  const positions = () => buttons.evaluateAll((els) => els.map((el) => el.offsetTop))
  const initial = await positions()
  assert.equal(initial.length, 2)
  assert.equal(initial[0], initial[1], 'Both editions are offered side by side, including on phones')
  const radios = page.locator('.situations').getByRole('radio')
  assert.equal(await radios.count(), 3)
  await radios.first().focus()
  for (const situation of ['laptop', 'phone', 'sleep']) {
    if (situation !== 'laptop') await page.keyboard.press('ArrowRight')
    const radio = page.locator('.situations input:checked')
    assert.equal(await radio.inputValue(), situation)
    const descriptions = await page.locator('.situation-copy p:visible').evaluateAll((els) => els.map((el) => el.id))
    assert.deepEqual(descriptions, ['desktop-' + situation, 'server-' + situation])
    assert.equal(await radio.getAttribute('aria-describedby'), 'home-desktop ' + descriptions[0] + ' home-server ' + descriptions[1])
    assert.deepEqual(await positions(), initial, 'Changing situation never moves the download links')
    const art = await view.evaluate(async (el) => {
      const motion = el.getAnimations({ subtree: true })
      const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches
      if (reduced && motion.length) throw new Error('Reduced motion must switch situations instantly')
      if (motion.some((animation) => !Number.isFinite(animation.effect.getComputedTiming().endTime))) {
        throw new Error('The workbench must settle when left alone')
      }
      await Promise.all(motion.map((animation) => animation.finished))
      const lid = getComputedStyle(el.querySelector('.lid'), '::after')
      const phones = [...el.querySelectorAll('.studio-phone')].map((phone) => getComputedStyle(phone))
      return {
        folded: new DOMMatrixReadOnly(lid.transform).m22 === 1,
        visible: phones.every((style) => style.opacity === '1'),
        different: phones[0].backgroundPositionX !== phones[1].backgroundPositionX,
        moving: el.getAnimations({ subtree: true }).length,
      }
    })
    assert.deepEqual(art, { folded: situation === 'sleep', visible: situation !== 'laptop', different: situation === 'sleep', moving: 0 })
  }
  await radios.first().check()
}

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
  assert.equal(await tiles.count(), capabilityCount + 1, 'Capabilities and the way to the catalog')
  assert.equal(await page.locator('.bento .tile-art svg').count(), capabilityCount, 'Each capability has its drawing')
  assert.equal(await page.locator('.tile-art [data-zoom], .tile-art img').count(), 0, 'The drawings are diagrams, not captures or interface mock-ups')
  const featureLinks = await page.locator('.tile-links a').evaluateAll((links) => links.map((link) => link.getAttribute('href')))
  assert.equal(new Set(featureLinks).size, featureLinks.length, 'Each tile link names a different feature')
  const catalog = await page.evaluate(async () => {
    const html = await (await fetch('features.html')).text()
    const doc = new DOMParser().parseFromString(html, 'text/html')
    return [...doc.querySelectorAll('[data-feature] .feature-title')].map((title) => {
      const copy = title.cloneNode(true)
      copy.querySelectorAll('.edition-label').forEach((label) => label.remove())
      return [title.closest('[data-feature]').id, copy.textContent.replace(/\s+/g, ' ').trim()]
    })
  })
  const names = await page.locator('.current-run [data-tool]').evaluateAll((items) =>
    items.map((name) => [name.dataset.tool, name.textContent.replace(/\s+/g, ' ').trim()]))
  assert.deepEqual(names.sort(), [...catalog].sort(), 'The currents name each feature once: run node scripts/site-currents.mjs')
  assert.ok(await page.locator('.currents').evaluate((el) => el.getAnimations({ subtree: true })
    .every((a) => a.effect.getTiming().iterations !== Infinity)), 'The catalog stays still at rest')
  assert.equal(await page.locator('.tile-open').count(), capabilityCount)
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
  for (const [selector, pseudo, asset, positions] of [
    ['.flow a', '::before', `art/route-${themeName}.svg`, 4],
    ['.tile-figure i', null, `art/kit-${themeName}.svg`, 4],
    ['.bento .tile-art:not(.tile-figure)', '::after', 'art/work.svg' + (themeName === 'dark' ? '#night' : '') + '")', capabilityCount],
  ]) {
    // Each sheet loads as the reader nears it. On a phone the column of drawings is longer
    // than the preload margin, so visit every one of them as a reader would.
    for (const object of await page.locator(selector).all()) {
      await object.scrollIntoViewIfNeeded()
      await object.evaluate((element) => new Promise((resolve) => {
        const ready = () => element.closest('[data-art-ready]') ? resolve() : requestAnimationFrame(ready)
        ready()
      }))
    }
    const sources = await page.locator(selector).evaluateAll((objects, part) => objects.map((object) => {
      const style = getComputedStyle(object, part)
      return [style.backgroundImage, style.backgroundPosition]
    }), pseudo)
    assert.equal(new Set(sources.map(([, position]) => position)).size, positions)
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
  await checkStudio(page, themeName)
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

// The labels, the highlighted pixels on both layouts and the link to the
// guide must describe the same thing, even when arriving from another page.
async function checkLandmarks() {
  const page = await openPage('fr/features.html#git')
  const note = page.locator('.landmark-detail')
  await page.locator('#git .feature-spot').click()
  await note.waitFor()
  assert.equal(new URL(page.url()).hash, '#spot-files')
  await note.locator('[data-spot-share]').click()
  assert.equal(await page.evaluate(() => window.copiedCommand), base + 'fr/index.html#spot-files')
  assert.ok(await page.locator('#preview-code').isVisible())
  assert.match(await note.locator('a').getAttribute('href'), /guide\/files-editor-git\.html#.+/)
  assert.equal(await page.locator('[data-exploring] .landmark-window:visible').count(), 2)
  await page.locator('[data-lang-switch]').click()
  await page.waitForURL(base + 'index.html#spot-files')
  await note.waitFor()
  await page.locator('[data-theme-toggle]').click()
  await page.waitForFunction(() => document.querySelector('.landmark-lens div').style.backgroundImage.includes('-dark.webp'))
  await note.locator('a').focus()
  await page.keyboard.press('ArrowRight')
  assert.equal(new URL(page.url()).hash, '#spot-line')
  assert.ok(await note.locator('a:focus').isVisible())
  assert.ok((await note.locator('a').getAttribute('href')).endsWith('#point-the-agent-at-lines-of-code'))
  await page.keyboard.press('Escape')
  assert.ok(await note.isHidden())
  assert.ok(await page.locator('#spot-files button:focus').isVisible())
  assert.equal(new URL(page.url()).hash, '#preview-code')

  // In both phone captures, CityList.tsx sits just above the latest reply.
  await page.goto(base + 'index.html#spot-edit')
  const mobileEdit = page.locator('#preview-conversation .handset .landmark-window')
  await mobileEdit.waitFor()
  const fileRow = await mobileEdit.evaluate((el) => {
    const row = el.getBoundingClientRect()
    const image = el.parentElement.querySelector('img').getBoundingClientRect()
    return (row.top + row.height / 2 - image.top) / image.height
  })
  assert.ok(Math.abs(fileRow - .662) < .01, 'The ring targets CityList.tsx on the dark phone')

  for (const width of [1440, 601, 320]) {
    await page.setViewportSize({ width, height: 900 })
    for (const tab of await page.locator('#gallery [role="tab"]').all()) {
      await tab.click()
      const pins = page.locator('#gallery [role="tabpanel"]:visible .landmarks button')
      const names = await pins.evaluateAll((items) => items.map((item) => item.getAttribute('aria-label')))
      assert.equal(names.length, 3)
      await pins.first().click()
      for (const [index, title] of names.entries()) {
        if (index) await page.keyboard.press('ArrowRight')
        assert.equal(await note.locator('h2').textContent(), title)
        assert.ok(await note.evaluate((card) => {
          const box = (el) => el.getBoundingClientRect()
          const apart = (a, b) => a.right <= b.left || a.left >= b.right || a.bottom <= b.top || a.top >= b.bottom
          const shots = [...card.closest('.screens').querySelectorAll('.shot')].filter((shot) => shot.offsetWidth)
          const crop = card.querySelector('.landmark-lens div')
          return (!crop.offsetWidth || crop.style.backgroundImage.includes(shots[0].querySelector('img').currentSrc)) &&
            apart(box(card.querySelector('a')), box(card.querySelector('.landmark-controls'))) &&
            shots.every((shot) => {
              const frame = box(shot.querySelector('.landmark-window'))
              return frame.width > 0 && frame.height > 0 && apart(box(card), frame)
            })
        }), `${title} at ${width}px: the note leaves the highlighted area and the guide link visible`)
      }
      await note.locator('.landmark-close').click()
    }
  }
  // Use browser text preferences, not a CSS override: the navigation's
  // media queries must adapt to the same font size as the content.
  const session = await page.context().newCDPSession(page)
  await session.send('Page.setFontSizes', { fontSizes: { standard: 20 } })
  await page.goto(base + 'fr/index.html#spot-edit')
  await note.waitFor()
  await page.evaluate(() => document.fonts.ready)
  const edit = await mobileEdit.boundingBox()
  const card = await note.boundingBox()
  assert.ok(card.y > edit.y + edit.height || card.y + card.height < edit.y, 'Large text leaves the edited file visible')
  for (const width of [320, 960, 1200]) {
    await page.setViewportSize({ width, height: 900 })
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `Large text fits at ${width}px`)
    assert.ok((await page.locator('.topbar').boundingBox()).height < 90, 'One row with large text')
  }
  // A shared landmark can reach the viewport before its lazy capture.
  // Reading on during the download must not send us back to the gallery.
  const gate = Promise.withResolvers()
  await page.route('**/screenshots/panel-git-*.webp', async (route) => {
    await gate.promise
    await route.continue()
  })
  const loading = page.waitForRequest(/\/screenshots\/panel-git-(?!mobile)/)
  await page.goto(base + 'index.html#spot-files', { waitUntil: 'domcontentloaded' })
  await loading
  await page.locator('#preview-code').waitFor()
  assert.ok(await page.locator('.explore').isDisabled())
  assert.ok((await page.locator('[data-lang-switch]').getAttribute('href')).endsWith('#spot-files'))
  await page.evaluate(() => { scrollTo({ top: document.body.scrollHeight, behavior: 'instant' }) })
  gate.resolve()
  await page.waitForFunction(() => !document.querySelector('.explore').disabled)
  assert.ok(await note.isHidden())
  assert.ok(await page.locator('.footer').evaluate((footer) => footer.getBoundingClientRect().top < innerHeight))
  await page.context().close()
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
  assert.ok(await viewer.evaluate((el) => el.contains(document.activeElement)), 'A shared capture owns keyboard focus')
  await page.keyboard.press('ArrowRight')
  assert.equal(await viewer.locator('[data-zoom-position]').textContent(), '4 / 5')
  await page.keyboard.press('ArrowLeft')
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

// Delay the original until the reader has panned. Changing the resolution
// of a guide screenshot must neither move it nor reset a gesture.
async function checkCapturePanning() {
  const page = await openPage('fr/guide/switch-agents.html', {
    viewport: { width: 1200, height: 900 }, colorScheme: 'dark',
  })
  const original = Promise.withResolvers()
  await page.route('**/screenshots/fr/handoff-2x-dark.webp', async (route) => {
    await original.promise
    await route.continue()
  })
  const example = page.locator('.guide-shot button').first()
  await example.click()
  const image = page.locator('[data-zoom-image]')
  const frame = page.locator('.zoom-viewport')
  const position = () => frame.evaluate((el) => [el.scrollLeft, el.scrollTop])
  await image.waitFor()
  await image.evaluate((img) => img.decode())
  assert.match(await image.getAttribute('src'), /screenshots\/fr\/handoff-dark\.webp$/)
  const box = await image.boundingBox()
  assert.ok(await page.locator('.zoom-frame.crop').isVisible())
  await page.mouse.click(box.x + box.width * .6, box.y + box.height * .4)
  await page.locator('[data-zoom-dialog][data-actual-size]').waitFor()
  const enlarged = await image.boundingBox()
  const viewport = await frame.boundingBox()
  assert.equal(enlarged.width, 3200)
  // A click lands on a whole CSS pixel in the fitted picture.
  const tolerance = 1 + enlarged.width / box.width
  assert.ok(Math.abs(enlarged.x + enlarged.width * .6 - viewport.x - viewport.width / 2) < tolerance)
  assert.ok(Math.abs(enlarged.y + enlarged.height * .4 - viewport.y - viewport.height / 2) < tolerance)
  const [x, y] = await position()
  await page.mouse.move(600, 450)
  await page.mouse.down()
  await page.mouse.move(490, 370, { steps: 4 })
  await page.mouse.up()
  assert.deepEqual(await position(), [x + 110, y + 80])
  original.resolve()
  await page.waitForFunction(() => {
    const img = document.querySelector('[data-zoom-image]')
    return img.complete && img.naturalWidth === 3200 && img.currentSrc.endsWith('/fr/handoff-2x-dark.webp')
  })
  assert.deepEqual(await position(), [x + 110, y + 80])
  await page.keyboard.press('ArrowLeft')
  assert.ok((await position())[0] < x)
  await page.mouse.click(600, 450)
  assert.equal(await page.locator('[data-zoom-size]').getAttribute('aria-pressed'), 'false')
  await page.keyboard.press('Escape')
  await page.waitForFunction(() => document.activeElement.matches('.guide-shot button'))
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
  await page.locator('#spot-worktree button').tap()
  await swipe(page.locator('.landmark-detail'), -130)
  await page.waitForURL(base + 'fr/index.html#spot-edit')
  assert.ok(await page.locator('#preview-conversation .landmark-detail').isVisible())
  await page.locator('.landmark-close').tap()
  // Start on a pin. It must not swallow a swipe or turn it into a tap.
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
  const row = page.locator('.current').first()
  await row.evaluate((el) => el.scrollIntoView({ block: 'center', behavior: 'instant' }))
  await swipe(row, -210)
  await page.waitForFunction(() => document.querySelector('.current').scrollLeft > 0)
  const finder = page.locator('.finder')
  assert.ok(await finder.isHidden(), 'Scrolling the names does not open a preview')
  await page.locator('.tile:has(.branches) .tile-open').tap()
  await page.locator('#tool-worktrees').tap()
  await swipe(finder.locator('.finder-art'), -132)
  assert.equal(await finder.locator('.finder-page').getAttribute('href'), 'features.html#activity')
  await finder.locator('.finder-pager button').first().tap()
  assert.equal(await finder.locator('.finder-page').getAttribute('href'), 'features.html#worktrees')
  await page.goto(base + 'fr/docs.html#start-ask')
  const crossing = page.locator('.crossing')
  await crossing.scrollIntoViewIfNeeded()
  const y = await page.evaluate(() => scrollY)
  await swipe(crossing, -135)
  await page.waitForURL(base + 'fr/docs.html#start-phone')
  await swipe(crossing, 135)
  await page.waitForURL(base + 'fr/docs.html#start-ask')
  assert.equal(await page.evaluate(() => scrollY), y)
  await swipe(crossing, 0, -88)
  await page.waitForFunction((initial) => scrollY > initial, y)
  assert.equal(page.url(), base + 'fr/docs.html#start-ask')
  await page.context().close()
}

// Intercept the binary but let the browser start a genuine download. A
// setup guide may accompany a link without taking over navigation.
async function checkSetupLinks() {
  const page = await openPage('fr/download.html#install-desktop', { viewport: { width: 320, height: 844 } })
  await releaseResolved(page)
  await page.route(releases + '**', (route) => route.fulfill({
    headers: { 'Content-Disposition': 'attachment', 'Content-Type': 'application/octet-stream' },
    body: 'test',
  }))
  const download = async (link) => {
    const initial = page.url()
    const task = page.waitForEvent('download')
    await link.click()
    const file = await task
    assert.equal(file.url(), await link.getAttribute('href'))
    await file.delete()
    assert.equal(page.url(), initial)
  }
  for (const suffix of packages) {
    const link = page.locator('.package-link[data-asset="' + suffix + '"]')
    const guide = page.locator('.package-group').filter({ has: link }).locator('.package-setup')
    await download(link)
    assert.ok(await guide.locator('.setup-steps').isVisible())
    assert.equal(await page.locator('.package-setup[open]').count(), 1)
    await guide.locator('summary').click()
  }

  await page.goto(base + 'fr/index.html#get')
  await releaseResolved(page)
  const guide = page.locator('.setup-guide a:visible')
  const guideHeight = () => page.locator('.setup-guide').evaluate((el) => el.offsetHeight)
  const initialHeight = await guideHeight()
  assert.equal(await guide.getAttribute('href'), 'guide/install-desktop.html')
  for (const [file, section] of [['mac-arm64.dmg', 'macos'], ['win-x64.exe', 'windows']]) {
    const link = page.locator('.install-list a[data-asset="' + file + '"]')
    await download(link)
    assert.equal(await guide.getAttribute('href'), 'guide/install-desktop.html#installer-sur-' + section)
    assert.equal(await guideHeight(), initialHeight, 'Switching the guide does not move the Server instructions')
  }
  await guide.click()
  await page.waitForURL(base + 'fr/guide/install-desktop.html#installer-sur-windows')
  assert.ok(await page.locator('#installer-sur-windows').isVisible())
  await page.context().close()
}

async function checkSituationLinks() {
  const page = await openPage('fr/download.html#compare', { viewport: { width: 390, height: 844 } })
  const checkChoice = async (value, hash) => {
    await page.waitForURL((url) => url.hash === hash)
    // The address changes before the browser delivers hashchange.
    await page.locator('.situations input[value="' + value + '"]:checked').waitFor({ timeout: 3000 })
    assert.ok((await page.locator('[data-lang-switch]').getAttribute('href')).endsWith(hash))
  }
  await page.locator('.comparison-scroll a[href="index.html#get-phone"]').click()
  await checkChoice('phone', '#get-phone')
  const checkFrame = async (top) => {
    const header = await page.locator('.topbar').boundingBox()
    assert.ok((await page.locator(top).boundingBox()).y >= header.y + header.height, top + ' must clear the fixed header')
    assert.ok(await page.locator('.install-way .button').last().evaluate((el) => el.getBoundingClientRect().bottom <= innerHeight),
      'Both installation actions must be in view')
  }
  await checkFrame('#get-title')

  const position = await page.evaluate(() => scrollY)
  await page.locator('#get-sleep').check()
  await checkChoice('sleep', '#get-sleep')
  assert.equal(await page.evaluate(() => scrollY), position, 'Selecting a situation must not scroll the page')
  await page.locator('[data-lang-switch]').click()
  await page.waitForURL(base + 'index.html#get-sleep')
  await checkChoice('sleep', '#get-sleep')

  await page.locator('.situations input[value="laptop"]').check()
  await checkChoice('laptop', '#get')
  const faq = page.locator('#faq details:has(a[href="#get-sleep"])')
  await faq.locator('summary').click()
  await faq.locator('a').click()
  await checkChoice('sleep', '#get-sleep')
  await page.goBack()
  await checkChoice('laptop', '#get')

  // On a short laptop the whole comparison fits. On a smaller phone
  // a direct link to a situation should prioritise the drawing and answers.
  await page.setViewportSize({ width: 1440, height: 700 })
  await page.goto(base + 'index.html#get-phone')
  await checkChoice('phone', '#get-phone')
  await checkFrame('#get-title')
  await page.goto(base + 'index.html#get')
  await checkFrame('#get-title')
  await page.setViewportSize({ width: 320, height: 568 })
  await page.goto(base + 'index.html#get-sleep')
  await checkChoice('sleep', '#get-sleep')
  await checkFrame('.studio')
  await page.context().close()
}

async function checkEditionTextSize() {
  const page = await openPage('fr/index.html#get', { viewport: { width: 320, height: 900 } })
  const cdp = await page.context().newCDPSession(page)
  const readable = async (selector) => {
    const fits = await page.locator(selector).evaluateAll((els) => els.every((el, i) => {
      const current = el.getBoundingClientRect()
      const prev = els[i - 1]?.getBoundingClientRect()
      return el.scrollWidth <= el.clientWidth + 1 && current.right <= innerWidth &&
        (!prev || prev.right <= current.left || prev.bottom <= current.top)
    }))
    assert.ok(fits, selector + ' stays legible when text is enlarged')
  }
  const checkCommand = async () => {
    const command = page.locator('.command:visible')
    assert.ok(await command.evaluate((el) => {
      const code = el.querySelector('pre')
      const button = el.querySelector('button')
      return code.clientWidth >= el.clientWidth - 1 && code.scrollWidth <= code.clientWidth &&
        code.getBoundingClientRect().bottom <= button.getBoundingClientRect().top + 1
    }), 'The copy button leaves the entire line to the command at large text sizes')
    await command.locator('button').click()
    assert.equal(await page.evaluate(() => window.copiedCommand), (await command.locator('code').textContent()).trim())
  }
  for (const standard of [24, 32]) {
    await cdp.send('Page.setFontSizes', { fontSizes: { standard } })
    await readable('.situations label')
    await readable('.install-way .button')
    await checkCommand()
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth))
  }
  await page.goto(base + 'fr/download.html#install-desktop')
  await page.evaluate(() => document.fonts.ready)
  await readable('.editions [role="tab"]')
  await checkTabs(page, 'edition-desktop-tab', 'edition-server-tab', 'edition-server-tab')
  await page.locator('#edition-server-tab').click()
  assert.ok(await page.locator('.server-lead h3').evaluate((el) => el.offsetWidth >= el.parentElement.offsetWidth / 2))
  await checkCommand()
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
    assert.equal(await page.locator('.package-setup .setup-steps:visible').count(), platform === 'all' ? 0 : 1)
    if (platform !== 'all') {
      const steps = page.locator('[data-platform-group="' + platform + '"] .setup-steps li')
      const art = await steps.evaluateAll((items) => items.map((item) => {
        const style = getComputedStyle(item, '::before')
        return [style.backgroundImage, style.backgroundPosition]
      }))
      assert.equal(new Set(art.map(([, position]) => position)).size, 3)
      const theme = await page.locator('html').getAttribute('data-theme')
      assert.ok(art.every(([url]) => url.includes('art/setup-' + theme + '.svg')))
    }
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
  assert.equal(await page.locator('#install .setup-steps li:visible').count(), 3)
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

// The same two picks drive the sails, the comparison and the direction
// of the handoff. Follow real links so a lost query or fragment is visible.
async function checkAgentFleet() {
  const page = await openPage('fr/index.html#agents', {
    viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, colorScheme: 'dark',
  })
  const table = page.locator('.agent-table')
  const ids = await table.locator('.agent-row').evaluateAll((links) => links.map((link) => link.hash.slice('#agent-'.length)))
  assert.deepEqual([...ids].sort(), Object.keys(AGENT_CAPABILITIES).sort())
  await page.locator('.agent-table[data-art-ready]').waitFor()
  assert.ok(await table.evaluate((el) => getComputedStyle(el, '::before').backgroundImage.includes('fleet.svg#night')))
  const fields = page.locator('.fleet-choices select')
  const swap = page.locator('.fleet-choices button')
  const compare = page.locator('.fleet-links .button')
  const handoff = page.locator('.fleet-links .link')
  for (const first of ids) {
    if (await fields.last().inputValue() === first) await swap.tap()
    else await fields.first().selectOption(first)
    for (const second of ids) {
      if (first === second) continue
      await fields.last().selectOption(second)
      const pair = first + ',' + second
      assert.equal(await compare.getAttribute('href'), 'agents.html?pair=' + pair + '#compare')
      assert.equal(await handoff.getAttribute('href'), 'agents.html?pair=' + pair + '#handoff')
      assert.deepEqual(await table.locator('[data-chosen]').evaluateAll((boats) =>
        boats.map((boat) => boat.dataset.rig).sort()), [first, second].sort())
      assert.deepEqual(await fields.evaluateAll((items) => items.map((item) =>
        item.querySelector('option:disabled').value)), [second, first])
    }
  }

  await fields.last().selectOption('opencode')
  const path = '?pair=copilot,opencode'
  assert.ok((await page.locator('[data-lang-switch]').getAttribute('href')).endsWith(path + '#agents'))
  await handoff.tap()
  await page.waitForURL(base + 'fr/agents.html' + path + '#handoff')
  await checkPair(page, 'copilot', 'opencode')
  await page.locator('.relay-scene[data-art-ready]').waitFor()
  assert.equal(await page.locator('#handoff [data-recipient]').textContent(), 'OpenCode')
  assert.equal(await page.locator('#handoff [data-sender]').textContent(), 'GitHub Copilot')
  const sails = () => page.locator('.relay-scene .berth').evaluateAll((boats) => boats.map((el) => [
    el.querySelector('use').getAttribute('href'), getComputedStyle(el, '::after').clipPath.endsWith(' 0%)'),
  ]))
  assert.deepEqual(await sails(), [['#mark-copilot', false], ['#mark-opencode', true]])
  await page.locator('[data-cargo="project"] summary').tap()
  assert.deepEqual(await sails(), [['#mark-copilot', true], ['#mark-opencode', true]])
  await page.locator('[data-cargo="source"] summary').tap()
  assert.deepEqual(await sails(), [['#mark-copilot', true], ['#mark-opencode', false]])
  assert.equal(await page.locator('#handoff details[open]').count(), 1)
  await swap.focus()
  await page.keyboard.press('Enter')
  assert.deepEqual(await sails(), [['#mark-opencode', true], ['#mark-copilot', false]])
  await checkPair(page, 'opencode', 'copilot')
  assert.equal(await page.locator('.relay-scene').evaluate((el) => el.getAnimations({ subtree: true }).length), 0)

  const example = page.locator('.relay-example button')
  await example.tap()
  const viewport = page.locator('.zoom-viewport')
  await page.waitForFunction(() => document.querySelector('[data-zoom-image]').naturalWidth > 0)
  assert.ok(await viewport.evaluate((el) =>
    Math.abs(el.clientHeight - el.clientWidth * 462 / 480) <= 1 && el.scrollWidth === el.clientWidth && el.scrollHeight === el.clientHeight,
  ), 'The whole 480 × 462 handoff dialog fits without panning')
  assert.match(await page.locator('[data-zoom-title]').textContent(), /Claude Code.*Codex/)
  await page.locator('[data-zoom-size]').tap()
  await page.waitForFunction(() => {
    const img = document.querySelector('.zoom-frame img')
    return img.complete && img.currentSrc.includes('/screenshots/fr/handoff-2x-')
  })
  assert.ok(await viewport.evaluate((el) => {
    const img = el.querySelector('img')
    return Math.abs(el.scrollLeft / img.clientWidth - .35) < .01 && Math.abs(el.scrollTop / img.clientHeight - .12) < .01
  }), 'The zoom button starts on the dialog heading')
  await page.keyboard.press('Escape')
  assert.ok(await example.evaluate((el) => document.activeElement === el))

  await page.locator('.relay-links [href="#compare"]').tap()
  await page.waitForURL(base + 'fr/agents.html?pair=opencode,copilot#compare')
  await page.locator('.compare-tools input').check()
  await page.locator('.compare-tail a').tap()
  await page.waitForURL(base + 'fr/agents.html?pair=opencode,copilot&diff=1#handoff')
  // Changing the number of differences above must not move the reader's fingers.
  const top = (await fields.first().boundingBox()).y
  await fields.first().selectOption('antigravity')
  assert.ok(Math.abs((await fields.first().boundingBox()).y - top) < 2)
  await page.locator('[data-lang-switch]').tap()
  await page.waitForURL(base + 'agents.html?pair=antigravity,copilot&diff=1#handoff')
  await checkPair(page, 'antigravity', 'copilot', true)
  assert.equal(await fields.first().inputValue(), 'antigravity')
  assert.equal(await page.locator('.agent-matrix tbody a').count(), 7)
  await page.context().close()
}

async function checkFleetTransition() {
  const page = await openPage('index.html?pair=opencode,copilot#agents', {
    viewport: { width: 1280, height: 900 }, reducedMotion: 'no-preference',
  })
  await page.addInitScript(() => {
    addEventListener('pagereveal', ({ viewTransition }) => {
      if (!viewTransition) return
      window.crew = viewTransition.ready.then(() => document.getAnimations().map((animation) =>
        animation.effect.pseudoElement).filter((name) => name?.startsWith('::view-transition-group(fleet-')).sort())
    })
  })
  await page.locator('.fleet-links .link').click()
  await page.waitForURL(base + 'agents.html?pair=opencode,copilot#handoff')
  const marks = ['::view-transition-group(fleet-copilot)', '::view-transition-group(fleet-opencode)']
  await page.waitForFunction(() => window.crew)
  assert.deepEqual(await page.evaluate(() => window.crew), marks)
  await page.waitForFunction(() => !document.documentElement.hasAttribute('data-carry'))
  await page.locator('.fleet-choices button').click()
  await page.waitForFunction(() => !document.querySelector('.relay-scene').getAnimations({ subtree: true }).length)
  assert.equal(await page.locator('[data-sender]').textContent(), 'GitHub Copilot')
  await page.goBack()
  await page.waitForURL(base + 'index.html?pair=opencode,copilot#agents')
  await page.waitForFunction(() => window.crew)
  assert.deepEqual(await page.evaluate(() => window.crew), marks)
  await page.waitForFunction(() => !document.documentElement.hasAttribute('data-carry'))
  assert.equal(await page.locator('.fleet-choices select').first().inputValue(), 'opencode')
  assert.equal(await page.locator('[style*="view-transition-name"]').count(), 0)
  const destination = page.locator('.fleet-choices select').last()
  if (await destination.evaluate((el) => getComputedStyle(el).appearance === 'base-select')) {
    await destination.focus()
    await page.keyboard.press('Space')
    await destination.locator('option[value="claude"]').waitFor()
    await page.keyboard.press('Home')
    await page.keyboard.press('Enter')
    assert.equal(await destination.inputValue(), 'claude')
    assert.equal(await page.locator('.fleet-links .link').getAttribute('href'), 'agents.html?pair=opencode,claude#handoff')
  }
  await page.context().close()
}

// Late scripts must not push the handoff out from under a visitor arriving
// directly from the home page. Hold the image too, independently of the UI.
async function checkFleetFallbacks() {
  const page = await openPage('fr/index.html', { viewport: { width: 390, height: 844 } })
  const script = Promise.withResolvers()
  const capture = Promise.withResolvers()
  await page.route('**/agents.js*', async (route) => {
    await script.promise
    await route.continue()
  })
  await page.route('**/screenshots/fr/handoff-*.webp', async (route) => {
    await capture.promise
    await route.continue()
  })
  await page.goto(base + 'fr/agents.html?pair=opencode,copilot#handoff', { waitUntil: 'commit' })
  await page.waitForFunction(() => document.readyState === 'interactive' && !document.querySelector('script[blocking]'))
  const scene = page.locator('.relay-scene')
  await page.locator('#handoff').evaluate((el) => el.scrollIntoView({ behavior: 'instant' }))
  const top = (await scene.boundingBox()).y
  script.resolve()
  await page.waitForLoadState('domcontentloaded')
  assert.ok(Math.abs((await scene.boundingBox()).y - top) < 2)
  await page.locator('.relay-example button').click()
  await page.locator('.zoom-dialog [data-zoom-message]').waitFor()
  assert.ok(await page.locator('[data-zoom-size]').isDisabled())
  capture.resolve()
  await page.locator('.zoom-frame img').waitFor()
  await page.keyboard.press('Escape')

  // A regular link home needs no cross-document snapshot of the pair.
  await page.addInitScript(() => document.addEventListener('readystatechange', () => {
    window.waitingForBoats = !!document.querySelector('script[src*="agents.js"][blocking]')
  }, { once: true }))
  await page.locator('header a.brand').click()
  await page.waitForURL(base + 'fr/index.html')
  assert.equal(await page.evaluate(() => window.waitingForBoats), false)

  const cdp = await page.context().newCDPSession(page)
  await page.goto(base + 'fr/index.html?pair=antigravity,copilot#agents')
  await page.setViewportSize({ width: 320, height: 844 })
  for (const standard of [16, 24, 32]) {
    await cdp.send('Page.setFontSizes', { fontSizes: { standard } })
    assert.ok(await page.locator('.roster').evaluate((section) => [...section.querySelectorAll(
      '.agent-name, .agent-choice, .fleet-choices, .fleet-links'
    )].every((item) => item.scrollWidth <= item.clientWidth + 1 && item.getBoundingClientRect().right <= innerWidth)))
  }
  await page.context().close()

  const plain = await openPage('index.html#agents', { javaScriptEnabled: false })
  assert.equal(await plain.locator('.roster .agent-row:visible').count(), 6)
  assert.ok(await plain.locator('.fleet-choices').isHidden())
  // The marks still need a solid background if the SVG cannot be fetched.
  assert.ok(await plain.locator('.roster .yacht').evaluateAll((items) => items.every((el) =>
    [null, '::before'].every((layer) => getComputedStyle(el, layer).backgroundImage.includes('radial-gradient')))))
  await plain.locator('.fleet-links .link').click()
  assert.ok(await plain.locator('.relay-example picture img').isVisible())
  assert.equal(await plain.locator('.agent-matrix tbody td:visible').count(), 42)
  await plain.context().close()
}

async function checkAgentLinks() {
  const page = await openPage('index.html', { viewport: { width: 320, height: 800 } })
  await page.locator('.roster a[href$="#compare"]').click()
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
  await page.goto(base + 'fr/agents.html#agent-grok')
  await page.locator('.agent-jumps [href$="#handoff"]').click()
  await page.waitForURL(base + 'fr/agents.html?pair=grok,claude#handoff')
  await page.locator('[data-lang-switch]').click()
  await page.waitForURL(base + 'agents.html?pair=grok,claude#handoff')
  assert.equal(await page.locator('#agent-tab-grok').getAttribute('aria-selected'), 'true')
  assert.equal(await page.locator('.relay-example img').getAttribute('src'), 'screenshots/handoff-light.webp')
  await checkPair(page, 'grok', 'claude')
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

// The labels in the page work immediately. Opening the finder is the
// first reason to request the full catalog, even on a slow connection.
async function checkFinder() {
  const page = await openPage('index.html#capabilities')
  const dialog = page.locator('.finder')
  const input = dialog.locator('input')
  const options = dialog.getByRole('option')
  assert.ok(await page.evaluate(() => performance.getEntriesByType('resource').every(({ name }) => !name.endsWith('/features.html'))))
  let requests = 0
  const gate = Promise.withResolvers()
  await page.route('**/features.html', async (route) => {
    requests++
    await gate.promise
    await route.continue()
  })
  // The parallel-work group: its first entries have a guide page and a place in the gallery.
  const parallel = page.locator('.tile:has(.branches)')
  const card = parallel.locator('.tile-open')
  await card.click()
  assert.equal(await options.count(), await parallel.locator('.tile-links a').count())
  assert.equal(await input.getAttribute('aria-activedescendant'), 'tool-worktrees')
  await input.press('ArrowDown')
  assert.equal(await dialog.locator('.finder-page').getAttribute('href'), 'features.html#activity')
  assert.ok(await dialog.locator('.finder-guide').isHidden())
  gate.resolve()
  await dialog.locator('.finder-guide').waitFor()
  assert.equal(await dialog.locator('.finder-guide').getAttribute('href'), 'guide/session-wall.html')
  assert.equal(await input.getAttribute('aria-activedescendant'), 'tool-activity', 'The response keeps the selected entry')
  await dialog.locator('.finder-spot').click()
  await page.locator('#preview-activity .landmark-detail').waitFor()
  assert.equal(new URL(page.url()).hash, '#spot-permission')
  await page.goBack()
  await page.waitForURL('**/index.html#capabilities')
  await dialog.locator('.finder-spot:focus').waitFor()
  assert.equal(await input.getAttribute('aria-activedescendant'), 'tool-activity')
  assert.equal(await options.count(), await parallel.locator('.tile-links a').count())
  await page.goForward()
  await page.locator('#preview-activity .landmark-detail').waitFor()
  assert.ok(await dialog.isHidden())
  await page.goBack()
  await dialog.locator('.finder-spot:focus').waitFor()
  await page.keyboard.press('Escape')
  await dialog.waitFor({ state: 'hidden' })
  assert.ok(await card.evaluate((el) => el === document.activeElement))
  await page.keyboard.press('Control+k')
  assert.ok(await input.evaluate((el) => el === document.activeElement))
  const total = await page.locator('.current-run:first-child [data-tool]').count()
  assert.equal(await options.count(), total)
  await checkSearchOrder(input, options, 'en', 'tool-')
  await input.fill('webhook')
  assert.equal(await dialog.locator('.finder-edition').textContent(), 'Server')
  assert.equal(await dialog.locator('.finder-page').getAttribute('href'), 'features.html#webhooks')
  assert.equal(await dialog.locator('.finder-browse').getAttribute('href'), 'features.html?q=webhook#catalog')
  await input.fill('does-not-exist')
  assert.equal(await options.count(), 0)
  assert.ok(await dialog.locator('article').isHidden())
  assert.equal(await input.getAttribute('aria-activedescendant'), null)
  await dialog.locator('.finder-scope button').click()
  assert.equal(await options.count(), total)
  await input.press('ArrowUp')
  assert.equal(await options.last().getAttribute('aria-selected'), 'true')
  assert.ok(await options.last().evaluate((el) =>
    el.getBoundingClientRect().bottom <= el.parentElement.getBoundingClientRect().bottom + 1))
  await input.press('Escape')
  await dialog.waitFor({ state: 'hidden' })
  for (const card of await page.locator('.tile:has(.tile-open)').all()) {
    const examples = await card.locator('.tile-tools a').evaluateAll((links) => links.slice(0, 2).map((link) => link.firstChild.textContent.trim()))
    const label = await card.locator('button').innerText()
    assert.ok(examples.every((name) => label.includes(name)))
    await card.locator('button').click()
    const targets = (links) => links.evaluateAll((items) => items.map((item) => item.getAttribute('href')))
    assert.deepEqual(await targets(options), await targets(card.locator('.tile-tools a')))
    const drawing = await card.locator('.tile-art').getAttribute('class')
    assert.equal(await dialog.locator('.tile-art').getAttribute('class'), drawing)
    await input.press('Escape')
    await dialog.waitFor({ state: 'hidden' })
    assert.ok(await card.locator('button:focus').isVisible())
  }
  assert.equal(requests, 1)
  await page.context().close()
}

// A phone keyboard can shrink just the visual viewport and pan the page.
// Headless Chromium has no software keyboard of its own.
async function resizeKeyboard(page, width, height, available) {
  await page.setViewportSize({ width, height })
  await page.evaluate((visible) => {
    Object.defineProperty(visualViewport, 'height', { value: visible, configurable: true })
    Object.defineProperty(visualViewport, 'offsetTop', { value: 38, configurable: true })
    visualViewport.dispatchEvent(new Event('resize'))
  }, available)
}

async function checkFinderOnPhone() {
  const page = await openPage('fr/index.html#capabilities', {
    viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, colorScheme: 'dark',
  })
  const dialog = page.locator('.finder')
  const input = dialog.locator('input')
  // An unavailable preview must not strand someone who wants the full page.
  await page.route('**/features.html', (route) => route.fulfill({ contentType: 'text/html', body: '<!doctype html>' }), { times: 1 })
  await page.locator('.current [data-tool="native-agents"]').first().tap()
  await dialog.locator('.finder-description').filter({ hasText: 'indisponible' }).waitFor()
  assert.equal(await dialog.locator('.finder-page').getAttribute('href'), 'features.html#native-agents')
  await dialog.locator('[data-dialog-close]').tap()
  await page.locator('.finder-open').tap()
  await input.fill('dictee')
  const option = page.locator('#tool-dictation[data-category]')
  await option.waitFor()
  assert.ok((await dialog.boundingBox()).height < 400, 'A short list fits its results')
  for (const [width, height, available] of [[390, 844, 490], [844, 390, 145], [568, 320, 131]]) {
    await resizeKeyboard(page, width, height, available)
    for (const control of [input, option, dialog.locator('[data-dialog-close]')]) {
      const box = await control.boundingBox()
      assert.ok(box && box.y >= 38 && box.y + box.height <= 38 + available, 'Finder stays above the keyboard')
    }
    await input.fill('not-a-result')
    assert.ok(await input.evaluate((field) => {
      const rect = field.getBoundingClientRect()
      return document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2) === field
    }), 'The empty state never covers the search field')
    await input.fill('dictee')
  }
  await option.tap()
  await resizeKeyboard(page, 390, 844, 844)
  assert.equal(await dialog.locator('h2').innerText(), 'Dictée et mode vocal')
  assert.equal(await dialog.locator('.finder-edition').innerText(), 'Desktop et Server')
  assert.equal(await dialog.locator('.finder-guide').getAttribute('href'), 'guide/voice.html')
  assert.ok(await dialog.locator('.finder-demo').isHidden())
  await dialog.locator('.finder-guide').tap()
  await page.waitForURL('**/fr/guide/voice.html')
  await page.goBack()
  await dialog.locator('.finder-guide:focus').waitFor()
  assert.equal(await dialog.locator('h2').innerText(), 'Dictée et mode vocal')
  await dialog.locator('.finder-back').tap()
  assert.equal(await input.inputValue(), 'dictee')
  assert.ok(await option.isVisible())
  await dialog.locator('.finder-browse').tap()
  await page.waitForURL('**/fr/features.html?q=dictee#catalog')
  await page.goBack()
  await dialog.locator('.finder-browse:focus').waitFor()
  assert.ok(await option.isVisible())
  assert.equal(await input.inputValue(), 'dictee')
  await page.keyboard.press('Escape')
  await dialog.waitFor({ state: 'hidden' })
  await page.waitForFunction(() => !history.state?.finder)
  await page.reload()
  assert.ok(await dialog.isHidden())
  await page.context().close()
}

// Each quote in the two recordings starts at a different time. A clip
// opens over the finder and hands the exact selection back on close.
async function checkFinderTour() {
  for (const [folder, width, time] of [['', 1440, 138], ['fr/', 320, 134]]) {
    const page = await openPage(folder + 'index.html#capabilities', { viewport: { width, height: 800 } })
    const picker = page.locator('.finder')
    const demo = picker.locator('.finder-demo')
    const player = page.locator('[data-film-dialog]')
    const captions = await readFile(resolve(site, 'film', folder, 'tour.vtt'), 'utf8')
    const starts = new Set([...captions.matchAll(/^(\d+):(\d+)\.\d+ -->/gm)].map(([, m, s]) => 60 * Number(m) + Number(s)))
    const moments = await page.locator('.current-run:first-child [data-tour]').evaluateAll((items) =>
      items.map((item) => [item.dataset.tool, Number(item.dataset.tour)]))
    for (const [id, at] of moments) assert.ok(starts.has(at), `${folder}#${id}: demo should begin at a caption`)
    await page.locator('.finder-open').click()
    await picker.locator('input').fill('git')
    await page.locator('#tool-worktrees[data-category]').click()
    assert.equal(await demo.getAttribute('href'), '#tour=' + time)
    assert.ok(await page.evaluate(() => performance.getEntriesByType('resource').every(({ name }) => !name.endsWith('.mp4'))))
    await demo.click()
    await player.waitFor()
    const playing = () => page.waitForFunction((start) => {
      const film = document.querySelector('[data-film="tour"]')
      return !film.paused && !film.seeking && film.readyState >= 2 && film.currentTime >= start && film.currentTime < start + 3
    }, time)
    await playing()
    // Close and reopen before the first close event has been delivered.
    await page.evaluate(() => new Promise((resolve) => {
      const dialog = document.querySelector('[data-film-dialog]')
      dialog.addEventListener('close', () => resolve(), { once: true })
      dialog.close()
      document.querySelector('.finder-demo').click()
    }))
    await playing()
    await page.keyboard.press('Escape')
    await player.waitFor({ state: 'hidden' })
    await page.waitForFunction(() => document.querySelector('[data-film="tour"]').paused)
    assert.equal(await picker.locator('input').inputValue(), 'git')
    assert.ok(await demo.evaluate((link) => document.activeElement === link))
    assert.equal(await picker.locator('.finder-page').getAttribute('href'), 'features.html#worktrees')
    await page.context().close()
  }
}

// A primary entry should beat a passing mention, even if its title
// omits the term entirely (e.g. "terminal" in the French "Terminaux").
async function checkSystemColors() {
  for (const [file, selector] of [
    ['index.html', '#gallery .tabs [aria-selected="true"]'],
    ['agents.html?pair=claude,codex#compare', '.compare-tools [aria-pressed="true"]'],
    ['download.html?platform=mac', '.platform-filter [aria-pressed="true"]'],
  ]) {
    const page = await openPage(file, { forcedColors: 'active' })
    const selected = page.locator(selector).first()
    await selected.waitFor()
    assert.ok(await selected.evaluate((el) => {
      const style = getComputedStyle(el)
      return style.outlineStyle !== 'none' && style.textDecorationLine.includes('underline')
    }), file + ' keeps the selection visible when the OS replaces fills and shadows')
    await page.context().close()
  }
}

async function checkHistoryLimit() {
  for (const [file, field, empty] of [
    ['features.html', '#feature-search', '[data-catalog-empty]'],
    ['changelog.html', '#release-search', '[data-changelog-empty]'],
  ]) {
    const page = await openPage(file)
    // WebKit can refuse a write after a burst. Results must never lag the field.
    await page.evaluate(() => {
      history.replaceState = () => { throw new DOMException('Too many updates', 'SecurityError') }
    })
    await page.locator(field).fill('nomatchxyz')
    assert.ok(await page.locator(empty).isVisible(), file + ' shows an empty search result')
    await page.locator(field).fill('voice')
    assert.ok(await page.locator(empty).isHidden(), file + ' still reacts after a history error')
    await page.context().close()
  }
}

async function checkHomeSearch(folder) {
  const page = await openPage(folder + 'index.html#capabilities', { reducedMotion: 'no-preference' })
  const input = page.locator('.finder input')
  const first = page.locator('.finder [role="option"]').first()
  await page.locator('.finder-open').click()
  await page.locator('.finder [role="option"][data-category]').first().waitFor()
  for (const tile of await page.locator('.tile:has(.tile-tools)').all()) {
    const phrase = await tile.locator('h3').innerText()
    await input.fill(phrase)
    const hits = await tile.locator('.tile-links a').evaluateAll((links) => links.map((link) => link.hash))
    assert.ok(hits.includes(await first.evaluate((link) => link.hash)), phrase)
  }
  await checkSearchOrder(input, page.locator('.finder [role="option"]'), folder ? 'fr' : 'en', 'tool-')
  await input.press('Escape')
  for (const id of ['how', 'faq', 'capabilities']) {
    await page.evaluate((id) => { location.hash = id }, id)
    await page.waitForFunction((id) => document.querySelector('[data-lang-switch]').hash === '#' + id, id)
  }
  await page.goto(base + folder + 'index.html#film')
  await page.locator('[data-film-dialog][open]').waitFor()
  assert.ok(await page.locator('[data-film-dialog]').evaluate((el) => el.contains(document.activeElement)))
  await page.context().close()
}

async function checkSearchOrder(input, rows, lang, prefix = '') {
  const cases = { git: 'git', terminal: 'terminals', benchmark: 'benchmarks', mac: 'desktop', actions: 'project-actions' }
  if (lang === 'fr') Object.assign(cases, { activite: 'activity', 'acces distant': 'remote-access', 'serveur': 'server' })
  Object.assign(cases, lang === 'fr' ? {
    'planifier': 'schedules', 'continuer sur mon téléphone': 'remote-access', 'combien ça coûte ?': 'consumption',
  } : {
    'schedule a task every morning': 'schedules', 'run two agents in parallel': 'worktrees', 'compare two agents': 'benchmarks',
  })
  for (const [query, id] of Object.entries(cases)) {
    await input.fill(query)
    assert.equal(await rows.first().getAttribute('id'), prefix + id, query)
  }
  await input.fill('git')
  assert.ok(await rows.evaluateAll((items) => items.every((el) => !el.id.endsWith('command-palette'))))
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
  await page.locator('#feature-search').fill('g')
  assert.equal(await page.locator('[data-feature][open]').count(), 0, 'One letter filters without expanding the whole catalog')
  await checkSearchOrder(page.locator('#feature-search'), page.locator('[data-feature]:visible'), lang)
  await page.locator('#feature-search').fill(lang === 'fr' ? 'dictee' : 'dictation')
  assert.ok(await page.locator('#dictation .feature-guide').isVisible())
  assert.ok(await page.evaluate(() => !CSS.highlights || CSS.highlights.get('search-match')?.size > 0), 'Search marks the accented spelling')
  await page.locator('#feature-search').press('Escape')
  assert.equal(await page.locator('#feature-search').inputValue(), '')
  assert.deepEqual(await page.locator('[data-feature]').evaluateAll((rows) => rows.map((row) => row.id)), targets.map(([id]) => id))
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
  await input.press('Control+k')
  assert.ok(await input.isVisible())
  await input.press('ArrowDown')
  assert.equal(await results.nth(1).getAttribute('aria-selected'), 'true')
  await input.fill(isFrench(page) ? 'Comment ouvrir mon projet nomatchxyz ?' : 'How do I open my project nomatchxyz?')
  assert.equal(await results.count(), 0, 'Simplifying a question must preserve unknown nouns')
  assert.equal(await input.getAttribute('aria-activedescendant'), null)
  await input.fill(isFrench(page) ? 'projet' : 'project')
  assert.ok((await results.first().getAttribute('href')).endsWith('/guide/projects.html'))
  assert.equal(await results.first().getAttribute('data-section'), 'projects')
  await input.fill('kanban')
  assert.ok((await results.first().getAttribute('href')).endsWith('/guide/board.html'))
  await input.fill(isFrench(page) ? 'activer l acces a distance' : 'turn on remote access')
  assert.ok((await results.first().getAttribute('href')).includes('/guide/remote-access.html#'))
  const phrases = isFrench(page) ? [
    ['Comment utiliser les worktrees ?', 'worktrees.html'],
    ['Comment installer Sillage sur Windows ?', 'install-desktop.html#installer-sur-windows'],
    ['Comment ouvrir un projet ?', 'getting-started.html#5-ouvrir-ou-creer-un-projet'],
    ['Où sont stockées mes conversations ?', 'storage-and-backup.html'],
    ['Comment activer le mode vocal ?', 'voice.html'],
    ['Comment planifier une tâche ?', 'scheduled-tasks.html'],
    ['installer sur un serveur', 'install-server.html'],
    ['passer le relais', 'switch-agents.html'],
    ['file de messages', 'conversations.html'],
    ['ajouter un deuxième compte', 'agent-accounts.html'],
  ] : [
    ['How do I use worktrees?', 'worktrees.html'],
    ['How to install Sillage on Windows?', 'install-desktop.html#install-on-windows'],
    ['How do I open a project?', 'getting-started.html#5-open-or-create-a-project'],
    ['Where are my conversations stored?', 'storage-and-backup.html'],
    ['How do I enable voice mode?', 'voice.html'],
    ['How do I schedule a task?', 'scheduled-tasks.html'],
    ['what is a skill?', 'skills.html'],
    ['hand over', 'switch-agents.html'],
    ['message queue', 'conversations.html'],
    ['add a second account', 'agent-accounts.html'],
  ]
  for (const [phrase, href] of phrases) {
    await input.fill(phrase)
    assert.equal(await results.first().getAttribute('href'), base + folderOf(page) + 'guide/' + href, phrase)
  }
  await input.press('Escape')
  assert.ok(await page.locator('.guide-search').isHidden())
  const shortcut = page.locator('.page-intro a[href="#guides"]')
  await shortcut.click()
  const topics = page.locator('.guide-sections button')
  const articles = page.locator('.guide-articles a')
  assert.deepEqual(await topics.evaluateAll((els) => els.map((el) => el.dataset.section)), guideIndex.sections.map((s) => s.id))
  assert.ok(await topics.first().evaluate((el) => document.activeElement === el), 'Topic browsing keeps the phone keyboard down')
  await topics.first().press('ArrowDown')
  await page.keyboard.press('ArrowRight')
  const agents = guideIndex.sections[1]
  assert.deepEqual(await articles.evaluateAll((els) => els.map((el) => el.pathname.split('/').pop())), agents.pages.map((id) => id + '.html'))
  assert.ok(await articles.first().evaluate((el) => document.activeElement === el))
  await page.keyboard.press('ArrowLeft')
  assert.ok(await topics.nth(1).evaluate((el) => document.activeElement === el))
  const before = await input.boundingBox()
  await input.fill('kanban')
  const after = await input.boundingBox()
  assert.equal(after.x, before.x, 'Typing in the topic browser must not move the search field')
  assert.equal(after.y, before.y)
  assert.ok(await page.locator('.guide-directory').isHidden())
  assert.ok((await results.first().getAttribute('href')).endsWith('/guide/board.html'))
  await page.locator('.guide-browse').click()
  assert.ok(await topics.first().isVisible())
  await page.keyboard.press('Escape')
  assert.ok(await shortcut.evaluate((el) => document.activeElement === el))
  assert.equal(await page.evaluate(() => performance.getEntriesByType('resource').filter(({ name }) => name.endsWith('/guide/search.json')).length), 1)
}

async function checkFirstSession() {
  const page = await openPage('fr/index.html#faq', { colorScheme: 'dark' })
  const logo = page.locator('.guidebook[data-art-ready]')
  await logo.waitFor()
  assert.ok(await logo.evaluate((el) => getComputedStyle(el).backgroundImage.endsWith('/art/guidebook.svg#night")')))
  await page.locator('.book-link').click()
  await page.waitForURL(base + 'fr/docs.html#start')
  await page.evaluate(() => document.fonts.ready)
  const list = page.locator('.steps')
  const step = page.locator('.steps [aria-selected="true"]')
  const arrow = page.locator('.step-keys button')
  const anchors = ['install', 'open', 'agent', 'project', 'ask', 'phone']
  const height = await page.locator('.first-session').evaluate((el) => el.offsetHeight)
  assert.equal(await list.getAttribute('aria-orientation'), 'vertical')
  assert.equal(await arrow.first().getAttribute('aria-disabled'), 'true')
  for (const [index, id] of anchors.entries()) {
    if (index) await step.press('ArrowDown')
    assert.equal(await step.getAttribute('aria-controls'), 'start-' + id)
    assert.equal(await page.locator('.first-step:visible').getAttribute('id'), 'start-' + id)
    assert.equal(await page.locator('.first-session').evaluate((el) => el.offsetHeight), height)
    const stop = page.locator('.landings i:visible')
    assert.equal(await stop.count(), 1)
    assert.equal(await stop.evaluate((el) => [...el.parentElement.children].indexOf(el)), index)
    assert.ok(await stop.evaluate((el) => {
      const stage = el.closest('.crossing')
      return getComputedStyle(el).backgroundImage.endsWith('/art/journey.svg#night")') &&
        Math.abs(el.getBoundingClientRect().left - stage.getBoundingClientRect().left) < 1
    }))
  }
  assert.equal(await arrow.last().getAttribute('aria-disabled'), 'true')
  await arrow.first().click()
  assert.equal(page.url(), base + 'fr/docs.html#start-ask')
  await page.locator('.step-share button').click()
  assert.equal(await page.evaluate(() => window.copiedCommand), page.url())
  await page.locator('[data-lang-switch]').click()
  await page.waitForURL(base + 'docs.html#start-ask')
  assert.ok(await page.locator('#start-ask').isVisible())
  await page.setViewportSize({ width: 390, height: 844 })
  await page.locator('.steps[aria-orientation="horizontal"]').waitFor()
  const copy = page.locator('[data-copy="#starter-prompt"]')
  assert.ok((await copy.locator('[data-copy-label]').boundingBox()).width > 20)
  await copy.click()
  assert.equal(await page.evaluate(() => window.copiedCommand), await page.locator('#starter-prompt').textContent())
  await page.evaluate(() => {
    navigator.clipboard.writeText = async () => { throw new Error('Permission denied') }
    document.execCommand = () => false
  })
  await copy.click()
  assert.equal(await page.evaluate(() => window.getSelection().toString()), await page.locator('#starter-prompt').textContent())
  await page.locator('.step-share button').click()
  assert.equal(await page.evaluate(() => window.getSelection().toString()), page.url())
  await page.keyboard.press('Escape')
  assert.ok(await page.locator('.step-share [role="status"]').isHidden())
  await step.press('ArrowRight')
  assert.equal(page.url(), base + 'docs.html#start-phone')
  await step.press('Home')
  assert.ok(await page.locator('#start-install').isVisible())
  await page.goto(base + 'fr/download.html')
  await page.locator('.open-guide .button-primary').click()
  await page.waitForURL(base + 'fr/docs.html#start-open')
  assert.ok(await page.locator('#start-open').isVisible())
  await page.context().close()
}

// A page that's even briefly wider than the phone aborts a shared transition.
// Measure the incoming frame, before the intro drawing has settled.
async function checkGuideTransition() {
  const page = await openPage('fr/index.html#faq', {
    viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, reducedMotion: 'no-preference',
  })
  await page.addInitScript(() => {
    addEventListener('pagereveal', ({ viewTransition }) => {
      window.revealWidth = innerWidth
      if (!viewTransition) return
      window.sailing = viewTransition.ready.then(() => document.getAnimations().some(
        (motion) => motion.effect?.pseudoElement === '::view-transition-group(sailing)'
      ), () => false)
    })
  })
  const book = page.locator('.guidebook')
  await book.evaluate((el) => el.scrollIntoView({ block: 'center', behavior: 'instant' }))
  await page.locator('.guidebook[data-art-ready]').waitFor()
  await page.locator('.book-link').tap()
  await page.waitForURL(base + 'fr/docs.html#start')
  await page.waitForFunction(() => window.revealWidth)
  assert.equal(await page.evaluate(() => window.revealWidth), 390)
  assert.equal(await page.evaluate(() => window.sailing), true, 'Keep the boat through the page change')
  await page.waitForFunction(() => !document.documentElement.hasAttribute('data-carry'))
  assert.ok((await page.locator('#start-title').boundingBox()).y >= (await page.locator('.topbar').boundingBox()).height)
  await page.locator('#step-phone').tap()
  await page.waitForFunction(() => document.querySelector('.crossing .sailboat').getAnimations().length)
  await page.waitForFunction(() => !document.querySelector('.crossing').getAnimations({ subtree: true }).length)
  assert.equal(await page.locator('.landings i:visible').count(), 1)
  await page.goto(base + 'fr/features.html')
  await page.waitForFunction(() => window.revealWidth)
  assert.equal(await page.evaluate(() => window.revealWidth), 390)
  await page.context().close()
}

async function checkGuideOnPhone() {
  const page = await openPage('fr/guide/getting-started.html', {
    viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true,
  })
  // A shared step must be readable as soon as the document arrives.
  const main = Promise.withResolvers()
  await page.route('**/main.js*', async (route) => {
    await main.promise
    await route.continue()
  }, { times: 1 })
  await page.goto(base + 'fr/docs.html#start-ask', { waitUntil: 'commit' })
  const prompt = page.locator('#start-ask')
  await prompt.waitFor()
  await page.evaluate(() => document.fonts.ready)
  assert.ok(await page.locator('#step-ask').isDisabled())
  const before = await prompt.locator('.link').boundingBox()
  assert.ok(before.y > 0 && before.y + before.height <= 844)
  main.resolve()
  await page.waitForLoadState('load')
  const after = await prompt.locator('.link').boundingBox()
  assert.ok(Math.abs(before.x - after.x) <= 1 && Math.abs(before.y - after.y) <= 2)

  const input = page.locator('.guide-query input')
  const result = page.locator('#guide-results a').first()
  // Switch from browsing to typing before a slow index arrives.
  const loaded = Promise.withResolvers()
  await page.route('**/guide/search.json', async (route) => {
    await loaded.promise
    await route.continue()
  }, { times: 1 })
  await page.locator('.page-intro a[href="#guides"]').tap()
  await page.locator('.guide-search-status').filter({ hasText: 'Chargement' }).waitFor()
  await input.fill('git')
  loaded.resolve()
  await result.waitFor()
  assert.ok(await page.locator('.guide-directory').isHidden())
  for (const [width, height, available] of [[390, 844, 490], [844, 390, 145], [568, 320, 131]]) {
    await resizeKeyboard(page, width, height, available)
    assert.ok(await result.evaluate((el) => {
      const row = el.getBoundingClientRect()
      const list = el.closest('ul').getBoundingClientRect()
      return row.top >= list.top && row.bottom <= list.bottom + 1 &&
        row.bottom <= visualViewport.offsetTop + visualViewport.height
    }), 'Show a complete result above the keyboard')
  }
  await input.press('Escape')

  const cdp = await page.context().newCDPSession(page)
  for (const [width, standard] of [[320, 32], [1440, 28]]) {
    await page.setViewportSize({ width, height: 800 })
    await cdp.send('Page.setFontSizes', { fontSizes: { standard } })
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth))
    await page.locator('.page-intro a[href="#guides"]').click()
    await page.locator('.guide-sections [data-section="planning"]').click()
    assert.ok(await page.locator('.guide-search').evaluate((el) => el.scrollWidth <= el.clientWidth),
      'A collapsed topic heading must not widen the dialog at large font sizes')
    await page.keyboard.press('Escape')
  }
  await page.context().close()
}

async function checkGuideSearch(folder) {
  const page = await openPage(folder + 'guide/remote-access.html')
  const input = page.locator('.guide-query input')
  const selected = page.locator('#guide-results [aria-selected="true"]')
  // Exercise the same index as the browser. Shared titles may tie, but each
  // distinct section title must take the reader straight to that heading.
  const entries = JSON.parse(readFileSync(resolve(site, folder, 'guide/search.json'), 'utf8'))
  const missed = await page.evaluate((entries) => {
    const search = guideSearchIndex(entries, document.documentElement.lang === 'fr')
    const targets = new Map()
    for (const { title, slug, headings } of entries) {
      for (const { text, id } of [{ text: title }, ...headings]) {
        const key = normalizeSearch(text)
        targets.set(key, targets.has(key) ? null : { text, slug, id })
      }
    }
    const missed = []
    for (const target of targets.values()) {
      if (!target) continue
      const first = search(target.text).matches[0]
      if (first?.page.slug !== target.slug || first?.heading?.id !== target.id) missed.push(target.text)
    }
    return missed
  }, entries)
  assert.deepEqual(missed, [])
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
  execFileSync(process.execPath, [fileURLToPath(new URL('./site-assets.mjs', import.meta.url))])
  console.log('PASS all local assets in the Pages build')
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
  for (const folder of ['', 'fr/']) {
    await checkHomeSearch(folder)
    await checkGuideSearch(folder)
  }
  await checkSystemColors()
  await checkHistoryLimit()
  console.log('PASS selected controls in forced colors and live results under browser history limits')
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
  assert.ok(await choices.locator('[data-platform-group="linux"] .setup-steps').isVisible())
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
  assert.ok(await choices.locator('[data-platform-group="windows"] .setup-steps').isVisible())
  await choices.context().close()
  console.log('PASS edition, platform and setup instructions preserved across languages')
  await checkSetupLinks()
  console.log('PASS six packages and two home page downloads leave the matching setup instructions in reach')

  await checkFirstSession()
  await checkGuideTransition()
  await checkGuideOnPhone()
  console.log('PASS illustrated first session, step links, keyboard controls, translations and prompt copy')
  await checkFinder()
  console.log('PASS home page feature search, ranking, keyboard navigation and round trips through the gallery')
  await checkFinderOnPhone()
  console.log('PASS mobile search, software keyboard, network fallback and return from the guide and catalog')
  await checkFinderTour()
  console.log('PASS feature videos, local caption times and return to the selected result')
  await checkAgentFleet()
  await checkFleetTransition()
  await checkFleetFallbacks()
  console.log('PASS six boats, thirty handoff directions, transfer details, real capture and return to the fleet')
  await checkAgentLinks()
  console.log('PASS agent comparison, filters, share links and languages')

  const navigation = await openPage('index.html', { viewport: { width: 390, height: 844 }, colorScheme: 'light' })
  assert.ok(await navigation.evaluate(() => performance.getEntriesByType('resource').every(({ name }) => !/\/art\/(?:(?:route|flow|kit)-(?:light|dark)|work|guidebook|journey|fleet)\.svg/.test(name))),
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
  await checkLandmarks()
  console.log('PASS gallery details, catalog links, matching highlights and keyboard navigation')
  await checkSharedCapture()
  await checkCapturePanning()
  console.log('PASS localized guide captures, precise zoom and panning while the original loads')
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
    assert.ok(await narrow.locator('.nav-inner .brand').evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
      'The first link leaves room for the entire wordmark')
    await narrow.context().close()
  }
  console.log('PASS one-row top bar in both languages from 360 to 960px')
  await checkSituationLinks()
  console.log('PASS edition links, language switching, stable scroll position and Back from the FAQ')
  await checkEditionTextSize()
  console.log('PASS stacked controls, keyboard navigation and copy buttons at up to 200% browser text size')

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
      assert.equal(await video.evaluate((el) => el.textTracks[0].mode), 'showing')
      // The transcript must still work after someone turns captions off.
      await video.evaluate((el) => { el.textTracks[0].mode = 'disabled' })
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
    for (const [width, height, available] of [[390, 844, 490], [568, 320, 131]]) {
      await resizeKeyboard(page, width, height, available)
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

  const animated = await openPage('index.html', { reducedMotion: 'no-preference' }, {
    // A busy tab can deliver collapse and reveal together. Batch the two real
    // observations so this never depends on which frame the browser picks.
    init: () => {
      window.IntersectionObserver = class extends IntersectionObserver {
        constructor(notify, options) {
          const held = []
          super((entries, observer) => {
            if (!entries[0].target.matches('.lake')) return notify(entries, observer)
            held.push(...entries)
            if (!held.at(-1).isIntersecting) return
            if (held.length > 1) window.lakeRevealed = true
            notify(held.splice(0), observer)
          }, options)
        }
      }
    },
  })
  await animated.locator('.hero-trace').waitFor({ state: 'attached' })
  // Time-based animations only: scroll-driven ones follow the reader and never finish on their own.
  await animated.evaluate(() => Promise.all(document.getAnimations().filter((animation) => animation.timeline === document.timeline && animation.effect?.getTiming().iterations !== Infinity).map((animation) => animation.finished.catch(() => {}))))
  assert.equal(await animated.locator('h1').evaluate((element) => getComputedStyle(element).opacity), '1', 'The headline is fully visible after its entrance')
  assert.equal(await animated.locator('.gallery').evaluate((element) => getComputedStyle(element).opacity), '1', 'Real captures are fully visible')
  // A collapsed preview has no size. ResizeObserver should keep the last
  // valid coordinates and reconnect the links once the lake is visible.
  const currentFrame = await animated.locator('.hero-trace').getAttribute('viewBox')
  const hiddenFrame = await animated.locator('.hero').evaluate(async (hero) => {
    hero.hidden = true
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    const box = hero.querySelector('.hero-trace').getAttribute('viewBox')
    hero.hidden = false
    return box
  })
  assert.equal(hiddenFrame, currentFrame, 'The wake stays finite while hidden')
  await animated.waitForFunction(() => window.lakeRevealed && document.querySelector('[data-wake]').width > 0)

  // Moving over the water draws a ripple, even after the initial shimmer has stopped.
  const water = animated.locator('[data-wake]')
  const bounds = await water.boundingBox()
  // Sample in the page while moving. On a busy runner the ripple can fade before
  // the next round trip to the browser.
  await Promise.all([
    animated.waitForFunction(() => {
      const canvas = document.querySelector('[data-wake]')
      const context = canvas.getContext('2d')
      const strip = context.getImageData(canvas.width * .88 - 64, canvas.height * .85 - 1, 128, 3).data
      return strip.some((value, i) => i % 4 === 3 && value > 20)
    }),
    animated.mouse.move(bounds.x + bounds.width * .88, bounds.y + bounds.height * .85),
  ])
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
      await checkStudio(page, colorScheme)
      assert.equal(await page.locator('.finder-open').getAttribute('href'), 'features.html#catalog')
      assert.equal(await page.locator('.tile-tools summary:visible').count(), capabilityCount)
      await page.locator('.tile:has(.branches) .tile-tools summary').click()
      assert.ok(await page.locator('.tile-links a[href="features.html#worktrees"]').isVisible())
      assert.ok(await page.locator('.gallery .explore').isHidden())
      assert.equal(await page.locator('.landmarks button:visible').count(), 0)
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
      for (const note of await page.locator('.package-setup').all()) {
        await note.locator('summary').click()
        assert.equal(await note.locator('li:visible').count(), 3)
      }
    }
    if (file === 'docs.html') {
      assert.equal(await page.locator('.guide-entry:visible').count(), guideIndex.pages.length)
      assert.ok(await page.locator('.guide-search-open').isHidden())
      assert.equal(await page.locator('.first-step h3:visible').count(), 6)
      assert.ok(await page.locator('.steps').isHidden())
      assert.equal(await page.locator('.step-keys button:visible').count(), 0)
      assert.ok(await page.locator('#starter-prompt').isVisible())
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
