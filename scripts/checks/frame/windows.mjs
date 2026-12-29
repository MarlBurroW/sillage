import { setTimeout as delay } from 'node:timers/promises'
import { visit } from './site.mjs'

/**
 * Every window one can open from a page, found rather than listed: each kind of button is pressed
 * with the keyboard, and each line of the menus it opens. Nothing is written meanwhile (`writes:
 * false`), so nothing pressed has a consequence. A window added later is then measured as well.
 *
 * What each must do: give the keyboard to its first field, never to its cross; keep what was typed
 * when `Escape` is pressed; give the keyboard back to what opened it.
 */

const LEAVE = /déconnecter|recharger|plein écran|pleine page/i
const TYPED = 'Une phrase déjà tapée'

/** Runs in the page: what can be pressed, and what is open over it. */
function helpers() {
  const shown = (node) => node.isConnected && node.checkVisibility({ visibilityProperty: true }) && node.getClientRects().length > 0
  const said = (node) => (node.getAttribute('aria-label') ?? node.innerText ?? '').replace(/\s+/g, ' ').trim()
  const line = (node) => node.closest('li, tr, article, [role=row], .desk-row, .desk-tr')
  const main = () => document.querySelector('.app-main > main')
  // A button that says what it opens says so; one that turns something on or shows more in place opens no window.
  const NOT = '[role=tab], [role=switch], [role=checkbox], [role=radio], [role=option], [role=combobox], [aria-haspopup=listbox], [aria-pressed], [data-info], [data-nav-unfold], [data-panel-toggle], [data-mic], [type=submit]'
  // Those of a list do the same thing for each of its lines, and their name says for which: one of them is enough.
  const kind = (node) => {
    const glyph = node.querySelector('svg')?.getAttribute('class') ?? ''
    return `${line(node) || glyph && !node.innerText.trim() ? '' : said(node).replace(/\d+/g, 'n')} ${node.className} ${glyph}`
  }
  const buttons = () => [...main()?.querySelectorAll('button') ?? []]
    .filter((node) => shown(node) && !node.matches(NOT) && !node.disabled && !node.closest('[inert]') && !(node.hasAttribute('aria-expanded') && !node.hasAttribute('aria-haspopup')))
  const FIELD = 'input:not([type=checkbox], [type=radio], [type=range], [type=file], [type=color], [type=hidden]), textarea, [contenteditable=true], [role=combobox], [data-select], [role=spinbutton]'
  const TEXT = 'textarea, input:is([type=text], [type=url], [type=email], [type=password], :not([type])):not([role=combobox], [role=searchbox], [role=spinbutton], [enterkeyhint=search])'
  /** A field whose words would be missed: not the search of a list, which stands beside its magnifier, nor what is applied as it is typed, nor a number, which holds no words. */
  const texts = (layer) => [...layer?.querySelectorAll(TEXT) ?? []].filter((node) => usable(node) && !node.closest('[role=search], [data-kept]') && !node.parentElement.querySelector(':scope > .lucide-search'))
  const usable = (node) => shown(node) && !node.disabled && !node.readOnly && !node.closest('[inert]')
  const name = (node) => window.__frame.name(node)
  const layers = () => [...document.querySelectorAll('[role=dialog], [role=alertdialog]')].filter((node) => shown(node) && !node.matches('[data-asking]') && !main()?.contains(node) && !node.closest('.app-layer aside'))
  let opener = null

  window.__open = {
    kinds() {
      const seen = new Map()
      for (const node of buttons()) if (!seen.has(kind(node))) seen.set(kind(node), { kind: kind(node), said: said(node), menu: node.getAttribute('aria-haspopup') === 'menu' })
      return [...seen.values()]
    },
    /** Puts the keyboard on it, and remembers it. */
    reach(wanted) {
      const node = buttons().find((one) => kind(one) === wanted)
      if (!node) return false
      opener = node
      node.scrollIntoView({ block: 'nearest' })
      node.focus({ preventScroll: true })
      return document.activeElement === node
    },
    lines: () => [...document.querySelectorAll('[role=menu] [role=menuitem]')].filter((node) => shown(node) && node.getAttribute('aria-disabled') !== 'true' && !node.hasAttribute('data-disabled') && !node.matches('a, [aria-haspopup]')).map(said),
    reachLine(wanted) {
      const node = [...document.querySelectorAll('[role=menu] [role=menuitem]')].find((one) => shown(one) && said(one) === wanted)
      node?.focus()
      return Boolean(node)
    },
    menus: () => [...document.querySelectorAll('[role=menu]')].filter(shown).length,
    look() {
      const layer = layers().at(-1)
      if (!layer) return null
      const active = document.activeElement
      const fields = [...layer.querySelectorAll(FIELD)].filter(usable)
      const field = active?.closest(FIELD) ?? null
      return {
        window: layer.matches('.sg-window'), called: said(layer.querySelector('h1, h2, [id^=radix][class]') ?? layer).slice(0, 50), fields: fields.length, first: fields[0] ? name(fields[0]) : null,
        inside: layer.contains(active), inField: Boolean(field && layer.contains(field)), chosen: Boolean(active?.closest('[data-first]')), cross: Boolean(active?.closest('[data-sheet-close]')),
        dangerous: Boolean(active?.closest('.text-critical')), at: active ? name(active) : 'nothing', asking: Boolean(layer.querySelector('[data-asking]')), text: texts(layer).length > 0,
      }
    },
    toText() {
      const [node] = texts(layers().at(-1))
      node?.focus()
      return Boolean(node)
    },
    /** In its field, or already in what the window shows: the name of a line, said back. */
    holds: (text) => [...document.querySelectorAll('[role=dialog] :is(input, textarea)')].some((node) => node.value.includes(text)) || layers().some((layer) => layer.textContent.includes(text)),
    /** Gives up what was typed, asked in the window's foot or by a question over it. */
    discard() {
      const open = layers()
      const ask = document.querySelector('[data-asking] button:last-of-type') ?? (open.length > 1 ? open.at(-1).querySelector('button.text-critical') : null)
      ask?.click()
    },
    close: () => { layers().at(-1)?.querySelector('[data-sheet-close]')?.click() },
    /** Where the keyboard is once it is closed, against what opened it. */
    back() {
      const active = document.activeElement
      if (opener?.isConnected && shown(opener)) return active === opener || active?.contains(opener) && active !== document.body && line(opener) === active ? null : `on ${active && active !== document.body ? name(active) : 'nothing'}`
      // What opened it is gone, a menu's line or a deleted row: its line or the page's name stands in.
      return active && active !== document.body ? null : 'on nothing'
    },
  }
}

export async function prepareWindows(context) { await context.addInitScript(helpers) }

/** The parts of the application a page is waiting for, a window's own among them. */
const coming = new WeakMap()
function followParts(page) {
  if (coming.has(page)) return
  const parts = { pending: new Set(), settled: 0 }
  coming.set(page, parts)
  page.on('request', (request) => { if (request.resourceType() === 'script') parts.pending.add(request) })
  for (const end of ['requestfinished', 'requestfailed']) page.on(end, (request) => {
    if (parts.pending.delete(request)) parts.settled = Date.now()
  })
}

/**
 * Until something is open over the page, or for as long as a press takes to answer: longer while a
 * part of the application is on its way, or its window would open over the next button and count for it.
 */
async function opened(page, what, most = 600) {
  const start = Date.now()
  const parts = coming.get(page)
  // React still has to mount the window after the last script finishes downloading.
  while (Date.now() < start + 10_000 && (parts.pending.size || Date.now() < Math.max(start, parts.settled) + most)) {
    const found = await page.evaluate((what) => window.__open[what](), what).catch(() => null)
    if (found) return found
    await delay(25)
  }
  return null
}

export async function measureWindows(page, screen, { log = () => {} } = {}) {
  const misses = []
  const windows = []
  const open = () => visit(page, screen.path)
  followParts(page)
  await open()
  const address = page.url()
  const clean = async () => {
    for (let turn = 0; turn < 4 && await page.evaluate(() => Boolean(window.__open.look()) || window.__open.menus() > 0).catch(() => false); turn += 1) {
      await page.keyboard.press('Escape')
      await delay(120)
      await page.evaluate(() => window.__open.discard())
    }
    if (page.url() !== address || await page.evaluate(() => Boolean(window.__open.look()) || window.__open.menus() > 0).catch(() => true)) await open()
  }

  /** Opens one and measures it. `line`: through that line of the menu. */
  const press = async (button, line = null) => {
    if (!await page.evaluate((kind) => window.__open.reach(kind), button.kind)) {
      await open()
      if (!await page.evaluate((kind) => window.__open.reach(kind), button.kind)) return null
    }
    await page.keyboard.press('Enter')
    if (!line) return opened(page, button.menu ? 'menus' : 'look')
    if (!await opened(page, 'menus') || !await page.evaluate((line) => window.__open.reachLine(line), line)) return null
    await page.keyboard.press('Enter')
    return opened(page, 'look')
  }

  const measure = async (button, line) => {
    const from = line ? `« ${button.said} », « ${line} »` : `« ${button.said || button.kind.slice(0, 40)} »`
    const say = (at, expected, found) => misses.push({ at: `${at}, from ${from}`, expected, found })
    // Its fields may come with an answer of the server.
    await delay(220)
    const seen = await page.evaluate(() => window.__open.look())
    if (!seen) return
    windows.push(seen.called)
    log(`    ${from}: ${seen.window ? 'window' : 'popover'} « ${seen.called} »`)
    const at = `« ${seen.called} »`
    if (!seen.inside) say(at, 'the keyboard inside it', `on ${seen.at}`)
    else if (seen.cross) say(at, 'the keyboard anywhere but on its cross', `on ${seen.at}`)
    else if (seen.fields && !seen.inField && !seen.chosen) say(at, `the keyboard in a field (${seen.first})`, `on ${seen.at}`)
    else if (!seen.fields && seen.dangerous) say(at, 'the keyboard on the safe answer', `on ${seen.at}`)
    if (seen.window && seen.text && await page.evaluate(() => window.__open.toText())) {
      await page.keyboard.type(TYPED)
      const wrote = await page.evaluate((text) => window.__open.holds(text), TYPED)
      await page.keyboard.press('Escape')
      await delay(200)
      const after = await page.evaluate((text) => ({ open: window.__open.look(), kept: window.__open.holds(text) }), TYPED)
      if (wrote && !after.kept) {
        // Applied or kept elsewhere as it is typed: opened again, it is there.
        const again = after.open ? null : await press(button, line)
        await delay(200)
        if (!again || !await page.evaluate((text) => window.__open.holds(text), TYPED)) say(at, 'what was typed still there after Escape', 'lost')
      } else if (wrote && after.open?.asking) {
        await page.keyboard.press('Escape')
        await delay(160)
        if (!await page.evaluate((text) => window.__open.holds(text), TYPED)) say(at, 'what was typed still there after a second Escape', 'lost')
        await page.keyboard.press('Escape')
        await delay(160)
        await page.evaluate(() => window.__open.discard())
        await delay(200)
      }
    }
    for (let turn = 0; turn < 3 && await page.evaluate(() => Boolean(window.__open.look())); turn += 1) {
      await page.keyboard.press('Escape')
      await delay(180)
      await page.evaluate((stubborn) => { window.__open.discard(); if (stubborn) window.__open.close() }, turn === 1)
      await delay(60)
    }
    if (page.url() !== address) return
    const back = await page.evaluate(() => (window.__open.look() ? 'still open' : window.__open.back()))
    if (back) say(at, 'closed, the keyboard back on what opened it', back)
  }

  const kinds = (await page.evaluate(() => window.__open.kinds())).filter(({ said }) => !LEAVE.test(said))
  for (const button of kinds) {
    const there = await press(button)
    if (there && button.menu) {
      const lines = (await page.evaluate(() => window.__open.lines())).filter((said) => !LEAVE.test(said))
      await clean()
      for (const line of lines) {
        if (await press(button, line)) await measure(button, line)
        await clean()
      }
    } else if (there) await measure(button)
    await clean()
  }
  return { misses, windows }
}
