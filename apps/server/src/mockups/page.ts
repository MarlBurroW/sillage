import { MOCKUP_CDN_HOSTS, MOCKUP_FIRST_HEIGHT, type MockupState } from '@sillage/protocol'
import { headStart } from '../previews/head.js'
import { PICKER_SCRIPT } from '../previews/picker.js'

const CDN = MOCKUP_CDN_HOSTS.join(' ')

/**
 * Policy of every mockup. `sandbox` without `allow-same-origin` gives the document an opaque
 * origin even when opened alone in a tab: no Sillage cookie, storage or page. The agent's inline
 * scripts run, with the usual libraries from a few CDNs (`unsafe-eval`: Alpine compiles its
 * attributes), but nothing can be fetched, so a mockup reaches neither Sillage's API nor the
 * reader's network. Forms are allowed so that their `submit` handlers run, and then go nowhere.
 */
export const MOCKUP_POLICY = [
  'sandbox allow-scripts allow-forms',
  "default-src 'none'",
  `script-src 'unsafe-inline' 'unsafe-eval' ${CDN}`,
  `style-src 'unsafe-inline' ${CDN}`,
  `font-src data: ${CDN}`,
  `img-src data: blob: ${CDN}`,
  'media-src data: blob:',
  "connect-src 'none'",
  "form-action 'none'",
  "base-uri 'none'",
  "frame-ancestors 'self'",
].join('; ')

/**
 * Room around the element, for what opens outside its box: a tooltip above a button at the very
 * top of the page would be cut by the frame, and no measurement can recover it.
 */
const FRAME_STYLE = 'html{padding:44px 16px}html[data-sg-viewport]{padding:0}body{margin:0}'

/**
 * Runs first in the page. Reports the height the content needs, follows the reader's theme and
 * keeps links from loading another page into the frame.
 *
 * The height is the lowest visible bottom edge, not the body's: an open menu is absolutely
 * positioned and leaves the body's height unchanged. It is measured again after anything that may
 * open one, CSS-only hover included, which no observer reports. A page sized on the viewport
 * (`min-h-screen`) would grow with every answer; it is recognised when its body, left alone, rises
 * by exactly what the frame just gained, and then keeps the frame's height. Coming back to it, or enlarging
 * it, opens the frame higher than the first time, and such a page fills it at once: waiting for
 * the frame to gain some would add the room around the element at each return. Room is given back only once the
 * mouse has left: moving along a row of tooltips would otherwise shake the thread.
 *
 * The theme reaches a page that declares both schemes (in a `meta` or its styles) or asks for one. Browsers answer `prefers-color-scheme` in a frame with the system's theme
 * (Chromium 151, whatever the frame's own `color-scheme`), not the one the reader chose here, so
 * those queries are rewritten into widths that always or never match: one per scheme, so that a
 * rewritten query can still be told apart and turned around.
 */
const FRAME_SCRIPT = `(() => {
  const root = document.documentElement
  const state = root.dataset.sgState
  let scheme = root.dataset.sgScheme || 'light'

  const QUERY = /\\(\\s*(?:prefers-color-scheme\\s*:\\s*(dark|light)|(?:min|max)-width\\s*:\\s*0?\\.00([12])px)\\s*\\)/g
  const answer = (media) => media.replace(QUERY, (_, named, coded) => {
    const asked = named || (coded === '1' ? 'dark' : 'light')
    return '(' + (asked === scheme ? 'min' : 'max') + '-width: 0.00' + (asked === 'dark' ? 1 : 2) + 'px)'
  })
  let queried = false
  const answerQueries = (rules) => {
    for (const rule of rules) {
      if (rule.media) {
        const text = rule.media.mediaText
        const next = answer(text)
        if (next !== text) { queried = true; rule.media.mediaText = next }
      }
      if (rule.cssRules?.length) answerQueries(rule.cssRules)
    }
  }
  const nativeMatch = window.matchMedia.bind(window)
  window.matchMedia = (query) => nativeMatch(answer(String(query)))

  // Both schemes in the computed value: declared by the page's own styles, before ours sets one.
  let declared = false
  const themed = () => queried || declared || /\\bdark\\b/.test(document.querySelector('meta[name="color-scheme"]')?.content || '')
  const applyScheme = () => {
    for (const sheet of document.styleSheets) {
      // Unreadable when it comes from a CDN.
      try { answerQueries(sheet.cssRules) } catch {}
    }
    declared ||= /light.*dark|dark.*light/.test(getComputedStyle(root).colorScheme)
    if (!themed() || (root.dataset.theme === scheme && root.style.colorScheme === scheme)) return
    root.style.colorScheme = scheme
    root.classList.toggle('dark', scheme === 'dark')
    root.dataset.theme = scheme
  }

  addEventListener('click', (event) => {
    const link = event.target instanceof Element && event.target.closest('a[href]')
    if (link && !link.getAttribute('href').startsWith('#')) event.preventDefault()
  })

  const lowest = () => {
    let bottom = 0
    let left = 2000
    const visit = (element) => {
      if (left-- <= 0) return
      const style = getComputedStyle(element)
      if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') return
      const rect = element.getBoundingClientRect()
      if (rect.width && rect.height) bottom = Math.max(bottom, rect.bottom + scrollY)
      // A scrolling list hides what exceeds it: only its own box counts.
      if (style.overflowY !== 'visible') return
      for (const child of element.children) visit(child)
    }
    for (const child of document.body.children) visit(child)
    return bottom
  }

  const pad = () => parseFloat(getComputedStyle(root).paddingBottom) || 0
  const bodyNeed = () => Math.ceil(document.body.getBoundingClientRect().bottom + scrollY + pad())

  let last = null
  let inside = false
  let touched = -Infinity
  const measure = () => {
    if (!document.body) return
    const viewport = innerHeight
    let body = bodyNeed()
    const gained = last ? viewport - last.viewport : 0
    const fills = viewport > ${MOCKUP_FIRST_HEIGHT} && Math.abs(document.body.getBoundingClientRect().height - viewport) <= 1
    if (fills || (gained > 1 && Math.abs(body - last.body - gained) <= 1 && performance.now() - touched > 800)) {
      root.setAttribute('data-sg-viewport', '')
      body = bodyNeed()
    }
    let height = Math.ceil(Math.max(body, lowest() + Math.min(pad(), 12)))
    if (inside && last && height < last.height) height = last.height
    const changed = !last || last.height !== height || last.viewport !== viewport
    last = { height, viewport, body }
    if (changed) parent.postMessage({ type: 'sillage-mockup-size', height, themed: themed(), state }, '*')
  }
  let frame = 0
  // The theme again too: Tailwind writes its style sheet as classes appear.
  const soon = () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(() => { applyScheme(); measure() }) }
  let timers = []
  // Again once the opening transition has run.
  const settling = () => { soon(); timers.forEach(clearTimeout); timers = [150, 400].map((delay) => setTimeout(measure, delay)) }
  const interacted = () => { touched = performance.now(); settling() }

  const left = () => { inside = false; interacted() }

  const start = () => {
    applyScheme()
    measure()
    new ResizeObserver(soon).observe(document.body)
    new MutationObserver(soon).observe(root, { subtree: true, childList: true, characterData: true, attributes: true })
    for (const type of ['pointerover', 'pointerout', 'click', 'focusin', 'focusout', 'keyup', 'transitionend', 'animationend']) addEventListener(type, interacted, true)
    addEventListener('pointerover', (event) => {
      if (inside || event.pointerType !== 'mouse') return
      inside = true
      parent.postMessage({ type: 'sillage-mockup-inside' }, '*')
    }, true)
    root.addEventListener('pointerleave', left)
    addEventListener('resize', soon)
    document.fonts?.ready.then(soon)
  }
  if (parent === window) return
  if (document.readyState === 'loading') addEventListener('DOMContentLoaded', start)
  else start()
  addEventListener('load', soon)
  addEventListener('message', (event) => {
    if (event.source !== parent) return
    if (event.data?.type === 'sillage-mockup-theme') { scheme = event.data.scheme === 'dark' ? 'dark' : 'light'; settling() }
    else if (event.data?.type === 'sillage-mockup-left') left()
  })
})()`

/**
 * The agent's page with Sillage's part first in its head, so that the page's own styles win. What
 * the script needs to know travels on `<html>`, set by a statement of its own rather than by
 * editing the agent's tag.
 */
export function mockupPage(html: string, options: { state: MockupState; scheme: 'light' | 'dark' }): string {
  const data = `Object.assign(document.documentElement.dataset,${JSON.stringify({ sgState: options.state, sgScheme: options.scheme })})`
  const head = `<style>${FRAME_STYLE}</style><script>${data};${FRAME_SCRIPT}</script><script>${PICKER_SCRIPT}</script>`
  const at = headStart(html)
  // A fragment without a doctype would render in quirks mode, where sizes differ.
  if (at === null) return `<!doctype html><meta charset="utf-8">${head}${html}`
  return html.slice(0, at) + head + html.slice(at)
}

/** Answer for a file that is gone: the card reads the state and says it in the reader's language. */
export const MISSING_PAGE = '<!doctype html><script>parent.postMessage({type:"sillage-mockup-size",height:0,themed:false,state:"missing"},"*")</script>'
