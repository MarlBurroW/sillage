import { offDeclaration } from './scale.js'

/** The same scales read in a stylesheet, which the lint does not parse. */

/** A block only a phone or a finger meets: its values stay as they are. */
const PHONE = /max-(width|height):\s*(3\d|47)(\.\d+)?rem|max-width:\s*(6\d\d|7[0-6]\d)(\.\d+)?px|pointer:\s*coarse|@variant\s+(phone|sideways|cramped|kb|max-|pointer-coarse)|\[data-(screen|keyboard|cramped)|\.(phone|screen)-|\.sg-sheet(?!-)|\.sg-sheet-action/

/** `(min-width: 48rem) and (not (pointer: coarse))` is a computer. */
const NO_FINGER = /not\s*\(pointer:\s*coarse\)/g

/** Declarations of a sheet, each with the preludes it stands under. */
function* declarations(text) {
  // Blanked rather than removed, so that places in the file stay true.
  const plain = text.replace(/\/\*[\s\S]*?\*\/|"[^"\n]*"|'[^'\n]*'/g, (found) => found.replace(/[^\n]/g, ' '))
  const under = []
  let from = 0
  for (let at = 0, depth = 0; at < plain.length; at += 1) {
    const char = plain[at]
    if (char === '(') depth += 1
    if (char === ')') depth -= 1
    if (depth > 0 || !/[{};]/.test(char)) continue
    const piece = plain.slice(from, at)
    if (char === '{') under.push(text.slice(from, at).trim())
    else {
      const read = /^\s*([a-z-]+)\s*:\s*([\s\S]+)$/.exec(piece)
      if (read) yield { property: read[1], value: read[2].trim(), index: from + piece.search(/\S/), under }
      if (char === '}') under.pop()
    }
    from = at + 1
  }
}

/** What is off the scales in a stylesheet, as `{ kind, line, column, text, instead }`. */
export function offScaleCss(text) {
  const hits = []
  for (const { property, value, index, under } of declarations(text)) {
    if (under.some((prelude) => PHONE.test(prelude.replace(NO_FINGER, '')))) continue
    for (const [kind, instead] of offDeclaration(property, value, under)) {
      const before = text.slice(0, index)
      hits.push({ kind, line: before.split('\n').length, column: index - before.lastIndexOf('\n'), text: `${property}: ${value.replace(/\s+/g, ' ')}`, instead })
    }
  }
  return hits
}
