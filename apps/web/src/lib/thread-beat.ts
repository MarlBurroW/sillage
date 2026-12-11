/**
 * When the threads on screen show what they have received. They all do at once: the page is drawn as a
 * whole whatever changes in it, and agents writing each at their own moment would keep it at that.
 */

/** Rendering once per token destroys mobile frame rates. */
const BEAT_MS = 60

const waiting = new Set<() => void>()
let timer: number | null = null
let holds = 0

function wait(): void {
  if (timer === null && holds === 0 && waiting.size > 0) timer = window.setTimeout(beat, BEAT_MS)
}

function beat(): void {
  timer = null
  const threads = [...waiting]
  waiting.clear()
  for (const show of threads) {
    // One thread that cannot be drawn must not hold up the others.
    try { show() } catch (error) { reportError(error) }
  }
}

/** Has a thread show what it received at the next beat, however many times it asks. */
export function atNextBeat(show: () => void): void {
  waiting.add(show)
  wait()
}

export function leaveBeat(show: () => void): void {
  waiting.delete(show)
}

/** Keeps every thread as it stands, such as while one of them crosses the screen. Returns what lets them go on. */
export function holdThreads(): () => void {
  holds += 1
  if (timer !== null) clearTimeout(timer)
  timer = null
  let held = true
  return () => {
    if (!held) return
    held = false
    holds -= 1
    wait()
  }
}
