import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { translate, useTranslate, type MessageKey } from './i18n'
import { APPLE_KEYS, asksMenu, bare, digitOf, keyOf, MOD, modPressed, ownsKeys, typing, type PressedKey } from './keys'

/**
 * Every shortcut of the interface: how it is written, what it is called, which key press is one of
 * them and when it must stay silent. The shell answers the ones that work anywhere
 * (components/ShortcutsHost.tsx); a page answers its own through `answers`, never by reading the
 * keys itself: which modifier counts, and what an open window or a terminal keeps, is decided here.
 */

export { MOD }

/** Where the list of shortcuts puts it. */
export type ShortcutPlace = 'everywhere' | 'conversation' | 'terminal' | 'lists' | 'windows'

export type ShortcutId =
  | 'palette'
  | 'newConversation'
  | 'stepSession'
  | 'nextWaiting'
  | 'toggleColumn'
  | 'togglePanel'
  | 'regions'
  | 'openMenu'
  | 'settings'
  | 'help'
  | 'focusComposer'
  | 'stopTurn'
  | 'find'
  | 'goToRequest'
  | 'pickAnswer'
  | 'scrollThread'
  | 'terminalCopy'
  | 'terminalPaste'
  | 'terminalInterrupt'
  | 'terminalSearch'
  | 'terminalZoom'
  | 'terminalLink'
  | 'terminalLeave'
  | 'moveInList'
  | 'openLine'
  | 'openAside'
  | 'save'
  | 'runAction'
  | 'leaveLayer'

/** A key as it is printed: the ones that change with the platform or the language by name, the others as they are. */
type Cap = 'mod' | 'control' | 'shift' | 'alt' | 'escape' | 'enter' | 'click' | (string & {})

export interface Shortcut {
  id: ShortcutId
  place: ShortcutPlace
  /** As they are printed, side by side. */
  keys: readonly Cap[]
  /** The combinations that do it, where `keys` is not one of them: several of the same kind, or none: a key pressed twice, a click. */
  ways?: readonly (readonly Cap[])[]
  label: MessageKey
}

/**
 * In the order the list shows them. Browser-reserved combos (Ctrl N, T, W) and the desktop window's
 * Alt ←/→ stay free.
 */
export const SHORTCUTS: readonly Shortcut[] = [
  { id: 'palette', place: 'everywhere', keys: ['mod', 'K'], label: 'shortcuts.palette' },
  { id: 'newConversation', place: 'everywhere', keys: ['mod', 'shift', 'O'], label: 'shortcuts.newConversation' },
  { id: 'stepSession', place: 'everywhere', keys: ['alt', '↑', '↓'], ways: [['alt', '↑'], ['alt', '↓']], label: 'shortcuts.stepSession' },
  { id: 'nextWaiting', place: 'everywhere', keys: ['mod', 'J'], label: 'shortcuts.nextWaiting' },
  { id: 'toggleColumn', place: 'everywhere', keys: ['mod', 'B'], label: 'shortcuts.toggleColumn' },
  { id: 'togglePanel', place: 'everywhere', keys: ['mod', '.'], label: 'shortcuts.togglePanel' },
  { id: 'regions', place: 'everywhere', keys: ['F6'], label: 'shortcuts.regions' },
  { id: 'openMenu', place: 'everywhere', keys: ['shift', 'F10'], label: 'shortcuts.openMenu' },
  { id: 'settings', place: 'everywhere', keys: ['mod', ','], label: 'shortcuts.settings' },
  { id: 'help', place: 'everywhere', keys: ['?'], label: 'shortcuts.help' },
  { id: 'focusComposer', place: 'conversation', keys: ['/'], label: 'shortcuts.focusComposer' },
  { id: 'stopTurn', place: 'conversation', keys: ['escape', 'escape'], ways: [], label: 'shortcuts.stopTurn' },
  { id: 'find', place: 'conversation', keys: ['mod', 'F'], label: 'shortcuts.find' },
  { id: 'goToRequest', place: 'conversation', keys: ['↑'], label: 'shortcuts.goToRequest' },
  { id: 'pickAnswer', place: 'conversation', keys: ['1', '2', '3'], ways: [['1'], ['2'], ['3']], label: 'shortcuts.pickAnswer' },
  { id: 'scrollThread', place: 'conversation', keys: ['pageUp', 'pageDown'], ways: [['pageUp'], ['pageDown']], label: 'shortcuts.scrollThread' },
  // A shell keeps its own keys: Ctrl C stops a command there, and copying is asked for otherwise.
  { id: 'terminalCopy', place: 'terminal', keys: APPLE_KEYS ? ['mod', 'C'] : ['mod', 'shift', 'C'], label: 'shortcuts.terminalCopy' },
  { id: 'terminalPaste', place: 'terminal', keys: ['mod', 'V'], label: 'shortcuts.terminalPaste' },
  { id: 'terminalInterrupt', place: 'terminal', keys: ['control', 'C'], label: 'shortcuts.terminalInterrupt' },
  { id: 'terminalSearch', place: 'terminal', keys: ['mod', 'shift', 'F'], label: 'shortcuts.terminalSearch' },
  { id: 'terminalZoom', place: 'terminal', keys: ['mod', '+', '−', '0'], ways: [['mod', '+'], ['mod', '-'], ['mod', '0']], label: 'shortcuts.terminalZoom' },
  // A click on a local address opens the preview beside the conversation.
  { id: 'terminalLink', place: 'terminal', keys: ['mod', 'click'], ways: [], label: 'shortcuts.terminalLink' },
  // Tab and F6 are the shell's: without a mouse, this is the only way out.
  { id: 'terminalLeave', place: 'terminal', keys: ['shift', 'F6'], label: 'shortcuts.terminalLeave' },
  { id: 'moveInList', place: 'lists', keys: ['↑', '↓'], ways: [['↑'], ['↓']], label: 'shortcuts.moveInList' },
  { id: 'openLine', place: 'lists', keys: ['enter'], label: 'shortcuts.openLine' },
  { id: 'openAside', place: 'lists', keys: ['mod', 'enter'], label: 'shortcuts.openAside' },
  { id: 'save', place: 'windows', keys: ['mod', 'S'], label: 'shortcuts.save' },
  { id: 'runAction', place: 'windows', keys: ['mod', 'enter'], label: 'shortcuts.runAction' },
  { id: 'leaveLayer', place: 'windows', keys: ['escape'], label: 'shortcuts.leaveLayer' },
]

/** Told at draw time: Shift is « Maj » in French, and the language changes without a reload. */
export function capOf(key: Cap, apple = APPLE_KEYS): string {
  switch (key) {
    case 'mod': return apple ? '⌘' : 'Ctrl'
    // The one a Mac has beside ⌘: a shell reads it there as everywhere else.
    case 'control': return apple ? '⌃' : 'Ctrl'
    case 'shift': return apple ? '⇧' : translate('shortcuts.key.shift')
    case 'alt': return apple ? '⌥' : 'Alt'
    case 'escape': return translate('shortcuts.key.escape')
    case 'enter': return '⏎'
    case 'click': return translate('shortcuts.key.click')
    case 'pageUp': return translate('shortcuts.key.pageUp')
    case 'pageDown': return translate('shortcuts.key.pageDown')
    default: return key
  }
}

const byId = new Map(SHORTCUTS.map((shortcut) => [shortcut.id, shortcut]))

/** A shortcut's caps, a space between two: what a tooltip's `shortcut` takes. */
export function shortcutKeys(id: ShortcutId): string {
  return byId.get(id)!.keys.map((key) => capOf(key)).join(' ')
}

/**
 * The same for `aria-keyshortcuts`, which names keys in one way for every reader and every language:
 * « + » between the keys of one combination, a space between two that do the same. Nothing for a key
 * pressed twice, which it has no way to say.
 */
export function ariaKeys(id: ShortcutId): string | undefined {
  const named: Record<string, string> = { mod: APPLE_KEYS ? 'Meta' : 'Control', control: 'Control', shift: 'Shift', alt: 'Alt', escape: 'Escape', enter: 'Enter', pageUp: 'PageUp', pageDown: 'PageDown', '↑': 'ArrowUp', '↓': 'ArrowDown' }
  const { keys, ways = [keys] } = byId.get(id)!
  return ways.map((way) => way.map((key) => named[key] ?? key).join('+')).join(' ') || undefined
}

/** Which key press is which shortcut. Shift is allowed where the layout needs it: on AZERTY, '.', '/' and '?' are all shifted. */
const PRESSES: { [id in ShortcutId]?: (event: PressedKey, apple: boolean) => boolean } = {
  palette: (event, apple) => modPressed(event, apple) && !event.altKey && !event.shiftKey && keyOf(event) === 'k',
  find: (event, apple) => modPressed(event, apple) && !event.altKey && !event.shiftKey && keyOf(event) === 'f',
  newConversation: (event, apple) => modPressed(event, apple) && !event.altKey && event.shiftKey && keyOf(event) === 'o',
  stepSession: (event) => event.altKey && !event.metaKey && !event.ctrlKey && !event.shiftKey && (event.key === 'ArrowUp' || event.key === 'ArrowDown'),
  nextWaiting: (event, apple) => modPressed(event, apple) && !event.altKey && !event.shiftKey && keyOf(event) === 'j',
  toggleColumn: (event, apple) => modPressed(event, apple) && !event.altKey && !event.shiftKey && keyOf(event) === 'b',
  togglePanel: (event, apple) => modPressed(event, apple) && !event.altKey && keyOf(event) === '.',
  settings: (event, apple) => modPressed(event, apple) && !event.altKey && !event.shiftKey && keyOf(event) === ',',
  save: (event, apple) => modPressed(event, apple) && !event.altKey && !event.shiftKey && keyOf(event) === 's',
  regions: (event) => event.key === 'F6' && bare(event),
  openMenu: asksMenu,
  focusComposer: (event) => bare(event) && event.key === '/',
  help: (event) => bare(event) && event.key === '?',
  stopTurn: (event) => event.key === 'Escape' && bare(event) && !event.shiftKey,
  goToRequest: (event) => event.key === 'ArrowUp' && bare(event) && !event.shiftKey,
  pickAnswer: (event) => digitOf(event) !== null,
  runAction: (event, apple) => event.key === 'Enter' && modPressed(event, apple) && !event.altKey && !event.shiftKey,
}

/** Whether a key press is this shortcut, whatever the focus is on: for a field that answers one itself. */
export function pressed(event: PressedKey, id: ShortcutId, apple = APPLE_KEYS): boolean {
  return PRESSES[id]?.(event, apple) ?? false
}

/** Keys that write a character, and belong to the field one is typing in. */
const WRITES = new Set<ShortcutId>(['focusComposer', 'help', 'pickAnswer'])

const isEmptyComposer = (target: EventTarget | null) => target instanceof HTMLTextAreaElement && target.matches('[data-composer-input]') && target.value === ''

/** A window over the page: it owns the keyboard. A popover beside its key does not cover the page. */
export function windowOpen(): boolean {
  return [...document.querySelectorAll('[role=dialog][data-state=open], [role=alertdialog][data-state=open]')]
    .some((layer) => !layer.closest('[data-radix-popper-content-wrapper]'))
}

/** Anything that Escape would close, or that reads letters: a window, a menu, a list of choices, a popover. */
export function layerOpen(): boolean {
  return document.querySelector(':is([role=dialog], [role=alertdialog], [role=menu], [role=listbox])[data-state=open]') !== null
}

/**
 * Whether the page should answer this key press with this shortcut. Silent behind an open window, in
 * a terminal and in an editor, whose own keys these are, and once someone nearer has answered.
 */
export function answers(event: KeyboardEvent, id: ShortcutId): boolean {
  if (!pressed(event, id) || event.defaultPrevented || event.isComposing || ownsKeys(event.target) || windowOpen()) return false
  if (WRITES.has(id)) return !typing(event.target) && !layerOpen()
  // ⌥↑ goes to the start of the paragraph in every field of a Mac, ↑ moves the caret and comes back to
  // what was sent before in the message's: only an empty message, where opening a session leaves the
  // caret, has no use for them.
  if (id === 'stepSession') return !(APPLE_KEYS && typing(event.target)) || isEmptyComposer(event.target)
  if (id === 'goToRequest') return !typing(event.target) || isEmptyComposer(event.target)
  return true
}

let helpOpen = false
const helpListeners = new Set<() => void>()

export function useShortcutHelpOpen(): boolean {
  return useSyncExternalStore(
    (listener) => { helpListeners.add(listener); return () => helpListeners.delete(listener) },
    () => helpOpen,
    () => false,
  )
}

export const isShortcutHelpOpen = () => helpOpen

export function setShortcutHelpOpen(next: boolean): void {
  if (next === helpOpen) return
  helpOpen = next
  for (const listener of helpListeners) listener()
}

/** How long the first Escape waits for the second. */
export const STOP_WINDOW_MS = 2000

/**
 * Two presses of one key close to each other. Told the time rather than reading it. A press may be told
 * late, after what came between the two: `forget` with its time makes nothing of the ones before it.
 */
export function createTwice(limit = STOP_WINDOW_MS): { press: (at: number) => 'first' | 'second' | null; forget: (at?: number) => void } {
  let first: number | null = null
  let forgotten = -Infinity
  return {
    press(at) {
      if (at <= forgotten) return null
      const second = first !== null && at - first <= limit
      first = second ? null : at
      return second ? 'second' : 'first'
    },
    forget(at) {
      first = null
      if (at !== undefined) forgotten = at
    },
  }
}

/**
 * Escape, Escape stops the turn. Returns what the status row says between the two, null otherwise:
 *
 *   const again = useEscapeTwice({ active: running, onStop: () => interruptConversation(id) })
 *
 * The first press costs nothing, so Escape keeps its other meanings: whatever closes with it (a menu,
 * a search, a window) takes the press for itself, and the side panel and its shell keep theirs. Any
 * other key between the two forgets the first: someone who goes on writing does not want to stop.
 */
export function useEscapeTwice({ active, onStop }: { active: boolean; onStop: () => void }): string | null {
  const t = useTranslate()
  const [waiting, setWaiting] = useState(false)
  const stop = useRef(onStop)
  stop.current = onStop
  useEffect(() => {
    if (!active) return
    const twice = createTwice()
    let timer: ReturnType<typeof setTimeout> | undefined
    let covered = false
    const forget = (at?: number) => {
      clearTimeout(timer)
      twice.forget(at)
      setWaiting(false)
    }
    const onPointerDown = (event: PointerEvent) => forget(event.timeStamp)
    // Before anyone answers: what this very press closes is gone by the time it gets here.
    const before = (event: KeyboardEvent) => { if (event.key === 'Escape') covered = layerOpen() }
    const onKeyDown = (event: KeyboardEvent) => {
      if (!pressed(event, 'stopTurn')) {
        if (!/^(Meta|Control|Alt|Shift)$/.test(event.key)) forget(event.timeStamp)
        return
      }
      if (event.repeat || covered || !answers(event, 'stopTurn')) return
      if (event.target instanceof Element && event.target.closest('[data-panel="workspace"], [data-nav-column]')) return
      const at = event.timeStamp
      // Once everyone has had it: a listener added after this one may still say it was for itself.
      setTimeout(() => {
        if (event.defaultPrevented) return
        // On a busy page, a letter typed since is heard before this.
        const press = twice.press(at)
        if (press === null) return
        clearTimeout(timer)
        if (press === 'second') {
          setWaiting(false)
          stop.current()
          return
        }
        setWaiting(true)
        timer = setTimeout(() => forget(), STOP_WINDOW_MS)
      })
    }
    window.addEventListener('keydown', before, { capture: true })
    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('pointerdown', onPointerDown, { capture: true })
    return () => {
      window.removeEventListener('keydown', before, { capture: true })
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('pointerdown', onPointerDown, { capture: true })
      forget()
    }
  }, [active])
  return waiting ? t('shortcuts.stopAgain', { key: capOf('escape') }) : null
}

/**
 * Which session « the next one that waits » is. `queue`: those that wait, then those with something
 * new. Pressed again it goes on rather than back: `seen` holds where it has already led, forgotten
 * once there is nothing else left.
 */
export function nextOf(queue: readonly string[], open: string | null, seen: ReadonlySet<string>): string | null {
  const others = queue.filter((id) => id !== open)
  return others.find((id) => !seen.has(id)) ?? others[0] ?? null
}

/** `nextOf`, with the memory it needs. */
export function useWaitingQueue(queue: readonly string[]): (open: string | null) => string | null {
  const seen = useRef(new Set<string>())
  const latest = useRef(queue)
  latest.current = queue
  const listed = queue.join(' ')
  // One answered, then waiting again, is news: it comes before those with something to read.
  useEffect(() => {
    const now = new Set(listed.split(' '))
    for (const id of seen.current) if (!now.has(id)) seen.current.delete(id)
  }, [listed])
  return useCallback((open) => {
    if (open) seen.current.add(open)
    const next = nextOf(latest.current, open, seen.current)
    if (next && seen.current.has(next)) seen.current = new Set(open ? [open] : [])
    if (next) seen.current.add(next)
    return next
  }, [])
}
