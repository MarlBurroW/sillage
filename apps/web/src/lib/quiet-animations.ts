/**
 * React listens to every event it knows, at its root and wherever a portal opens. One listener for
 * `animationiteration` is enough for Chromium to wake the page each time a looping animation starts
 * over, style and layout included: a few spinners that the graphics card turns on its own then kept
 * the page busy some forty times a second. Nothing here reads that event, so nobody gets to listen.
 *
 * On the prototype, because React asks each element it opens a portal in, and before React starts.
 */
export function ignoreAnimationIterations(): void {
  const listen = EventTarget.prototype.addEventListener
  EventTarget.prototype.addEventListener = function (this: EventTarget, ...args: Parameters<typeof listen>) {
    if (args[0] !== 'animationiteration') listen.apply(this, args)
  }
}

/**
 * Loops that nobody needs to see turn: out of sight, or in a part of the page told to rest. The graphics
 * card turns a spinner on its own where it shows. Where it does not, Chromium leaves it to the page,
 * which then works out all of its layers again in every image it draws, whatever that one is for.
 */
const unseen = new WeakSet<Element>()
const quieted = new Set<Element>()
const resting = new WeakSet<Animation>()

const targetOf = ({ effect }: Animation) => effect instanceof KeyframeEffect ? effect.target : null

const loopsIn = (region: Element) => region.getAnimations({ subtree: true })
  .filter((one) => targetOf(one) && one.effect!.getTiming().iterations === Infinity)

const loopsOf = (target: Element) => loopsIn(target).filter((one) => targetOf(one) === target)

function restOrTurn(loop: Animation): void {
  const target = targetOf(loop)!
  const rests = unseen.has(target) || [...quieted].some((region) => region.contains(target))
  // One that its style already holds (the rim of a main action, away from the pointer) is left to it: given a start again, it would turn for good.
  if (rests && !resting.has(loop) && loop.playState === 'running') {
    loop.pause()
    resting.add(loop)
  } else if (!rests && resting.delete(loop)) loop.play()
}

/** Has what loops rest wherever it is out of sight, such as the spinner of a call further up a thread. */
export function restOutOfSight(): void {
  const sight = new IntersectionObserver((entries) => {
    for (const { target, intersectionRatio } of entries) {
      // Just past an edge it still touches it, which counts as crossing: nothing of it shows all the same.
      if (intersectionRatio > 0) unseen.delete(target)
      else unseen.add(target)
      loopsOf(target).forEach(restOrTurn)
    }
  }, { threshold: [0, 0.001] })
  document.addEventListener('animationstart', ({ target }) => {
    if (!(target instanceof Element) || !loopsOf(target).length) return
    // Once more if it is already followed: only then does it say where it stands.
    sight.unobserve(target)
    sight.observe(target)
  })
  document.addEventListener('animationcancel', ({ target }) => {
    if (target instanceof Element && !loopsOf(target).length) sight.unobserve(target)
  })
}

/** Has what loops in there rest too, such as behind a window: each turn has all of the screen around it drawn again. Returns what lets it go on. */
export function restWithin(region: Element): () => void {
  quieted.add(region)
  loopsIn(region).forEach(restOrTurn)
  return () => {
    quieted.delete(region)
    loopsIn(region).forEach(restOrTurn)
  }
}
