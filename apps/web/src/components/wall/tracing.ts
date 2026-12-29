import { allAround, back, boxIn, boxOf, element, exact, HOME, moving, onGrid, PART, put, SHARES, type Bend, type Box, type Corners, type End, type Fade, type GroundCorners, type Layer, type Place, type Sheet, type Way } from './layers'

/**
 * Draws again what a part of the page shows, as pieces that can each go their own way: its words run
 * by run, its icons, its grounds. Read off the page rather than copied with its markup, a piece needs
 * none of the rules that placed it, and every word can go straight to the line it ends up on.
 */

export interface Tracing {
  /** The end it is on its way to, where each piece has to look exactly as it does there. */
  bound: End
  /** Top left corner of the window. */
  origin: { left: number; top: number }
  /** From where the part is laid out to where the window has it. */
  shift: { x: number; y: number }
  /** Right edge, at both ends, of the closest frame around it: that of the card and of the window, to begin with. */
  edge: Record<End, number>
  /** What a piece that only the window has moves along with. */
  around: Place
  /** The box it is in, at both ends. */
  within?: Span
  fade?: Fade
  /** Whether something shows at either end. */
  seen: (here: Box | null, there: Box) => boolean
  /** Told of each piece copied whole, and what it was in the card: what moves in them must stay in step. */
  copied: (from: Element, copy: Element) => void
  /** Takes what finds where the words of a block pass, on their way to one end or to the other. */
  bending: (bend: (to: End) => void) => void
  /** Opacity and underlining of what it is in. */
  dim?: number
  marks?: string
  /** The block of text it is in. */
  flow?: Flow
  /** What cuts it with round corners. */
  rounded?: Rounded
  /** Where its block ends in the card, when what is under that is neither shown nor held back by an edge. */
  floor?: number
  /** Where its text gives way to an ellipsis, in the card and in the window. */
  stops?: { card: Stop | null; window: Stop | null }
  rest?: Rest
}

/** A box in the card, and what it is in the window. */
interface Span { here: Box; there: Box }

/** A box in the window, with how round its corners are, in the order of `RADII`. */
interface Rounded { box: Box; radii: number[] }

/** A block of text, the move it would make if all its lines ended alike, and its words. */
interface Flow extends Span { move: Place; words: Words[] }

/** Words that are on one line at both ends, and how far they are, in the card, from where the block alone would have them. */
interface Words extends Span {
  aside: number
  below: number
  /** Where they pass, when they do not go along with their block. */
  via?: Bend
  layers: Layer[]
}

/**
 * The lines that a card leaves out of a text cut short. They have no place there, where what comes
 * after them is laid over them: they stay as the window has them and move as a whole, seen between
 * the last line of the card and the bottom edge, with no room at all between the two in the end.
 */
interface Rest {
  stop: Stop
  /** What the text is on, and its box. */
  sheet: Sheet
  text: Span
  /** Once the last words of the card have been drawn: all that comes next goes there. */
  left?: { sheet: Sheet; around: Place }
}

/** The last letters that show of a text too long for its place. */
interface Stop { text: Text; offset: number; box: Box; ink: CSSStyleDeclaration; lines: boolean }

/** What a card has no room for comes in once there is some. */
export const APPEARING: Fade = { full: 1, gone: 5 / 6 }
/** The rest of a text, for which its frame has to be as wide as in the window. */
const FOLLOWING: Fade = { full: 1, gone: 0.94 }
/** An ellipsis goes as soon as there is room for what it stands for. */
const GIVING_WAY: Fade = { full: 0, gone: 0.12 }
const UNCOVERED: Fade = { full: 0.12, gone: 0 }
const ENDING: Fade = { full: 1, gone: 0.88 }
const GOING: Fade = { full: 0, gone: 1 }
/** What takes the place of something that goes: there before that one can be seen through. */
const TAKING_OVER: Fade = { full: 1 / 3, gone: 0 }
/** On the way back, where words drawn at the size of the window give way to the same at that of the card: they go too fast for it to be seen. */
const RESIZED = 0.25
const OF_THE_WINDOW: Fade = { full: RESIZED, gone: RESIZED - 0.04 }
const OF_THE_CARD: Fade = { full: RESIZED, gone: RESIZED + 0.04 }
/** A shadow that goes further than this out of its box is seen to change when it is scaled with it. */
const FAR = 8
/** Further than any word goes out of its own block on the way. */
const PASSING = 400

/** A sign that something is going on, made of parts that move. */
const BUSY = '.sg-typing-indicator'
/** Drawn as they are, markup included: what moves in them goes on moving, and what is dimmed is dimmed as a whole. */
const WHOLE = `svg, input, textarea, .sg-primary, .gradient-accent, ${BUSY}`
/** Nothing in these can be copied. */
const ELSEWHERE = 'iframe, video, canvas'
/** How what only screen readers have to say is kept out of sight. */
const SAID_ONLY = 'inset(50%)'
/** The light that runs over a call at work (tools.css). */
const LIGHT = 'sg-tool-sweep'

const RADII = ['top-left', 'top-right', 'bottom-right', 'bottom-left'].map((corner) => `border-${corner}-radius`)
const FILL = ['background-color', 'background-image', 'background-position', 'background-size', 'background-repeat', 'background-origin', 'background-clip']
const SIDES = ['top', 'right', 'bottom', 'left'] as const
type Side = (typeof SIDES)[number]
const LINES = SIDES.flatMap((side) => [`border-${side}-width`, `border-${side}-style`, `border-${side}-color`])
const GROUND = [...FILL, ...LINES, ...RADII]
const INK = [
  'font-family', 'font-size', 'font-weight', 'font-style', 'font-stretch', 'font-variant-numeric', 'font-variant-ligatures', 'font-feature-settings',
  'font-variation-settings', 'font-kerning', 'letter-spacing', 'word-spacing', 'text-transform', 'tab-size', 'color',
]
const MARKS = ['text-decoration-line', 'text-decoration-style', 'text-decoration-color', 'text-decoration-thickness', 'text-underline-offset']

/** Some words as one end has them: what styles them, where they are and how far down it their letters stand. */
interface Look { style: CSSStyleDeclaration; at: Box; feet: number }

/** The same, drawn. */
interface Written { piece: HTMLElement; layer: Layer; at: Box; as: End }

/** Words of one line. */
interface Run { there: Box; here: Box | null; written: Written[] }

/**
 * Traces on `sheet` what `node` shows, laid out as the window has it. Its `twin` is the same element
 * in the card, which tells where each piece comes from.
 */
export function trace(sheet: Sheet, node: Element, twin: Element | null, tracing: Tracing): void {
  const style = getComputedStyle(node)
  if (style.display === 'none' || style.visibility === 'hidden' || style.clipPath === SAID_ONLY) return
  const boxed = style.display !== 'contents'
  if (tracing.rest?.left) {
    const { left } = tracing.rest
    ;[sheet, twin, tracing] = [left.sheet, null, { ...tracing, around: left.around, rest: undefined, stops: undefined, flow: undefined }]
  }
  if (twin && boxed && !twin.getClientRects().length) {
    twin = null
    tracing = { ...tracing, fade: tracing.fade ?? APPEARING }
  } else if (twin && boxed && under(boxIn(twin, tracing.origin), tracing.floor)) {
    twin = null
    tracing = { ...tracing, fade: tracing.fade ?? FOLLOWING }
  }
  const held = twin && getComputedStyle(twin)
  const opacity = opacityNow(style, held)
  if (opacity === 0) return
  const there = boxIn(node, tracing.origin, tracing.shift)
  const here = twin && boxed ? boxIn(twin, tracing.origin) : null
  if (boxed && !tracing.seen(here, there)) return
  const inline = style.display === 'inline'
  // A box in the middle of a text, such as a reference, goes along with the words around it.
  const word = here && tracing.flow && style.display.startsWith('inline-') ? noted(here, there, tracing.flow) : undefined
  if (word?.via) {
    const part = sheet.part(undefined, word.via)
    word.layers.push(part.whole)
    sheet = part.sheet
  }

  const inside: Tracing = { ...tracing, dim: (tracing.dim ?? 1) * opacity }
  if (style.textDecorationLine !== 'none') inside.marks = styled(style, MARKS)
  const from = here ?? (tracing.within && boxed && !inline ? anchored(node, there, tracing.within, tracing.around.y) : null)
  if (from) {
    inside.around = { ...HOME, x: onGrid(from.x - there.x), y: here ? onGrid(here.y + here.height - there.y - there.height) : tracing.around.y }
    if (!inline) inside.within = { here: from, there }
  }
  if (node instanceof HTMLInputElement && from && Math.abs(from.width - there.width) > 0.5) return field(sheet, node, style, there, from, inside)
  if (node instanceof HTMLImageElement) return image(sheet, node, style, held, there, here, inside)
  if (node.matches(WHOLE)) return whole(sheet, node as HTMLElement | SVGElement, held && twin, style, there, here, inside)
  const flow = here && held && !inline ? { here, there, move: moving(here, there, ratio(held.fontSize, style.fontSize), ratio(held.lineHeight, style.lineHeight)), words: [] } : null
  if (flow) inside.flow = flow
  if (boxed && !inline && ground(sheet, style, held, there, from, inside)) inside.edge = { card: rightOf(from ?? there), window: rightOf(there) }
  if (node.matches(ELSEWHERE)) return
  if (boxed && !inline && style.overflow !== 'visible' && RADII.some((corner) => parseFloat(style.getPropertyValue(corner)) > 0)) inside.rounded = roundWithin(there, style)
  decoration(sheet, node, twin, '::before', there, here, inside)

  let into = sheet
  if (twin && held && here) {
    const stops = { card: stopOf(twin, held, tracing.origin), window: stopOf(node, style, tracing.origin, tracing.shift) }
    // A text on fewer lines in the window would be cut by an edge that comes up faster than its words.
    const shrinks = stops.card?.lines === true && there.height < here.height
    if (shrinks) inside.floor = here.y + here.height
    const hidden = [...shrinks ? [] : hiding(twin, held), ...hiding(node, style)]
    if (hidden.length) {
      into = sheet.cut(edged(upTo(withinLines(here, held), stops.card), hidden), edged(upTo(withinLines(there, style), stops.window), hidden)).sheet
      inside.seen = (one, other) => tracing.seen(one, other) && (meet(other, there) || (one !== null && meet(one, here)))
    }
    if (stops.card || stops.window) {
      inside.stops = stops
      ellipsis(sheet, here, there, stops, inside)
    }
    if (stops.card?.lines && !shrinks) inside.rest = { stop: stops.card, sheet: into, text: { here: withinLines(here, held), there: withinLines(there, style) } }
  } else if (boxed && !inline && style.overflow !== 'visible') into = cropped(sheet, node, style, there, from ? there.width - from.width : 0, inside)
  const runs: Run[] = []
  node.childNodes.forEach((child, index) => {
    const other = twin?.childNodes[index] ?? null
    if (child instanceof Text) runs.push(...words(into, child, other as Text | null, style, inside))
    else if (child instanceof Element) trace(into, child, other as Element | null, inside)
  })
  if (inline) highlight(into, node, twin, style, held, runs, inside)
  if (style.display === 'list-item' && style.listStyleType !== 'none') marker(into, node, held, style, there, here, inside)
  if (runs[0]) quoted(into, node, twin, there, here, runs[0], inside)
  if (style.maskImage !== 'none') veil(sheet, style, held, there, here, inside)
  decoration(sheet, node, twin, '::after', there, here, inside)
  if (flow?.words.some(turns)) tracing.bending((to) => bend(flow.words, inside.edge, to))
}

/** Of something that pulses, what the card shows of it: laid out again, it starts from its beginning. */
const opacityNow = (style: CSSStyleDeclaration, held: CSSStyleDeclaration | null): number =>
  Number((held && style.animationName !== 'none' ? held : style).opacity)

/**
 * Where in the card to have what only the window has: as far from both sides of the box it is in, or
 * from the one it keeps to when it is not as wide.
 */
function anchored(node: Element, box: Box, { here, there }: Span, down: number): Box {
  const [left, right] = [here.x - there.x, here.x + here.width - there.x - there.width]
  const aside = toTheEnd(node)
  if (!aside && box.width > there.width / 2) return { x: box.x + left, y: box.y + down, width: Math.max(0, box.width + right - left), height: box.height }
  const nearer = aside || there.x + there.width - box.x - box.width < box.x - there.x
  return { ...box, x: box.x + (nearer ? right : left), y: box.y + down }
}

/** Whether its parent sends it to the right, such as what the user wrote, as wide as that may be. */
function toTheEnd(node: Element): boolean {
  const { display, flexDirection, alignItems, justifyContent } = getComputedStyle(node.parentElement!)
  return display.endsWith('flex') && (flexDirection.startsWith('column') ? alignItems : justifyContent).endsWith('end')
}

const rightOf = ({ x, width }: Box): number => x + width
const bottomOf = ({ y, height }: Box): number => y + height

const under = ({ y, height }: Box, floor: number | undefined): boolean => floor !== undefined && y + height / 2 > floor

const meet = (one: Box, other: Box): boolean =>
  one.x < other.x + other.width && other.x < one.x + one.width && one.y < other.y + other.height && other.y < one.y + one.height

/**
 * The way of something that looks the same at both ends. It is drawn at the one it is bound for: browsers
 * round edges according to where they are, and one drawn elsewhere could end up a pixel away.
 */
function wayOf(here: Box | null, there: Box, { bound, around }: Pick<Tracing, 'bound' | 'around'>): Way {
  if (!here) return { at: there, card: around }
  const card = moving(here, there)
  // Closed in the card, it has no size to be drawn at.
  return bound === 'card' && card.across && card.down ? { at: here, card: HOME, window: back(card) } : { at: there, card }
}

/** The ground of a box: what it is filled with, its lines, its shadow. Returns whether its right edge shows. */
function ground(sheet: Sheet, style: CSSStyleDeclaration, held: CSSStyleDeclaration | null, there: Box, here: Box | null, tracing: Tracing): boolean {
  const { fade, dim, rounded } = tracing
  const sides = SIDES.filter((side) => parseFloat(style.getPropertyValue(`border-${side}-width`)) > 0 && !isClear(style.getPropertyValue(`border-${side}-color`)))
  const filled = !isClear(style.backgroundColor) || style.backgroundImage !== 'none'
  if (!sides.length && !filled && style.boxShadow === 'none') return false
  if (!there.width || !there.height) return false
  const shadows = style.boxShadow === 'none' ? [] : style.boxShadow.split(/,(?![^(]*\))/)
  const inward = (shadow: string) => shadow.includes('inset')
  const round = roundness(style, there, rounded)
  const radius = Math.min(Math.max(...round), Math.min(there.width, there.height) / 2)
  const face = (names: string[], shadow: string[] = [], of = style) =>
    piece(`${styled(of, names)};border-radius:${round.map((corner) => `${corner}px`).join(' ')};box-shadow:${shadow.join() || 'none'};opacity:${dim ?? 1}`)
  const lay = (node: HTMLElement, at = there, from = here, when = fade) => sheet.under(node, wayOf(from, at, tracing), when)
  const [wider, taller] = here ? [here.width / there.width, here.height / there.height] : [1, 1]
  const alike = Math.abs(wider - taller) < 0.04 && Math.abs(wider - 1) < 0.04
  // Scaled as a whole, or all in one colour: nothing in it can be seen to stretch. Lines would get thinner.
  const even = alike || (Math.abs(wider - taller) < 0.04 && !sides.length)

  const cast = shadows.filter((shadow) => !inward(shadow))
  if (cast.length) {
    const seen = held?.boxShadow === 'none' ? fade ?? APPEARING : fade
    const reach = Math.max(...cast.map(reachOf))
    if (!here || alike || reach < FAR) lay(face([], cast), there, here, seen)
    // Side by side: where two parts lap, what can be seen through would be there twice.
    else sheet.stretch(face([], cast), there, here, there, sameCorners(allAround(radius + reach), here, there), seen, reach, 0)
  }
  if (!sides.length && !filled) return false
  const dressed = (of = style) => face([...FILL, ...LINES], shadows.filter(inward), of)
  // Cells of a table share their lines, which go astride their edges.
  const astride = style.display === 'table-cell' && style.borderCollapse === 'collapse'
  // Such as the page of a mockup, of which a card has the name alone.
  const closed = here !== null && (here.width === 0 || here.height === 0)
  if (!(astride && sides.length) && (!here || even || closed || (!sides.length && radius === 0))) lay(dressed())
  else if (here && radius > 0 && !astride) {
    const edge = (side: Side, ...ends: number[]) => sides.includes(side) || ends.some((end) => round[end]! > 0) ? radius + 1 : 0
    const corners = sameCorners({ top: edge('top', 0, 1), right: edge('right', 1, 2), bottom: edge('bottom', 2, 3), left: edge('left', 3, 0) }, here, there)
    sheet.stretch(dressed(), there, here, there, corners, fade)
    // A light has the same reach whatever the size of the box, unless it is stretched with it: the card's own goes over, and out.
    if (held && style.backgroundImage.includes('radial-gradient')) sheet.stretch(dressed(held), here, here, there, corners, fade ?? GOING)
  } else {
    if (filled) lay(face(FILL))
    for (const side of sides) {
      const [width, kind, color] = ['width', 'style', 'color'].map((what) => style.getPropertyValue(`border-${side}-${what}`))
      const size = parseFloat(width!)
      const line = piece(`border-${side}:${exact(size)} ${kind} ${color};opacity:${dim ?? 1}`)
      const out = astride ? size / 2 : 0
      lay(line, edgeOf(there, side, size, out), here && edgeOf(here, side, size, out))
    }
  }
  return filled || sides.includes('right')
}

/** Corners that keep their size. A side that keeps its length needs none: its ground is in one piece from end to end. */
function sameCorners({ top, right, bottom, left }: Corners, here: Box, there: Box): GroundCorners {
  const [across, down] = [Number(Math.abs(here.width - there.width) >= 0.02), Number(Math.abs(here.height - there.height) >= 0.02)]
  const corners: Corners = { top: top * down, right: right * across, bottom: bottom * down, left: left * across }
  return { face: corners, card: corners, window: corners }
}

/** In pixels: a share of the box, as a project's mark has it, stays a share once read. */
function radiusOf(style: CSSStyleDeclaration, corner: string, { width, height }: Pick<Box, 'width' | 'height'>): number {
  const read = style.getPropertyValue(corner)
  return read.includes('%') ? parseFloat(read) / 100 * Math.min(width, height) : parseFloat(read)
}

/** What a box leaves to what is inside: its corners, less its line. */
function roundWithin(box: Box, style: CSSStyleDeclaration): Rounded {
  return { box: withinLines(box, style), radii: RADII.map((corner) => Math.max(0, radiusOf(style, corner, box) - parseFloat(style.borderTopWidth))) }
}

/** How round each corner of a box shows: as it is, or as the corner that cuts it there. */
function roundness(style: CSSStyleDeclaration, { x, y, width, height }: Box, rounded?: Rounded): number[] {
  const own = RADII.map((corner) => radiusOf(style, corner, { width, height }))
  if (!rounded) return own
  const { box, radii } = rounded
  const [left, top, right, bottom] = [x - box.x, y - box.y, box.x + box.width - x - width, box.y + box.height - y - height].map((gap) => Math.abs(gap) < 0.5)
  return [top && left, top && right, bottom && right, bottom && left].map((cut, corner) => cut ? Math.max(own[corner]!, radii[corner]!) : own[corner]!)
}

/** How far out of its box a shadow goes. */
function reachOf(shadow: string): number {
  const [x = 0, y = 0, blur = 0, spread = 0] = (shadow.match(/-?[\d.]+px/g) ?? []).map(parseFloat)
  return Math.max(Math.abs(x), Math.abs(y)) + blur + spread
}

/** The line on one side of a box, of this size and this far out. */
function edgeOf({ x, y, width, height }: Box, side: Side, size: number, out = 0): Box {
  if (side === 'top' || side === 'bottom') return { x, y: side === 'top' ? y - out : y + height - size + out, width, height: size }
  return { x: side === 'left' ? x - out : x + width - size + out, y, width: size, height }
}

/** An icon, a sign that something is going on. */
function whole(sheet: Sheet, node: HTMLElement | SVGElement, twin: Element | null, style: CSSStyleDeclaration, there: Box, here: Box | null, tracing: Tracing): void {
  const { fade, dim, copied } = tracing
  const size = upright(there, style)
  if (!size.width || !size.height) return
  const copy = node.cloneNode(true) as HTMLElement | SVGElement
  copy.classList.add('wall-ink')
  settled(node, copy)
  Object.assign(copy.style, { color: style.color, opacity: String(dim ?? 1), whiteSpace: style.whiteSpace })
  sheet.add(copy, wayOf(here && twin && upright(here, getComputedStyle(twin)), size, tracing), fade)
  if (style.animationName !== 'none' || node.matches(BUSY)) copied(twin ?? node, copy)
}

/** What a rule may give by the room there is around (`@container`), which a copy has none of. */
const BY_ROOM = ['display', 'padding', 'gap'] as const

/** Holds a copy, and all that is in it, to how the page has them laid out. */
function settled(node: Element, copy: Element): void {
  if (!(copy instanceof HTMLElement || copy instanceof SVGSVGElement)) return
  const style = getComputedStyle(node)
  for (const name of BY_ROOM) copy.style[name] = style[name]
  ;[...node.children].forEach((child, index) => settled(child, copy.children[index]!))
}

/** An image, whose frame keeps its line and its corners while it takes another size. */
function image(sheet: Sheet, node: HTMLImageElement, style: CSSStyleDeclaration, held: CSSStyleDeclaration | null, there: Box, here: Box | null, tracing: Tracing): void {
  if (!there.width || !there.height) return
  ground(sheet, style, held, there, here, tracing)
  const round = Math.max(0, Math.max(...roundness(style, there, tracing.rounded)) - parseFloat(style.borderTopWidth))
  const [at, from] = [withinLines(there, style), here && held && withinLines(here, held)]
  const copy = node.cloneNode() as HTMLImageElement
  copy.classList.add('wall-ink')
  const grows = round > 0 && from !== null && Math.abs(from.width - at.width) > 0.5
  // Its own corners stay even when it is cut: Chromium samples an image that has some in another way.
  Object.assign(copy.style, { border: '0', borderRadius: `${round}px`, opacity: String(tracing.dim ?? 1) })
  const into = grows ? sheet.cut(from, at, round).sheet : sheet
  into.add(copy, wayOf(from, at, tracing), tracing.fade)
}

/** A field is as wide as the box it is in, and what it says keeps its size. */
function field(sheet: Sheet, node: HTMLInputElement, style: CSSStyleDeclaration, there: Box, from: Box, { fade, dim }: Tracing): void {
  const copy = node.cloneNode() as HTMLInputElement
  copy.classList.add('wall-ink')
  copy.style.opacity = String(dim ?? 1)
  const right = parseFloat(style.borderTopRightRadius) + 1
  const corners: Corners = { top: 0, right, bottom: 0, left: Math.max(0, Math.min(there.width, from.width) - right - 2) }
  sheet.stretch(copy, there, from, there, { face: corners, card: corners, window: corners }, fade)
}

/** An icon that turns is measured around it, at any moment of its turn: only its centre holds still. */
function upright(box: Box, { transform, rotate, width, height }: CSSStyleDeclaration): Box {
  if ((transform === 'none' && rotate === 'none') || !parseFloat(width)) return box
  const [across, down] = [parseFloat(width), parseFloat(height)]
  return { x: box.x + (box.width - across) / 2, y: box.y + (box.height - down) / 2, width: across, height: down }
}

/** A text, in runs that stay on one line both in the card and in the window. */
function words(sheet: Sheet, text: Text, twin: Text | null, style: CSSStyleDeclaration, tracing: Tracing): Run[] {
  if (!text.data.trim()) return []
  const { bound, origin, shift, flow, floor, stops, rest, fade, seen, dim, marks } = tracing
  if (rest?.left) twin = null
  const held = twin && getComputedStyle(twin.parentElement!)
  const inWindow = (from: number, to: number) => boxOf(reach(text, from, to), origin, { x: shift.x, y: shift.y + lowered(style) })
  const inCard = twin && ((from: number, to: number) => boxOf(reach(twin, from, to), origin, { x: 0, y: lowered(held!) }))
  if (!seen(inCard && inCard(0, text.length), inWindow(0, text.length))) return []
  const scale = held ? ratio(held.fontSize, style.fontSize) : 1
  const [feet, foot] = [held ? ascent(held) : 0, ascent(style)]
  const keepsSpaces = /^(pre|break)/.test(style.whiteSpace)
  const runs: Run[] = []
  const starts = new Set(lines(text))
  // In the card, an ellipsis stands for the end of a line that goes on in the window.
  const { card: stop, window: last } = stops ?? { card: null, window: null }
  const ends = twin !== null && rest?.stop.text === twin
  const wraps = twin ? lines(twin) : []
  // The letters under the ellipsis are still on the card's last line, with the rest of their word.
  const out = ends ? wraps.find((cut) => cut > rest.stop.offset) ?? text.length : Infinity
  const cuts = new Set([...starts, ...wraps.filter((cut) => cut <= out)])
  if (stop?.lines && stop.text === twin) cuts.add(stop.offset)
  const covered = (here: Box) => stop?.lines === true && here.x > stop.box.x + stop.box.width - 0.5 && Math.abs(here.y - stop.box.y) < stop.box.height / 2
  // Of a text cut at both ends, or that only the window has, there is no need for what does not show.
  const length = last?.text !== text ? text.length : !twin ? last.offset : stop?.text === twin ? Math.max(last.offset, stop.offset) : text.length
  const sorted = [...cuts].filter((cut) => cut < length).sort((one, other) => one - other)
  sorted.forEach((start, index) => {
    const next = sorted[index + 1] ?? length
    let [from, to] = [start, next]
    // The spaces a line starts or ends on, at either end, take no room and have no underline.
    if (!keepsSpaces) {
      while (from < to && /\s/.test(text.data[from]!) && [inWindow, inCard].some((at) => at && at(from, from + 1).width === 0)) from += 1
      if (starts.has(next)) while (to > from && /\s/.test(text.data[to - 1]!)) to -= 1
    }
    const said = keepsSpaces ? text.data.slice(from, to) : text.data.slice(from, to).replace(/\s+/g, ' ')
    if (!said.trim()) return
    const there = inWindow(from, to)
    if (start >= out) rest!.left ??= leaveOut(rest!, there.y, seen)
    // Where a line ends in the card only, its last space has a width in the window alone.
    let end = to
    if (!keepsSpaces) while (/\s/.test(text.data[end - 1]!)) end -= 1
    const place = rest?.left ? null : inCard && inCard(from, end)
    const below = flow !== undefined && place !== null && under(place, floor)
    const here = below ? null : place
    if (!there.width || !seen(here, there)) return
    const word = here && flow ? noted(here, there, flow) : undefined
    const written = write(
      rest?.left?.sheet ?? sheet,
      (look) => Object.assign(piece(`${styled(look.style, INK)};${marks ?? ''};opacity:${dim ?? 1};line-height:${exact(look.at.height)}`), { textContent: said }),
      { style, at: there, feet: foot },
      here && { style: held!, at: here, feet },
      {
        bound, via: word?.via,
        across: here ? fitted(here.width, (end < to ? inWindow(from, end) : there).width, scale) : 1,
        around: below ? { ...HOME, x: onGrid(flow.here.x - flow.there.x), y: onGrid(flow.here.y - flow.there.y) } : rest?.left?.around ?? tracing.around,
        fade: fade ?? (below ? FOLLOWING : here && covered(here) ? UNCOVERED : undefined),
      },
    )
    word?.layers.push(...written.map(({ layer }) => layer))
    runs.push({ there, here, written })
  })
  if (ends) rest.left ??= leaveOut(rest, bottomOf(inWindow(0, text.length)), seen)
  return runs
}

/** Where what comes from this line on goes, when the card leaves it out. */
function leaveOut({ sheet, text: { here, there } }: Rest, first: number, seen: Tracing['seen']): NonNullable<Rest['left']> {
  const [floor, end] = [bottomOf(here), bottomOf(there)]
  // It follows the lines before it. When the window only shows the end of the text, it keeps to the bottom edge instead.
  const down = seen(null, { ...there, y: first, height: 1 }) ? floor - first : floor - end
  const hidden: Side[] = ['top', 'right', 'bottom']
  return {
    sheet: sheet.cut(edged({ ...here, y: floor, height: 0 }, hidden), edged({ ...there, y: first, height: end - first }, hidden)).sheet,
    around: { ...HOME, x: onGrid(here.x - there.x), y: onGrid(down) },
  }
}

/**
 * Draws some words as the end they are bound for has them, for none to be seen to settle once there.
 * Letters stand on whole pixels of the screen, whatever their line is at. Where they keep their size they
 * move by whole ones too: the graphics card has them sharp at one fraction of a pixel only. Back to
 * another size, they are drawn at both: scaled down to the card's, they would be soft until it takes over.
 */
function write(sheet: Sheet, dress: (look: Look) => HTMLElement, there: Look, here: Look | null, { bound, around, across, fade, via }: Pick<Tracing, 'bound' | 'around' | 'fade'> & { across: number; via?: Bend }): Written[] {
  const one = (as: End, way: Way, when = fade, color?: string): Written => {
    const look = as === 'card' ? here! : there
    const words = dress(look)
    if (color) words.style.color = color
    return { piece: words, layer: sheet.add(words, way, when, via), at: look.at, as }
  }
  if (!here) return [one('window', { at: there.at, card: around })]
  const [stands, stood] = [onGrid(there.at.y + there.feet), onGrid(here.at.y + here.feet)]
  const down = ratio(here.style.fontSize, there.style.fontSize)
  const resized = across !== 1 || down !== 1
  const fromCard = (wide = across, tall = down): Way => {
    const left = here.at.x - there.at.x * wide
    return { at: there.at, card: { x: resized ? left : onGrid(left), y: stood - stands * tall, across: wide, down: tall } }
  }
  const toCard: Way = { at: here.at, card: HOME, window: { ...HOME, x: onGrid(there.at.x - here.at.x), y: stands - stood } }
  if (resized && bound === 'card') {
    if (fade) return [fade.full === 0 ? one('card', toCard) : one('window', fromCard())]
    // Of the card's size by then, for the two to show the same.
    const early = (size: number) => 1 + (size - 1) / (1 - RESIZED)
    return [one('window', fromCard(early(across), early(down)), OF_THE_WINDOW), one('card', toCard, OF_THE_CARD)]
  }
  const [as, way] = bound === 'card' ? ['card', toCard] as const : ['window', fromCard()] as const
  const [color, own] = [there.style.color, here.style.color]
  return fade || own === color ? [one(as, way)] : [one(as, way, TAKING_OVER, color), one(as, way, GOING, own)]
}

/** How wide to show words for them to end where the card has them end: as large as their letters, or a hair more or less. */
function fitted(here: number, there: number, scale: number): number {
  const off = here - there * scale
  return Math.abs(off) * devicePixelRatio > 0.5 && Math.abs(off) < here * 0.04 ? here / there : scale
}

/** Takes note of some words of a block. Where they pass is found once all of them are known. */
function noted(here: Box, there: Box, { move, words }: Flow): Words {
  const [aside, below] = [here.x - (move.x + there.x * move.across), here.y - (move.y + there.y * move.down)]
  const one: Words = { here, there, aside, below, layers: [], ...(Math.abs(aside) > 1 || turns({ here, below }) ? { via: [] } : {}) }
  words.push(one)
  return one
}

/** Whether words change line. */
const turns = ({ here, below }: Pick<Words, 'here' | 'below'>): boolean => Math.abs(below) >= here.height / 2

/** In place by then: the last part of a motion is its slowest, and lines would be seen to settle one after the other. */
const AHEAD = 0.9
/** What words keep between them and the edge of the frame they are in. */
const MARGIN = 8
/** How much of the height of a line its letters take, and how far down it can come, in such heights, without touching the next one. */
const [INKED, CLEAR] = [0.44, 0.7]

/**
 * Words that change line would cut across the others on the straight way. They go along the lower of
 * their two lines, where there is room, and to the other one past the end of what is on it. Those that
 * make room for them, or fill what they leave, move at a steady pace.
 */
function bend(words: Words[], edge: Tracing['edge'], to: End): void {
  const turning = words.filter(turns)
  for (const { via, layers } of words) {
    if (via) via.length = 0
    for (const layer of layers) delete layer.hidden
  }
  for (const way of SHARES) {
    // Shares of a distance done by then: most of it at first, most of it at the end, and steadily.
    const steady = Math.min(1, (to === 'window' ? way : 1 - way) / AHEAD)
    const [quick, slow] = [1 - (1 - steady) ** 3, steady ** 3]
    // Of how far the card has them from their block, what is left then, rather than straight ahead.
    const straight = 1 - way
    const left = (done: number) => to === 'window' ? 1 - done : done
    // Their frame has not all its width yet: they are held back for none of them to go past its edge, and all at the
    // same pace, for none to run into another.
    const room = ({ here, there, aside }: Words) =>
      Math.max(0, straight * (edge.card - rightOf(here)) + way * (edge.window - rightOf(there)) - MARGIN) / Math.abs(aside)
    const held = (list: Words[], done: number) => list.reduce((pace, one) =>
      one.aside < 0 ? Math.max(pace, straight - room(one)) : one.aside > 0 ? Math.min(pace, straight + room(one)) : pace, left(done))
    for (const up of [true, false]) {
      const list = turning.filter(({ below }) => below > 0 === up)
      const acrossFirst = up === (to === 'window')
      const across = held(list, acrossFirst ? quick : slow)
      // Their block makes room for them steadily: further ahead of it, its last line would be over what comes next.
      const along = list.reduce((pace, { here, below }) =>
        (up ? Math.min : Math.max)(pace, straight + here.height * CLEAR / below), left(acrossFirst ? slow : quick))
      for (const { via, aside, below } of list) via!.push({ x: (across - straight) * aside, y: (along - straight) * below })
    }
    const pushed = words.filter((one) => one.via && !turns(one))
    const across = held(pushed, steady)
    for (const { via, aside } of pushed) via!.push({ x: (across - straight) * aside, y: 0 })
  }
  for (const one of turning) hide(one, words)
}

/**
 * Some words still have to pass over others, such as those that start a line where others ended one:
 * they go out of sight meanwhile. Not for grazing a letter or two: to see them blink would be worse.
 */
function hide(one: Words, words: Words[]): void {
  const at = ({ here, there, via }: Words, step: number): Box => {
    const way = SHARES[step]!
    const between = (side: keyof Box) => here[side] + (there[side] - here[side]) * way
    return { x: between('x') + (via?.[step]?.x ?? 0), y: between('y') + (via?.[step]?.y ?? 0), width: between('width'), height: between('height') }
  }
  SHARES.forEach((_, step) => {
    const own = at(one, step)
    const over = words.some((other) => {
      if (other === one || (turns(other) && Math.abs(other.aside) >= Math.abs(one.aside))) return false
      const box = at(other, step)
      const [across, down] = [Math.min(rightOf(own), rightOf(box)) - Math.max(own.x, box.x), own.height * INKED - Math.abs(own.y - box.y)]
      return across > 0 && down > 0 && across * down > own.height ** 2 / 16
    })
    for (const layer of over ? one.layers : []) (layer.hidden ??= [])[step] = true
  })
}

const range = document.createRange()

function reach(text: Text, from: number, to: number): DOMRect {
  range.setStart(text, from)
  range.setEnd(text, to)
  return range.getBoundingClientRect()
}

function contentOf(node: Element): DOMRect {
  range.selectNodeContents(node)
  return range.getBoundingClientRect()
}

/** Where each line of a text starts. */
function lines(text: Text): number[] {
  // Counted by height: where a line is cut by an ellipsis, it may come twice.
  const wraps = (from: number, to: number) => {
    range.setStart(text, from)
    range.setEnd(text, to)
    const rects = range.getClientRects()
    return rects.length > 1 && rects[rects.length - 1]!.top > rects[0]!.top + rects[0]!.height / 2
  }
  const starts = [0]
  while (wraps(starts.at(-1)!, text.length)) {
    const start = starts.at(-1)!
    starts.push(Math.max(start + 1, firstWhere(start + 1, text.length, (end) => wraps(start, end)) - 1))
  }
  return starts
}

/** The first number for which something gets true, and stays so. */
function firstWhere(low: number, high: number, holds: (at: number) => boolean): number {
  while (low < high) {
    const middle = (low + high) >> 1
    if (holds(middle)) high = middle
    else low = middle + 1
  }
  return low
}

/** Where an element that has no room for its text leaves it, if it says so with an ellipsis. */
function stopOf(node: Element, style: CSSStyleDeclaration, origin: Tracing['origin'], shift?: Tracing['shift']): Stop | null {
  const lines = style.webkitLineClamp !== 'none' && node.scrollHeight > node.clientHeight + 1
  if (!lines && style.textOverflow !== 'ellipsis') return null
  const box = node.getBoundingClientRect()
  // To the fraction of a pixel, which its own measures of its width are rounded to.
  const edge = box.right - parseFloat(style.borderRightWidth) - parseFloat(style.paddingRight)
  if (!lines && contentOf(node).right <= edge + 0.01) return null
  const right = edge - widthOf('…', style)
  const floor = box.bottom + 1
  const shown = (text: Text, at: number) => {
    const letter = reach(text, at, at + 1)
    if (letter.bottom > floor || (!letter.width && !/\s/.test(text.data[at]!))) return false
    return letter.right <= right + 0.01 || (lines && letter.bottom + letter.height <= floor)
  }
  let last: Stop | null = null
  const texts = document.createTreeWalker(node, NodeFilter.SHOW_TEXT)
  for (let text = texts.nextNode() as Text | null; text; text = texts.nextNode() as Text | null) {
    if (!text.data.trim() || !text.parentElement!.getClientRects().length) continue
    const offset = firstWhere(0, text.length, (at) => !shown(text, at))
    if (offset > 0) last = { text, offset, box: boxOf(reach(text, offset - 1, offset), origin, shift), ink: style, lines }
    if (offset < text.length) break
  }
  return last
}

/** Draws the ellipsis of a text that has one at either end: on the edge where it is cut, as far as it is. */
function ellipsis(sheet: Sheet, here: Box, there: Box, { card, window }: NonNullable<Tracing['stops']>, { bound, around, fade, flow, dim }: Tracing): void {
  const [own, ink] = [(card ?? window)!.ink, (window ?? card)!.ink]
  const width = widthOf('…', ink)
  const after = ({ box }: Stop): Box => ({ ...box, x: box.x + box.width, width })
  const beside = (box: Box, like: Box): Box => ({ ...like, x: box.x + box.width, y: box.y + (box.height - like.height) / 2 })
  // Where the other end shows the whole text, it goes with the edge, or with the words it follows.
  const at = window ? after(window) : card!.lines && flow
    ? { ...after(card!), x: (after(card!).x - flow.move.x) / flow.move.across, y: (after(card!).y - flow.move.y) / flow.move.down }
    : beside(there, after(card!))
  const from = card ? after(card) : beside(here, after(window!))
  write(
    sheet,
    (look) => Object.assign(piece(`${styled(look.style, INK)};line-height:${exact(look.at.height)};opacity:${dim ?? 1}`), { textContent: '…' }),
    { style: ink, at, feet: ascent(ink) },
    { style: own, at: from, feet: ascent(own) },
    { bound, around, across: ratio(own.fontSize, ink.fontSize), fade: fade ?? (window && card ? undefined : card ? GIVING_WAY : ENDING) },
  )
}

/**
 * Cuts what only the window has, where it holds more than it shows there, or than it has room for on
 * the way: in the card, its box would be `narrower` by that much. Returns where to draw what is in it.
 */
function cropped(sheet: Sheet, node: Element, style: CSSStyleDeclaration, there: Box, narrower: number, inside: Tracing): Sheet {
  const { origin, shift, around, seen } = inside
  const stop = stopOf(node, style, origin, shift)
  const end = upTo(withinLines(there, style), stop)
  const hidden = hiding(node, style)
  if (!hidden.length && narrower > 0.5 && rightOf(boxOf(contentOf(node), origin, shift)) > rightOf(end) - narrower) hidden.push('right')
  if (!hidden.length) return sheet
  const start = { x: end.x + around.x, y: end.y + around.y, width: Math.max(0, end.width - narrower), height: end.height }
  inside.seen = (one, other) => seen(one, other) && meet(other, end)
  if (stop) {
    inside.stops = { card: null, window: stop }
    const { box } = stop
    ellipsis(sheet, start, there, { card: { ...stop, box: { ...box, x: box.x + around.x - narrower, y: box.y + around.y } }, window: stop }, inside)
    // Drawn no further than that, it needs no edge to hold it back.
    if (narrower < 0.5) return sheet
  }
  return sheet.cut(edged(start, hidden), edged(end, hidden)).sheet
}

function withinLines({ x, y, width, height }: Box, style: CSSStyleDeclaration): Box {
  const [top, right, bottom, left] = SIDES.map((side) => parseFloat(style.getPropertyValue(`border-${side}-width`))) as [number, number, number, number]
  return { x: x + left, y: y + top, width: width - left - right, height: height - top - bottom }
}

/** A box no wider than the text that is left in it. */
const upTo = (box: Box, stop: Stop | null): Box => stop && !stop.lines ? { ...box, width: stop.box.x + stop.box.width - box.x } : box

/** Only the sides that hide something hold anything back: words on their way to another line may pass by the others. */
function edged({ x, y, width, height }: Box, hidden: Side[]): Box {
  const [top, right, bottom, left] = SIDES.map((side) => hidden.includes(side) ? 0 : PASSING) as [number, number, number, number]
  return { x: x - left, y: y - top, width: width + left + right, height: height + top + bottom }
}

/** The grounds of words that have one in the middle of a text, such as code: each goes with the run it is under. */
function highlight(sheet: Sheet, node: Element, twin: Element | null, style: CSSStyleDeclaration, held: CSSStyleDeclaration | null, runs: Run[], tracing: Tracing): void {
  if (isClear(style.backgroundColor) && style.backgroundImage === 'none' && !parseFloat(style.borderTopWidth) && style.boxShadow === 'none') return
  const { origin, shift, fade, dim } = tracing
  const ground = (look: CSSStyleDeclaration) => piece(`${styled(look, GROUND)};box-shadow:${look.boxShadow};opacity:${dim ?? 1}`)
  const there = [...node.getClientRects()].map((rect) => boxOf(rect, origin, shift))
  const here = [...twin?.getClientRects() ?? []].map((rect) => boxOf(rect, origin))
  if (!runs.length) return there.forEach((box, index) => sheet.under(ground(style), wayOf(here.length === there.length ? here[index]! : null, box, tracing), fade))
  const written = runs.flatMap((run) => run.written)
  for (const [as, boxes] of [['window', there], ['card', here]] as const) {
    for (const box of boxes) {
      const on = written.find(({ as: own, at }) => own === as && at.x > box.x - 1 && at.x < rightOf(box) && at.y < bottomOf(box) && bottomOf(at) > box.y)
      on?.layer.node.insertBefore(put(ground(as === 'card' ? held! : style), box), on.piece)
    }
  }
}

/** The bullet or the number of a list's item, which no element stands for. */
function marker(sheet: Sheet, node: Element, held: CSSStyleDeclaration | null, style: CSSStyleDeclaration, there: Box, here: Box | null, { bound, around, fade, dim }: Tracing): void {
  const list = node.parentElement
  const count = [...(list?.children ?? [])].indexOf(node) + (list instanceof HTMLOListElement ? list.start : 1)
  write(
    sheet,
    (look) => Object.assign(piece(`${styled(look.style, INK)};display:list-item;list-style:${look.style.listStyleType} outside;counter-set:list-item ${count};line-height:${look.style.lineHeight};opacity:${dim ?? 1}`), { textContent: '​' }),
    { style, at: there, feet: firstFeet(style) },
    here && held && { style: held, at: here, feet: firstFeet(held) },
    { bound, around, fade, across: held ? ratio(held.fontSize, style.fontSize) : 1 },
  )
}

/** Boxes that a rule adds to an element, such as the dot of a call on its line. */
function decoration(sheet: Sheet, node: Element, twin: Element | null, which: '::before' | '::after', there: Box, here: Box | null, tracing: Tracing): void {
  const style = getComputedStyle(node, which)
  if (style.content === 'none' || style.position !== 'absolute') return
  if (style.animationName === LIGHT) return light(sheet, twin, there, here, tracing)
  const held = twin && getComputedStyle(twin, which)
  ground(sheet, style, held, placedIn(there, node, style), held && here && placedIn(here, twin!, held), { ...tracing, dim: (tracing.dim ?? 1) * opacityNow(style, held) })
}

/** The light over a call at work goes on running, at the pace of the card's and as wide as its row. */
function light(sheet: Sheet, twin: Element | null, there: Box, here: Box | null, tracing: Tracing): void {
  const copy = element('wall-ink wall-light')
  sheet.under(copy, wayOf(here, there, tracing), tracing.fade)
  if (twin) tracing.copied(twin, copy)
}

/** What fades out at its top for lack of room, such as reasoning being written. Under a veil here: a mask would go through every image of what moves in it. */
function veil(sheet: Sheet, style: CSSStyleDeclaration, held: CSSStyleDeclaration | null, there: Box, here: Box | null, tracing: Tracing): void {
  const reach = ({ maskImage }: CSSStyleDeclaration) => Number(/([\d.]+)px\)$/.exec(maskImage)?.[1] ?? 0)
  const at = { ...there, height: reach(style) }
  if (!at.height) return
  sheet.under(element('wall-ink wall-veil-above'), wayOf(here && held && { ...here, height: reach(held) || at.height }, at, tracing), tracing.fade)
}

const placedIn = ({ x, y }: Box, node: Element, { left, top, width, height }: CSSStyleDeclaration): Box =>
  ({ x: x + node.clientLeft + parseFloat(left), y: y + node.clientTop + parseFloat(top), width: parseFloat(width), height: parseFloat(height) })

/** What a rule writes ahead of an element's own words, such as a dash. */
function quoted(sheet: Sheet, node: Element, twin: Element | null, box: Box, inCard: Box | null, { there, here }: Run, { bound, around, fade, dim }: Tracing): void {
  const style = getComputedStyle(node, '::before')
  const said = /^"(.+)"$/.exec(style.content)?.[1]
  if (!said || style.position !== 'static') return
  const before = (words: Box, { x }: Box, whose: Element): Box => ({ ...words, x: x + parseFloat(getComputedStyle(whose).paddingLeft) })
  const held = twin && getComputedStyle(twin, '::before')
  write(
    sheet,
    (look) => Object.assign(piece(`${styled(look.style, INK)};line-height:${exact(look.at.height)};opacity:${dim ?? 1}`), { textContent: said }),
    { style, at: before(there, box, node), feet: ascent(style) },
    held && inCard && here && { style: held, at: before(here, inCard, twin), feet: ascent(held) },
    { bound, around, fade, across: held ? ratio(held.fontSize, style.fontSize) : 1 },
  )
}

/** Sides on which an element has more than it shows, for lack of room. */
function hiding(node: Element, { overflow, flexDirection }: CSSStyleDeclaration): Side[] {
  const hidden: Side[] = []
  if (overflow === 'visible') return hidden
  if (node.scrollWidth > node.clientWidth) hidden.push('right')
  if (node.scrollHeight > node.clientHeight + 1) hidden.push(flexDirection === 'column-reverse' ? 'top' : 'bottom')
  return hidden
}

function piece(css: string): HTMLElement {
  const node = element('wall-ink')
  node.style.cssText = css
  return node
}

const styled = (style: CSSStyleDeclaration, names: string[]): string => names.map((name) => {
  const value = style.getPropertyValue(name)
  return `${name}:${name.endsWith('-width') ? exact(parseFloat(value)) : value}`
}).join(';')

/** Of two lengths, such as sizes of text: the same where one of them is no length. */
const ratio = (one: string, other: string): number => parseFloat(one) / parseFloat(other) || 1

const isClear = (color: string): boolean => color === 'transparent' || /[,/]\s*0\)$/.test(color)

let ruler: CanvasRenderingContext2D | null = null

/** In pixels of the screen, which is what browsers size their fonts in. */
function measure(text: string, { fontStyle, fontWeight, fontSize, fontFamily }: CSSStyleDeclaration): TextMetrics {
  ruler ??= document.createElement('canvas').getContext('2d')!
  ruler.font = `${fontStyle} ${fontWeight} ${parseFloat(fontSize) * devicePixelRatio}px ${fontFamily}`
  return ruler.measureText(text)
}

/** As a browser counts it: it gives a text the next whole part of a pixel. */
const widthOf = (text: string, style: CSSStyleDeclaration): number => Math.ceil(measure(text, style).width * PART) / PART / devicePixelRatio

/** Chromium rounds what a box in the middle of a line, such as code, has above its words, and shows them that much lower than it says. */
const ROUNDS_FRAMES = navigator.userAgent.includes('Chrome/')

function lowered({ display, paddingTop, borderTopWidth }: CSSStyleDeclaration): number {
  const above = parseFloat(paddingTop) + parseFloat(borderTopWidth)
  return ROUNDS_FRAMES && display === 'inline' ? onGrid(above) - above : 0
}

/** From the top of a font's lines to the foot of its letters: rounded for every size, it does not scale with the text. */
const ascent = (style: CSSStyleDeclaration): number => Math.round(measure('x', style).fontBoundingBoxAscent) / devicePixelRatio

/** From the top of a block to the foot of its first line. */
function firstFeet(style: CSSStyleDeclaration): number {
  const { fontBoundingBoxAscent, fontBoundingBoxDescent } = measure('x', style)
  const [above, below] = [Math.round(fontBoundingBoxAscent), Math.round(fontBoundingBoxDescent)]
  return (Math.floor((parseFloat(style.lineHeight) * devicePixelRatio - above - below) / 2) + above) / devicePixelRatio
}
