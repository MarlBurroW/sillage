/**
 * Functions run inside the page through `chrome.scripting.executeScript`. Chrome serializes each
 * one, so they stay self-contained: no imports, no outer variables.
 *
 * Driving the page from inside needs no debugger, so Chrome shows no “started debugging this
 * browser” banner, and it works in a hidden tab: a hidden tab paints nothing and drops real input,
 * but its scripts still run. The cost is untrusted events (`isTrusted` false), which a few sites
 * and native controls refuse.
 */

export type PageAction = 'ready' | 'type' | 'click' | 'text'

export interface PageResult {
  ok: boolean
  value?: string
  error?: string
}

/**
 * The visible sign that an agent holds the tab: the viewport framed in Sillage's wake colours, and
 * a pill naming the session with a button to take the tab back. Pointer events pass through the
 * frame, and the host is hidden from accessibility so the agent's own reading of the page skips it.
 * The page's fonts are not ours to load, so the pill uses the system's. `colors` are hex values of
 * the account's hue: the wake's two ends and the pill's ground.
 */
export function overlayInPage(show: boolean, session: string, takeBack: string, colors: { from: string; to: string; ground: string }): void {
  const id = 'sillage-agent-overlay'
  document.getElementById(id)?.remove()
  if (!show) return
  const host = document.createElement('div')
  host.id = id
  host.setAttribute('aria-hidden', 'true')
  host.style.cssText = 'position:fixed;inset:0;z-index:2147483647;pointer-events:none;'
  const root = host.attachShadow({ mode: 'closed' })
  root.innerHTML = `<style>
    .frame { position: fixed; inset: 0; border: 2px solid transparent; border-image: linear-gradient(120deg, ${colors.from}, ${colors.to}) 1;
      animation: breathe 2.8s ease-in-out infinite; }
    @keyframes breathe {
      0%, 100% { box-shadow: inset 0 0 16px 2px color-mix(in srgb, ${colors.from} 26%, transparent); }
      50% { box-shadow: inset 0 0 38px 8px color-mix(in srgb, ${colors.to} 34%, transparent); }
    }
    .pill { position: fixed; bottom: 16px; left: 50%; transform: translateX(-50%); display: flex; gap: 8px; align-items: center;
      max-width: min(480px, calc(100vw - 32px)); padding: 5px 5px 5px 11px; border-radius: 999px; pointer-events: auto;
      background: color-mix(in srgb, ${colors.ground} 92%, transparent); color: #f6f1f7; border: 1px solid rgba(255, 255, 255, .09);
      box-shadow: 0 8px 28px color-mix(in srgb, ${colors.ground} 35%, transparent), 0 0 0 1px color-mix(in srgb, ${colors.from} 18%, transparent);
      font: 500 12px/1.4 system-ui, -apple-system, "Segoe UI", sans-serif; }
    svg { width: 15px; height: 15px; flex: none; }
    .brand { font-weight: 650; }
    .session { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: rgba(246, 241, 247, .7); }
    button { all: unset; flex: none; cursor: pointer; padding: 4px 12px; border-radius: 999px; background: rgba(255, 255, 255, .12); font-weight: 600; }
    button:hover { background: rgba(255, 255, 255, .22); }
    button:focus-visible { outline: 2px solid ${colors.to}; outline-offset: 1px; }
    @media (prefers-reduced-motion: reduce) { .frame { animation: none; box-shadow: inset 0 0 24px 4px color-mix(in srgb, ${colors.from} 28%, transparent); } }
  </style><div class="frame"></div><div class="pill">
    <svg viewBox="0 0 100 100"><defs><linearGradient id="w" x1="0" y1="1" x2="1" y2="0"><stop offset="0" stop-color="${colors.from}"/><stop offset="1" stop-color="${colors.to}"/></linearGradient></defs>
      <g fill="url(#w)"><path d="M4 79C28 79 20 21 46 21H59C35 21 43 79 17 79Z"/><path d="M23 79C47 79 39 21 65 21H78C54 21 62 79 36 79Z"/><path d="M42 79C66 79 58 21 84 21H97C73 21 81 79 55 79Z"/></g></svg>
    <span class="brand">Sillage</span><span class="session"></span><button type="button"></button></div>`
  root.querySelector('.session')!.textContent = session
  const button = root.querySelector('button')!
  button.textContent = takeBack
  button.addEventListener('click', () => void chrome.runtime.sendMessage({ type: 'takeBack' }))
  document.documentElement.appendChild(host)
}

/** Proof-of-concept actions by CSS selector; the agent tools will resolve snapshot references. */
export function actInPage(action: PageAction, selector: string | null, text: string | null): PageResult {
  if (action === 'ready') return { ok: document.readyState === 'complete', value: document.readyState }
  const element = selector ? document.querySelector<HTMLElement>(selector) : null
  if (!element) return { ok: false, error: `No element matches ${selector}.` }
  if (action === 'text') return { ok: true, value: (element.textContent ?? '').trim() }
  element.scrollIntoView({ block: 'center', inline: 'center' })
  if (action === 'type') {
    element.focus()
    const proto = element instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
    // React tracks values through the prototype setter: a plain assignment would be ignored.
    const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set
    if (setter) setter.call(element, text ?? '')
    else (element as HTMLInputElement).value = text ?? ''
    element.dispatchEvent(new Event('input', { bubbles: true }))
    element.dispatchEvent(new Event('change', { bubbles: true }))
    return { ok: true }
  }
  const box = element.getBoundingClientRect()
  const at = { bubbles: true, cancelable: true, composed: true, clientX: box.left + box.width / 2, clientY: box.top + box.height / 2, button: 0, view: window }
  const pointer = { ...at, pointerId: 1, pointerType: 'mouse', isPrimary: true }
  for (const type of ['pointerover', 'pointerenter', 'pointerdown']) element.dispatchEvent(new PointerEvent(type, pointer))
  for (const type of ['mouseover', 'mousedown']) element.dispatchEvent(new MouseEvent(type, at))
  element.focus()
  element.dispatchEvent(new PointerEvent('pointerup', pointer))
  element.dispatchEvent(new MouseEvent('mouseup', at))
  // `click()` also runs the activation behaviour: following links, submitting forms, ticking boxes.
  element.click()
  return { ok: true }
}
