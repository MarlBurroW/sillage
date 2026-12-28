/**
 * What is moving a scroller right now: nothing, a finger on it, or what follows a gesture (the glide
 * of a fling, a wheel still turning). Code that moves the content by itself waits for `rest`: under
 * a finger the text would slide away from what is being read or tapped, and up to iOS 26 any script
 * write during a glide stops it dead.
 */
export type ScrollPhase = 'rest' | 'touch' | 'momentum'

/** No scroll event for this long is rest, where `scrollend` is missing (before Safari 26.2). */
const QUIET_MS = 120

export interface ScrollPhaseTracker {
  readonly current: ScrollPhase
  /** Forgets the gesture under way, for a command that takes over from it, such as a button. */
  settle: () => void
  stop: () => void
}

/**
 * Follows a scroller's gestures. `own` tells whether its present position is one a script wrote,
 * so that the scroll event of that write does not pass for a gesture.
 */
export function trackScrollPhase(
  node: HTMLElement,
  { onChange, own = () => false }: { onChange: (phase: ScrollPhase) => void; own?: () => boolean },
): ScrollPhaseTracker {
  const controller = new AbortController()
  const { signal } = controller
  const listen = { passive: true, signal } as const
  const fingers = new Set<number>()
  let current: ScrollPhase = 'rest'
  let quiet: ReturnType<typeof setTimeout> | undefined

  const set = (phase: ScrollPhase) => {
    if (phase === current) return
    current = phase
    onChange(phase)
  }
  const rest = () => {
    clearTimeout(quiet)
    fingers.clear()
    set('rest')
  }
  const move = () => {
    clearTimeout(quiet)
    quiet = setTimeout(rest, QUIET_MS)
    set('momentum')
  }

  const lift = (event: TouchEvent) => {
    for (const touch of event.changedTouches) fingers.delete(touch.identifier)
    // Even a tap waits out the quiet delay: its click comes after the finger left, and must find
    // under it what was there.
    if (fingers.size === 0 && current === 'touch') move()
  }
  node.addEventListener('touchstart', (event) => {
    clearTimeout(quiet)
    // Every finger is new: one whose end was never told (the app left mid-gesture) is gone.
    if (event.touches.length === event.changedTouches.length) fingers.clear()
    for (const touch of event.changedTouches) fingers.add(touch.identifier)
    set('touch')
    // On the element touched, not on the scroller: a paragraph replaced by a live update still gets
    // the end of its touch, but no longer hands it to its former parents.
    event.target?.addEventListener('touchend', lift as EventListener, listen)
    event.target?.addEventListener('touchcancel', lift as EventListener, listen)
  }, listen)
  node.addEventListener('scroll', () => {
    if (current === 'touch' || (current === 'rest' && own())) return
    move()
  }, listen)
  // Before the scroll it causes: a slow wheel moves by less than a pixel at first.
  node.addEventListener('wheel', (event) => { if (event.deltaY !== 0 && current !== 'touch') move() }, listen)
  node.addEventListener('scrollend', () => { if (current === 'momentum') rest() }, listen)
  document.addEventListener('visibilitychange', () => { if (document.hidden) rest() }, { signal })

  return {
    get current() { return current },
    settle: () => { clearTimeout(quiet); fingers.clear(); current = 'rest' },
    stop: () => { clearTimeout(quiet); controller.abort() },
  }
}

/** When each scroller last moved. Read by what opens over a control, too late to have listened to it. */
const moved = new WeakMap<EventTarget, number>()
if (typeof window !== 'undefined') {
  window.addEventListener('scroll', ({ target }) => { if (target) moved.set(target, performance.now()) }, { capture: true, passive: true })
}

/**
 * Runs `then` once nothing that carries `node` scrolls any more: at once when all is still. What
 * hangs over a control closes when that control moves, so on a list that still glides it would show
 * for an instant and be lost. Returns the way to give up.
 */
export function whenStill(node: Node, then: () => void): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined
  const look = () => {
    let last = -Infinity
    for (let around: Node | null = node; around; around = around.parentNode) last = Math.max(last, moved.get(around) ?? -Infinity)
    const left = last + QUIET_MS - performance.now()
    if (left > 0) timer = setTimeout(look, left)
    else then()
  }
  look()
  return () => clearTimeout(timer)
}
