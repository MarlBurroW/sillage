import { setTimeout as delay } from 'node:timers/promises'
import { LISTS, listPath } from './lists.mjs'
import { drawn, visit } from './site.mjs'

/**
 * What somebody who has no pointer notices first: the button they press leaves from under them. A try
 * that fails again, a save refused, a page that gets too narrow for its strip: the keyboard stays where
 * it was, or goes on to what took its place. Never to the document, where the next Tab starts over.
 */

/** Runs in the page: every element that has had the keyboard, and `nowhere` for each instant without one. */
function follow() {
  window.__held?.stop()
  const seen = []
  let going = true
  const name = (node) => (!node || node === document.body ? 'nowhere' : window.__frame.name(node))
  const look = () => {
    if (!going) return
    const now = name(document.activeElement)
    if (seen.at(-1) !== now) seen.push(now)
    requestAnimationFrame(look)
  }
  look()
  window.__held = { seen, stop: () => { going = false; return seen } }
}

const REFUSED = { status: 500, json: { error: { code: 'internal', message: 'Le serveur a rencontré une erreur.' } } }

const until = async (page, what, arg, most = 8000) => page.waitForFunction(what, arg, { timeout: most, polling: 30 }).then(() => true, () => false)

/** Refused, tried again and refused, tried again and answered, without the pointer. */
async function tryAgain(page, screen, say) {
  const wanted = LISTS[screen.name]
  let refused = true
  let asked = 0
  const at = (url) => wanted.test(url.pathname)
  const answer = async (route) => {
    if (route.request().method() !== 'GET') return route.fallback()
    asked += 1
    await delay(150)
    return refused ? route.fulfill(REFUSED).catch(() => {}) : route.fallback()
  }
  await page.route(at, answer)
  try {
    await visit(page, listPath(screen), { coming: false })
    const button = page.locator('.app-main > main [role=alert] button').first()
    if (!await button.waitFor({ timeout: 8000 }).then(() => true, () => false)) return say('refused with 500', 'a button to try again', 'none')
    await button.focus()
    await page.evaluate(follow)
    const before = asked
    await page.keyboard.press('Enter')
    await until(page, () => document.activeElement?.getAttribute('aria-busy') === 'true')
    await until(page, () => document.activeElement?.getAttribute('aria-busy') !== 'true')
    await delay(200)
    const again = await page.evaluate(() => window.__held.stop())
    if (asked === before) say('« Try again », pressed with Enter', 'the list asked for', 'it was not')
    if (again.length > 1) say('a try that fails again', 'the keyboard stays on its button', again.join(', then '))
    refused = false
    await button.focus()
    await page.evaluate(follow)
    await page.keyboard.press('Enter')
    await until(page, () => ![...document.querySelectorAll('.app-main > main [role=alert]')].some((node) => node.checkVisibility() && node.querySelector('button')))
    await delay(200)
    const after = await page.evaluate(() => window.__held.stop())
    if (after.includes('nowhere')) say('a try that is answered', 'the keyboard goes on to the list', after.join(', then '))
  } finally {
    await page.unroute(at, answer)
  }
}

/** A window refused by the server, and one that lacks something. */
async function refusedSave(page, screen, say) {
  let sent = 0
  const at = (url) => LISTS[screen.name].test(url.pathname) || url.pathname.startsWith('/api/me/memory')
  const answer = async (route) => {
    if (route.request().method() === 'GET') return route.fallback()
    sent += 1
    await delay(300)
    return route.fulfill(REFUSED).catch(() => {})
  }
  await page.route(at, answer)
  try {
    await visit(page, screen.path)
    const window_ = page.locator('.sg-window')
    const idle = () => until(page, () => { const save = document.querySelector('.sg-window .sg-primary'); return save && save.getAttribute('aria-busy') !== 'true' && document.querySelector('.sg-window [role=alert]') })
    await page.locator('.desk-row .desk-open').nth(1).click()
    const text = window_.locator('textarea').first()
    await text.click()
    await page.keyboard.type('Une phrase déjà tapée')
    await page.evaluate(follow)
    await page.keyboard.press('Control+Enter')
    if (!await idle()) say('a note refused by the server', 'the failure said in its window', 'nothing')
    let held = await page.evaluate(() => window.__held.stop())
    if (sent !== 1) say('Ctrl Enter in a note', 'one save', `${sent}`)
    if (held.length > 1) say('a save refused, asked from the text', 'the keyboard stays in the text', held.join(', then '))

    await window_.locator('.sg-primary').focus()
    await page.evaluate(follow)
    await page.keyboard.press('Enter')
    await until(page, () => document.querySelector('.sg-window .sg-primary')?.getAttribute('aria-busy') === 'true')
    await idle()
    await delay(100)
    held = await page.evaluate(() => window.__held.stop())
    if (sent !== 2) say('Enter on « Save », after a failure', 'one more save', `${sent - 1}`)
    if (held.length > 1) say('a save refused, asked from its button', 'the keyboard stays on the button', held.join(', then '))

    // Something is missing: the shortcut of the main action never falls back on the other one, which closes.
    await visit(page, screen.path)
    await page.locator('.desk-bar .desk-primary').first().click()
    await window_.waitFor()
    await delay(200)
    await page.keyboard.press('Control+Enter')
    await delay(300)
    if (!await window_.isVisible()) say('Ctrl Enter in a window that lacks something', 'it stays open and says what', 'it closed')
  } finally {
    await page.unroute(at, answer)
  }
}

/** The ring of what fills its own box is around it, 2 px away; of the rest, inside. */
async function rings(page, say) {
  const found = await page.evaluate(() => {
    const read = (selector, around) => {
      const node = [...document.querySelectorAll(`.desk-body ${selector}`)].find((one) => one.checkVisibility() && !one.disabled)
      if (!node) return []
      node.focus({ focusVisible: true, preventScroll: true })
      const { outlineStyle, outlineWidth, outlineOffset } = getComputedStyle(node)
      const now = `${outlineStyle} ${outlineWidth} at ${outlineOffset}`, wanted = `solid 2px at ${around ? 2 : -2}px`
      return now === wanted ? [] : [{ at: window.__frame.name(node), expected: `its ring ${wanted}`, found: now }]
    }
    return [...read('.desk-primary', true), ...read('.desk-switch', true), ...read('.desk-key', false), ...read('.desk-tab', false)]
  })
  for (const { at, expected, found: now } of found) say(at, expected, now)
}

/** Under an arrow that goes along, no tooltip opens at the very instant the focus arrives. */
async function passing(page, say) {
  await page.locator('.desk-body .desk-key').first().focus()
  await page.keyboard.press('ArrowRight')
  await delay(600)
  const waited = await page.evaluate(() => new Promise((resolve) => {
    let since = 0
    document.addEventListener('focusin', () => { since = performance.now() }, { capture: true, once: true })
    const watch = new MutationObserver(() => {
      if (!since || !document.querySelector('.desk-tip')) return
      watch.disconnect()
      resolve(performance.now() - since)
    })
    document.dispatchEvent(new CustomEvent('tooltip.open'))
    setTimeout(() => {
      watch.observe(document.body, { childList: true, subtree: true })
      document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', code: 'ArrowRight', bubbles: true, cancelable: true }))
    }, 300)
    setTimeout(() => resolve(null), 2500)
  }))
  if (waited === null) say('a key reached with an arrow', 'its name, after a moment', 'none')
  else if (waited < 100) say('a key reached with an arrow', 'its name after 120 ms', `after ${Math.round(waited)} ms`)
}

/** The page loses the width of its strip while one types in it: the same field goes on in the content, then comes back. */
async function narrower(page, say) {
  const field = page.locator('.desk-page > .contents .desk-search > input')
  if (!await field.count()) return say('the page', 'a search in its strip', 'none')
  const wide = page.viewportSize()
  await field.click()
  await page.keyboard.type('nim')
  await page.keyboard.press('ArrowLeft')
  await page.evaluate(follow)
  const place = () => page.evaluate(() => {
    // Moved, it is the first thing of the content; in its place, it stands before it.
    const field = document.querySelector('.desk-page .desk-search > input')
    return `${field.closest('.desk-body') ? 'content' : 'strip'} « ${field.value} » ${field === document.activeElement ? field.selectionStart : 'without the keyboard'}`
  })
  for (const [width, where] of [[820, 'content'], [wide.width, 'strip']]) {
    await page.setViewportSize({ width, height: wide.height })
    await drawn(page)
    const now = await place()
    if (now !== `${where} « nim » 2`) say(`a search typed in, the window ${width} wide`, `${where} « nim » 2`, now)
  }
  const held = await page.evaluate(() => window.__held.stop())
  if (held.length > 1) say('a strip that moves', 'the keyboard stays in its search', held.join(', then '))
}

/** What there is to try on a screen of this name; none on most. */
export const KEYBOARD = (name) => Boolean(LISTS[name]) || name === 'design-bars' || name === 'design-forms'

export async function measureKeyboard(page, screen) {
  const misses = []
  const say = (at, expected, found) => { misses.push({ at, expected, found }) }
  if (LISTS[screen.name]) await tryAgain(page, screen, say)
  if (screen.name === 'personal-memory') await refusedSave(page, screen, say)
  if (screen.name.startsWith('design-')) {
    await visit(page, screen.path)
    await rings(page, say)
  }
  if (screen.name === 'design-bars') { await passing(page, say); await narrower(page, say) }
  return misses
}
