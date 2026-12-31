import tseslint from 'typescript-eslint'
import { PHONE_FILES, phoneReader } from './phone.js'
import { curveAdvice, glyphAdvice, isClassList, isGlyph, isTime, offProperty, offScale, sizedForWide, timeAdvice } from './scale.js'

/**
 * The two lint rules that keep the interface on its scales and in its frame. `no-restricted-syntax`
 * could say most of the first, but not which branch only a phone runs, and it has a single severity
 * for everything it forbids.
 */

const tagOf = (element) => {
  const name = element.openingElement?.name ?? element.name
  return name.type === 'JSXMemberExpression' ? `${name.object.name}.${name.property.name}` : name.name
}
const attribute = (opening, name) => opening.attributes.find((one) => one.type === 'JSXAttribute' && one.name.name === name)
/** The attribute's own words: `role="tab"`, `role={'tab'}`. */
const wordsOf = (one) => (one?.value?.type === 'Literal' ? one.value.value : one?.value?.type === 'JSXExpressionContainer' && one.value.expression.type === 'Literal' ? one.value.expression.value : undefined)

/** Every string under a node: the pieces of one `cx(…)`, or of one `className`. */
function strings(node, found = []) {
  if (!node) return found
  if (node.type === 'Literal' && typeof node.value === 'string') found.push(node.value)
  if (node.type === 'TemplateLiteral') found.push(...node.quasis.map((one) => one.value.raw))
  if (node.type === 'JSXExpressionContainer') strings(node.expression, found)
  if (node.type === 'CallExpression') for (const one of node.arguments) strings(one, found)
  if (node.type === 'LogicalExpression') strings(node.right, found)
  if (node.type === 'ConditionalExpression') { strings(node.consequent, found); strings(node.alternate, found) }
  return found
}
function besides(node) {
  let whole = node
  while (/^(CallExpression|LogicalExpression|ConditionalExpression|TemplateLiteral)$/.test(whole.parent.type)) whole = whole.parent
  return whole === node ? [] : strings(whole)
}

const KEYS = /^(button|a|Link|NavLink|Button|IconButton|TooltipButton|PageKey|Pressable|RoundButton|\w+\.Trigger)$/
const FIELDS = /^(input|select|Select|ValueInput|PasswordField|PickerButton)$/
/** The element a string dresses, when it sits in that element's own `className`. */
function dressed(node) {
  for (let up = node.parent; up; up = up.parent) {
    if (up.type === 'JSXAttribute') return up.name.name === 'className' ? up.parent : null
    if (/^JSXElement$|Function|Statement$|Declaration$/.test(up.type)) return null
  }
  return null
}
const controlOf = (opening) => (!opening ? null : FIELDS.test(tagOf(opening)) ? 'field' : KEYS.test(tagOf(opening)) || wordsOf(attribute(opening, 'role')) === 'button' ? 'key' : null)

const CLASSES = /^(class|className|\w+Class(Name)?)$/
/**
 * Whether a string dresses something. What is compared, what names an attribute or a type and what a
 * script looks for in the page are only words; elsewhere than in a `className` or a `cx(…)`, a string
 * has to read as a class list.
 */
function isLook(node, text) {
  for (let child = node, up = node.parent; up; child = up, up = up.parent) {
    if (up.type === 'JSXAttribute') return CLASSES.test(up.name.name) || (!/^(data|aria)-|^(id|key|name|type|value|href|to)$/.test(up.name.name) && isClassList(text))
    if (up.type === 'BinaryExpression' && /^[!=]==?$/.test(up.operator)) return false
    if (/^(SwitchCase|TSLiteralType)$/.test(up.type) && (up.test ?? up.literal) === child) return false
    if (up.type === 'CallExpression' && up.callee !== child) {
      if (up.callee.name === 'cx') return true
      if (/^(querySelector(All)?|closest|matches|getElementsByClassName)$/.test(up.callee.property?.name)) return false
    }
    if (/Function|Statement$|Declaration$/.test(up.type)) break
  }
  return isClassList(text)
}

/** Marks and logos have the size of what they stand in; the star of a favourite is 10 on purpose. */
const NOT_A_GLYPH = /^(Logo|Project(Mark|Avatar)|TopicMark|TypingIndicator|QrCode|Star)$/
const STATES = /^(EmptyState|PageState|StateTile)$/

/** `const S = 15` of the same module, from where it is used. */
function constant(node, sourceCode) {
  for (let scope = sourceCode.getScope(node); scope; scope = scope.upper) {
    const found = scope.set.get(node.name)
    if (found) return found.defs[0]?.parent?.kind === 'const' ? found.defs[0].node.init : undefined
  }
}
/** Every value an attribute may give: `size={15}`, `size="15"`, `size={phone ? 18 : 15}`, `size={S}`, which keeps where it was `written`. */
function* values(node, sourceCode) {
  if (node?.type === 'JSXExpressionContainer') yield* values(node.expression, sourceCode)
  if (node?.type === 'Literal') yield node
  if (node?.type === 'ConditionalExpression') { yield* values(node.consequent, sourceCode); yield* values(node.alternate, sourceCode) }
  if (node?.type === 'LogicalExpression') yield* values(node.right, sourceCode)
  if (node?.type === 'Identifier') for (const one of values(constant(node, sourceCode), sourceCode)) yield Object.assign(Object.create(node), { value: one.value, written: one })
}
/** `fontSize: 15` as a stylesheet would say it. */
const NO_UNIT = /^(fontWeight|lineHeight|opacity)$/
const declared = (name, value) => [name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`), typeof value === 'number' && !NO_UNIT.test(name) ? `${value}px` : String(value)]

function report(context, hits) {
  if (hits.length === 0) return
  const { ast, visitorKeys } = context.sourceCode
  const onPhone = phoneReader(ast, visitorKeys)
  const seen = hits.filter(({ node }) => !onPhone(node) && !(node.written && onPhone(node.written)))
  const [held] = context.options
  // The figures of this file: what they count is kept for a reason (kept.js), so only a kind that rose is an error, and all of it is shown.
  const figures = held && (held[context.filename.replaceAll('\\', '/').split('/src/').at(-1)] ?? {})
  const rose = (kind) => !figures || seen.filter((hit) => hit.kind === kind).length > (figures[kind] ?? 0)
  for (const { node, loc, kind, text, instead } of seen) if (rose(kind)) context.report({ loc: loc ?? node.loc, messageId: kind, data: { text, instead } })
}
/** The baseline, for a run that must say nothing of what it counts. Without it, a rule says everything. */
const FIGURES = [{ type: 'object' }]
const messagesFor = (...kinds) => Object.fromEntries(kinds.map((kind) => [kind, '{{text}}: {{instead}}.']))

const scale = {
  meta: { type: 'suggestion', schema: FIGURES, messages: messagesFor('size', 'leading', 'weight', 'tracking', 'radius', 'height', 'icon', 'shadow', 'ink', 'strength', 'time', 'curve') },
  create(context) {
    const hits = []
    const { sourceCode } = context
    function words(node, text) {
      if (!/[a-z]/.test(text) || node.parent.type === 'ImportDeclaration') return
      if (isLook(node, text)) for (const hit of offScale(text, controlOf(dressed(node)), besides(node))) {
        const from = node.range[0] + 1 + hit.index
        hits.push({ ...hit, node, loc: { start: sourceCode.getLocFromIndex(from), end: sourceCode.getLocFromIndex(from + hit.text.length) } })
      }
      // A script cannot name a variable there: it writes the one curve in full.
      if (/cubic-bezier\((?!0\.32, 0\.72, 0, 1\))/.test(text) && !text.includes('[')) hits.push({ node, kind: 'curve', text: text.trim(), instead: curveAdvice('cubic-bezier(0.32, 0.72, 0, 1)') })
    }
    return {
      Literal(node) { if (typeof node.value === 'string') words(node, node.value) },
      TemplateElement(node) { words(node, node.value.raw) },
      JSXAttribute(node) {
        const { name } = node.name
        // An icon sized by its two sides; one beside the other counts once. A lone width is that of a box.
        const sides = name === 'width' && attribute(node.parent, 'height') && /^[A-Z]/.test(tagOf(node.parent))
        if ((name !== 'size' && !sides) || NOT_A_GLYPH.test(tagOf(node.parent))) return
        if (strings(attribute(node.parent, 'className')?.value).some(sizedForWide)) return
        // The tile of an empty state sizes its own icon.
        for (let up = node.parent.parent; up; up = up.parent) if (up.type === 'JSXElement' && STATES.test(tagOf(up))) return
        for (const one of values(node.value, sourceCode)) {
          const px = Number(one.value)
          if (px && !isGlyph(px)) hits.push({ node: one, kind: 'icon', text: `${name}={${px}}`, instead: glyphAdvice(px) })
        }
      },
      // `style={{ fontSize: 15 }}`, on one side of a condition as on the other.
      'JSXAttribute[name.name="style"] Property'(node) {
        if (node.computed || node.value.type === 'ArrowFunctionExpression') return
        for (const one of values(node.value, sourceCode)) {
          const [property, value] = declared(node.key.name ?? node.key.value, one.value)
          for (const [kind, instead] of offProperty(property, value)) hits.push({ node: one, kind, text: `${property}: ${value}`, instead })
        }
      },
      // `element.animate(…, { duration: 260 })`.
      CallExpression(node) {
        if (node.callee.property?.name !== 'animate') return
        for (const one of node.arguments.at(-1)?.properties ?? []) {
          if (one.key?.name === 'duration' && one.value.type === 'Literal' && !isTime(one.value.value)) hits.push({ node: one, kind: 'time', text: `duration: ${one.value.value}`, instead: timeAdvice((step) => step) })
        }
      },
      'Program:exit'() { report(context, hits) },
    }
  },
}

const EMPTY_KEY = /(^|\.)(empty([A-Z]\w*|\.\w+)?|none|noResults?|noMatch(es)?|nothing)$/
/** `{t('notes.empty')}` and nothing else. */
function saysEmpty(element) {
  const held = element.children.filter((child) => child.type !== 'JSXText' || child.value.trim())
  const says = (node) => (node.type === 'ConditionalExpression' ? says(node.consequent) && says(node.alternate)
    : node.type === 'CallExpression' && /^(t|translate)$/.test(node.callee.name) && EMPTY_KEY.test(String(node.arguments[0]?.value)))
  return held.length === 1 && held[0].type === 'JSXExpressionContainer' && says(held[0].expression)
}
/** A title among what an element holds, but not one of a part drawn inside it. */
const holds = (element, titles) => element.children.some((child) => child.type === 'JSXElement' && (titles.test(tagOf(child)) || (/^(div|span)$/.test(tagOf(child)) && holds(child, titles))))
/** What a strip looks like beside the navigation: `look={phone ? 'chips' : 'line'}` is a line there. */
function lookOf(opening) {
  const look = attribute(opening, 'look')
  if (!look) return ['line']
  const read = (node) => (node?.type === 'ConditionalExpression' ? [...read(node.consequent), ...read(node.alternate)] : [node?.value])
  return look.value.type === 'Literal' ? [look.value.value] : read(look.value.expression)
}
const classesOf = (opening, name = 'className') => ` ${strings(attribute(opening, name)?.value).join(' ')} `

const STATE = 'PageState, which says waiting, failed and empty in the same place, or its StateTile where nothing is asked'
const BAR = 'PageBar for a page, a tool of the panel or a part of either (`within`), Sheet.Header for a window'
const WINDOW = 'Sheet: it holds the keyboard, Back, the focus and the guard on typed text'
/** `inset-0`, or the same said side by side. */
const COVERS = [/ (inset-0|inset-x-0|left-0) /, / (inset-0|inset-x-0|right-0) /, / (inset-0|inset-y-0|top-0) /, / (inset-0|inset-y-0|bottom-0) /]
const frame = {
  meta: { type: 'suggestion', schema: FIGURES, messages: messagesFor('bar', 'tabs', 'state', 'window', 'foot', 'body') },
  create(context) {
    const hits = []
    return {
      ImportDeclaration(node) {
        if (/^@radix-ui\/react-(alert-)?dialog$/.test(node.source.value)) hits.push({ node, kind: 'window', text: node.source.value, instead: WINDOW })
      },
      JSXElement(node) {
        const { openingElement: opening } = node
        const tag = tagOf(opening)
        const classes = classesOf(opening)
        const role = wordsOf(attribute(opening, 'role'))
        const add = (kind, text, instead) => hits.push({ node: opening, kind, text, instead })
        const within = (name) => { for (let up = node.parent; up; up = up.parent) if (up.type === 'JSXElement' && tagOf(up) === name) return true }
        const ruled = / border-b(-\S+)? /.test(classes)
        if ((tag === 'header' && (ruled || / (page-bar|wall-head) /.test(classes))) || (tag !== 'header' && / page-bar /.test(classes))) add('bar', `<${tag}>`, BAR)
        // A line of a height of its own, with a title on it and a rule under it.
        else if (tag === 'div' && ruled && / flex /.test(classes) && / (min-)?h-\S+ /.test(classes) && holds(node, /^h[1-3]$/)) add('bar', '<div>', BAR)
        else if (tag === 'h1' && !within('header')) add('bar', '<h1>', 'PageBar, whose title is the h1 of the page and the name of its tab')
        else if (tag === 'header' && node.children.some(function title(child) { return child.type === 'JSXElement' && (tagOf(child) === 'h1' || child.children.some(title)) })) add('bar', '<header>', BAR)
        if (role === 'tablist') add('tabs', 'role="tablist"', 'the tabs of PageBar when they say where one is, Segmented when they choose what is shown')
        else if ((tag === 'TabStrip' && lookOf(opening).includes('line') && !within('PageTabs')) || tag === 'PageTabs') add('tabs', `<${tag}>`, 'the tabs of PageBar (`tabs`, `tab`, `onTab`)')
        if (tag === 'EmptyState') add('state', '<EmptyState>', STATE)
        else if (/^(p|li|div|span)$/.test(tag) && /text-ink-(faint|soft)|text-center/.test(classes) && saysEmpty(node)) add('state', `<${tag}>`, STATE)
        if (role === 'dialog' || role === 'alertdialog' || tag === 'dialog' || (/ fixed /.test(classes) && COVERS.every((side) => side.test(classes)))) add('window', `<${tag}>`, WINDOW)
        if (tag === 'footer' && / border-t /.test(classes)) add('foot', '<footer>', 'Sheet.Footer in a window, the foot of SettingsForm in a card')
        if ([classes, classesOf(opening, 'contentClassName')].some((list) => / mx-auto /.test(list) && / max-w-(\[|[2-7]xl )/.test(list))) add('body', `<${tag}>`, 'PageBody (`width="read | manage | survey"`)')
      },
      'Program:exit'() { report(context, hits) },
    }
  },
}

export const plugin = { rules: { scale, frame } }

const SOURCES = ['src/**/*.{ts,tsx}']
const languageOptions = {
  parser: tseslint.parser,
  parserOptions: { ecmaVersion: 'latest', sourceType: 'module', ecmaFeatures: { jsx: true } },
}

/**
 * Out of the frame by design: the parts themselves, the pages from before one is signed in or for
 * when nothing else can be shown, and four layers whose shape is their own (the picture viewer, the
 * lock of a voice call, the spotlight of the tour, the conversation grown from a wall card).
 */
const FRAMELESS = [
  'src/components/ui/**',
  'src/components/onboarding/**',
  'src/components/{EntryPage,ErrorBoundary,ServerUnreachable}.tsx',
  'src/routes/{LoginPage,LinkBrowserPage,McpConsentPage,OnboardingPage,DesignPage}.tsx',
  'src/components/{chat/ImageViewer,voice/PocketLock,welcome/InterfaceHighlight,wall/WallSession}.tsx',
]

/** Both rules and the files each reads. The ratchet runs this very list (count.js). */
export const scalesConfig = [
  {
    files: SOURCES,
    ignores: [...PHONE_FILES, 'src/lib/i18n/**'],
    languageOptions,
    plugins: { scales: plugin },
    rules: { 'scales/scale': 'warn' },
  },
  {
    files: SOURCES,
    ignores: [...PHONE_FILES, ...FRAMELESS],
    languageOptions,
    plugins: { scales: plugin },
    rules: { 'scales/frame': 'warn' },
  },
]

/** The same for `pnpm lint` and the editor: an error, and only where a file goes past its figures. */
export const guardedBy = (figures) => scalesConfig.map((config) => ({
  ...config,
  rules: Object.fromEntries(Object.keys(config.rules).map((rule) => [rule, ['error', figures]])),
}))
