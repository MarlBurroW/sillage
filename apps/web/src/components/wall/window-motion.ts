import { lessMotion } from '../../lib/less-motion'
import { holdThreads } from '../../lib/thread-beat'
import { ACTIVITY, drawPicture, expectedPlaces, HEADING, inStep, PAGE, placesIn, rowsOf, RUN_ON, topOf, type Picture, type Places, type Shared } from './card-picture'
import { boxIn, catchUp, edges, exact, halt, HOME, onGrid, redirect, send, shown, type Box, type End, type Layer, type Place } from './layers'

/**
 * A session's window growing out of its card, and going back into it.
 *
 * The card itself turns into the conversation: a picture of it takes its place, whose every piece
 * goes to where the conversation has it (card-picture.ts). The graphics card alone moves them
 * (layers.ts), while the page draws the conversation in its final place, out of sight. Once there the
 * two show the same, and one dissolves into the other. What a card does not have, such as buttons and
 * the composer's tools, comes in as soon as it is drawn, over the end of the way. On the way back it
 * goes first, then the rest returns.
 */

const OPEN_MS = 460
const CLOSE_MS = 360
/** Leaves at once and settles slowly: the click is answered before the window is in place. */
const OPEN_EASING = 'cubic-bezier(0.3, 0.7, 0.1, 1)'
const CLOSE_EASING = 'cubic-bezier(0.35, 0.1, 0.1, 1)'
/** The window is on its way before the page turns to anything else, such as drawing the conversation. */
export const UNDER_WAY_MS = 50
const FADE_MS = 140
/** A dimmed card lights up as it leaves, before its window is over much of the others: they would show through. */
const LIGHT_MS = 60
/** What the picture did not foresee, such as a step taken since, moves it over on the way: at the pace of the rest, with this much of it left. */
const GLIDE: KeyframeAnimationOptions = { duration: 160, easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)' }
const AHEAD_MS = 120
/** On the way back, what a card does not have goes before the window is far. */
const SHED_MS = 110
const LAND_MS = 100
/** Taller than its picture by more than this, a row has been unfolded. */
const ROW_SLACK = 4
/** The frame of a mockup: its bar, its page and its choice. */
const MOCKUP = '[data-mockup-card]'

export class WindowMotion {
  private picture: Picture | null = null
  /** One of the picture's moves, for the time they all share. Null once they have arrived. */
  private journey: Animation | null = null
  /** The share of the way it started from, and the end it is bound for. */
  private from = 0
  private bound: End = 'card'
  /** The conversation can be looked at. */
  private ready = false
  // When the content arrives late, its rows can still be gliding after the window has landed.
  private fitting: Animation[] = []
  /** The picture on its way out, in front of the conversation or of its card. */
  private dissolve: Animation | null = null
  /** The conversation's own window and what it holds at its top edge, when they leave with the picture. */
  private parts: Layer[] = []
  /** Rows and words of the header that the picture shows in place of the conversation. */
  private shared: HTMLElement[] = []
  /** Pages of mockups held at the height their picture has. */
  private held: { page: HTMLElement; height: number; hold: Animation }[] = []
  private watcher: ResizeObserver | null = null
  private readonly surroundings: ResizeObserver
  /** The card it is back in. */
  private landed: HTMLElement | null = null
  /** Lets the threads write again: meanwhile, each word would have the page draw itself with the whole picture in it. */
  private letWrite: (() => void) | null = null
  private readonly played = new Map<HTMLElement, Animation>()
  private readonly host: HTMLElement
  private readonly frame: HTMLElement
  private readonly hold: HTMLElement
  private readonly content: HTMLElement
  private readonly stage: HTMLElement
  private readonly veil: HTMLElement

  /**
   * Parts found by their `data-window` name under the one that takes the final place and never moves.
   * `onArrived` is told each time the window is in front of the wall, for good.
   */
  constructor(host: HTMLElement, veil: HTMLElement, private readonly onArrived: () => void) {
    const part = (name: string) => host.querySelector<HTMLElement>(`[data-window="${name}"]`)!
    this.host = host
    this.frame = part('frame')
    this.hold = part('hold')
    this.content = part('content')
    this.stage = part('picture')
    this.veil = veil
    this.align()
    this.surroundings = new ResizeObserver(() => { if (!this.picture) this.align() })
    this.surroundings.observe(host.parentElement!)
  }

  /**
   * Moves the window by less than a pixel, for its corner to be on a whole one of the screen. Between
   * two, its picture would be soft, and every line of it would jump as the conversation takes over.
   */
  private align(): void {
    const { style } = this.host
    style.margin = ''
    const { left, top } = this.host.getBoundingClientRect()
    const [x, y] = [onGrid(left) - left, onGrid(top) - top]
    if (Math.max(Math.abs(x), Math.abs(y)) > 0.001) style.margin = `${exact(y)} 0 0 ${exact(x)}`
  }

  /**
   * From its card to the foreground. Without a card on screen, it appears in place.
   * Returns how long to wait before drawing the conversation.
   */
  open(card: HTMLElement | null): number {
    const veil = this.played.has(this.veil) ? opacityOf(this.veil) : 0
    const along = this.along()
    if (this.dissolve) this.clear()
    this.play(this.veil, soon(OPEN_MS * 0.75, OPEN_MS, { opacity: veil }, { opacity: 1 }), { duration: OPEN_MS })
    const leaves = !this.picture
    if (!card || lessMotion() || !(this.picture ?? this.draw(card, () => expectedPlaces(card, this.size()), 'window'))) {
      this.clear()
      void ended(this.play(this.host, appearing(), { duration: FADE_MS, easing: 'ease-out' })).then((done) => { if (done) this.onArrived() })
      return 0
    }
    const seen = Number(getComputedStyle(card).getPropertyValue('--wall-tile-seen') || 1)
    if (leaves && seen < 1) this.play(this.stage, soon(LIGHT_MS, OPEN_MS, { opacity: seen }, { opacity: 1 }), { duration: OPEN_MS })
    // Turned back while the conversation was going, it finishes to.
    if (!this.parts.length) this.frame.dataset.waiting = ''
    void this.travel('window', { duration: OPEN_MS, easing: OPEN_EASING }, along)
    // Drawn while the window was going back, the conversation has told nothing of its places yet.
    if (this.ready && !this.parts.length) void this.meet()
    return UNDER_WAY_MS
  }

  /** The conversation has just been drawn: where no picture announced it, it fades in. */
  contentDrawn(): void {
    if (!this.picture) this.play(this.content, [{ opacity: 0 }, { opacity: 1 }], { duration: FADE_MS, easing: 'ease-out' })
  }

  /** The conversation can be looked at, perhaps before the window is in place. */
  contentShown(): void {
    if (this.ready) return
    this.ready = true
    // A request that waited on the card has not just arrived: its frame has no turn to make.
    for (const request of this.content.querySelectorAll('.sg-request')) for (const turn of request.getAnimations()) turn.finish()
    this.holdPages()
    void this.meet()
  }

  /** Has a picture bound for the window go where this conversation has things, and take along what only that one has. */
  private async meet(): Promise<void> {
    const { journey } = this
    // It only leaves with its first image on the screen, which may be late: what joins it needs to know when it did.
    await journey?.ready.catch(() => undefined)
    if (this.journey !== journey) return
    const places = this.bound === 'window' ? placesIn(this.content) : null
    // With little of its way left, it would have to hurry.
    const pace = OPEN_MS - Number(journey?.currentTime ?? OPEN_MS) > AHEAD_MS ? journey : null
    if (places && pace) catchUp(this.picture!.complete(this.content, places), pace, this.from)
    const fitting = this.follow(places, GLIDE, pace)
    this.fitting = fitting
    await Promise.all(fitting.map(ended))
    if (this.fitting !== fitting) return
    this.fitting = []
    this.reveal()
  }

  /** Back into its card, wherever that one is by now. Resolves once there. */
  async close(card: HTMLElement | null): Promise<void> {
    const veil = opacityOf(this.veil)
    const along = this.along()
    const seen = this.dissolve ? 1 - opacityOf(this.stage) : Number(!this.picture)
    if (this.dissolve) this.clear()
    this.play(this.veil, [{ opacity: veil }, { opacity: 0 }], { duration: CLOSE_MS, easing: 'ease-in', fill: 'both' })
    // Nothing is on its way: the window leaves from where it stands.
    const standing = !this.picture
    const places = standing && this.ready ? placesIn(this.content) : null
    if (!card || lessMotion() || !(this.picture ?? this.draw(card, () => places ?? expectedPlaces(card, this.size()), 'card'))) {
      this.clear()
      await ended(this.play(this.host, appearing().reverse(), { duration: FADE_MS, easing: 'ease-in', fill: 'both' }))
      return
    }
    if (places) this.shed(card, places, seen)
    else if (standing) this.frame.dataset.waiting = ''
    if (!await this.travel('card', { duration: CLOSE_MS, easing: CLOSE_EASING }, along)) return
    // The card goes on from its picture, which shows the same.
    this.landed = card
    card.dataset.landed = ''
    settle(card, this.picture!.rows)
    this.dissolve = this.play(this.stage, [{ opacity: 1 }, { opacity: 0 }], { duration: LAND_MS, easing: 'ease-out', fill: 'both' })
    await ended(this.dissolve)
  }

  /** Ends everything where it stands, such as when the page goes away. */
  stop(): void {
    this.clear()
    this.surroundings.disconnect()
    for (const animation of this.played.values()) animation.cancel()
    this.played.clear()
  }

  /** Sends the window to one end, from the other or from this share of the way. Resolves to whether it got there. */
  private async travel(to: End, options: KeyframeAnimationOptions, along?: number): Promise<boolean> {
    this.letWrite ??= holdThreads()
    this.from = along ?? Number(to === 'card')
    this.bound = to
    this.stage.dataset.bound = to
    this.picture!.bend(to)
    const journey = send([...this.picture!.layers, ...this.parts], to, options, along)[0]!
    this.journey = journey
    if (!await ended(journey) || this.journey !== journey) return false
    this.journey = null
    if (to === 'window') this.reveal()
    return true
  }

  /** How far the picture is from its card, or undefined without one under way. */
  private along(): number | undefined {
    if (!this.picture || this.dissolve) return undefined
    const done = this.journey?.effect?.getComputedTiming().progress ?? 1
    return this.from + (Number(this.bound === 'window') - this.from) * done
  }

  /** In place, and its conversation drawn: one dissolves into the other, which shows the same. */
  private reveal(): void {
    if (!this.picture || this.journey || this.fitting.length || this.dissolve || !this.ready || this.bound !== 'window') return
    this.settleFrame()
    this.frame.dataset.behind = ''
    const places = placesIn(this.content)
    this.follow(places)
    for (const [key, { whole }] of this.picture.rows) {
      const row = places?.drawn.get(key)?.row
      if (row) inStep(whole.node, row)
    }
    // Two shadows would show through each other.
    this.picture.shadow.node.remove()
    const dissolve = this.play(this.stage, [{ opacity: 1 }, { opacity: 0 }], { duration: FADE_MS, easing: 'ease-out', fill: 'both' })
    this.dissolve = dissolve
    // A session at work goes on writing meanwhile: what moves in its thread moves in the picture.
    const thread = this.thread()
    if (thread) {
      this.watcher = new ResizeObserver(() => this.follow(placesIn(this.content)))
      this.watcher.observe(thread)
      this.watcher.observe(thread.parentElement!)
    }
    void ended(dissolve).then((done) => {
      if (!done) return
      this.clear()
      this.onArrived()
    })
  }

  /**
   * A mockup says how tall its page is once loaded, which a card does not do: the first time, the
   * conversation keeps to what its picture took for granted, and only unfolds once that one is gone.
   */
  private holdPages(): void {
    const drawn = [...this.picture?.rows ?? []].some(([, { pages }]) => pages.length) ? placesIn(this.content)?.drawn : null
    for (const [key, { pages }] of drawn ? this.picture!.rows : []) {
      const own = drawn!.get(key)?.row?.querySelectorAll<HTMLElement>(PAGE) ?? []
      own.forEach((page, index) => {
        const height = pages[index]
        if (height) this.held.push({ page, height, hold: page.animate([{ height: `${height}px` }, { height: `${height}px` }], { duration: 1, fill: 'both' }) })
      })
    }
  }

  private releasePages(): void {
    for (const { page, height, hold } of this.held) {
      hold.cancel()
      if (Math.abs(page.offsetHeight - height) >= 1) page.animate([{ height: `${height}px` }, { height: `${page.offsetHeight}px` }], GLIDE)
    }
    this.held = []
  }

  /** Sends the picture where the conversation has what the two share, at once unless told otherwise. */
  private follow(places: Places | null, timing: KeyframeAnimationOptions = { duration: 0 }, journey?: Animation | null): Animation[] {
    return this.picture && places ? redirect(this.picture.aim(places), timing, journey) : []
  }

  /** Null for a card it does not know how to read: its session then shows in place, like one without a card on screen. */
  private draw(card: HTMLElement, places: () => Places, bound: End): Picture | null {
    try {
      this.picture = drawPicture(this.stage, card, this.size(), places(), bound)
    } catch (error) {
      console.error('The picture of a card could not be drawn', error)
    }
    return this.picture
  }

  /**
   * Leaves the picture all that the two share, and lets the rest go: laid over the picture and seen
   * through the window's edges, it hangs from the bottom one, and its header stays at the top one.
   */
  private shed(card: HTMLElement, places: Places, seen: number): void {
    const { width, height } = this.size()
    const origin = this.host.getBoundingClientRect()
    const box = shown(boxIn(card, origin))
    const [outer, inner] = edges(box, { width, height })
    this.parts = [
      part(this.frame, outer!), part(this.hold, inner!), part(this.content, { x: width - box.width }),
      ...topOf(this.content).map((node) => part(node, { y: height - box.height })),
    ]
    const gone = { x: box.x, y: box.y + box.height - height }
    for (const [key, shared] of this.picture!.rows) {
      const row = places.drawn.get(key)?.row
      if (!row || shared.coming) continue
      inStep(row, shared.whole.node)
      // What a row has more than its picture, calls not listed there or unfolded, goes with the rest.
      this.shared.push(...Math.abs(row.offsetHeight - shared.at.height) <= ROW_SLACK ? [row] : sharedCalls(row, shared.source))
      this.parts.push(...livePages(row, shared, origin, gone))
    }
    this.shared.push(...this.content.querySelectorAll<HTMLElement>(HEADING))
    for (const part of this.shared) part.dataset.shared = ''
    this.frame.dataset.shedding = ''
    const timing: KeyframeAnimationOptions = { duration: CLOSE_MS, fill: 'both' }
    this.play(this.content, soon(SHED_MS, CLOSE_MS, { opacity: seen }, { opacity: 0 }), timing)
    // Left far from its end, which is all a card shows, the thread runs on to it.
    if (this.picture!.running) this.play(this.thread()!, soon(SHED_MS, CLOSE_MS, { translate: '0 0' }, { translate: `0 ${-RUN_ON}px` }), timing)
  }

  /** The conversation's window as it stands at rest: nothing in it may keep a transform, or a full-screen panel would open inside it. */
  private settleFrame(): void {
    this.parts.forEach(halt)
    this.parts = []
    this.played.get(this.content)?.cancel()
    for (const part of this.shared) delete part.dataset.shared
    this.shared = []
    delete this.frame.dataset.shedding
    delete this.frame.dataset.waiting
  }

  private clear(): void {
    this.watcher?.disconnect()
    this.settleFrame()
    this.releasePages()
    delete this.frame.dataset.behind
    this.journey = null
    this.dissolve?.cancel()
    this.dissolve = null
    this.fitting = []
    this.picture = null
    this.stage.replaceChildren()
    if (this.landed) delete this.landed.dataset.landed
    this.landed = null
    this.letWrite?.()
    this.letWrite = null
  }

  /** Lasts for its duration only, unless told to fill: the element's own styles are its last frame. */
  private play(node: HTMLElement, keyframes: Keyframe[], options: KeyframeAnimationOptions): Animation {
    this.played.get(node)?.cancel()
    const animation = node.animate(keyframes, { fill: 'backwards', ...options })
    this.played.set(node, animation)
    return animation
  }

  private thread(): HTMLElement | null {
    return this.content.querySelector('.sg-conversation-content')
  }

  /** To the fraction of a pixel: rounded, the whole thread would shift by one once in place. */
  private size(): { width: number; height: number } {
    const { width, height } = this.host.getBoundingClientRect()
    return { width, height }
  }
}

/** What turns or glows in the card goes on from where its picture has it. */
function settle(card: HTMLElement, pieces: Picture['rows']): void {
  for (const [key, row] of rowsOf(card)) {
    const piece = pieces.get(key)
    if (piece) inStep(piece.whole.node, row)
  }
  const doing = card.querySelector('.wall-tile-foot')?.firstElementChild
  const shown = pieces.get(ACTIVITY)
  if (doing && shown) inStep(shown.whole.node, doing)
}

/**
 * What no picture can have of a row's mockups, sent where the card has it: the frame that cuts them,
 * which is not seen itself, then within it their pages and the buttons that act on them. `gone` is
 * how far the window takes the whole row by then.
 */
function livePages(row: HTMLElement, { source, from, at }: Shared, origin: DOMRect, gone: { x: number; y: number }): Layer[] {
  const cards = source.querySelectorAll(MOCKUP)
  return [...row.querySelectorAll<HTMLElement>(MOCKUP)].flatMap((mockup, index) => {
    const own = cards[index]
    if (!own?.getClientRects().length) return [part(mockup, { x: from.x - at.x - gone.x, y: from.y - at.y - gone.y })]
    const page = mockup.querySelector<HTMLElement>(PAGE)!
    const [here, there, pageHere, pageThere] = [own, mockup, own.querySelector(PAGE)!, page].map((node) => boxIn(node, origin)) as [Box, Box, Box, Box]
    return [
      part(mockup, { x: here.x - there.x - gone.x, y: here.y - there.y - gone.y }),
      part(page, {
        x: pageHere.x - here.x - pageThere.x + there.x, y: pageHere.y - here.y - pageThere.y + there.y,
        across: pageHere.width / pageThere.width, down: pageHere.height / pageThere.height,
      }),
      ...[...mockup.querySelectorAll<HTMLElement>('[data-mockup-tools] > *')].map((tool) => part(tool, { x: here.width - there.width })),
    ]
  })
}

/** Calls of a sequence that its card shows the same, folded. */
function sharedCalls(row: HTMLElement, card: HTMLElement): HTMLElement[] {
  return [...row.querySelectorAll<HTMLElement>('[data-tool-id]')].filter((call) =>
    call.offsetHeight - (call.firstElementChild as HTMLElement).offsetHeight <= ROW_SLACK
    && card.querySelector(`[data-tool-id="${CSS.escape(call.dataset.toolId!)}"]`) !== null)
}

/** A part of the conversation that leaves its place in the window for another one. */
const part = (node: HTMLElement, at: Partial<Place>): Layer => ({ node, card: { ...HOME, ...at }, window: HOME })

/**
 * From one to the other in the first `ms` of a longer time, then still. Chromium has the page draw
 * the last images before anything ends: better all at once, and not while the window is on its way.
 */
const soon = (ms: number, time: number, from: Keyframe, to: Keyframe): Keyframe[] => [{ ...from, easing: 'ease-out' }, { ...to, offset: ms / time }, to]

const appearing = (): Keyframe[] => [{ opacity: 0, transform: lessMotion() ? 'none' : 'scale(0.985)' }, { opacity: 1, transform: 'none' }]

/** Whether the animation got to its end, rather than being cancelled. */
const ended = (animation: Animation): Promise<boolean> => animation.finished.then(() => true, () => false)

const opacityOf = (node: HTMLElement) => Number(getComputedStyle(node).opacity)
