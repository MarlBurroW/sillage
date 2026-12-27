/**
 * The browser tab `lib/ws-client` listens to: `window` and `document` events, the page's
 * visibility, and `window`'s timers, which read `globalThis` at each call so `mock.timers` drives
 * them. Install it before each fresh copy of the client: its constructor adds listeners to the
 * objects installed then, so an earlier copy hears nothing a later test fires.
 */
export interface FakeTab {
  visibility: DocumentVisibilityState
  /** Fires a `window` event: 'online', 'pageshow', 'pagehide'. */
  fireWindow(type: string): void
  /** Fires a `document` event: 'visibilitychange', 'resume'. */
  fireDocument(type: string): void
}

function eventTarget() {
  const listeners = new Map<string, (() => void)[]>()
  return {
    addEventListener: (type: string, listener: () => void) => {
      listeners.set(type, [...(listeners.get(type) ?? []), listener])
    },
    removeEventListener: (type: string, listener: () => void) => {
      listeners.set(type, (listeners.get(type) ?? []).filter((entry) => entry !== listener))
    },
    fire: (type: string) => {
      for (const listener of listeners.get(type) ?? []) listener()
    },
  }
}

export function installTab(): FakeTab {
  const windowEvents = eventTarget()
  const documentEvents = eventTarget()
  const tab: FakeTab = {
    visibility: 'visible',
    fireWindow: windowEvents.fire,
    fireDocument: documentEvents.fire,
  }
  const window = {
    addEventListener: windowEvents.addEventListener,
    removeEventListener: windowEvents.removeEventListener,
    setTimeout: (handler: () => void, ms?: number) => setTimeout(handler, ms),
    clearTimeout: (timer: ReturnType<typeof setTimeout>) => clearTimeout(timer),
    setInterval: (handler: () => void, ms?: number) => setInterval(handler, ms),
    clearInterval: (timer: ReturnType<typeof setInterval>) => clearInterval(timer),
  }
  const document = {
    addEventListener: documentEvents.addEventListener,
    removeEventListener: documentEvents.removeEventListener,
    get visibilityState() {
      return tab.visibility
    },
  }
  Object.assign(globalThis, { window, document })
  return tab
}

/**
 * What the interface kit reads of the page as it loads and draws, for tests that render a component
 * to text: a computer's layout, no notch to stay clear of, and a history open layers count their
 * entries in (lib/overlay-history.ts). Install it over a tab, before loading any component.
 */
export function installLayout(): void {
  const element = () => ({ style: {}, remove: () => {}, getContext: () => null })
  const layout = {
    matchMedia: (media: string) => Object.assign(new EventTarget(), { media, matches: false }),
    getComputedStyle: () => ({ getPropertyValue: () => '' }),
  }
  Object.assign(globalThis, layout)
  Object.assign(window, layout, {
    location: { origin: 'https://sillage.test', pathname: '/', search: '', href: 'https://sillage.test/' },
    history: { state: null, pushState: () => {}, replaceState: () => {} },
  })
  Object.assign(document, { createElement: element, body: { append: () => {} } })
}
