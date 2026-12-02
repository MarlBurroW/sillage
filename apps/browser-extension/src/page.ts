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
 * The visible sign that an agent holds the tab: a glowing frame around the viewport and a pill
 * naming the session, with a button to take the tab back. Pointer events pass through the frame,
 * and the host is hidden from accessibility so the agent's own reading of the page skips it.
 */
export function overlayInPage(show: boolean, label: string, takeBack: string): void {
  const id = 'sillage-agent-overlay'
  document.getElementById(id)?.remove()
  if (!show) return
  const host = document.createElement('div')
  host.id = id
  host.setAttribute('aria-hidden', 'true')
  host.style.cssText = 'position:fixed;inset:0;z-index:2147483647;pointer-events:none;'
  const root = host.attachShadow({ mode: 'closed' })
  root.innerHTML = `<style>
    .frame { position: fixed; inset: 0; animation: breathe 2.6s ease-in-out infinite; }
    @keyframes breathe {
      0%, 100% { box-shadow: inset 0 0 0 2px rgba(83, 92, 218, .85), inset 0 0 18px 4px rgba(83, 92, 218, .32); }
      50% { box-shadow: inset 0 0 0 2px rgba(143, 155, 255, 1), inset 0 0 36px 10px rgba(143, 155, 255, .5); }
    }
    .pill { position: fixed; bottom: 14px; left: 50%; transform: translateX(-50%); display: flex; gap: 10px; align-items: center;
      padding: 5px 6px 5px 12px; border-radius: 999px; background: rgba(23, 24, 31, .9); color: #fff; pointer-events: auto;
      font: 500 12px/1.4 system-ui, -apple-system, "Segoe UI", sans-serif; box-shadow: 0 4px 18px rgba(0, 0, 0, .28); }
    .dot { width: 7px; height: 7px; border-radius: 50%; background: #8f9bff; animation: pulse 1.3s ease-in-out infinite; }
    @keyframes pulse { 50% { opacity: .3; } }
    button { all: unset; cursor: pointer; padding: 3px 11px; border-radius: 999px; background: rgba(255, 255, 255, .15); }
    button:hover { background: rgba(255, 255, 255, .26); }
    @media (prefers-reduced-motion: reduce) { .frame, .dot { animation: none; } }
  </style><div class="frame"></div><div class="pill"><span class="dot"></span><span class="label"></span><button type="button"></button></div>`
  root.querySelector('.label')!.textContent = label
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
