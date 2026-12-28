/**
 * Which part of a file only a phone runs. The phone keeps its own sizes and its own parts, so what
 * is drawn for it is no business of the desktop scales, wherever it is written: in a branch of
 * `usePhoneLayout()`, after `if (!phone) return`, in a part of `components/phone`, or in a component
 * of the file that only such a branch draws.
 */

/** Files a phone alone opens. The rest of a shared file is told apart by `phoneReader`. */
export const PHONE_FILES = [
  'src/components/phone/**',
  'src/components/PhoneKit.tsx',
  'src/**/Phone[A-Z]*.tsx',
  'src/components/ui/ScreenHeader.tsx',
  // The bottom sheet under a finger, and the on-screen keyboard.
  'src/lib/{use-sheet-drag,viewport}.ts',
]
export const PHONE_STYLES = /(^|\/)(phone[\w-]*|touch)\.css$/

const NEITHER = { yes: null, no: null }
const PHONE = { yes: 'phone', no: 'desk' }
const DESK = { yes: 'desk', no: 'phone' }
const swap = ({ yes, no }) => ({ yes: no, no: yes })

/** `(max-width: 639px)`, `(max-width: 47.99rem)`: under the width of the phone layout. */
function readQuery(query) {
  if (/pointer:\s*coarse/.test(query)) return PHONE
  const width = /(max|min)-width:\s*([\d.]+)(px|rem)/.exec(query)
  if (!width) return NEITHER
  const px = Number(width[2]) * (width[3] === 'rem' ? 16 : 1)
  if (width[1] === 'max') return px < 768 ? PHONE : NEITHER
  return px === 768 ? DESK : NEITHER
}

export function visit(node, keys, enter) {
  enter(node)
  for (const key of keys[node.type] ?? []) {
    const child = node[key]
    if (Array.isArray(child)) { for (const one of child) if (one) visit(one, keys, enter) } else if (child) visit(child, keys, enter)
  }
}

const isFunction = (node) => /^(FunctionDeclaration|FunctionExpression|ArrowFunctionExpression)$/.test(node.type)
const nameOf = (tag) => (tag.type === 'JSXMemberExpression' ? nameOf(tag.object) : tag.name)
/** A component or helper of the module: its name, for `function X` as for `const X = () =>`. */
const functionName = (node) => node.id?.name ?? (node.parent?.type === 'VariableDeclarator' ? node.parent.id.name : undefined)

/** `if (…) return …`: what follows runs only when the test fails. */
function leaves(statement) {
  const last = statement?.type === 'BlockStatement' ? statement.body.at(-1) : statement
  return last?.type === 'ReturnStatement' || last?.type === 'ThrowStatement' || last?.type === 'ContinueStatement'
}

/** Reads a whole file once, then says of any node whether only a phone gets there. */
export function phoneReader(program, keys) {
  const known = new Map()
  const drawn = new Set()
  const uses = new Map()
  const exported = new Set()

  function test(node) {
    switch (node?.type) {
      case 'Identifier': return known.get(node.name) ?? (node.name === 'phone' ? PHONE : NEITHER)
      // What a part of the kit tells the ones it holds: `panel?.phone`.
      case 'MemberExpression': return node.property.name === 'phone' ? PHONE : NEITHER
      case 'ChainExpression': return test(node.expression)
      case 'CallExpression': {
        const callee = node.callee.name
        if (callee === 'usePhoneLayout') return PHONE
        if (callee === 'useMediaQuery' && node.arguments[0]?.type === 'Literal') return readQuery(String(node.arguments[0].value))
        return NEITHER
      }
      case 'BinaryExpression': {
        // The two contexts that only a phone's screen gives.
        const call = node.left
        const given = call.type === 'CallExpression' && node.right.type === 'Literal' && node.right.value === null
          && (call.callee.name === 'usePhonePanel' || (call.callee.name === 'useContext' && call.arguments[0]?.name === 'MessageMenuContext'))
        return !given ? NEITHER : node.operator === '!==' ? PHONE : DESK
      }
      case 'UnaryExpression': return node.operator === '!' ? swap(test(node.argument)) : NEITHER
      case 'LogicalExpression': {
        const [left, right] = [test(node.left), test(node.right)]
        const both = (a, b) => (a === b ? a : null)
        if (node.operator === '&&') return { yes: left.yes ?? right.yes, no: both(left.no, right.no) }
        if (node.operator === '||') return { yes: both(left.yes, right.yes), no: left.no ?? right.no }
        return NEITHER
      }
      default: return NEITHER
    }
  }

  visit(program, keys, (node) => {
    if (node.type === 'ImportDeclaration' && /\/phone\//.test(node.source.value)) for (const one of node.specifiers) drawn.add(one.local.name)
    if (node.type === 'VariableDeclarator' && node.id.type === 'Identifier' && node.init) {
      const read = test(node.init)
      if (read.yes || read.no) known.set(node.id.name, read)
    }
    if (node.type === 'ExportNamedDeclaration') {
      const { declaration } = node
      for (const name of [declaration?.id?.name, ...(declaration?.declarations ?? []).map((one) => one.id.name), ...node.specifiers.map((one) => one.local.name)]) if (name) exported.add(name)
    }
    if (node.type === 'ExportDefaultDeclaration') exported.add(node.declaration.id?.name ?? node.declaration.name)
    if ((node.type === 'Identifier' || node.type === 'JSXIdentifier') && /^[A-Z]/.test(node.name)) {
      const { parent } = node
      const declares = parent?.id === node || parent?.type.startsWith('Import') || parent?.type === 'JSXClosingElement'
      if (!declares) uses.set(node.name, [...(uses.get(node.name) ?? []), node])
    }
  })

  const settled = new Map()
  /** A component, or a constant in capitals, that only phone branches of this file use. */
  function ownedByPhone(name) {
    if (!settled.has(name)) {
      settled.set(name, false)
      const all = exported.has(name) ? [] : uses.get(name) ?? []
      settled.set(name, all.length > 0 && all.every(onPhone))
    }
    return settled.get(name)
  }

  function onPhone(node) {
    for (let child = node, up = node.parent; up; child = up, up = up.parent) {
      if (up.type === 'ConditionalExpression' || up.type === 'IfStatement') {
        if (child === up.consequent && test(up.test).yes === 'phone') return true
        if (child === up.alternate && test(up.test).no === 'phone') return true
      }
      if (up.type === 'LogicalExpression' && child === up.right) {
        const left = test(up.left)
        if ((up.operator === '&&' ? left.yes : left.no) === 'phone') return true
      }
      if (up.type === 'BlockStatement') {
        for (const before of up.body) {
          if (before === child) break
          if (before.type === 'IfStatement' && !before.alternate && leaves(before.consequent) && test(before.test).no === 'phone') return true
        }
      }
      if (up.type === 'JSXElement') {
        const tag = nameOf(up.openingElement.name)
        if (drawn.has(tag) || /^(Phone[A-Z]|Screen([A-Z]|$))/.test(tag)) return true
      }
      if (up.type === 'JSXAttribute' && up.name.name === 'phone') return true
      if (up.type === 'Property' && child === up.value && up.key.name === 'phone') return true
      // `const PHONE_ROW = 'text-lg'`, which only such a branch puts on.
      if (up.type === 'VariableDeclarator' && up.parent.parent?.type === 'Program' && ownedByPhone(up.id.name)) return true
      if (isFunction(up)) {
        const name = functionName(up)
        if (name && (/^Phone[A-Z]|[a-z]Phone([A-Z]|$)/.test(name) || (/^[A-Z]/.test(name) && ownedByPhone(name)))) return true
      }
    }
    return false
  }

  return onPhone
}
