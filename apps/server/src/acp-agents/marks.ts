import { XMLParser } from 'fast-xml-parser'
import { agentMarkSchema, type AgentMark } from '@sillage/protocol'

type Attributes = Partial<Record<string, string>>
/** An element as `preserveOrder` gives it: its children under its name, its attributes apart. */
interface Node { [tag: string]: unknown; ':@'?: Attributes }
/** What the groups around a shape do to it: across is `x * scaleX + left`, down is `y * scaleY + top`. */
type Place = readonly [scaleX: number, scaleY: number, left: number, top: number]

interface Style {
  /** `INHERITED` attributes, each from the closest element that sets it. */
  paint: Attributes
  opacity: number
  place: Place
}

/** In order, since what comes last is drawn over the rest. An entity stays as it is written, which the mark's schema refuses. */
const parser = new XMLParser({ preserveOrder: true, ignoreAttributes: false, attributeNamePrefix: '', processEntities: false, ignoreDeclaration: true })

/** What an element takes from those around it, unless it says otherwise. */
const INHERITED = ['fill', 'fill-opacity', 'fill-rule', 'stroke', 'stroke-opacity', 'stroke-width'] as const
/** They change what is drawn, and a mark has no word for it. */
const UNSUPPORTED = ['clip-path', 'display', 'filter', 'mask', 'stroke-dasharray', 'style', 'visibility']
/** Never drawn. */
const SILENT = new Set(['title', 'desc', 'metadata'])

const NUMBER = /[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/gi
const numbersIn = (text: string) => (text.match(NUMBER) ?? []).map(Number)
/** Enough for any size a mark is drawn at, without the noise of the computation. */
const rounded = (value: number) => Number(value.toFixed(4))

function numberOf(attribute: string | undefined, fallback: number): number {
  const value = attribute === undefined ? fallback : Number(attribute)
  if (!Number.isFinite(value)) throw new Error(`${attribute} is not a plain number`)
  return value
}

/** One function of a transform. Bounded on both sides: a long text without a parenthesis would otherwise be read again from each of its letters. */
const TRANSFORM = /\b(\w+)\s*\(([^()]*)\)/g

/** Moves, scales and mirrors only: to turn or slant a drawing would take rewriting its lines and arcs. */
function placeOf(outer: Place, transform = ''): Place {
  return [...transform.matchAll(TRANSFORM)].reduce<Place>(([scaleX, scaleY, left, top], [, name, list = '']) => {
    const given = numbersIn(list)
    const [x = NaN, y = name === 'scale' ? x : 0] = given
    const [a = NaN, b = NaN, c = NaN, d = NaN, e = NaN, f = NaN] =
      name === 'matrix' ? given : name === 'scale' ? [x, 0, 0, y, 0, 0] : name === 'translate' ? [1, 0, 0, 1, x, y] : []
    if (b !== 0 || c !== 0) throw new Error(`${name}(${list}) is not a plain move`)
    return [scaleX * a, scaleY * d, scaleX * e + left, scaleY * f + top]
  }, outer)
}

/** Which way the numbers of each command go. Those of an arc are not all coordinates: it is left out. */
const AXES: Partial<Record<string, string>> = { M: 'xy', L: 'xy', T: 'xy', C: 'xy', S: 'xy', Q: 'xy', H: 'x', V: 'y', Z: '' }

function placed(path: string, [scaleX, scaleY, left, top]: Place): string {
  if (scaleX === 1 && scaleY === 1 && left === 0 && top === 0) return path
  return path.trim().replace(/([a-df-z])([^a-df-z]*)/gi, (_, command: string, list: string, offset: number) => {
    const axes = AXES[command.toUpperCase()]
    if (axes === undefined) throw new Error(`${command} cannot be moved`)
    return command + numbersIn(list).map((value, index) => {
      const across = axes[index % axes.length] === 'x'
      // The first point of a path is absolute, even in lower case.
      const absolute = command === command.toUpperCase() || (offset === 0 && index < 2)
      return rounded(value * (across ? scaleX : scaleY) + (absolute ? (across ? left : top) : 0))
    }).join(' ')
  })
}

/** The path that draws a shape. */
function outlineOf(tag: string, attributes: Attributes): string {
  const at = (name: string, fallback = 0) => numberOf(attributes[name], fallback)
  switch (tag) {
    case 'path': return attributes.d ?? ''
    case 'polygon': return `M${attributes.points}Z`
    case 'polyline': return `M${attributes.points}`
    case 'line': return `M${at('x1')} ${at('y1')}L${at('x2')} ${at('y2')}`
    case 'circle':
    case 'ellipse': {
      const [rx, ry] = tag === 'circle' ? [at('r'), at('r')] : [at('rx'), at('ry')]
      const half = (width: number) => `a${rx} ${ry} 0 1 0 ${rounded(width)} 0`
      return `M${rounded(at('cx') - rx)} ${at('cy')}${half(2 * rx)}${half(-2 * rx)}Z`
    }
    case 'rect': {
      const [width, height] = [at('width'), at('height')]
      const rx = Math.min(at('rx', at('ry')), width / 2)
      const ry = Math.min(at('ry', at('rx')), height / 2)
      const [across, down] = [rounded(width - 2 * rx), rounded(height - 2 * ry)]
      const corner = (x: number, y: number) => rx > 0 && ry > 0 ? `a${rx} ${ry} 0 0 1 ${x} ${y}` : ''
      return `M${rounded(at('x') + rx)} ${at('y')}h${across}${corner(rx, ry)}v${down}${corner(-rx, ry)}h${-across}${corner(-rx, -ry)}v${-down}${corner(rx, -ry)}Z`
    }
    default: throw new Error(`${tag} is not a plain shape`)
  }
}

/**
 * The logo of an agent as drawing data, null when it has to give way to initials: it uses anything
 * but plain shapes of one colour, or a value the mark's schema refuses. The SVG itself comes from a
 * third party and goes no further than here.
 */
export function logoMark(svg: string): AgentMark | null {
  const paths: AgentMark['paths'] = []
  const colors = new Set<string | null>()
  // Black is what an SVG draws with unless told otherwise, and could not be seen on a dark theme.
  const addColor = (color: string) => colors.add(/^(?:currentcolor|black|#000|#000000)$/i.test(color) ? null : color)

  const styleOf = (attributes: Attributes, { paint, opacity, place }: Style): Style => {
    const unsupported = UNSUPPORTED.find((name) => attributes[name] !== undefined)
    if (unsupported) throw new Error(`${unsupported} is not supported`)
    return {
      paint: Object.fromEntries(INHERITED.map((name) => [name, attributes[name] === 'inherit' ? paint[name] : attributes[name] ?? paint[name]])),
      opacity: opacity * numberOf(attributes.opacity, 1),
      place: placeOf(place, attributes.transform),
    }
  }
  const draw = (nodes: Node[], inherited: Style): void => {
    for (const { ':@': attributes = {}, ...element } of nodes) {
      const [[tag, children]] = Object.entries(element) as [[string, Node[]]]
      if (SILENT.has(tag)) continue
      const style = styleOf(attributes, inherited)
      if (tag === 'g') draw(children, style)
      else drawShape(tag, attributes, style)
    }
  }
  const drawShape = (tag: string, attributes: Attributes, { paint, opacity, place }: Style): void => {
    const d = placed(outlineOf(tag, attributes), place)
    const { fill = 'black', stroke = 'none' } = paint
    const seen = (own: string | undefined) => {
      const value = opacity * numberOf(own, 1)
      return value < 1 && { opacity: value }
    }
    if (fill !== 'none' && tag !== 'line') {
      addColor(fill)
      paths.push({ d, ...seen(paint['fill-opacity']), ...(paint['fill-rule'] === 'evenodd' && { fillRule: 'evenodd' }) })
    }
    if (stroke !== 'none') {
      addColor(stroke)
      paths.push({ d, ...seen(paint['stroke-opacity']), strokeWidth: rounded(numberOf(paint['stroke-width'], 1) * Math.sqrt(Math.abs(place[0] * place[1]))) })
    }
  }

  try {
    const { svg: children, ':@': attributes = {} } = (parser.parse(svg) as Node[]).find((node) => node.svg)!
    draw(children as Node[], styleOf(attributes, { paint: {}, opacity: 1, place: [1, 1, 0, 0] }))
    const [color = null, ...others] = colors
    if (others.length > 0) return null
    const { viewBox = `0 0 ${attributes.width} ${attributes.height}` } = attributes
    return agentMarkSchema.safeParse({ viewBox: viewBox.trim().split(/[\s,]+/).join(' '), color, paths }).data ?? null
  } catch {
    // No image at all, or one of the refusals above.
    return null
  }
}
