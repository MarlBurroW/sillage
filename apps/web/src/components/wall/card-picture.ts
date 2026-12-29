import { THREAD_COLUMN } from '../../routes/conversation/ConversationThreadContent'
import { aim, allAround, boxIn, element, exact, HOME, moving, onGrid, prune, Sheet, type Box, type Corners, type End, type Fade, type Layer, type Place } from './layers'
import { APPEARING, trace, type Tracing } from './tracing'

/**
 * A card on its way to the conversation it stands for, or back. Both draw the same rows with the
 * same components, so nothing is ever swapped: each word, icon and frame of them goes straight from
 * its place in the one to its place in the other. It is drawn as the end it is bound for has it, for
 * nothing to settle once there: what is off by a part of a pixel is so as it leaves, when it is not seen.
 */

/** Where a conversation has what its card also has, from its window's top left corner. */
export interface Places {
  /** Header: its height, where the logo starts, the room between logo and title, then right of the title. */
  head: { height: number; start: number; gap: number; end: number }
  /** Edges of what is seen of the thread, and whether a scrollbar takes some of its width, unless it is not drawn yet. */
  thread: { top: number; bottom: number; scrollbar?: boolean }
  composer: Box
  /** Rows of the thread by key, with their element, once they are drawn. */
  drawn: Map<string, Box & { row?: HTMLElement }>
}

/** A row that the picture shares with the conversation: its own element in the card, what the picture has of it, and both ends of its way. */
export interface Shared {
  source: HTMLElement
  whole: Layer
  from: Box
  at: Box
  /** It comes in with the end of the thread, wherever the conversation has it. */
  coming?: boolean
  /** How tall the pages of its mockups are drawn. */
  pages: number[]
}

/** The page of a mockup, in its frame. */
export const PAGE = '[data-mockup-stage]'

export interface Picture {
  node: HTMLElement
  layers: Layer[]
  /** Cast by the window, which casts its own once in place. */
  shadow: Layer
  rows: Map<string, Shared>
  /** Whether the conversation shows nothing of the answer that the card has: it comes in as the thread runs on to its end. */
  running: boolean
  /** Gives its parts the places of this conversation. Returns the layers that were bound for others. */
  aim: (places: Places) => Layer[]
  /** Draws what only this conversation has around its thread, once. Returns its layers. */
  complete: (content: HTMLElement, places: Places) => Layer[]
  /** Finds where its words pass on their way to this end. */
  bend: (to: End) => void
}

/** How much further a thread read far from its end still has to go when its window leaves. */
export const RUN_ON = 140

/** Rows of a card, in the order of its thread. */
const ROWS = '.wall-tile-earlier > *, .wall-tile-ask > *, .wall-tile-thread-body > *, .wall-tile-request > *'
/** Between a row the card hides and the one it follows. */
const ROW_GAP = 8
/** Where a thread seen by its end starts to show, and how it fades out above the composer. */
const fadeAbove = () => phone() ? 34 : 26
const FADE_BELOW = 24
/** The request's own, as tall as its lower padding. */
const REQUEST_FADE = 22

/** Corners of the window, the card and the composer at either end, in pixels. */
const WINDOW_CORNER = 12
const FOOT_CORNER = 10
const COMPOSER_CORNER = 16

/** Further around the window than anything of it shows. */
const AROUND = 400

/** What only a card has goes at once, and leaves its room to the title. */
const LEAVING: Fade = { full: 0, gone: 1 / 3 }
const COMING: Fade = { full: 1 / 3, gone: 0 }
/** The window's own depth comes with its size. */
const RISING: Fade = { full: 1, gone: 0 }
const SINKING: Fade = { full: 0, gone: 1 }
/** What the conversation did not show comes in once its own thread has gone. */
const RUNNING_ON: Fade = { full: 0.62, gone: 0.95 }

/** Draws `card` for `host`, between its own place and `places` in a window of this size, as the end it is `bound` for has it. */
export function drawPicture(host: HTMLElement, card: HTMLElement, { width, height }: { width: number; height: number }, places: Places, bound: End): Picture {
  const origin = host.getBoundingClientRect()
  const inHost = (node: Element, shift?: { x: number; y: number }) => boxIn(node, origin, shift)
  const live = (selector: string) => card.querySelector<HTMLElement>(selector)!
  const copy = card.cloneNode(true) as HTMLElement
  const part = (selector: string) => copy.querySelector<HTMLElement>(selector)
  const frame = inHost(card)

  const head = part('.wall-tile-head')!
  const foot = part('.wall-tile-foot')!
  const rows = [...copy.querySelectorAll<HTMLElement>(ROWS)]
  const originals = [...card.querySelectorAll<HTMLElement>(ROWS)]
  const keys = keysOf(originals)
  const ask = rows.indexOf(part('.wall-tile-ask > *')!)
  const request = rows.indexOf(part('.wall-tile-request > *')!)
  // What the session is doing: at the end of its thread while it works, above its composer otherwise,
  // or said by the card alone.
  const doing = foot.firstElementChild as HTMLElement
  const doingInCard = live('.wall-tile-foot').firstElementChild as HTMLElement
  const alone = foot.dataset.own !== undefined
  const working = !alone && isActivity(doing)

  // Laid out as the conversation will, to know where each piece is going. Its box scrolls as there: on
  // a system whose scrollbars take room, they move the whole thread over.
  const bed = element('wall-bed @container/thread')
  bed.style.width = `${width}px`
  const whole = card.querySelector('.wall-tile-body[data-whole]') !== null
  const scroller = element('')
  const room = places.thread.bottom - places.thread.top
  const { scrollbar = whole ? undefined : true } = places.thread
  Object.assign(scroller.style, { height: `${room}px`, overflowY: scrollbar === undefined ? 'auto' : scrollbar ? 'scroll' : 'hidden' })
  const column = element(THREAD_COLUMN)
  column.toggleAttribute('data-on-hold', live('.wall-tile-body').hasAttribute('data-on-hold'))
  scroller.append(column)
  const signal = element('flex')
  foot.prepend(document.createElement('span'))
  column.append(...rows, ...(working ? [doing] : []))
  if (!working) {
    // Keep the last answer's timestamp in the same space it occupies in the thread.
    const slot = places.drawn.get(ACTIVITY)?.row
    if (slot) column.append(slot.cloneNode(false))
    signal.append(doing)
  }
  const { head: inHead, composer } = places
  Object.assign(head.style, {
    height: `${inHead.height}px`, gap: `${inHead.gap}px`,
    // Where its buttons take a line of their own, the title keeps to the first one.
    padding: `0 ${inHead.end}px ${Math.max(0, inHead.height - live('.wall-tile-head').offsetHeight)}px ${inHead.start}px`,
  })
  Object.assign(foot.style, { left: `${composer.x}px`, top: `${composer.y}px`, width: `${composer.width}px`, height: `${composer.height}px` })
  // Shown under the pointer only: they go with the card, but never come back with it.
  part('.wall-tile-actions')!.style.opacity = getComputedStyle(live('.wall-tile-actions')).opacity
  bed.append(scroller, signal, head, foot)
  host.replaceChildren(bed)
  // A page says how tall it is in the conversation alone: on the way back, what is under it stands by that.
  rows.forEach((row, index) => {
    const real = places.drawn.get(keys[index]!)?.row?.querySelectorAll<HTMLElement>(PAGE)
    row.querySelectorAll<HTMLElement>(PAGE).forEach((page, at) => { if (real?.[at]) page.style.height = `${real[at].offsetHeight}px` })
  })

  // A whole thread that fits starts at the top. Any other is seen by its end, which is scrolled to by whole pixels.
  const beyond = onGrid(inHost(column).height) - onGrid(room)
  const reals = keys.map((key) => places.drawn.get(key))
  const inWindow = (box: Box) => sideOf(box, places.thread.top, places.thread.bottom)
  const inSight = (real: Box | undefined): boolean => real !== undefined && inWindow(real) === 0
  const answers = reals.filter((real, index) => real && index > ask)
  const running = answers.length > 0 && !answers.some(inSight)
  const drop = places.thread.top - (whole ? Math.max(0, beyond) : beyond) + (running ? RUN_ON : 0)
  const laid = rows.map((row) => inHost(row))
  const to = laid.map((row) => ({ ...row, y: row.y + drop }))
  const doingLaid = inHost(doing)
  const doingAt = { ...doingLaid, y: doingLaid.y + drop }
  // Already on screen, a row leaves from where it is, and takes along those the window does not have.
  const coming = (index: number) => running && !(index === ask && inSight(reals[ask]))
  if (running && !coming(ask)) to[ask]!.y = reals[ask]!.y
  if (!running) {
    let shift = 0
    for (let index = rows.length - 1; index >= 0; index -= 1) {
      if (reals[index]) shift = reals[index]!.y - to[index]!.y
      to[index]!.y += shift
    }
    doingAt.y = places.drawn.get(ACTIVITY)?.y ?? doingAt.y
  }
  // Further down than the window shows, it is something that only the card has.
  const doingBelow = working && doingAt.y > places.thread.bottom
  if (doingBelow) doingAt.y = places.thread.bottom
  // What opened a long turn is far above: it leaves by the edge instead of crossing the distance.
  const inReach = (row: Box, { thread }: Places) => Math.max(row.y, thread.top - row.height - 2 * ROW_GAP)
  const askAt = to[ask]
  if (askAt) askAt.y = inReach(askAt, places)

  const thread = live('.wall-tile-thread')
  const threadInCard = inHost(thread)
  const headInCard = inHost(live('.wall-tile-head'))
  // Edges between two pixels are rounded out to whole ones. From behind the header and a pixel in
  // from the sides, no letter shows out of the window.
  const within = ({ x, y, width, height }: Box, header: number): Box => ({ x: x + 1, y: y + header / 2, width: width - 2, height: height - header / 2 })
  const threadInWindow = ({ head, thread }: Places): Box => within({ x: 0, y: 0, width, height: thread.bottom }, head.height)
  // The answer is only seen under what was asked.
  const answerInWindow = (places: Places, asked?: Box): Box => {
    const top = asked ? inReach(asked, places) + asked.height : 0
    return { x: 0, y: top, width, height: places.thread.bottom - top }
  }
  const answerInCard = { ...frame, y: thread.dataset.fit === 'none' ? threadInCard.y + threadInCard.height : threadInCard.y }
  answerInCard.height = frame.y + frame.height - answerInCard.y

  const layers: Layer[] = []
  const root = new Sheet(element('wall-sheet'), layers)
  const window = { x: 0, y: 0, width, height }
  // Scrolled under what the wall has above its cards, it comes out from there.
  const wall = inHost(card.closest('.wall-grid-area')!)
  const clear = { x: -AROUND, y: -AROUND, width: width + 2 * AROUND, height: height + 2 * AROUND }
  const sheet = frame.y < wall.y ? root.cut({ ...clear, y: wall.y, height: clear.y + clear.height - wall.y }, clear).sheet : root
  const edge = { card: frame.x + frame.width, window: width }
  const tracing = (shift: Tracing['shift'], around: Place, fade?: Fade, seen: Tracing['seen'] = () => true): Tracing => ({ bound, origin, shift, edge, around, fade, seen, copied, bending })
  const copies: [Element, Element][] = []
  const copied: Tracing['copied'] = (from, copy) => { copies.push([from, copy]) }
  const blocks: ((to: End) => void)[] = []
  const bending: Tracing['bending'] = (bend) => { blocks.push(bend) }
  const still = { x: 0, y: 0 }

  const shadow = sheet.under(element('wall-ink wall-face-shadow'), { at: window, card: moving(frame, window) }, RISING)
  const corner = { card: allAround(WINDOW_CORNER + 1), window: allAround(phone() ? 0 : WINDOW_CORNER + 1) }
  const panel = sheet.stretch(element('wall-ink wall-face-window'), window, frame, window, { face: corner.card, ...corner }, undefined, 1)

  const cut = sheet.cut(within({ ...frame, height: frame.height - 1 }, headInCard.height), threadInWindow(places))
  const earlier = cut.sheet.part()
  const answer = cut.sheet.cut(answerInCard, answerInWindow(places, askAt))
  const front = cut.sheet.part()
  const shared = new Map<string, Shared>()
  // Earlier turns come down from under the header, ahead of the request.
  const askInCard = ask < 0 ? null : originals[ask]!.getClientRects().length ? inHost(originals[ask]!) : threadInCard
  const earlierMove: Place = { ...HOME, x: onGrid(threadInCard.x - inHost(column).x - parseFloat(getComputedStyle(column).paddingLeft)), y: askInCard ? onGrid(askInCard.y - askAt!.y) : 0 }
  let last: Box | null = null
  // Above one end and below the other, it passes by on the way.
  const seenFrom = (top: number): Tracing['seen'] => (here, there) =>
    inWindow(there) === 0 || (here !== null && sideOf(here, top, frame.y + frame.height) !== inWindow(there))
  rows.forEach((row, index) => {
    let there = to[index]!
    const before = index < ask
    const own = originals[index]!
    const hidden = !before && !own.getClientRects().length
    const here: Box = before ? { ...there, x: there.x + earlierMove.x, y: there.y + earlierMove.y }
      : hidden ? { ...there, x: threadInCard.x, y: last ? last.y + last.height + ROW_GAP : threadInCard.y } : inHost(own)
    if (!before) last = here
    // Out of the window's sight, what was asked only has to slide in. However long, it does as the card has it.
    const away = index === ask && there.y + there.height < places.thread.top - ROW_GAP
    if (away) there = { x: there.x + there.width - here.width, y: there.y + there.height - here.height, width: here.width, height: here.height }
    const aside = index === ask || index === request
    const seen = seenFrom(aside ? frame.y : threadInCard.y)
    if (!seen(before ? null : here, there)) return
    const { whole, sheet } = (before ? earlier : aside ? front : answer).sheet.part(coming(index) ? RUNNING_ON : undefined)
    const around = before ? earlierMove : { ...HOME, x: onGrid(here.x - there.x), y: onGrid(here.y - there.y) }
    const only = before || hidden
    const drawn = away ? here : laid[index]!
    trace(sheet, away ? own : row, only ? null : own, {
      ...tracing({ x: there.x - drawn.x, y: there.y - drawn.y }, around, hidden ? APPEARING : undefined, seen),
      ...(only ? { within: { here: { ...here, x: threadInCard.x, width: threadInCard.width }, there } } : {}),
    })
    shared.set(keys[index]!, { source: own, whole, from: here, at: there, coming: coming(index), pages: [...row.querySelectorAll<HTMLElement>(PAGE)].map((page) => page.offsetHeight) })
  })
  // The start of an answer cut in the card, the end of a request cut there, and what is still below the window.
  const veil = (sheet: Sheet, name: string, here: Box, there: Box, fade: Fade) => sheet.under(element(`wall-ink ${name}`), { at: there, card: moving(here, there) }, fade)
  if (thread.dataset.fit === 'end') {
    // The step that its top would cut is covered whole rather than faded (tile-fit.ts).
    const step = phone() ? 0 : parseFloat(thread.style.getPropertyValue('--wall-cut')) || 0
    const height = step || fadeAbove()
    veil(answer.sheet, step ? 'wall-veil-step' : 'wall-veil-above', { ...answerInCard, height }, { ...answerInWindow(places, askAt), height }, SINKING)
  }
  if (request >= 0) {
    const [here, there] = [inHost(originals[request]!), to[request]!]
    const { borderBottomWidth, borderBottomLeftRadius } = getComputedStyle(originals[request]!)
    // Within the frame, whose corners it must not be stretched over.
    const line = parseFloat(borderBottomWidth)
    const round = Math.max(0, parseFloat(borderBottomLeftRadius) - line)
    const foot = ({ x, y, width, height }: Box): Box => ({ x: x + line, y: y + height - REQUEST_FADE - line, width: width - 2 * line, height: REQUEST_FADE })
    const ends: Corners = { top: 0, right: round, bottom: 0, left: round }
    const fade = element('wall-ink wall-veil-request')
    fade.style.borderRadius = `0 0 ${exact(round)} ${exact(round)}`
    front.sheet.stretch(fade, foot(there), foot(here), foot(there), { face: ends, card: ends, window: ends }, LEAVING, 0, 0)
  }
  const below = veil(cut.sheet, 'wall-veil-below', { ...frame, y: frame.y + frame.height - FADE_BELOW, height: FADE_BELOW }, { x: 0, y: places.thread.bottom - FADE_BELOW, width, height: FADE_BELOW }, RISING)

  const footInCard = inHost(live('.wall-tile-foot'))
  const lift = sheet.under(element('wall-ink wall-face-lift'), { at: composer, card: moving(footInCard, composer) }, RISING)
  const round = allAround(COMPOSER_CORNER + 1)
  const small = allAround(FOOT_CORNER + 1)
  const field = [
    sheet.stretch(element('wall-ink wall-face-composer'), composer, footInCard, composer, { face: round, card: small, window: round }),
    // Scaled down to the corners a card has, its line would be thinner than the card's: that one's own goes over, and out.
    sheet.stretch(element('wall-ink wall-face-composer wall-face-foot'), footInCard, footInCard, composer, { face: small, card: small, window: small }, SINKING),
  ]
  const since = foot.lastElementChild!
  trace(sheet, since, live('.wall-tile-since'), tracing(still, HOME, LEAVING))

  for (const only of ['.wall-tile-decision', '.wall-tile-info']) {
    const copied = part(only)
    if (!copied) continue
    const own = live(only)
    const here = inHost(own)
    // At its own width, which the window has no place for.
    copied.style.width = `${here.width}px`
    bed.append(copied)
    const laid = inHost(copied)
    trace(sheet, copied, own, tracing({ x: here.x - frame.x - laid.x, y: here.y - frame.y - laid.y }, HOME, LEAVING))
  }

  const doingKey = working ? ACTIVITY : signalKey(doing)
  const label = sheet.part(doingBelow ? LEAVING : undefined)
  const doingTo = working ? doingAt : places.drawn.get(doingKey) ?? { ...doingLaid, x: columnStart(width) + 6, y: places.thread.bottom }
  trace(label.sheet, doing, doingInCard, tracing({ x: doingTo.x - doingLaid.x, y: doingTo.y - doingLaid.y }, HOME, alone ? LEAVING : undefined))
  if (!alone) shared.set(doingKey, { source: doingInCard, whole: label.whole, from: inHost(doingInCard), at: doingTo, coming: doingBelow, pages: [] })

  const headInWindow = ({ head }: Places): Box => ({ x: 0, y: 0, width, height: head.height })
  // What a conversation has under its header, such as its worktree bar, slides out from behind it.
  const barInWindow = ({ head, thread }: Places): Box => ({ x: 0, y: head.height, width, height: thread.top - head.height })
  const bar = barInWindow(places)
  const barLayer = bar.height < 1 ? null : sheet.under(element('wall-ink wall-face-bar'), { at: bar, card: moving({ ...headInCard, y: headInCard.y + headInCard.height - bar.height, height: bar.height }, bar) })
  const side: Corners = { ...corner.card, bottom: 2 }
  const top = sheet.stretch(element('wall-ink wall-face-head'), headInWindow(places), headInCard, headInWindow(places), { face: side, card: side, window: { ...corner.window, bottom: 2 } })
  const logo = sheet.part()
  const heading = sheet.part()
  const draw = (into: Sheet, selector: string, fade?: Fade) => {
    const node = head.querySelector(selector)
    if (node) trace(into, node, live(selector), tracing(still, HOME, fade))
  }
  // The card shows its project's mark where the conversation has its agent's logo: one gives way to
  // the other, which leaves from the card's box as the mark does.
  draw(logo.sheet, '.wall-tile-mark', LEAVING)
  const [logoHere, logoThere] = [inHost(live('.wall-tile-logo')), inHost(head.querySelector('.wall-tile-logo')!)]
  const logoAround = { ...HOME, x: onGrid(logoHere.x - logoThere.x), y: onGrid(logoHere.y - logoThere.y) }
  trace(logo.sheet, head.querySelector('.wall-tile-logo-window')!, null, tracing(still, logoAround, COMING))
  draw(heading.sheet, '.wall-tile-project')
  const title = head.querySelector<HTMLElement>('.wall-tile-title')!
  const weight = getComputedStyle(live('.wall-tile-title')).fontWeight
  const unread = weight !== getComputedStyle(title).fontWeight
  draw(heading.sheet, '.wall-tile-title', unread ? COMING : undefined)
  if (unread) {
    title.style.fontWeight = weight
    draw(heading.sheet, '.wall-tile-title', LEAVING)
  }
  for (const only of ['.wall-tile-cli', '.wall-tile-tree', '.wall-tile-away-tag', '.wall-tile-unread-dot', '.wall-tile-pinned', '.wall-tile-actions']) draw(heading.sheet, only, LEAVING)

  prune(layers)
  host.replaceChildren(root.node)
  for (const [from, copy] of copies) inStep(from, copy)
  const rests = new Map<Layer, string>()
  let complete = false
  /** Signals that only the conversation has, where they were as they joined: a notice that comes above its composer pushes them up. */
  const lent = new Map<string, { whole: Layer; at: Box }>()

  return {
    node: root.node,
    layers,
    shadow,
    rows: shared,
    running,
    bend: (to) => { for (const bend of blocks) bend(to) },
    aim: (real) => {
      const moved: Layer[] = []
      const shift = (layer: Layer, x: number, y: number) => {
        const [across, down] = [onGrid(x), onGrid(y)]
        if (aim(layer, 'window', { ...HOME, x: across, y: down })) moved.push(layer)
        // Its pieces take the rest of a pixel themselves, for the browser to draw them where it draws the conversation's.
        const rest = `${exact(y - down)} 0 0 ${exact(x - across)}`
        if (rest !== (rests.get(layer) ?? NO_REST)) layer.node.style.setProperty('--wall-rest', rest)
        rests.set(layer, rest)
      }
      for (const [key, { whole, at }] of shared) {
        const there = real.drawn.get(key)
        if (!there) continue
        // By its right and bottom edges: it may be drawn as the card has it.
        if (key === keys[ask]) shift(whole, there.x + there.width - at.x - at.width, inReach(there, real) + there.height - at.y - at.height)
        else shift(whole, there.x - at.x, there.y - at.y)
      }
      for (const [key, { whole, at }] of lent) {
        const there = real.drawn.get(key)
        if (there) shift(whole, there.x - at.x, there.y - at.y)
      }
      // Not in the thread on screen, what was asked is further up still.
      const asked = askAt && (real.drawn.get(keys[ask]!) ?? { ...askAt, y: -Infinity })
      moved.push(...cut.aim('window', threadInWindow(real)), ...answer.aim('window', answerInWindow(real, asked)))
      moved.push(...field.flatMap((ground) => ground.aim('window', real.composer)), ...top.aim('window', headInWindow(real)), ...panel.aim('window', window))
      if (aim(lift, 'window', moving(real.composer, composer))) moved.push(lift)
      shift(below, 0, real.thread.bottom - places.thread.bottom)
      const down = { x: real.head.start - inHead.start, y: (Math.min(real.head.height, headInCard.height) - Math.min(inHead.height, headInCard.height)) / 2 }
      shift(logo.whole, down.x, down.y)
      shift(heading.whole, down.x + real.head.gap - inHead.gap, down.y)
      if (barLayer) shift(barLayer, 0, barInWindow(real).y - bar.y)
      return moved
    },
    complete: (content, { composer, drawn }) => {
      if (complete) return []
      complete = true
      const known = layers.length
      copies.length = 0
      const own = (): Sheet => {
        const { whole, sheet: inside } = sheet.part()
        whole.node.classList.add('wall-own')
        return inside
      }
      const draw = (into: Sheet, nodes: Element[], around: Place, within?: Tracing['within']) => {
        for (const node of nodes) trace(into, node, null, { ...tracing(still, around), within })
      }
      // As far from the title as they will be, for the edge of the window to uncover: brought along with it, they would pass over the title.
      draw(own().cut(frame, window).sheet, aboveComposer(content), { ...HOME, x: onGrid(frame.x), y: onGrid(frame.y) })
      const signals = [...content.querySelectorAll('[data-signals] > *')].filter((chip) => !shared.has(signalKey(chip)))
      const { tools, around } = composerOf(content)
      const down = { ...HOME, y: onGrid(footInCard.y + footInCard.height - composer.y - composer.height) }
      const within = { here: footInCard, there: composer }
      const above = own()
      for (const chip of signals) {
        const { whole, sheet: alone } = above.part()
        draw(alone, [chip], down, within)
        lent.set(signalKey(chip), { whole, at: drawn.get(signalKey(chip))! })
      }
      draw(above, around, down, within)
      // Uncovered by the edges of the composer: it is not as tall yet as what is written in it.
      draw(own().cut(footInCard, composer).sheet, tools, down, within)
      prune(layers)
      for (const [from, copy] of copies) inStep(from, copy)
      return layers.slice(known)
    },
  }
}

const NO_REST = `${exact(0)} 0 0 ${exact(0)}`

/** Whether a box shows between two edges (0), is above them (-1) or below (1). */
const sideOf = ({ y, height }: Box, top: number, bottom: number): number => y + height <= top ? -1 : y >= bottom ? 1 : 0

const phone = () => window.matchMedia('(max-width: 767px)').matches

export const ACTIVITY = 'activity'

const signalKey = (chip: Element) => `signal:${chip.textContent}`

const isActivity = (row: Element) => row.hasAttribute('data-turn-activity')

/** What tells a row from the others: the journal entry or the call it comes from, or else what it says. */
const nameOf = (row: HTMLElement): string =>
  row.dataset.seq ?? row.dataset.threadAnchor ?? row.dataset.checkpoint
    ?? (row.dataset.awaiting !== undefined ? 'request' : isActivity(row) ? ACTIVITY : row.textContent!)

/**
 * Keys of a thread's rows, the same in a card and in its conversation. Those that say the same, such
 * as two notices, are counted from the end: a card only has the last ones.
 */
function keysOf(rows: HTMLElement[]): string[] {
  const after = new Map<string, number>()
  const keys = new Array<string>(rows.length)
  for (let index = rows.length - 1; index >= 0; index -= 1) {
    const name = nameOf(rows[index]!)
    const count = after.get(name) ?? 0
    after.set(name, count + 1)
    keys[index] = count ? `${name}#${count}` : name
  }
  return keys
}

/** Rows of a card, by key. */
export function rowsOf(card: HTMLElement): Map<string, HTMLElement> {
  const rows = [...card.querySelectorAll<HTMLElement>(ROWS)]
  return new Map(keysOf(rows).map((key, index) => [key, rows[index]!]))
}

/** The logo, the project and the title, which a card has too: in the bar of a page, then in that of a phone. */
export const HEADING = '.desk-bar-mark, .desk-bar-context > :first-child, .desk-bar-title > h2, [data-window-top] > [role="img"]'

/** What a conversation keeps above its thread: its header, then its bars. */
export function topOf(content: HTMLElement): HTMLElement[] {
  const parts: HTMLElement[] = []
  let part = content.querySelector<HTMLElement>('[data-window-top]')
  while (part && !part.querySelector('.sg-conversation-content')) {
    parts.push(part)
    part = part.nextElementSibling as HTMLElement | null
  }
  return parts
}

/** What is around its thread that a card has nothing of: buttons, bars, the ruler of its turns. */
function aboveComposer(content: HTMLElement): Element[] {
  const open = (node: Element): Element[] => node.matches(HEADING) ? [] : node.querySelector(HEADING) ? [...node.children].flatMap(open) : [node]
  const scroller = content.querySelector('.sg-conversation-content')!.parentElement!
  return [...topOf(content).flatMap((part) => [...part.children]).flatMap(open), ...[...scroller.parentElement!.children].filter((node) => node !== scroller)]
}

/** Then what the composer holds, and what it has around it: notices above, a line under it. */
function composerOf(content: HTMLElement): { tools: Element[]; around: Element[] } {
  const frame = content.querySelector('.sg-composer-frame')!
  const form = frame.parentElement!
  const under = form.nextElementSibling
  return { tools: [...frame.children], around: [...[...form.children].filter((node) => node !== frame), ...(under ? [under] : [])] }
}

/** Where a conversation on screen has what its card also has. */
export function placesIn(content: HTMLElement): Places | null {
  const head = content.querySelector<HTMLElement>('[data-window-top]')
  const logo = head?.querySelector('.desk-bar-mark') ?? head?.querySelector('[role="img"]')
  const composer = content.querySelector('.sg-composer-frame')
  const thread = content.querySelector('.sg-conversation-content')?.parentElement
  if (!head || !logo?.nextElementSibling || !composer || !thread) return null
  const origin = content.getBoundingClientRect()
  const inWindow = (node: Element) => boxIn(node, origin)
  const start = inWindow(logo)
  const heading = inWindow(logo.nextElementSibling)
  const seen = inWindow(thread)
  const drawn: Places['drawn'] = new Map()
  const rows = [...content.querySelectorAll<HTMLElement>('.sg-conversation-content > *')]
  keysOf(rows).forEach((key, index) => drawn.set(key, { ...inWindow(rows[index]!), row: rows[index]! }))
  // A card lists the last calls of a long sequence only: its own then starts from one of them.
  for (const row of rows.filter((one) => one.dataset.folded === 'false')) {
    const whole = inWindow(row)
    const calls = [...row.querySelectorAll<HTMLElement>('[data-tool-id]')]
    const first = calls[0] ? inWindow(calls[0]).y : 0
    for (const call of calls.slice(1)) {
      const skipped = inWindow(call).y - first
      drawn.set(`tools-${call.dataset.toolId}`, { ...whole, y: whole.y + skipped, height: whole.height - skipped, row })
    }
  }
  for (const chip of content.querySelectorAll<HTMLElement>('[data-signals] > *')) drawn.set(signalKey(chip), { ...inWindow(chip), row: chip })
  composerSeen = { scale: devicePixelRatio, height: inWindow(composer).height }
  // The bar of a window is as wide as its words there: a longer title would go up to its first key.
  const keys = head.querySelector('.desk-bar-keys')
  const end = origin.width - (keys ? inWindow(keys).x : heading.x + heading.width)
  if (!phone()) headEndSeen = end
  return {
    head: { height: inWindow(head).height, start: start.x, gap: heading.x - start.x - start.width, end },
    thread: { top: seen.y, bottom: seen.y + seen.height, scrollbar: thread.offsetWidth > thread.clientWidth },
    composer: inWindow(composer),
    drawn,
  }
}

/**
 * What a conversation keeps around its thread, as its bar, signals and composer draw it. Only a first
 * guess, for a conversation not drawn yet: a difference with the real one is made up for when that one
 * takes over.
 */
// `end` is the title's room given up to the default toolbar (toolbars.ts) and to the keys of the window.
const DESK = { head: 52, start: 16, gap: 12, end: 368, composer: 94, under: 40, above: 0, signals: 0 }
const PHONE = { head: 102, start: 58, gap: 6, end: 54, composer: 102, under: 72, above: 4, signals: 24.5 }
/** A line as thin as the screen can draw it at its scale: whole pixels, one at least. */
const hairline = () => Math.max(1, Math.floor(devicePixelRatio)) / devicePixelRatio

/** An empty composer, as the last window had it: the height of its lines of text depends on the screen's scale. */
let composerSeen: { scale: number; height: number } | null = null
/** Beside the title, the toolbar the account chose (toolbars.ts), as the last window had it. */
let headEndSeen: number | null = null

export function expectedPlaces(card: HTMLElement, { width, height }: { width: number; height: number }): Places {
  const onPhone = phone()
  const around = onPhone ? PHONE : DESK
  // Its frame goes past the words of the thread, by as much on each side.
  const side = onPhone ? Math.max(12, columnStart(width)) : Math.max(8, columnStart(width) + 32)
  const head = around.head + hairline()
  const tall = composerSeen?.scale === devicePixelRatio && Math.abs(composerSeen.height - around.composer) < 1 ? composerSeen.height : around.composer
  return {
    head: { height: head, start: around.start, gap: around.gap, end: onPhone ? around.end : headEndSeen ?? around.end },
    thread: {
      top: head,
      bottom: height - around.under - tall - around.above - (card.querySelector('.wall-tile-done') ? 0 : around.signals),
    },
    composer: { x: side, y: height - around.under - tall, width: width - 2 * side, height: tall },
    drawn: new Map(),
  }
}

/** Where something turns or glows in both, the second goes on from the first instead of starting over. */
export function inStep(lead: Element, follower: Element): void {
  const moving = (node: Element) => node.getAnimations({ subtree: true }).filter((animation) => animation instanceof CSSAnimation)
  const leads = moving(lead)
  for (const animation of leads.length ? moving(follower) : []) {
    const at = leads.findIndex((one) => one.animationName === animation.animationName)
    if (at === -1) continue
    const { startTime, currentTime } = leads.splice(at, 1)[0]!
    // Out of sight, either of them is at rest (quiet-animations.ts): given a start, it would run.
    if (startTime === null || animation.playState === 'paused') animation.currentTime = currentTime
    else animation.startTime = startTime
  }
}

/** Left edge of a conversation's column, as wide as Appearance lets it be. */
const columnStart = (width: number) =>
  Math.max(0, (width - Number(getComputedStyle(document.documentElement).getPropertyValue('--sg-conversation-width'))) / 2)
