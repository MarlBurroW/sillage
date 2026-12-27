import type { InputHTMLAttributes } from 'react'

/**
 * What a field takes, which decides the keyboard a phone or tablet shows and what it may change in
 * the text. Left to itself iOS capitalises the first letter, corrects a branch name into a word and
 * turns `--` into a dash, in a command as in a sentence.
 *
 * - `prose`: a sentence or a title, where that help is welcome.
 * - `code`: a command, a path, a branch, an identifier, a pattern: kept as typed.
 * - `search`: words looked for as typed; Return searches, and lowers the keyboard over the results.
 * - `url`: an address, with its slash and its dot at hand.
 * - `number`: digits.
 * - `token`: a key, a password or a code that is pasted, and that ends the form.
 */
export type FieldKind = 'prose' | 'code' | 'search' | 'url' | 'number' | 'token'

export type FieldAttributes = Pick<
  InputHTMLAttributes<HTMLInputElement>,
  'autoCapitalize' | 'autoCorrect' | 'spellCheck' | 'autoComplete' | 'inputMode' | 'enterKeyHint'
>

const AS_TYPED: FieldAttributes = { autoCapitalize: 'none', autoCorrect: 'off', spellCheck: false, autoComplete: 'off' }

const ATTRIBUTES: Record<FieldKind, FieldAttributes> = {
  prose: {},
  code: AS_TYPED,
  search: { ...AS_TYPED, enterKeyHint: 'search' },
  url: { ...AS_TYPED, inputMode: 'url' },
  number: { autoComplete: 'off', inputMode: 'numeric' },
  token: { ...AS_TYPED, enterKeyHint: 'done' },
}

/** To spread on an `<input>` or a `<textarea>` before its own attributes, which win. */
export function fieldAttributes(kind: FieldKind): FieldAttributes {
  return ATTRIBUTES[kind]
}

/**
 * The kind a type of input already says, so that `type="url"` is enough. A password is not taken for
 * a `token`: a form that changes one has several, and only the last ends it.
 */
const KIND_OF_TYPE: Partial<Record<string, FieldKind>> = { number: 'number', url: 'url', search: 'search', password: 'code' }

export function kindOfType(type: string | undefined): FieldKind {
  return KIND_OF_TYPE[type ?? ''] ?? 'prose'
}

/**
 * The keypad of a number: digits alone for whole counts, with the decimal separator otherwise.
 * Neither has a minus sign on iOS, so a number that may be negative keeps the keyboard of its type.
 */
export function numberKeypad(step: number | string | undefined, min: number | string | undefined): 'numeric' | 'decimal' | undefined {
  if (min === undefined || Number(min) < 0) return undefined
  return Number.isInteger(Number(step ?? 1)) ? 'numeric' : 'decimal'
}
