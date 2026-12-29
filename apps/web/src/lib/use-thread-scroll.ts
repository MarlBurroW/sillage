import { createContext, useCallback, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import { lessMotion } from './less-motion'
import { trackScrollPhase, type ScrollPhase, type ScrollPhaseTracker } from './scroll-phase'
import { FIELD_MARGIN_PX, takesText } from './viewport'

/**
 * The one owner of a thread's scroll position: nothing else writes its `scrollTop`. Several writers
 * each mistook the others' for the reader's gestures: loading earlier activity was corrected twice
 * and threw the reader back to the end.
 *
 * It has one intent at a time: go along with the end, or keep the line being read where it is.
 * Whatever changes the content or the box (live text, older turns, a late image, the composer
 * growing, the keyboard) is answered from that intent alone, and never by moving what is under a
 * finger or still gliding: those corrections are held in the margin until the gesture is over.
 *
 * On a phone the bar and the composer lie over the scroller, which keeps clear of them by its
 * padding: its box here is what they leave in view, and one of them growing is that box shrinking.
 */

/** Closer than this, the scroller is at its very end: positions are fractional, heights are not. */
const AT_END_PX = 2
/** Room left above a row the thread goes to, so that it is not flush against the edge. */
const LANDING_PX = 12
/** Screens left above the reader when earlier activity is asked for: a fling covers more than two. */
const AHEAD_SCREENS = 3
/** Late highlighting and images settle at once after opening, rather than glide as live text does. */
const OPENING_MS = 600
/** How long after a click a change of height is that control opening or closing something. */
const PRESS_MS = 400
/** How long after the wheel, a finger, a key or a press on the scrollbar a scroll may come from it. */
const INPUT_MS = 500
/** Following live text: the time in which two thirds of the distance is covered. */
const PURSUIT_MS = 80
const SCROLL_KEYS = /^(Arrow(Up|Down)|Page(Up|Down)|Home|End| )$/
/** Controls that open or close something in place; a menu's trigger opens over the thread instead. */
const DISCLOSURES = 'summary, [aria-expanded]:not([aria-haspopup]), [aria-pressed]'

export interface ThreadView {
  /** The thread goes along with its end. */
  following: boolean
  /** Far enough from the end, and not on the way there, to offer the way back. */
  away: boolean
  /** The reader last scrolled towards the end. */
  descending: boolean
  /** The first row loaded is in view. */
  atTop: boolean
}

export interface ThreadEvents {
  /** What is in view may have changed; within the scroll event, so handlers must stay cheap. */
  move: () => void
  /** The thread stopped somewhere. */
  rest: () => void
  /** The reader is getting close to the first row loaded. */
  nearTop: () => void
}

export interface Anchor {
  element: Element
  /** Distance from the top of the box to the top of the element. */
  offset: number
}

const AT_END: ThreadView = { following: true, away: false, descending: false, atTop: true }

/**
 * The first child that ends below a line, in document order. Rows are stacked, so a binary search
 * finds it in a few measures however long the thread; children without a box are stepped over.
 */
export function childAt(parent: Element, line: number): Element | null {
  const { children } = parent
  let found: Element | null = null
  let low = 0
  let high = children.length
  while (low < high) {
    const middle = (low + high) >> 1
    let probe = middle
    let rect = children[probe]!.getBoundingClientRect()
    while (rect.height === 0 && ++probe < high) rect = children[probe]!.getBoundingClientRect()
    if (probe >= high) high = middle
    else if (rect.bottom > line) {
      found = children[probe]!
      high = middle
    } else low = probe + 1
  }
  return found
}

const scrolls = (element: Element) => /auto|scroll|hidden/.test(getComputedStyle(element).overflowY)
/** Where the box starts in the page's layout: unlike its rectangle, not moved by an animation. */
function edgeOf(node: HTMLElement): number {
  let edge = 0
  for (let box: Element | null = node; box instanceof HTMLElement; box = box.offsetParent) edge += box.offsetTop
  return edge
}
/** How much of the scroller's own padding bars cover, at its top and its bottom. */
function insetsOf(node: HTMLElement): [number, number] {
  const { paddingTop, paddingBottom } = getComputedStyle(node)
  return [parseFloat(paddingTop) || 0, parseFloat(paddingBottom) || 0]
}
const drawn = (element: Element) => element.isConnected && element.getClientRects().length > 0

/** Movement that stands for nothing: none for a reader who asked for less, nor in a hidden tab. */
const still = () => document.hidden || lessMotion()

/**
 * Engines that keep a glide going when a script moves the content under it: they came to it with
 * their own scroll anchoring (Safari 27, Chrome and Firefox long before).
 */
const glideSurvivesWrites = () => CSS.supports('overflow-anchor', 'none')

export class ThreadScroll {
  view = AT_END
  /** The row the thread is on its way to. */
  heading: Element | null = null

  /** Distance from the end within which a gesture that comes to rest follows it again. */
  private readonly zone: number
  private readonly watchers = new Set<() => void>()
  private readonly handlers = { move: new Set<() => void>(), rest: new Set<() => void>(), nearTop: new Set<() => void>() }
  private node: HTMLElement | null = null
  private content!: HTMLElement
  private phase!: ScrollPhaseTracker
  private detach = () => {}

  /** Last known geometry: what tells a gesture from a write, and a change of content from a move. */
  private top = 0
  private height = 0
  private box = 0
  private edge = 0
  private width = 0
  private above = 0
  private below = 0
  /** What is on the top edge, from the innermost block out: the inner ones may be redrawn. */
  private anchors: Anchor[] = []
  /** Where the present gesture is measured from: a very slow one still adds up. */
  private mark = 0
  /** Which way the present gesture went, zero before it moved. */
  private gesture = 0
  /** The gesture under way began with a finger. */
  private touched = false
  /** Growth above the reader not yet turned into scroll, held as a negative margin meanwhile. */
  private shift = 0
  /** Growth above the reader already turned into scroll, since the thread opened. */
  private carried = 0
  /** The end moved on while the thread could not. */
  private owed = false
  private atEnd = true
  private pressed: (Anchor & { at: number }) | null = null
  /** What the keyboard took from the box without pushing the lines up, for the field being filled in. */
  private spared = 0
  /** The last thing the reader did that may scroll: on a busy page the scroll comes well after it. */
  private inputAt = -Infinity
  private settledAt = 0
  /** Nobody asks for earlier activity by opening a thread, only by going up in it. */
  private climbed = false
  private motion: { frame: number; trip: boolean } | null = null

  constructor(zone: number) {
    this.zone = zone
  }

  subscribe = (watcher: () => void) => {
    this.watchers.add(watcher)
    return () => { this.watchers.delete(watcher) }
  }

  on(name: keyof ThreadEvents, handler: () => void): () => void {
    this.handlers[name].add(handler)
    return () => { this.handlers[name].delete(handler) }
  }

  private emit(name: keyof ThreadEvents): void {
    for (const handler of this.handlers[name]) handler()
  }

  /** Takes over a scroller whose content is in place: at its end, or with a row where it was left. */
  open(node: HTMLElement, place: Anchor | null): void {
    this.close()
    const content = node.firstElementChild
    if (!(content instanceof HTMLElement)) return
    this.node = node
    this.content = content
    // The browser's own anchoring would be a second owner, and does nothing at the very top.
    node.style.overflowAnchor = 'none'
    ;[this.above, this.below] = insetsOf(node)
    node.scrollTop = place ? node.scrollTop + this.offsetOf(place.element) - place.offset : node.scrollHeight
    this.top = this.mark = node.scrollTop
    this.gesture = this.carried = this.spared = 0
    this.owed = this.climbed = false
    this.settledAt = performance.now() + OPENING_MS
    this.phase = trackScrollPhase(node, { onChange: this.phaseChanged, own: () => Math.abs(node.scrollTop - this.top) < 1 || this.displaced() })
    const controller = new AbortController()
    const { signal } = controller
    node.addEventListener('scroll', this.scrolled, { passive: true, signal })
    // `click` rather than a pointer event: VoiceOver and the keyboard raise it too.
    node.addEventListener('click', this.clicked, { capture: true, signal })
    const input = () => { this.inputAt = performance.now() }
    for (const type of ['wheel', 'touchstart', 'touchmove', 'pointerdown']) node.addEventListener(type, input, { passive: true, signal })
    document.addEventListener('keydown', ({ key, target }) => {
      if (SCROLL_KEYS.test(key) && !(target instanceof Element && target.closest('input, textarea, [contenteditable]'))) input()
    }, { capture: true, signal })
    // A tap on the bar above (lib/scroll-to-top.ts), which would otherwise scroll by itself.
    node.addEventListener('scrolltotop', (event) => { event.preventDefault(); this.toTop() }, { signal })
    document.addEventListener('selectionchange', this.selected, { signal })
    // A field takes the focus from a tap, which then has nothing left to wait for: the keyboard comes
    // up at once, and what it pushes during a gesture would stay behind it.
    node.addEventListener('focusin', ({ target }) => {
      if (!takesText(target) || this.phase.current !== 'momentum' || this.gesture !== 0) return
      this.phase.settle()
      this.phaseChanged('rest')
    }, { signal })
    // Once the focus has moved on: during the event, it is not yet known where to.
    node.addEventListener('focusout', () => queueMicrotask(() => { if (this.node === node) this.resume() }), { signal })
    document.addEventListener('visibilitychange', () => { if (!document.hidden) this.settledAt = performance.now() + OPENING_MS }, { signal })
    const observer = new ResizeObserver(this.resized)
    observer.observe(content)
    observer.observe(node)
    this.detach = () => { observer.disconnect(); controller.abort(); this.phase.stop() }
    this.measure()
    this.capture()
    this.publish({ following: this.distance() < this.zone, descending: false })
    this.askAhead()
  }

  /** Lets go of the scroller, whose content is about to be another thread's or nothing. */
  close(): void {
    if (!this.node) return
    this.halt()
    this.detach()
    this.shift = 0
    this.content.style.marginTop = ''
    this.node = null
    this.anchors = []
    this.pressed = null
    this.publish(AT_END)
  }

  /** The row on the top edge and how far from it, to come back to it later. */
  rowInView(): Readonly<Anchor> | null {
    return this.anchors.at(-1) ?? null
  }

  /** Where the reader is, whatever was added above: tells later whether they stayed there. */
  get position(): number {
    return this.node ? this.node.scrollTop - this.carried : 0
  }

  /** A finger moves the thread, or what it threw. */
  get swiped(): boolean {
    return this.touched
  }

  get boxHeight(): number {
    return this.box
  }

  /** Where the box starts on the screen. */
  private get edgeTop(): number {
    return this.node!.getBoundingClientRect().top + this.above
  }

  /** How far below the top of the box an element is. */
  offsetOf(element: Element | Range): number {
    return this.node ? element.getBoundingClientRect().top - this.edgeTop : 0
  }

  /** Puts a row back at a height of the screen it was seen at, whatever the bars did meanwhile. */
  toScreen(element: Element, top: number): void {
    if (!this.node) return
    this.sync()
    this.toElement(element, { smooth: false, offset: top - this.edgeTop })
  }

  /** Back to the end, and along with it from there. */
  toEnd({ smooth = true } = {}): void {
    if (!this.take()) return
    this.publish({ following: true })
    this.travel(() => this.end(), smooth)
  }

  /** To the first row loaded, and no further when more arrives above it on the way. */
  toTop(): void {
    if (!this.take()) return
    this.climbed = true
    this.publish({ following: false, descending: false })
    const { carried } = this
    this.travel(() => this.carried - carried, true)
  }

  /** Brings a row `offset` under the top, wherever it moves meanwhile. Only a later gesture follows the end again. */
  toElement(element: Element, { smooth = true, offset = LANDING_PX } = {}): void {
    const node = this.take()
    if (!node) return
    this.publish({ following: false, descending: false })
    let goal = node.scrollTop
    this.travel(() => {
      if (element.isConnected) goal = Math.max(0, Math.min(this.end(), node.scrollTop + this.offsetOf(element) - offset))
      return goal
    }, smooth)
    if (this.motion) this.heading = element
  }

  /**
   * Brings a match of the search `margin` under the top, unless it is in view. Measured here: rows
   * may have come just now, and a distance taken before the reader's line is back counts them twice.
   */
  toMatch(match: Range, margin: number): void {
    if (!this.node) return
    this.sync()
    const { height } = match.getBoundingClientRect()
    const below = this.offsetOf(match)
    if (below >= margin && below + height <= this.box) return
    const node = this.take()!
    this.publish({ following: false, descending: false })
    this.write(node.scrollTop + this.offsetOf(match) - margin)
    this.landed()
  }

  /** A command wins over whatever gesture or glide is under way. */
  private take(): HTMLElement | null {
    const { node } = this
    if (!node) return null
    this.halt()
    this.pressed = null
    if (this.touched && this.phase.current === 'momentum') {
      // A fling outlives a write where the engine lets it, and would pull away from where the
      // command goes. A box that cannot be scrolled by hand drops it.
      node.style.overflowY = 'hidden'
      requestAnimationFrame(() => requestAnimationFrame(() => { node.style.overflowY = '' }))
    }
    this.phase.settle()
    this.touched = this.owed = false
    this.gesture = 0
    this.reconcile()
    // Rows may have been mounted just now: the trip starts from the line the reader was on.
    this.sync()
    return node
  }

  private end(): number {
    return this.node!.scrollHeight - this.node!.clientHeight
  }

  private distance(): number {
    return this.end() - this.node!.scrollTop
  }

  private measure(): void {
    const node = this.node!
    ;[this.above, this.below] = insetsOf(node)
    this.height = this.content.offsetHeight
    this.box = node.clientHeight - this.above - this.below
    this.width = node.clientWidth
    this.edge = edgeOf(node) + this.above
  }

  /** The content or the box changed, and the observer has yet to tell. */
  private stale(): boolean {
    const [above, below] = insetsOf(this.node!)
    return this.content.offsetHeight !== this.height || above !== this.above || below !== this.below || this.node!.clientHeight - above - below !== this.box
  }

  /**
   * The browser moved the position itself, as content that shrinks takes it back. WebKit does so
   * even when the same update makes the content grow again: read as a gesture, that let go of the end.
   */
  private displaced(): boolean {
    return this.stale() && this.untouched()
  }

  private untouched(): boolean {
    return performance.now() - this.inputAt > INPUT_MS
  }

  /**
   * Remembers what is on the top edge, after answering a change the observer has yet to tell:
   * remembered as it now is, the line it pushed would stay pushed.
   */
  private sync(): void {
    if (this.stale()) this.resized()
    else this.capture()
  }

  /** The only write to `scrollTop`. What it reaches is remembered, so its scroll event is no gesture. */
  private write(top: number): void {
    const node = this.node!
    node.scrollTop = top
    const reached = node.scrollTop
    for (const anchor of this.anchors) anchor.offset -= reached - this.top
    this.top = this.mark = reached
  }

  /** Remembers what is on the top edge. */
  private capture(): void {
    const top = this.edgeTop
    this.anchors = []
    let parent: Element = this.content
    for (let depth = 0; depth < 6; depth++) {
      let child = childAt(parent, top + 1)
      // What stays first however many rows come in under it says nothing of where the reader is.
      if (child?.hasAttribute('data-thread-head')) child = child.nextElementSibling
      if (!child) return
      const offset = child.getBoundingClientRect().top - top
      this.anchors.unshift({ element: child, offset })
      // One that starts in view says it all, and inside a box that scrolls by itself a position
      // says nothing of the thread's.
      if (offset >= 0 || scrolls(child)) return
      parent = child
    }
  }

  /** Moves the content by what pushed the reader's line, without that line moving on screen. */
  private hold(delta: number): void {
    if (Math.abs(delta) < 0.5) return
    const node = this.node!
    if (this.phase.current === 'rest') {
      const before = node.scrollTop
      this.write(before + delta)
      this.carried += node.scrollTop - before
      return
    }
    // Never more than the scroll it will be turned into, or the end would lift off the bottom edge.
    this.shift += Math.max(-Math.max(0, node.scrollTop), Math.min(Math.max(0, this.distance()), delta))
    this.content.style.marginTop = `${-this.shift}px`
  }

  /** Turns the held margin into scroll, both in one frame. */
  private reconcile(): void {
    if (this.shift === 0) return
    const { shift } = this
    this.shift = 0
    this.carried += shift
    this.content.style.marginTop = ''
    for (const anchor of this.anchors) anchor.offset += shift
    this.write(this.node!.scrollTop + shift)
  }

  private resized = () => {
    const node = this.node!
    const grown = this.content.offsetHeight - this.height
    const boxBefore = this.box
    const reflowed = node.clientWidth !== this.width
    const resting = this.phase.current === 'rest'
    // Taken back for a moment only (see `displaced`): there is room for it again.
    if (resting && this.untouched() && node.scrollTop < this.top - 1 && this.end() >= this.top) this.write(this.top)
    // Content that shrinks under the last lines takes the position back with it.
    const clamped = resting && node.scrollTop < this.top - 1
    const { atEnd, edge } = this
    this.measure()
    const boxGrown = this.box - boxBefore
    const dropped = this.edge - edge

    const pressed = this.pressed && performance.now() - this.pressed.at < PRESS_MS && drawn(this.pressed.element) ? this.pressed : null
    const anchor = pressed ?? this.anchors.find(({ element }) => drawn(element))
    const { following } = this.view
    if (reflowed && following) this.write(this.end())
    else if (anchor) {
      // The composer and the keyboard push the lines above them up; bars that come and go over the
      // thread, as concentration mode does, leave the first line under them. Whichever edge moved
      // most says which it is. Not under a finger, whose line stays put.
      const pushed = pressed || reflowed || !resting || Math.abs(dropped) > Math.abs(dropped + boxGrown) ? 0 : boxGrown
      const moved = this.offsetOf(anchor.element) - anchor.offset
      this.hold(moved - this.shareWithField(pushed, moved))
    }

    const nowAtEnd = this.distance() < AT_END_PX
    // In the moment after a tap too, as when the composer folds under it: its scroll event, told
    // once more has been written below, would pass for someone going up.
    if (nowAtEnd && node.scrollTop < this.top - 1) this.top = this.mark = node.scrollTop
    // What a control opened unfolds below it; the end can wait until the reader goes back there.
    if (pressed) this.publish({ following: following ? nowAtEnd : nowAtEnd && clamped })
    else if (following && (grown !== 0 || (atEnd && this.spared === 0))) this.pursue()
    else if (clamped && nowAtEnd) this.publish({ following: true })
    this.capture()
    this.publish()
    this.askAhead()
    this.emit('move')
  }

  /**
   * How far the lines really go when the keyboard pushes them. Someone answering a question in the
   * thread keeps the field in view: it stops under the top edge, and the way back down starts from
   * there. `moved` is what the content did by itself, about to be made up for.
   */
  private shareWithField(pushed: number, moved: number): number {
    if (pushed >= 0) {
      const kept = Math.min(this.spared, pushed)
      this.spared -= kept
      return pushed - kept
    }
    const field = this.fieldInHand()
    if (!field) {
      this.spared = 0
      return pushed
    }
    const top = this.offsetOf(field) - moved
    const low = top + field.offsetHeight + FIELD_MARGIN_PX - this.box
    const wanted = Math.min(0, Math.max(Math.min(pushed, -low), FIELD_MARGIN_PX - top))
    this.spared += Math.max(0, wanted - pushed)
    return wanted
  }

  private scrolled = () => {
    const node = this.node!
    const top = node.scrollTop
    // Nobody's gesture, or it would no longer be at rest: `resized` answers it within the frame.
    if (this.phase.current === 'rest' && this.stale()) return
    // What was measured before a change is kept until `resized` answers it, moved by what the
    // reader scrolled, or the correction would cancel their gesture.
    if (this.stale()) for (const anchor of this.anchors) anchor.offset -= top - this.top
    else this.capture()
    this.top = top

    const move = top - this.mark
    const distance = this.distance()
    if (Math.abs(move) > 1 || distance < AT_END_PX) this.mark = top
    if (move !== 0) {
      // The very end comes first: shrinking content moves the position up without any gesture.
      if (distance < AT_END_PX) this.publish({ following: true, descending: true })
      else if (move < -1) {
        this.gesture = -1
        this.climbed = true
        this.owed = false
        this.halt()
        this.publish({ following: false, descending: false })
      } else if (move > 1) {
        this.gesture = 1
        this.publish({ descending: true })
      }
    }
    // The first rows are close and more were added above them, out of reach: give them over now
    // where the glide survives it, or as it dies against the top.
    if (this.shift > 0 && top < this.box && (glideSurvivesWrites() || top <= 0)) this.reconcile()
    this.publish()
    this.askAhead()
    this.emit('move')
  }

  private phaseChanged = (phase: ScrollPhase) => {
    if (phase !== 'rest') {
      if (phase === 'touch') {
        this.touched = true
        this.gesture = 0
      }
      if (this.motion && this.view.following) {
        // Someone who stops the trip back to the end far from it wants to be there.
        if (this.motion.trip && this.distance() > this.zone) this.publish({ following: false })
        else this.owed = true
      }
      this.halt()
      return
    }
    this.reconcile()
    const { gesture } = this
    this.gesture = 0
    this.touched = false
    // Close to the end is close enough, once the movement is over: pulling the thread there under
    // the finger, or mid-glide, was a jump. It stays where it is until something new arrives.
    if (gesture > 0 && this.distance() < this.zone) this.publish({ following: true })
    this.sync()
    this.resume()
    this.publish()
    this.askAhead()
    this.emit('rest')
  }

  private clicked = (event: MouseEvent) => {
    const control = event.target instanceof Element ? event.target.closest(DISCLOSURES) : null
    // « Show all » goes down as the text above it unfolds: the start of the text is what stays.
    const element = control?.getAttribute('aria-expanded') === 'false' ? control.closest('[data-clamped]') ?? control : control
    this.pressed = element && this.content.contains(element) ? { element, offset: this.offsetOf(element), at: performance.now() } : null
  }

  /** The field of the thread's own being filled in, as in a question's card. */
  private fieldInHand(): HTMLElement | null {
    const field = document.activeElement
    return takesText(field) && this.content.contains(field) ? field : null
  }

  /** Text being chosen or copied in the thread, or typed into it, must not slide away. */
  private inHand(): boolean {
    const selection = document.getSelection()
    return this.fieldInHand() !== null || (!!selection && !selection.isCollapsed && this.content.contains(selection.anchorNode))
  }

  private selected = () => {
    if (!this.motion || this.motion.trip || !this.inHand()) this.resume()
    else {
      this.owed = true
      this.halt()
    }
  }

  /** Catches up with the end, if something kept the thread from it. */
  private resume(): void {
    if (!this.owed || !this.view.following || this.phase.current !== 'rest' || this.inHand()) return
    this.owed = false
    this.pursue()
  }

  /** Goes along with the end as it moves on. */
  private pursue(): void {
    if (this.phase.current !== 'rest' || this.inHand()) {
      this.owed = true
      // It can stay for long: past this, coming back is for the reader to decide.
      if (this.phase.current === 'rest' && this.distance() > this.zone) this.publish({ following: false })
      return
    }
    // The movement under way sees where the end is at each frame.
    if (this.motion && !still()) return
    if (performance.now() < this.settledAt || still() || this.distance() < 1) this.write(this.end())
    else this.glide(() => this.end(), { behind: this.distance() })
  }

  /** Goes somewhere in one visible movement: the last screen of it when the place is far. */
  private travel(goal: () => number, smooth: boolean): void {
    const node = this.node!
    let left = goal() - node.scrollTop
    if (!smooth || still() || Math.abs(left) < 1) {
      this.write(goal())
      this.landed()
      return
    }
    if (Math.abs(left) > 2 * this.box) {
      left = Math.sign(left) * this.box
      this.write(goal() - left)
    }
    this.glide(goal, { left })
    this.publish()
  }

  /**
   * Moves frame by frame to a goal that may itself move. `left` is a trip, eased over its own time;
   * `behind` is what the goal gained meanwhile, made up for quickly but never at once.
   */
  private glide(goal: () => number, { left = 0, behind = 0 }: { left?: number; behind?: number }): void {
    this.halt()
    const node = this.node!
    const duration = Math.min(420, 240 + Math.abs(left) / 5)
    const started = performance.now()
    let before = started
    let aim = goal()
    let written = node.scrollTop
    const motion = { frame: 0, trip: left !== 0 }
    const frame = (now: number) => {
      if (this.motion !== motion) return
      // The box or the content changed, as when the keyboard leaves on the way: what the browser
      // did about it is no gesture, and landing before the reader's line is moved would miss the end.
      if (this.phase.current === 'rest' && this.stale()) this.resized()
      // The reader moved since the last frame: their gesture wins, and its scroll event is coming.
      if (Math.abs(node.scrollTop - this.top) > 1) { this.halt(); return }
      const next = goal()
      // What pushed both the goal and the reader's line was made up for already, by `hold`.
      behind += next - aim - (node.scrollTop - written)
      aim = next
      behind = Math.max(-this.box, Math.min(this.box, behind)) * Math.exp(-Math.min(100, Math.max(0, now - before)) / PURSUIT_MS)
      before = now
      const time = left === 0 ? 1 : Math.min(1, Math.max(0, now - started) / duration)
      const over = time === 1 && Math.abs(behind) < 0.5
      this.write(over ? aim : aim - left * (1 - time) ** 3 - behind)
      written = node.scrollTop
      if (over) this.landed()
      else motion.frame = requestAnimationFrame(frame)
    }
    this.motion = motion
    motion.frame = requestAnimationFrame(frame)
  }

  private landed(): void {
    const trip = !this.motion || this.motion.trip
    this.halt()
    this.sync()
    this.publish()
    this.askAhead()
    this.emit('move')
    if (trip) this.emit('rest')
  }

  private halt(): void {
    if (this.motion) cancelAnimationFrame(this.motion.frame)
    this.motion = this.heading = null
  }

  private askAhead(): void {
    // What is held in the margin is there already, only out of reach.
    const above = this.node!.scrollTop + this.shift
    // A thread shorter than its box cannot be scrolled up to ask for more.
    if ((this.climbed && !this.view.following && above < AHEAD_SCREENS * this.box) || this.height < 1.5 * this.box) this.emit('nearTop')
  }

  private publish(change: Partial<ThreadView> = {}): void {
    const { view: before, node } = this
    const view = { ...before, ...change }
    if (node) {
      const distance = this.distance()
      this.atEnd = distance < AT_END_PX
      view.away = !view.following && distance >= this.zone
      view.atTop = node.scrollTop + this.shift < LANDING_PX
    }
    if (view.following === before.following && view.away === before.away && view.descending === before.descending && view.atTop === before.atTop) return
    this.view = view
    for (const watcher of this.watchers) watcher()
  }
}

/** One thread's scroll, for as long as its view lives. `zone`: see ThreadScroll. */
export function useThreadScroll(zone: number): ThreadScroll {
  const [thread] = useState(() => new ThreadScroll(zone))
  useLayoutEffect(() => () => thread.close(), [thread])
  return thread
}

export function useThreadEvent(thread: ThreadScroll, name: keyof ThreadEvents, handler: () => void): void {
  const latest = useRef(handler)
  useLayoutEffect(() => { latest.current = handler })
  useLayoutEffect(() => thread.on(name, () => latest.current()), [thread, name])
}

/** One thing the thread's view says, read by the few components that show it. */
export function useThreadView<T>(thread: ThreadScroll, read: (view: ThreadView) => T): T {
  return useSyncExternalStore(thread.subscribe, () => read(thread.view))
}

/** The thread the rows are in, for those that behave otherwise while its end is followed. */
export const ThreadScrollContext = createContext<ThreadScroll | null>(null)

/** Whether the thread goes along with its end; true, without subscribing, where nothing depends on it. */
export function useFollowing(thread: ThreadScroll | null, needed = true): boolean {
  const watched = needed ? thread : null
  return useSyncExternalStore(
    useCallback((watcher: () => void) => watched?.subscribe(watcher) ?? (() => {}), [watched]),
    () => watched?.view.following ?? true,
  )
}
