/**
 * What the picture of a card is made of: layers drawn once, then moved by the graphics card alone.
 * Between the card and the window a layer is only ever moved, scaled and faded. Nothing is laid out or
 * painted on the way, so the motion keeps its pace whatever the page is busy with, such as drawing the
 * conversation itself.
 */

/** From the top left corner of the window. */
export interface Box { x: number; y: number; width: number; height: number }

/** How a layer is shown: moved, and scaled from its top left corner. */
export interface Place { x: number; y: number; across: number; down: number }

export type End = 'card' | 'window'

/** Where a piece is drawn, and the moves that show it at both ends: none at the one it is drawn for. */
export interface Way { at: Box; card: Place; window?: Place }

export interface Layer {
  node: HTMLElement
  card: Place
  window: Place
  fade?: Fade
  /** Where it passes on its way, when that is not straight ahead: it depends on which way it goes. */
  via?: Bend
  /** At which of the `SHARES` of its way it is out of sight, for it would be over something else. */
  hidden?: boolean[]
  /** What moves it and what fades it, once on its way. */
  sent?: { move?: Animation; fade?: Animation }
}

/** When a layer is seen whole and when not at all, as shares of the way from the card (0) to the window (1). */
export interface Fade { full: number; gone: number }

/** How far to each side a layer is of the straight line between its two ends, at each of the `SHARES` of its way. */
export type Bend = { x: number; y: number }[]
const STEPS = 20
/** Shares of the way, from the card to the window, where one that is not straight is worked out. */
export const SHARES = Array.from({ length: STEPS - 1 }, (_, index) => (index + 1) / STEPS)

export const HOME: Place = { x: 0, y: 0, across: 1, down: 1 }

/** The parts of a ground lap over each other: side by side, a thread of what is under would show between two. */
const LAP = 1
/** Browsers round the edges they cut at out to whole pixels: one a hair past a pixel would let the next one show. */
const WITHIN = 0.01
/** Room around a ground, should it turn out to be drawn one pixel away. */
const SPARE = 1
/** Closer than this, in pixels, two moves are the same. */
const TOGETHER = 0.35

export function boxIn(node: Element, origin: { left: number; top: number }, shift = { x: 0, y: 0 }): Box {
  return boxOf(node.getBoundingClientRect(), origin, shift)
}

export function boxOf({ left, top, width, height }: DOMRect, origin: { left: number; top: number }, shift = { x: 0, y: 0 }): Box {
  return { x: left - origin.left + shift.x, y: top - origin.top + shift.y, width, height }
}

/** Browsers count in parts of a pixel, and leave out the rest. */
export const PART = 64
/** Half of one: what a length read from the page may be short of, once multiplied and divided by the screen's scale. */
const HAIR = 1 / (2 * PART)

/** Rounds a length to whole pixels of the screen, which browsers draw boxes, icons and the feet of letters on. */
export const onGrid = (length: number): number => Math.round(length * devicePixelRatio + HAIR) / devicePixelRatio

/** A box as it shows on the screen, wherever it was laid out. */
export function shown({ x, y, width, height }: Box): Box {
  const [left, top] = [onGrid(x), onGrid(y)]
  return { x: left, y: top, width: onGrid(x + width) - left, height: onGrid(y + height) - top }
}

/** A length read from the page, written so that the page reads the same one back: short by a hair, a line could be drawn a whole pixel away. */
export const exact = (length: number): string => `${length + Math.sign(length) * HAIR / devicePixelRatio}px`

export function put<Node extends HTMLElement | SVGElement>(node: Node, { x, y, width, height }: Box): Node {
  Object.assign(node.style, { left: exact(x), top: exact(y), width: exact(width), height: exact(height) })
  return node
}

export function element(className: string): HTMLElement {
  const node = document.createElement('div')
  node.className = className
  return node
}

/** The move that shows at `here` what is drawn at `there`, for a layer that starts at the window's corner. */
export function moving(here: Box, there: Box, across?: number, down?: number): Place {
  const [from, to] = [shown(here), shown(there)]
  // Of the same size, they may take one pixel more or less of the screen: no reason to scale one.
  const ratio = (side: 'width' | 'height') => Math.abs(here[side] - there[side]) < 0.02 ? 1 : from[side] / (to[side] || 1)
  const [x, y] = [across ?? ratio('width'), down ?? ratio('height')]
  return { x: from.x - to.x * x, y: from.y - to.y * y, across: x, down: y }
}

/** The same the other way round, for what is drawn at `here`. */
export const back = ({ x, y, across, down }: Place): Place => ({ x: -x / across, y: -y / down, across: 1 / across, down: 1 / down })

/**
 * Takes in what a part of the window shows, piece by piece, each drawn over the ones before. Pieces
 * that make the same move share a layer: the fewer there are, the less the graphics card has to hold.
 */
export class Sheet {
  private readonly groups: Layer[] = []
  /** Layers before this one are under something drawn since: what comes next must not go there. */
  private floor = 0

  constructor(
    readonly node: HTMLElement,
    /** Of the whole picture, whichever sheet they are on. */
    private readonly layers: Layer[],
  ) {}

  /** Draws a piece in a layer that goes this way. Returns that layer. */
  add(piece: HTMLElement | SVGElement, { at, card, window = HOME }: Way, fade?: Fade, via?: Bend): Layer {
    let layer = this.groups.slice(this.floor).find((one) => sameFade(one.fade, fade) && !one.via === !via && together(one.card, card, at) && together(one.window, window, at))
    if (!layer) {
      layer = this.layer(element('wall-layer'), card, window, fade)
      if (via) layer.via = via
      this.groups.push(layer)
    }
    layer.node.append(put(piece, at))
    return layer
  }

  /** The same for a ground: what comes next is drawn over it. */
  under(piece: HTMLElement, way: Way, fade?: Fade): Layer {
    const layer = this.add(piece, way, fade)
    this.floor = Math.max(this.floor, this.groups.indexOf(layer))
    return layer
  }

  /** A ground whose corners and lines keep their size while it takes another one. Its face is drawn for the box of one end. */
  stretch(face: HTMLElement, drawn: Box, card: Box, window: Box, corners: GroundCorners, fade?: Fade, bleed = 0, lap = LAP): Ground {
    const ground = new Ground(face, drawn, card, window, corners, bleed, lap)
    for (const part of ground.parts) {
      if (fade) part.fade = fade
      this.node.append(part.node)
    }
    this.layers.push(...ground.parts)
    this.floor = this.groups.length
    return ground
  }

  /** A sheet within this one, seen through edges that go from one box to the other, with corners this round. */
  cut(card: Box, window: Box, round = 0): Cut {
    const cut = new Cut(card, window, round, this.layers)
    this.node.append(cut.parts[0]!.node)
    this.floor = this.groups.length
    return cut
  }

  /** A sheet within this one that can be moved and faded as a whole, besides what goes on in it. */
  part(fade?: Fade, via?: Bend): { whole: Layer; sheet: Sheet } {
    const whole = this.layer(element('wall-layer'), HOME, HOME, fade)
    if (via) whole.via = via
    this.floor = this.groups.length
    return { whole, sheet: new Sheet(whole.node, this.layers) }
  }

  private layer(node: HTMLElement, card: Place, window: Place, fade?: Fade): Layer {
    const layer: Layer = { node, card, window, ...(fade ? { fade } : {}) }
    this.node.append(node)
    this.layers.push(layer)
    return layer
  }
}

/** A part of the window seen through edges that move, while what is inside keeps its own place. */
export class Cut {
  readonly parts: Layer[]
  readonly sheet: Sheet
  private readonly size: { width: number; height: number }

  constructor(card: Box, window: Box, round: number, layers: Layer[]) {
    // With room to spare, should the conversation turn out to leave its thread more of it. In whole
    // pixels of the screen: rounded out where it is cut and again where it stands, an edge would let one more show.
    const long = (one: number, other: number) => onGrid(Math.max(one, other) + 400)
    this.size = { width: long(card.width, window.width), height: long(card.height, window.height) }
    const nodes = CORNERS.slice(0, round ? 4 : 2).map(([down, right]) => {
      const node = element('wall-layer wall-cut')
      Object.assign(node.style, { width: exact(this.size.width), height: exact(this.size.height) })
      if (round) node.style.setProperty(`border-${down ? 'bottom' : 'top'}-${right ? 'right' : 'left'}-radius`, `${round}px`)
      return node
    })
    const inside = element('wall-layer')
    this.parts = [...nodes, inside].map((node) => ({ node, card: HOME, window: HOME }))
    nodes.forEach((node, index) => node.append(nodes[index + 1] ?? inside))
    this.aim('card', card)
    this.aim('window', window)
    layers.push(...this.parts)
    this.sheet = new Sheet(inside, layers)
  }

  /** Gives the edges another place at one end. Returns the layers to redirect: all of them, as each takes back what the others do. */
  aim(end: End, box: Box): Layer[] {
    const { x, y, width, height } = shown(box)
    const places = edges({ x: x + WITHIN, y: y + WITHIN, width: width - 2 * WITHIN, height: height - 2 * WITHIN }, this.size, this.parts.length - 1)
    return this.parts.filter((part, index) => aim(part, end, places[index]!)).length ? this.parts : []
  }
}

/** The corners of a box, each as whether it is at the bottom and at the right. Two opposite ones hold all its edges. */
const CORNERS = [[false, false], [true, true], [false, true], [true, false]] as const

/**
 * Where to put elements of this size, each in the one before, for the last one to be seen through
 * `box`. An edge moves without being drawn again only if a whole element moves with it: each holds
 * one corner, the top left then the bottom right, then the others where these are round. The last
 * one takes all their moves back, so what it holds does not move.
 */
export function edges({ x, y, width, height }: Box, size: { width: number; height: number }, corners = 2): Place[] {
  const at = CORNERS.slice(0, corners).map(([down, right]) => ({ x: right ? x + width - size.width : x, y: down ? y + height - size.height : y }))
  return [...at, { x: 0, y: 0 }].map((place, index) => ({ ...HOME, x: place.x - (at[index - 1]?.x ?? 0), y: place.y - (at[index - 1]?.y ?? 0) }))
}

/** How far from each side a ground draws at its own size. */
export interface Corners { top: number; right: number; bottom: number; left: number }
/** As its face has them, then at both ends. */
export type GroundCorners = Record<'face' | End, Corners>

export const allAround = (size: number): Corners => ({ top: size, right: size, bottom: size, left: size })

type Part = 0 | 1 | 2

/** A ground in nine parts cut from the same face: corners that only move, sides and a middle that stretch. */
export class Ground {
  readonly parts: Layer[] = []
  private readonly cuts: { column: Part; row: Part; drawn: Box }[] = []
  /** As its face is drawn, whatever it takes at either end. */
  private readonly own: Corners

  constructor(
    face: HTMLElement,
    box: Box,
    card: Box,
    window: Box,
    private readonly corners: GroundCorners,
    /** How far it draws out of its box, such as a ring. */
    private readonly bleed: number,
    private readonly lap: number,
  ) {
    const whole = shown(box)
    this.own = fitted(corners.face, whole)
    // The middle first, then what laps over it.
    for (const [column, row] of [[1, 1], [0, 1], [2, 1], [1, 0], [1, 2], [0, 0], [2, 0], [0, 2], [2, 2]] as const) {
      const drawn = this.cut('face', whole, column, row)
      if (drawn.width <= 0 || drawn.height <= 0) continue
      const node = put(element('wall-layer wall-cut'), drawn)
      node.append(put(face.cloneNode(true) as HTMLElement, { ...box, x: box.x - drawn.x, y: box.y - drawn.y }))
      this.cuts.push({ column, row, drawn })
      this.parts.push({ node, card: HOME, window: HOME })
    }
    this.aim('card', card)
    this.aim('window', window)
  }

  /** Gives the ground another box at one end. Returns the layers to redirect: all of them, or it would come apart on the way. */
  aim(end: End, box: Box): Layer[] {
    const moved = this.parts.filter((part, index) => {
      const { column, row, drawn } = this.cuts[index]!
      const at = this.cut(end, shown(box), column, row)
      return aim(part, end, { x: at.x - drawn.x, y: at.y - drawn.y, across: at.width / drawn.width, down: at.height / drawn.height })
    })
    return moved.length ? this.parts : []
  }

  private cut(end: 'face' | End, box: Box, column: Part, row: Part): Box {
    const corners = fitted(this.corners[end], box)
    const spare = { around: fullPixels(this.bleed + SPARE), lap: fullPixels(this.lap) }
    const side = (name: keyof Corners): Side => ({ size: corners[name], scale: this.own[name] ? corners[name] / this.own[name] : 1 })
    const [x0, x1] = span(column, box.width, side('left'), side('right'), spare)
    const [y0, y1] = span(row, box.height, side('top'), side('bottom'), spare)
    return { x: box.x + x0, y: box.y + y0, width: x1 - x0, height: y1 - y0 }
  }
}

const fullPixels = (length: number): number => Math.ceil(length * devicePixelRatio - 0.01) / devicePixelRatio

/** Of a length cut in three, what one end takes, and at which scale it shows what its face has there. */
interface Side { size: number; scale: number }

/**
 * The first, middle or last part of a length, the first and the last lapping over the middle. What
 * they have to spare is scaled with them, or the edge itself would not be where it should.
 */
function span(part: Part, length: number, first: Side, last: Side, { around, lap }: { around: number; lap: number }): [from: number, to: number] {
  if (part === 0) return [-around * first.scale, first.size + lap * first.scale].map((at) => first.size > 0 ? at : 0) as [number, number]
  if (part === 2) return [length - last.size - lap * last.scale, length + around * last.scale].map((at) => last.size > 0 ? at : length) as [number, number]
  return [first.size > 0 ? first.size : -around, length + (last.size > 0 ? -last.size : around)]
}

/** Corners on whole pixels, and no larger than the box has room for. */
function fitted(corners: Corners, { width, height }: Box): Corners {
  const { top, right, bottom, left } = { top: fullPixels(corners.top), right: fullPixels(corners.right), bottom: fullPixels(corners.bottom), left: fullPixels(corners.left) }
  const across = Math.min(1, Math.max(0, width - 2 * LAP) / (left + right || 1))
  const down = Math.min(1, Math.max(0, height - 2 * LAP) / (top + bottom || 1))
  return { top: top * down, right: right * across, bottom: bottom * down, left: left * across }
}

/**
 * Takes out the layers that came to hold nothing. The graphics card has none of them to move: the
 * page would do it, and draw every image of the way for something that nobody sees.
 */
export function prune(layers: Layer[]): void {
  for (let index = layers.length - 1; index >= 0; index -= 1) {
    const { node } = layers[index]!
    if (node.querySelector('.wall-ink')) continue
    node.remove()
    layers.splice(index, 1)
  }
}

/** Gives a layer another place at one end. Returns whether it is another one. */
export function aim(layer: Layer, end: End, place: Place): boolean {
  const moved = !same(layer[end], place)
  if (moved) layer[end] = place
  return moved
}

/**
 * Sends layers to one end of their way: from the other one, or from where each is seen when they
 * turn back with this share of the way from the card behind them. Nothing but a move and an opacity:
 * for anything else, the page would have to draw every image of it.
 */
export function send(layers: Layer[], to: End, timing: KeyframeAnimationOptions, along?: number): Animation[] {
  const starts = layers.map((layer) => along === undefined ? layer[to === 'window' ? 'card' : 'window']
    : layer.sent ? seenAt(layer) : between(layer.card, layer.window, along))
  const end = Number(to === 'window')
  const from = along ?? 1 - end
  return layers.flatMap((layer, index) => {
    halt(layer)
    const start = starts[index]!
    const steps = bends(layer, start, from, end)
    const still = !steps.length && same(start, HOME) && same(layer[to], HOME)
    layer.sent = {
      move: still ? undefined : layer.node.animate([atPlace(start), ...steps, atPlace(layer[to])], { fill: 'both', ...timing }),
      fade: layer.fade || layer.hidden ? layer.node.animate(opacities(layer, from, end), { fill: 'both', ...timing }) : undefined,
    }
    return animationsOf(layer)
  })
}

const animationsOf = ({ sent }: Layer): Animation[] => [sent?.move, sent?.fade].filter((one) => one !== undefined)

/** Sends more layers along with those of a journey to the window, as if they had left together from that share of the way. */
export function catchUp(layers: Layer[], journey: Animation, from: number): void {
  for (const one of send(layers, 'window', journey.effect!.getTiming() as KeyframeAnimationOptions, from)) one.startTime = journey.startTime
}

/** Leaves a layer where its own styles have it. */
export function halt(layer: Layer): void {
  for (const animation of animationsOf(layer)) animation.cancel()
  layer.sent = {}
}

/**
 * Sends layers from where each is seen to its place in the window, which is not the one it was bound
 * for. Given a `journey` under way, they keep to its pace, as if they had been bound there from the
 * start: at their own, an edge would run ahead of what it cuts, or lag behind it.
 */
export function redirect(bound: Layer[], timing: KeyframeAnimationOptions, journey?: Animation | null): Animation[] {
  const done = journey?.effect!.getComputedTiming().progress ?? 0
  const layers = bound.filter(({ node }) => node.isConnected)
  const starts = layers.map(seenAt)
  return layers.map((layer, index) => {
    const way = [atPlace(between(layer.window, starts[index]!, 1 / (1 - done))), atPlace(layer.window)]
    let move = layer.sent?.move
    // The graphics card takes one move of a layer at a time, and leaves a second one to the page: the first is told of another way.
    if (journey && move) (move.effect as KeyframeEffect).setKeyframes(way)
    else {
      move?.cancel()
      move = layer.node.animate(way, { fill: 'both', ...journey?.effect!.getTiming() as KeyframeAnimationOptions ?? timing })
      if (journey) move.startTime = journey.startTime
    }
    layer.sent = { ...layer.sent, move }
    return move
  })
}

/** Where a layer that does not go straight ahead passes between two shares of its way. Turned back, it starts beside that, and gets there little by little. */
function bends(layer: Layer, here: Place, from: number, to: number): Keyframe[] {
  if (!layer.via?.length) return []
  const start = passing(layer, from)
  return SHARES.map((way) => ({ way, left: (to - way) / (to - from) })).filter(({ left }) => left > 0 && left < 1)
    .sort((one, other) => other.left - one.left)
    .map(({ way, left }) => {
      const place = passing(layer, way)
      return { offset: 1 - left, ...atPlace({ ...place, x: place.x + (here.x - start.x) * left, y: place.y + (here.y - start.y) * left }) }
    })
}

function passing({ card, window, via }: Layer, way: number): Place {
  const place = between(card, window, way)
  const aside = (step: number) => via?.[step - 1] ?? { x: 0, y: 0 }
  const [step, part] = [Math.floor(way * STEPS), way * STEPS % 1]
  const [one, other] = [aside(step), aside(step + 1)]
  return { ...place, x: place.x + one.x + (other.x - one.x) * part, y: place.y + one.y + (other.y - one.y) * part }
}

const between = (here: Place, there: Place, way: number): Place => ({
  x: here.x + (there.x - here.x) * way, y: here.y + (there.y - here.y) * way,
  across: here.across + (there.across - here.across) * way, down: here.down + (there.down - here.down) * way,
})

/** Of a layer on this part of the way. */
function opacities({ fade, hidden }: Layer, from: number, to: number): Keyframe[] {
  const faded = (way: number) => fade ? Math.min(1, Math.max(0, (way - fade.gone) / (fade.full - fade.gone))) : 1
  const out = (step: number) => hidden?.[step - 1] ? 0 : 1
  const at = (way: number) => {
    const step = Math.min(STEPS - 1, Math.floor(way * STEPS + 0.001))
    return faded(way) * (out(step) + (out(step + 1) - out(step)) * (way * STEPS - step))
  }
  const turns = [...fade ? [fade.full, fade.gone] : [], ...hidden ? SHARES : []]
    .map((way) => ({ opacity: at(way), offset: (way - from) / (to - from) })).filter(({ offset }) => offset > 0 && offset < 1)
  return [{ opacity: at(from) }, ...turns.sort((one, other) => one.offset - other.offset), { opacity: at(to) }]
}

const atPlace = ({ x, y, across, down }: Place): Keyframe => ({ transform: `translate(${x}px, ${y}px) scale(${across}, ${down})` })

/** Where a layer is at this moment, wherever it is going. */
function seenAt({ node }: Layer): Place {
  const { a, d, e, f } = new DOMMatrixReadOnly(getComputedStyle(node).transform)
  return { x: e, y: f, across: a, down: d }
}

const same = (one: Place, other: Place): boolean =>
  Math.abs(one.x - other.x) < 0.01 && Math.abs(one.y - other.y) < 0.01 && Math.abs(one.across - other.across) < 1e-4 && Math.abs(one.down - other.down) < 1e-4

const sameFade = (one?: Fade, other?: Fade): boolean => one?.full === other?.full && one?.gone === other?.gone

/** Whether both moves show this box at the same spot, to what the eye can tell. */
function together(one: Place, other: Place, { x, y, width, height }: Box): boolean {
  const apart = (right: number, below: number) => Math.max(
    Math.abs(one.x + right * one.across - other.x - right * other.across),
    Math.abs(one.y + below * one.down - other.y - below * other.down),
  )
  return apart(x, y) < TOGETHER && apart(x + width, y + height) < TOGETHER
}
