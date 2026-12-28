import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { frozenAnswers, serveBuild } from './frozen-server.mjs'

/**
 * The phone as two builds of the web app draw it, compared pixel by pixel: every screen a phone can
 * reach, and what opens over it. Both builds stand before the same server with the same answers
 * (frozen-server.mjs), the clock stopped, animations finished and carets hidden, so that a
 * difference can only come from the code.
 *
 * What opens over a screen is found rather than listed: each control of the first build that
 * announces a menu or a dialog is pressed in both. A sheet added later is then compared as well.
 */

/** Two phones, then one as long as its pages: what is under the fold of the first two, without the sheets. */
export const PHONES = [{ width: 390, height: 844 }, { width: 440, height: 894 }, { width: 390, height: 3200, whole: true }]
const THEMES = ['dark', 'light']
/** Screens that draw what lives outside Sillage and never stand still, or that leave it. */
const LEAVE = /déconnecter|sign out/i

const SETTINGS = [
  '', 'compte', 'general', 'apparence', 'fonctionnalites', 'veille', 'sons', 'radio', 'navigateur', 'navigateurs-sillage', 'notifications',
  'claude', 'codex', 'opencode', 'grok', 'antigravity', 'copilot', 'other-agents', 'limites', 'mcp', 'consignes', 'skills', 'api', 'git',
  'secrets', 'voix', 'archivage', 'stockage', 'acces-distant', 'sessions', 'fichiers', 'apercus', 'outils-agents', 'comptes', 'a-propos', 'notes-de-version',
]

/** Every address of the router, with the seeded instance's own identifiers in them. */
export async function phoneScreens(context) {
  const get = async (path) => { const response = await context.request.get(path); return response.ok() ? response.json() : null }
  const list = (value, key) => (Array.isArray(value) ? value : value?.[key] ?? [])
  const projects = list(await get('/api/projects'), 'projects')
  const main = projects.find((project) => project.name === 'Nimbus') ?? projects[0]
  const conversations = list(await get(`/api/projects/${main.id}/conversations`), 'conversations')
  // One session of each state, then a few more: they draw the same parts with other data.
  const seen = new Set()
  const sessions = conversations.filter((one) => { const key = `${one.status}${one.agent}`; if (seen.has(key)) return false; seen.add(key); return true })
  for (const one of conversations) if (sessions.length < 8 && !sessions.includes(one)) sessions.push(one)
  const schedules = list(await get('/api/schedules'), 'schedules')
  const notifications = list(await get('/api/notifications'), 'notifications')
  const benchmarks = list(await get('/api/benchmarks'), 'benchmarks')
  const skills = list(await get('/api/skill-library'), 'skills')
  const personal = list(await get('/api/personal/conversations'), 'conversations')
  const profiles = list(await get('/api/browser-profiles'), 'profiles')
  const at = `/p/${main.id}`
  return [
    '/', '/projects', '/projects/new', `${at}/sessions`, `${at}/files`, at, `${at}?section=worktrees`, `${at}/board`, `${at}/pulls`, `${at}/schedules`, `${at}/c/new`,
    ...sessions.map((one) => `${at}/c/${one.id}`),
    '/discussions', '/discussions/new', '/discussions/files', '/discussions/memory', ...personal.slice(0, 2).map((one) => `/discussions/${one.id}`),
    '/wall', '/pulls', '/automations', ...schedules.slice(0, 2).map((one) => (one.projectId ? `/p/${one.projectId}/schedules/${one.id}` : `/automations/${one.id}`)),
    '/benchmarks', '/benchmarks/new', ...benchmarks.slice(0, 2).map((one) => `/benchmarks/${one.id}`),
    '/services', '/resources', '/consumption', '/decisions', '/notifications', ...notifications.slice(0, 2).map((one) => `/notifications/${one.id}`),
    ...skills.slice(0, 1).map((one) => `/skills/${one.id}`), ...profiles.slice(0, 1).map((one) => `/browser-profiles/${one.id}`),
    ...SETTINGS.map((section) => `/settings${section && `/${section}`}`), '/nowhere',
  ]
}

/** Runs in the page, before it: when it last changed, and what would move it for no reason. */
export function watchPage() {
  window.__changed = performance.now()
  new MutationObserver(() => { window.__changed = performance.now() }).observe(document, { subtree: true, childList: true, attributes: true, characterData: true })
}

/**
 * Nothing asked, nothing changing and every font there, for as long as a screen takes to answer itself.
 * A question still without an answer is waited for longer: the first page to read what is left on an
 * account starts its CLI, and the others get that same answer.
 */
export async function still(page, front, { quiet = 140, most = 5000 } = {}) {
  const from = Date.now()
  while (Date.now() - from < (front.quiet() === 0 ? 25_000 : most)) {
    const idle = await page.evaluate(() => (document.fonts.status === 'loaded' ? performance.now() - window.__changed : 0)).catch(() => 0)
    if (Math.min(idle, front.quiet()) >= quiet) return true
    await delay(40)
  }
  return false
}

const openers = (page) => page.evaluate((leave) => {
  const ignored = new RegExp(leave, 'i')
  const seen = new Set()
  const met = new Map()
  return [...document.querySelectorAll('[aria-haspopup]:not([aria-haspopup=false])')].flatMap((node) => {
    const box = node.getBoundingClientRect()
    const name = (node.getAttribute('aria-label') ?? node.textContent ?? '').trim().slice(0, 60)
    // Its rank among those of its name: a control that comes late elsewhere on the page changes nothing to it.
    const index = met.get(name) ?? 0
    met.set(name, index + 1)
    const like = `${node.className} ${node.getAttribute('aria-haspopup')}`
    const x = box.left + box.width / 2, y = box.top + box.height / 2
    if (!box.width || node.disabled || ignored.test(name) || x < 0 || x > innerWidth || y < 0 || y > innerHeight || !node.contains(document.elementFromPoint(x, y))) return []
    // The lines of a list all open the same sheet.
    if (node.className && seen.has(like) && box.width > innerWidth / 2) return []
    seen.add(like)
    return [{ name, index }]
  }).slice(0, 8)
}, LEAVE.source)

async function press(page, { name, index }) {
  return page.evaluate(({ name, index }) => {
    const node = [...document.querySelectorAll('[aria-haspopup]:not([aria-haspopup=false])')]
      .filter((one) => (one.getAttribute('aria-label') ?? one.textContent ?? '').trim().slice(0, 60) === name)[index]
    if (!node) return false
    const box = node.getBoundingClientRect()
    const at = { bubbles: true, cancelable: true, clientX: box.left + box.width / 2, clientY: box.top + box.height / 2, pointerId: 1, pointerType: 'touch', isPrimary: true, button: 0 }
    // Radix opens some menus on the pointer, others on the click.
    node.dispatchEvent(new PointerEvent('pointerdown', at))
    node.dispatchEvent(new PointerEvent('pointerup', at))
    node.click()
    return true
  }, { name, index })
}

/** Two PNG read by the browser: how many pixels differ, where, and one picture of the three. */
async function difference(page, before, after) {
  return page.evaluate(async ([before, after]) => {
    const read = async (data) => {
      const image = await createImageBitmap(await (await fetch(`data:image/png;base64,${data}`)).blob())
      const canvas = new OffscreenCanvas(image.width, image.height), context = canvas.getContext('2d', { willReadFrequently: true })
      context.drawImage(image, 0, 0)
      return { image, pixels: context.getImageData(0, 0, image.width, image.height).data }
    }
    const [a, b] = [await read(before), await read(after)]
    const width = Math.max(a.image.width, b.image.width), height = Math.max(a.image.height, b.image.height)
    const sheet = new OffscreenCanvas(width * 3 + 40, height), context = sheet.getContext('2d')
    context.fillStyle = '#7f7f7f'
    context.fillRect(0, 0, sheet.width, height)
    context.drawImage(a.image, 0, 0)
    context.drawImage(b.image, width + 20, 0)
    context.globalAlpha = 0.25
    context.drawImage(b.image, 2 * width + 40, 0)
    context.globalAlpha = 1
    context.fillStyle = '#ff00c8'
    let count = 0, top = height, bottom = 0, left = width, right = 0
    if (a.image.width === b.image.width && a.image.height === b.image.height) {
      for (let i = 0; i < a.pixels.length; i += 4) {
        if (a.pixels[i] === b.pixels[i] && a.pixels[i + 1] === b.pixels[i + 1] && a.pixels[i + 2] === b.pixels[i + 2]) continue
        const x = (i / 4) % width, y = Math.floor(i / 4 / width)
        count += 1
        top = Math.min(top, y); bottom = Math.max(bottom, y); left = Math.min(left, x); right = Math.max(right, x)
        context.fillRect(2 * width + 40 + x - 1, y - 1, 3, 3)
      }
    } else count = width * height
    const bytes = new Uint8Array(await (await sheet.convertToBlob({ type: 'image/png' })).arrayBuffer())
    let text = ''
    for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
    return { count, box: count ? [left, top, right, bottom].map((value) => value / 2) : null, sheet: btoa(text) }
  }, [before.toString('base64'), after.toString('base64')])
}

/**
 * `before` and `after`: folders of built web apps. `mark` runs in every page of the second one, to put the
 * comparison itself on trial. Returns `{ compared, differing, unsteady, refused }`, each
 * differing screen with the picture of the two and of their difference, written in `out`.
 */
export async function comparePhone({ browser, base, before, after, out, login, phones = PHONES, themes = THEMES, screens, only, sheets = true, mark, log = () => {} }) {
  await mkdir(out, { recursive: true })
  const answers = frozenAnswers(base, { change: {
    '/api/me/settings': (settings, { theme }) => ({ ...settings, appearance: { ...settings.appearance, theme }, whatsNew: { lastSeenVersion: null, showAfterUpdate: false } }),
  } })
  const door = await browser.newContext({ baseURL: base })
  const signed = await door.request.post('/api/auth/login', { data: login, headers: { origin: base } })
  if (!signed.ok()) throw new Error(`Sign-in on ${base} failed: ${signed.status()}`)
  const paths = (screens ?? await phoneScreens(door)).filter((path) => !only || only.some((part) => path.includes(part)))
  const { cookies } = await door.storageState()
  const eye = await door.newPage()
  const now = Date.now()
  const result = { compared: 0, differing: [], unsteady: [], refused: answers.refused }

  const open = async (dist, { width, height }, theme, mark) => {
    const front = await serveBuild({ dist, answers, hint: { theme } })
    const context = await browser.newContext({
      baseURL: base, proxy: front.proxy, viewport: { width, height }, deviceScaleFactor: 2, hasTouch: true, isMobile: true, colorScheme: theme, locale: 'fr-FR', serviceWorkers: 'block', storageState: { cookies, origins: [] },
    })
    await context.clock.setFixedTime(now)
    await context.addInitScript(({ theme }) => { localStorage.setItem('sillage.locale', 'fr'); localStorage.setItem('sillage.theme', theme) }, { theme })
    await context.addInitScript(watchPage)
    if (mark) await context.addInitScript(mark)
    const page = await context.newPage()
    await page.goto(paths[0])
    await still(page, front)
    return { page, front, close: async () => { await context.close(); front.close() } }
  }
  // Between two screens nothing reloads, as under a finger; the page is loaded again after a doubt.
  const visit = async (side, path, reload) => {
    if (reload) await side.page.goto(path)
    else await side.page.evaluate((path) => { history.pushState(null, '', path); dispatchEvent(new PopStateEvent('popstate', { state: null })) }, path)
    await still(side.page, side.front)
  }
  const shoot = ({ page }) => page.screenshot({ animations: 'disabled', caret: 'hide' })

  const walk = async (viewport, theme) => {
    const sides = [await open(before, viewport, theme), await open(after, viewport, theme, mark)]
    const both = (action) => Promise.all(sides.map(action))
    const where = `${viewport.width}${viewport.whole ? '-whole' : ''}-${theme}`
    /**
     * `again` draws the same thing from a fresh page. Chromium may set a line of text one pixel of the
     * screen higher or lower from one load to the next, the layout being the same: a screen is unchanged as
     * soon as one look at it in the second build is one of those the first gave.
     */
    const compare = async (name, again) => {
      result.compared += 1
      const looks = [[], []]
      const alike = () => looks[0].some((a) => looks[1].some((b) => a.equals(b)))
      const look = async () => { const [a, b] = await both(shoot); looks[0].push(a); looks[1].push(b) }
      await look()
      // A build that changed everywhere does not deserve as many looks at each screen.
      for (let round = 0; round < (result.differing.length > 20 ? 2 : 4) && !alike(); round += 1) {
        if (round > 0) await again()
        await both((side) => still(side.page, side.front, { quiet: 500 }))
        await look()
        if (alike()) result.unsteady.push(`${where} ${name}`)
      }
      if (alike()) return
      const pairs = []
      for (const a of looks[0].slice(-2)) for (const b of looks[1].slice(-2)) pairs.push(await difference(eye, a, b))
      const { count, box, sheet } = pairs.sort((one, other) => one.count - other.count)[0]
      if (count === 0) return
      const file = join(out, `${where}-${name.replace(/[^\p{L}\p{N}]+/gu, '-').slice(0, 90)}.png`)
      await writeFile(file, Buffer.from(sheet, 'base64'))
      result.differing.push({ screen: name, where, pixels: count, box, file })
      log(`differs  ${where}  ${name}  ${count} px in ${box}  ${file}`)
    }
    for (const path of paths) {
      await both((side) => visit(side, path))
      await compare(path, () => both((side) => visit(side, path, true)))
      if (!sheets || viewport.whole) continue
      const found = await openers(sides[0].page)
      const same = (one) => (other) => one.name === other.name && one.index === other.index
      for (const opener of found) {
        const show = () => both(async (side) => { side.pressed = await press(side.page, opener); await still(side.page, side.front) })
        await show()
        // A part that arrived late in one of them, on a machine under load: asked for again, from a fresh page.
        let passing = false
        for (let round = 0; round < 3 && !passing && sides.some((side) => !side.pressed); round += 1) {
          await both((side) => visit(side, path, true))
          await delay(round * 1000)
          // « Reading… » was the name of a moment, gone from both: the control is taken under the one it has now.
          const [now, then] = await both(({ page }) => openers(page))
          passing = ![...now, ...then].some(same(opener))
          if (passing) found.push(...now.filter((one) => !found.some(same(one))))
          else await show()
        }
        if (passing) continue
        const name = `${path} > ${opener.name}`
        if (sides.some((side) => !side.pressed)) {
          result.differing.push({ screen: name, where, pixels: null, box: null, file: `« ${opener.name} » is not in the ${sides[0].pressed ? 'second' : 'first'} build` })
          log(`differs  ${where}  ${name}  not in the ${sides[0].pressed ? 'second' : 'first'} build`)
        } else {
          await compare(name, async () => { await both((side) => visit(side, path, true)); await show() })
        }
        await both(async (side) => {
          const moved = new URL(side.page.url()).pathname !== path.split('?')[0]
          for (let i = 0; i < 3 && await side.page.locator('[role=dialog], [role=menu], [role=listbox]').count(); i += 1) { await side.page.keyboard.press('Escape'); await delay(120) }
          if (moved || await side.page.locator('[role=dialog], [role=menu]').count()) await visit(side, path, true)
          else await still(side.page, side.front)
        })
      }
    }
    await both((side) => side.close())
  }
  await Promise.all(phones.flatMap((viewport) => themes.map((theme) => walk(viewport, theme))))
  await door.close()
  return result
}
