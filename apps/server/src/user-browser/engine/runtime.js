// In-page engine of the user's browser. Sillage sends this file with Playwright's injected script
// and the extension runs both in its user-script world (`chrome.userScripts.execute`), so fixing
// the engine never needs an extension update. It reads pages through Playwright's aria snapshots,
// whose references match the agent browser's, and acts with DOM events: no debugger, so no Chrome
// banner, and it works in hidden tabs, at the cost of untrusted events (`isTrusted` false).
// `engine.ts` composes it; it expects `injected` and defines `createEngine`.

function createEngine(injected, version) {
  const message = (err) => (err && err.message) || String(err)

  // Set once this document starts loading another page. A form post or a link keeps the old
  // document alive until the server answers, so the tools would read the page they just left and
  // an agent could submit twice; with this flag they wait for the next page instead. One engine
  // per document: the next page starts with a fresh one, and the flag false.
  let leaving = false
  const navigation = globalThis.navigation
  if (navigation) {
    navigation.addEventListener('navigate', (event) => {
      if (!event.destination.sameDocument && !event.downloadRequest) leaving = true
    })
    // The page intercepted it (a client-side router) or it was cancelled: this document stays.
    navigation.addEventListener('navigatesuccess', () => { leaving = false })
    navigation.addEventListener('navigateerror', () => { leaving = false })
  }
  addEventListener('beforeunload', () => { leaving = true })

  /** Snapshot references only resolve against the latest snapshot of this document. */
  function resolve(ref) {
    if (typeof ref !== 'string' || !ref) throw new Error('A `target` reference from the page snapshot is required.')
    let element
    try {
      element = injected.querySelector(injected.parseSelector(`aria-ref=${ref}`), document, true)
    } catch {
      throw new Error(`“${ref}” is not a snapshot reference.`)
    }
    if (!element) throw new Error(`Reference ${ref} is no longer on the page: take a new snapshot.`)
    return element
  }

  function center(element) {
    element.scrollIntoView({ block: 'center', inline: 'center' })
    const box = element.getBoundingClientRect()
    return { x: box.left + box.width / 2, y: box.top + box.height / 2 }
  }

  function mouse(element, type, point, extra) {
    const init = { bubbles: true, cancelable: true, composed: true, view: window, clientX: point.x, clientY: point.y, button: 0, buttons: type.endsWith('down') ? 1 : 0, ...extra }
    const event = type.startsWith('pointer')
      ? new PointerEvent(type, { ...init, pointerId: 1, pointerType: 'mouse', isPrimary: true })
      : new MouseEvent(type, init)
    return element.dispatchEvent(event)
  }

  function actionable(element) {
    if (!injected.elementState(element, 'visible', true).matches) throw new Error('The element is not visible.')
    if (!injected.elementState(element, 'enabled').matches) throw new Error('The element is disabled.')
  }

  /** Replaces the selection `fill()` left, the way typing would, so frameworks see an input. */
  function insertText(element, text) {
    if (element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement) {
      const proto = element instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
      // React tracks values through the prototype setter: a plain assignment would be ignored.
      Object.getOwnPropertyDescriptor(proto, 'value').set.call(element, text)
      element.dispatchEvent(new InputEvent('input', { bubbles: true, composed: true, inputType: 'insertText', data: text }))
      element.dispatchEvent(new Event('change', { bubbles: true }))
    } else {
      // Rich editors (contenteditable) handle the editing command like typed text.
      document.execCommand('insertText', false, text)
    }
  }

  const TABBABLE = 'a[href], button:not([disabled]), input:not([disabled]):not([type=hidden]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"]), [contenteditable=""], [contenteditable="true"]'

  function focusNext(from, backwards) {
    const list = [...document.querySelectorAll(TABBABLE)].filter((element) => injected.elementState(element, 'visible', true).matches)
    if (!list.length) return
    const index = list.indexOf(from)
    const next = list[(index + (backwards ? -1 : 1) + list.length) % list.length]
    next.focus()
  }

  const CODES = { Enter: 'Enter', Tab: 'Tab', Escape: 'Escape', Backspace: 'Backspace', Delete: 'Delete', ' ': 'Space', ArrowUp: 'ArrowUp', ArrowDown: 'ArrowDown', ArrowLeft: 'ArrowLeft', ArrowRight: 'ArrowRight', Home: 'Home', End: 'End', PageUp: 'PageUp', PageDown: 'PageDown' }

  /** `Enter`, `a`, `Shift+Tab`, `Control+a`… Untrusted key events have no default action, so the ones agents rely on are performed here. */
  function press(combo) {
    const parts = String(combo).split('+')
    const key = parts.pop() || '+'
    const mods = new Set(parts.map((part) => part.toLowerCase()))
    const target = document.activeElement && document.activeElement !== document.body ? document.activeElement : document.body
    const init = {
      key, code: CODES[key] ?? (key.length === 1 ? (/[a-z]/i.test(key) ? `Key${key.toUpperCase()}` : /\d/.test(key) ? `Digit${key}` : '') : key),
      bubbles: true, cancelable: true, composed: true,
      ctrlKey: mods.has('control') || mods.has('ctrl'), shiftKey: mods.has('shift'), altKey: mods.has('alt'), metaKey: mods.has('meta') || mods.has('command'),
    }
    const allowed = target.dispatchEvent(new KeyboardEvent('keydown', init))
    const editable = target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || target.isContentEditable
    const plain = !init.ctrlKey && !init.altKey && !init.metaKey
    if (allowed && plain) {
      if (key.length === 1) target.dispatchEvent(new KeyboardEvent('keypress', { ...init, charCode: key.charCodeAt(0) }))
      if (key === 'Enter') {
        target.dispatchEvent(new KeyboardEvent('keypress', { ...init, charCode: 13 }))
        if (target instanceof HTMLInputElement && target.form) target.form.requestSubmit()
        else if (target instanceof HTMLTextAreaElement || target.isContentEditable) document.execCommand('insertLineBreak')
        else if (target instanceof HTMLButtonElement || target instanceof HTMLAnchorElement) target.click()
      } else if (key === 'Tab') focusNext(target, init.shiftKey)
      else if (key === 'Backspace' && editable) document.execCommand('delete')
      else if (key === 'Delete' && editable) document.execCommand('forwardDelete')
      else if (key.length === 1 && editable) document.execCommand('insertText', false, key)
    } else if (allowed && init.ctrlKey && key.toLowerCase() === 'a' && editable) {
      document.execCommand('selectAll')
    }
    target.dispatchEvent(new KeyboardEvent('keyup', init))
  }

  /** Results travel back as JSON: elements and cycles become descriptions. */
  function serializable(value) {
    if (value === undefined) return 'undefined'
    if (value instanceof Element) return `<${value.tagName.toLowerCase()}${value.id ? `#${value.id}` : ''}> ${(value.textContent || '').trim().slice(0, 200)}`
    try {
      const json = JSON.stringify(value)
      return json === undefined ? String(value) : JSON.parse(json)
    } catch {
      return String(value)
    }
  }

  const actions = {
    ready: () => document.readyState,

    /** Whether an action sent this document away, and how far its own loading got. */
    page: () => ({ leaving, readyState: document.readyState }),

    snapshot: ({ depth }) => ({
      url: location.href,
      title: document.title,
      yaml: injected.ariaSnapshot(document.body || document.documentElement, depth ? { mode: 'ai', depth } : { mode: 'ai' }),
    }),

    click: ({ target, doubleClick, button }) => {
      const element = resolve(target)
      actionable(element)
      const point = center(element)
      const which = button === 'right' ? 2 : button === 'middle' ? 1 : 0
      for (let count = 1; count <= (doubleClick ? 2 : 1); count++) {
        mouse(element, 'pointerover', point, { button: which })
        mouse(element, 'mouseover', point, { button: which })
        mouse(element, 'pointerdown', point, { button: which, detail: count })
        const proceed = mouse(element, 'mousedown', point, { button: which, detail: count })
        if (proceed && element.focus) element.focus()
        mouse(element, 'pointerup', point, { button: which, detail: count })
        mouse(element, 'mouseup', point, { button: which, detail: count })
        if (which === 0) element.click()
        else if (which === 2) mouse(element, 'contextmenu', point, { button: 2 })
        else mouse(element, 'auxclick', point, { button: 1 })
      }
      if (doubleClick) mouse(element, 'dblclick', point, { detail: 2 })
      return true
    },

    hover: ({ target }) => {
      const element = resolve(target)
      const point = center(element)
      for (const type of ['pointerover', 'pointerenter', 'mouseover', 'mouseenter', 'pointermove', 'mousemove']) mouse(element, type, point, { bubbles: !type.endsWith('enter') })
      return true
    },

    type: ({ target, text, submit }) => {
      const element = resolve(target)
      actionable(element)
      element.scrollIntoView({ block: 'center', inline: 'center' })
      const outcome = injected.fill(element, String(text ?? ''))
      if (outcome === 'error:notconnected') throw new Error(`Reference ${target} is no longer on the page: take a new snapshot.`)
      if (outcome === 'needsinput') insertText(document.activeElement || element, String(text ?? ''))
      if (submit) press('Enter')
      return true
    },

    select: ({ target, values }) => {
      const outcome = injected.selectOptions(resolve(target), (values || []).map((valueOrLabel) => ({ valueOrLabel: String(valueOrLabel) })))
      if (typeof outcome === 'string') throw new Error(outcome === 'error:optionsnotfound' ? 'No option matches.' : outcome)
      return outcome
    },

    press: ({ key }) => {
      press(key)
      return true
    },

    files: ({ target, files }) => {
      const outcome = injected.setInputFiles(resolve(target), files || [])
      if (typeof outcome === 'string') throw new Error(outcome)
      return true
    },

    hasText: ({ text }) => ((document.body && document.body.innerText) || '').includes(String(text)),

    evaluate: async ({ function: source, target }) => {
      // Runs in the user-script world: the page's DOM, not its JavaScript globals.
      const fn = (0, eval)(`(${source})`)
      return serializable(await (target ? fn(resolve(target)) : fn()))
    },
  }

  return {
    version,
    call(name, args) {
      const action = actions[name]
      if (!action) return { error: `Unknown action ${name}.` }
      try {
        const value = action(args || {})
        return value instanceof Promise ? value.then((result) => ({ value: result }), (err) => ({ error: message(err) })) : { value }
      } catch (err) {
        return { error: message(err) }
      }
    },
  }
}
