/**
 * The scales of the interface, and how to tell that a value written by hand is off them. One table
 * for the three that read it: the lint (plugin.js), the stylesheets (css.js) and the count per file
 * (count.js), so that a warning in the editor is exactly one in the ratchet.
 *
 * Only a value the eye can place is here: sizes, radii, heights of controls, glyphs, inks, times.
 * Spacing and widths are left to the parts, where most of it goes once a page is made of them.
 */

/** Size in px, class, and the line height that comes with it. */
const TYPE = [
  [11, 'text-11', '11/16'],
  [12, 'text-xs', '12/16'],
  [13, 'text-13', '13/20'],
  [14, 'text-sm', '14/20'],
  [16, 'text-base', '16/24'],
  [20, 'text-xl', '20/28'],
]
const RADII = [
  [4, 'rounded', 'a chip'],
  [6, 'rounded-sm', 'a 28 control or a row'],
  [8, 'rounded-md', 'a 36 control'],
  [12, 'rounded-lg', 'a card'],
  [16, 'rounded-xl', 'a window or the composer'],
]
/** 20 in the rail, 24 on the tiles of the agents. */
const GLYPHS = [[12], [14], [16], [18], [20], [24]]
const CONTROLS = [
  [28, '--sg-control-low', 'in columns, strips, panels and rows'],
  [36, '--sg-control', 'in bars, forms and windows'],
]
/** The four times of the interface, and the two of a wall card that grows and shrinks. */
const TIMES = [110, 120, 160, 200, 360, 460]

/** What each kind is about, for the summary of the command. */
export const KINDS = {
  size: 'text size off the scale',
  leading: 'line height set apart from the size',
  weight: 'weight other than 400, 500 and 600',
  tracking: 'letter spacing',
  radius: 'radius off the scale',
  height: 'control neither 28 nor 36 high',
  icon: 'glyph off the scale',
  shadow: 'shadow that is not a token',
  ink: 'words in an ink of their own',
  strength: 'tint or opacity of its own',
  time: 'duration off the scale',
  curve: 'curve of its own',
  bar: 'header drawn by hand',
  tabs: 'row of tabs drawn by hand',
  state: 'empty state drawn by hand',
  window: 'window drawn by hand',
  foot: 'foot drawn by hand',
  body: 'width of page set by hand',
}

/** The step a value stands on, or the one or two beside it. */
function near(px, steps) {
  const on = steps.find(([step]) => Math.abs(step - px) < 0.01)
  if (on) return [on]
  const under = steps.findLast(([step]) => step < px)
  const over = steps.find(([step]) => step > px)
  return [under, over].filter(Boolean)
}
const said = (px, steps, say) => near(px, steps).map(say).join(' or ')
const round = (px) => Math.round(px * 100) / 100

export const sizeAdvice = (px) => (px < 11
  ? 'nothing is under 11 (text-11, 11/16) but the count on a key'
  : said(px, TYPE, ([, name, both]) => `${name} (${both})`))
export const radiusAdvice = (px) => said(px, RADII, ([step, name, where]) => `${name} (${step}, ${where})`)
export const glyphAdvice = (px) => said(px, GLYPHS, ([step]) => `${step}`)
export const heightAdvice = (px) => `${said(px, CONTROLS, ([step, name, where]) => `h-(${name}) (${step}, ${where})`)}, which a finger gets larger`
export const SHADOW_ADVICE = 'shadow-card, shadow-float or shadow-pop (--sg-shadow-sm, md, lg)'
export const timeAdvice = (say) => `nothing for a colour, whose time is the default (120); ${say('in')} (160) to appear, ${say('out')} (110) to leave, ${say('move')} (200) to move`
export const curveAdvice = (own) => `ease-out to appear, ease-in to leave, ${own} to move`
export const WEIGHT_ADVICE = '400, 500 or 600 (font-normal, font-medium, font-semibold)'
export const inkAdvice = (ink) => `var(--sg-${ink}-text) for words and for icons up to 16; the plain colour is for dots, rims and larger icons`

export const isGlyph = (px) => px > 24 || GLYPHS.some(([step]) => step === px)
export const isType = (px) => TYPE.some(([step]) => Math.abs(step - px) < 0.01)
/** 10 is the menu's, 2 that of a line 4 high; 7, 11 and 15 stand inside the border of an 8, a 12 and a 16. */
const isOddRadius = (px) => [0, 2, 7, 10, 11, 15].includes(px) || px >= 99
export const isRadius = (px) => isOddRadius(px) || RADII.some(([step]) => Math.abs(step - px) < 0.01)
/** Past a second it is a pace, not a movement. */
export const isTime = (ms) => ms <= 1 || ms >= 1000 || TIMES.includes(Math.round(ms))
/** Under 25 a control is small on purpose, over 55 it is a line or a tile. */
export const isControl = (px) => px < 25 || px > 55 || px === 28 || px === 36

/** `0.6875rem`, `11px` or a number of Tailwind's quarter rems, in px. Null for what depends on something else. */
export function toPx(value) {
  const read = /^(-?[\d.]+)(px|rem)?$/.exec(value)
  if (!read) return null
  return round(Number(read[1]) * (read[2] === 'px' ? 1 : read[2] === 'rem' ? 16 : 4))
}

/** Splits a class list into its utilities: `md:hover:h-[calc(1px+2px)]` is `h-[calc(1px+2px)]` under `md` and `hover`. */
export function utilities(text) {
  return [...text.matchAll(/\S+/g)].map(({ 0: raw, index }) => {
    const parts = []
    let depth = 0
    let part = ''
    for (const char of raw) {
      if (char === '[' || char === '(') depth += 1
      if (char === ']' || char === ')') depth -= 1
      if (char === ':' && depth === 0) { parts.push(part); part = '' } else part += char
    }
    return { raw, index, variants: parts, name: part.replace(/^!|!$/g, '') }
  })
}

/** Only where a finger or a small screen is: those values stay as they are. */
const PHONE = /^(phone|sideways|cramped|kb|max-(xs|sm|md)|max-\[.*|(any-)?pointer-coarse|\[@media.*(coarse|max-width).*)$/
/** From a computer up: the same utility without it is then the phone's. */
const WIDE = /^(sm|md|roomy|pointer-fine)$/
/** `<Plus size={15} className="roomy:size-4" />`: the phone's glyph and the computer's. */
export const sizedForWide = (text) => utilities(text).some(({ name, variants }) => /^size-/.test(name) && variants.some((one) => WIDE.test(one)))
/** `hidden pointer-coarse:flex`: only a finger sees it. */
const onlyTouch = (all) => all.some(({ name, variants }) => name === 'hidden' && !variants.length)
  && all.some(({ name, variants }) => /^(inline-)?(flex|grid|block)$|^inline$/.test(name) && variants.some((one) => PHONE.test(one)))

const LENGTH = /(?<![\w.-])[\d.]+(?:px|rem)(?![\w-])/g
const INK = /^var\(--sg-(accent|caution|positive|critical|branch)\)( !important)?$/

/**
 * What is off the scale in one declaration, as `[kind, what to write instead]`: of a stylesheet, of an
 * inline style, or of a class that spells one out (`[font-size:15px]`). `under`: the preludes it stands
 * under in a stylesheet.
 */
export function offDeclaration(property, value, under = []) {
  switch (property) {
    // `700 13px/1.1 var(--font-sans)`: the weight stands before the size, and both are read.
    case 'font': {
      const [, before, size] = /^(.*?)((?<![\w.-])[\d.]+(?:px|rem)|\bvar\(|$)/.exec(value)
      return [...offDeclaration('font-size', size, under), ...before.split(/\s+/).flatMap((word) => offDeclaration('font-weight', word, under))]
    }
    case 'font-size': {
      const px = toPx(/^[\d.]+(?:px|rem)/.exec(value)?.[0] ?? '')
      // The count on a key is the one thing under 11.
      return px === null || isType(px) || (px === 10 && /count/.test(under.at(-1))) ? [] : [['size', sizeAdvice(px)]]
    }
    case 'font-weight': return /^(\d+|bold|bolder|lighter)$/.test(value) && !/^[456]00$/.test(value) ? [['weight', WEIGHT_ADVICE]] : []
    // .05em is that of a group's label.
    case 'letter-spacing': return /^(0|normal|inherit|0?\.05em|var\(.*)$/.test(value) ? [] : [['tracking', 'nothing: only the label of a group is spaced, by .05em']]
    case 'border-radius': {
      const off = (value.match(LENGTH) ?? []).map(toPx).filter((px) => !isRadius(px))
      return value.includes('calc(') || off.length === 0 ? [] : [['radius', radiusAdvice(off[0])]]
    }
    case 'box-shadow': {
      // Spread alone, without an offset or a blur, is a ring or the veil around a hole.
      const drawn = value.split(/,(?![^(]*\))/).filter((one) => !/^\s*(inset )?0 0 0 /.test(one))
      return drawn.some((one) => /#[\da-f]{3}|\b(rgb|hsl|black)\b/i.test(one)) ? [['shadow', SHADOW_ADVICE]] : []
    }
    case 'color': {
      const ink = INK.exec(value)
      // Icons picked by their width are the large ones, which keep the plain colour.
      return ink && !under.some((prelude) => /svg.*\[width/.test(prelude)) ? [['ink', inkAdvice(ink[1])]] : []
    }
    case 'transition':
    case 'transition-duration':
    case 'animation':
    case 'animation-duration': {
      const hits = []
      // One hit a movement, whose first time is its length and whose second is a wait. What turns for
      // as long as something works has a pace of its own.
      const each = value.split(/,(?![^(]*\))/).filter((one) => !/infinite/.test(one))
      if (each.some((one) => { const time = /(?<![\w.-])([\d.]+)(ms|s)\b/.exec(one); return time && !isTime(Number(time[1]) * (time[2] === 's' ? 1000 : 1)) })) hits.push(['time', timeAdvice((step) => `var(--sg-t-${step})`)])
      if (each.some((one) => /cubic-bezier\(/.test(one))) hits.push(['curve', curveAdvice('var(--sg-ease)')])
      return hits
    }
    default: return []
  }
}

/** Utilities of one plain word: they make a class list only in company. */
const ALONE = /^(flex|grid|block|inline|contents|hidden|table|fixed|absolute|relative|sticky|static|isolate|truncate|uppercase|lowercase|capitalize|italic|underline|border|rounded|shadow|outline|ring|grow|shrink|invisible|visible|transition|transform|group|peer)$/
/**
 * Whether a string found away from any `className` is a class list: a constant, a table of looks. Words
 * of a sentence and names of things ('shadow', 'rounded') are not, even with a utility among them.
 */
export function isClassList(text) {
  const all = utilities(text)
  const joined = all.filter(({ raw }) => /^!?-?[a-z@[][\w@.-]*(-|:|\[)\S/.test(raw)).length
  const alone = all.filter(({ name }) => ALONE.test(name)).length
  return (joined > 0 || alone > 1) && (joined + alone) * 2 >= all.length
}

/** The same, where a line height is read too: a class or an inline style has the size to bring it. */
export const offProperty = (property, value) => (property === 'line-height'
  ? /^[\d.]/.test(value) ? [['leading', LEADING_ADVICE]] : []
  : offDeclaration(property, value))

const GROUPS = [
  ['size', /^(text-(\[(length:)?[\d.]+(px|rem|em)\]|[23]xs|xs|sm|base|lg|\d?xl|1[13])(\/.+)?|\[font-size:.+)$/],
  ['leading', /^leading-/],
  ['weight', /^font-(thin|extralight|light|normal|medium|semibold|bold|extrabold|black)$/],
  ['tracking', /^tracking-/],
  ['radius', /^(rounded(-|$)|\[border-radius:)/],
  ['height', /^(min-h|h|size)-/],
  ['shadow', /^shadow(-|$)/],
  ['time', /^duration-/],
  ['strength', /^opacity-/],
]
const groupOf = (name) => GROUPS.find(([, shape]) => shape.test(name))?.[0]

const LEADING_ADVICE = 'nothing: the size brings its line height'
const LARGE_TEXT = { '3xs': 10, '2xs': 11, lg: 18, '2xl': 24, '3xl': 30, '4xl': 36, '5xl': 48, '6xl': 60 }
const LARGE_RADIUS = { '2xl': 16, '3xl': 24, '4xl': 32 }
const inside = (name, prefix) => name.slice(prefix.length).replace(/^\[(length:)?|\]$/g, '')

/** What is off the scale in one utility, as `[kind, what to write instead]`. */
function read({ name, variants }, control) {
  let found
  if ((found = /^\[([a-z-]+):(.+)\]$/.exec(name))) return offProperty(found[1], found[2].replaceAll('_', ' '))[0] ?? null
  // `text-sm/6`: a size and a line height of its own in one word.
  if ((found = /^text-(\[(?:length:)?[^\]]+\]|[23]xs|xs|sm|base|lg|\d?xl|1[13])(\/.+)?$/.exec(name))) {
    // Written between brackets, even a step of the scale leaves its line height behind.
    const px = found[1].startsWith('[') ? toPx(inside(found[1], '')) : LARGE_TEXT[found[1]] ?? null
    if (px !== null) return ['size', sizeAdvice(px)]
    if (/^\[(length:)?calc\((?!.*var\()/.test(found[1])) return ['size', 'a step of the scale']
    if (found[2] && !found[2].includes('--')) return ['leading', LEADING_ADVICE]
    return null
  }
  if (/^leading-(none|tight|snug|normal|relaxed|loose|\d|\[)/.test(name) && !name.includes('--')) return ['leading', LEADING_ADVICE]
  if (/^font-(thin|extralight|light|bold|extrabold|black)$/.test(name)) return ['weight', WEIGHT_ADVICE]
  if (/^-?tracking-(tight(er)?|wide(r|st)?|\[)/.test(name)) return ['tracking', 'nothing: only the label of a group is spaced, by its part']
  if ((found = /^rounded(?:-[a-z]{1,2})?-([234]xl)$/.exec(name))) return ['radius', radiusAdvice(LARGE_RADIUS[found[1]])]
  if ((found = /^rounded(?:-[a-z]{1,2})?-\[([\d.]+(?:px|rem))\]$/.exec(name))) return isOddRadius(toPx(found[1])) ? null : ['radius', radiusAdvice(toPx(found[1]))]
  if (/^shadow(-(2xs|xs|sm|md|lg|xl|2xl|inner))?$/.test(name)) return ['shadow', SHADOW_ADVICE]
  // A line or a ring drawn as a shadow has no blur: it is a border that takes no room.
  if (/^shadow-\[(?!(inset_)?(0_){2,3}[\d.]+px|(inset_)?0_-?1px_0_)/.test(name)) return ['shadow', SHADOW_ADVICE]
  if ((found = /^duration-\[?(\d+)(?:ms)?\]?$/.exec(name))) return isTime(Number(found[1])) ? null : ['time', timeAdvice((step) => `duration-${step}`)]
  if (/^ease-(in-out$|\[(?!var))/.test(name)) return ['curve', curveAdvice('ease-move')]
  if (/^text-ink-faint\/\d+$/.test(name)) return ['ink', 'text-ink-faint as it is: fainter, it is no longer read']
  if (/^text-(\[(#|rgb|hsl|oklch)|(white|black)$|(red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose|slate|gray|zinc|neutral|stone)-\d)/.test(name)) return ['ink', 'an ink of the theme (text-ink, text-ink-soft, text-ink-faint)']
  if ((found = /^opacity-(\d+)$/.exec(name)) && variants.some((variant) => /disabled/.test(variant))) return found[1] === '45' ? null : ['strength', 'opacity-45, everywhere what is off']
  if ((found = /^bg-accent-wash\/(\d+)$/.exec(name))) return found[1] === '55' || found[1] === '75' ? null : ['strength', 'bg-accent-wash/55 for what is selected, /75 under the pointer']
  if ((found = /^size-(\[[\d.]+(?:px|rem)\]|[\d.]+)$/.exec(name)) && !control) {
    const px = toPx(inside(name, 'size-'))
    // Under 11 it is a dot, not a glyph.
    return px === null || px < 11 || isGlyph(px) ? null : ['icon', glyphAdvice(px)]
  }
  if (control && (found = /^(?:min-h|h|size)-(\[[\d.]+(?:px|rem)\]|[\d.]+)$/.exec(name))) {
    const px = toPx(found[1].replace(/^\[|\]$/g, ''))
    return px === null || isControl(px) ? null : ['height', heightAdvice(px)]
  }
  return null
}

/** A control as wide as what holds it is a line, whose height its list decides. */
const LINE = /^(w-full|flex-1|grow|self-stretch|text-left|justify-(start|between))$/

/**
 * What is off the scale in a class list, as `{ kind, index, text, instead }`. `control`: the list
 * dresses a button, a link or a field, whose heights are then read too. `beside`: the other lists of
 * the same element, where the value a computer takes may stand (`cx('text-lg', 'roomy:text-sm')`).
 */
export function offScale(text, control = null, beside = []) {
  const all = utilities(text)
  if (onlyTouch(all)) return []
  // `disabled:opacity-60 roomy:disabled:opacity-45`: beside it is the same utility in the same state.
  const inState = (name, variants) => [groupOf(name), ...variants.filter((one) => !WIDE.test(one)).sort()].join(' ')
  const wide = new Set([text, ...beside].flatMap(utilities)
    .filter(({ variants }) => variants.some((one) => WIDE.test(one)))
    .map(({ name, variants }) => inState(name, variants)))
  const measured = control === 'field' || (control === 'key' && !all.some(({ name }) => LINE.test(name))) ? control : null
  const hits = []
  for (const one of all) {
    if (one.variants.some((variant) => PHONE.test(variant))) continue
    const found = read(one, measured)
    if (!found) continue
    const group = groupOf(one.name)
    if (group && (wide.has(group) || wide.has(inState(one.name, one.variants))) && !one.variants.some((variant) => WIDE.test(variant))) continue
    hits.push({ kind: found[0], index: one.index, text: one.raw, instead: found[1] })
  }
  return hits
}
