/**
 * What a key press means, whatever the keyboard it comes from. Kept apart from what the shortcuts
 * do (lib/shortcuts.ts), so that a part of the interface can read a key without knowing the others.
 */

/** Macs and iPads alike: a keyboard with ⌘, whose Ctrl belongs to the system's own text editing. */
export const APPLE_KEYS = typeof navigator !== 'undefined' && navigator.userAgent.includes('Mac')

/** The keys as they are printed: the same words in every language on a Mac, not elsewhere. */
export const MOD = APPLE_KEYS ? '⌘' : 'Ctrl'

/** The parts of a `KeyboardEvent` read here: React's own event has them too. */
export interface PressedKey {
  key: string
  code?: string
  metaKey: boolean
  ctrlKey: boolean
  altKey: boolean
  shiftKey: boolean
}

/**
 * The platform's modifier, and it alone. On a Mac ⌃K cuts to the end of the line, ⌃F and ⌃B move by
 * one character: a shortcut that answered to them would take them away from every field.
 */
export function modPressed(event: Pick<PressedKey, 'metaKey' | 'ctrlKey'>, apple = APPLE_KEYS): boolean {
  return apple ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey
}

/** No modifier that would make another command of the key; Shift is left to the caller. */
export function bare(event: PressedKey): boolean {
  return !event.metaKey && !event.ctrlKey && !event.altKey
}

/**
 * The key by its character, in lower case. A letter typed in another alphabet falls back to where
 * the key is, as every application does: ⌘K stays under the same finger on a Cyrillic keyboard.
 * Where a layout has Latin letters, its own win: on AZERTY, A is where QWERTY has Q.
 */
export function keyOf(event: PressedKey): string {
  const key = event.key.toLowerCase()
  const place = /^Key([A-Z])$/.exec(event.code ?? '')?.[1]
  if (place && key.length === 1 && !/^[a-z]$/.test(key) && !/[!-~]/.test(key)) return place.toLowerCase()
  // French Macs may name the unshifted key while ⌘ is held: ⇧; is how that layout writes a full stop.
  if (key === ';' && event.shiftKey && event.code === 'Comma') return '.'
  return key
}

/**
 * The digit under the finger, 1 to 9, or null. The top row of AZERTY gives « & é " » without Shift:
 * asking for Shift there would make « 1 2 3 » two keys each.
 */
export function digitOf(event: PressedKey): number | null {
  if (!bare(event)) return null
  if (/^[1-9]$/.test(event.key)) return Number(event.key)
  const place = event.shiftKey ? undefined : /^Digit([1-9])$/.exec(event.code ?? '')?.[1]
  return place ? Number(place) : null
}

/**
 * Which way a size goes: « + » is read with or without the Shift a layout asks for it, « = » is the
 * same key on QWERTY, and 0 is under the finger on AZERTY too, where its key gives « à ». Null for
 * any other key, and « _ », which a shell reads as « undo ».
 */
export function zoomOf(event: PressedKey): 1 | -1 | 0 | null {
  if (event.key === '0' || (event.code === 'Digit0' && !event.shiftKey)) return 0
  if (event.key === '+' || (event.key === '=' && event.code !== 'Digit0')) return 1
  return event.key === '-' ? -1 : null
}

/** The menu of what has the focus: its own key, or ⇧F10 on keyboards without it. */
export function asksMenu(event: PressedKey): boolean {
  return event.key === 'ContextMenu' || (event.key === 'F10' && event.shiftKey && bare(event))
}

/** Writing somewhere: a key without a modifier is a character there. */
export function typing(target: EventTarget | null): boolean {
  return target instanceof HTMLElement && (target.isContentEditable
    || (target.matches('input, textarea, select') && !target.matches('[type=checkbox], [type=radio], [type=button], [type=submit], [type=range], [type=color], [type=file]')))
}

/** A shell and an editor have a meaning of their own for almost every key: Ctrl B in tmux, Alt ↑ moves a line. */
export function ownsKeys(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest('.xterm, .cm-editor') !== null
}
