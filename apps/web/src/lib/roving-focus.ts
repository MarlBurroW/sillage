import { useCallback, useLayoutEffect, useRef, type RefCallback, type RefObject } from 'react'
import { giveFocus } from './focus-ring'
import { bare } from './keys'
import { foldForMatch } from '@sillage/protocol'

/**
 * One Tab stop for a whole group (a list, a toolbar, a table), and the arrows inside it: Tab goes from
 * place to place in the interface, never through each of sixty sessions.
 *
 * Read from the page rather than from React: rows are links, buttons and menu triggers of many
 * makes, some inside a sortable that sets a tab index of its own, and a list grows, shrinks and is
 * filtered without its container being told. The group is asked what it holds at each key.
 *
 *   const list = useRovingFocus({ rows: '.sidebar-session' })
 *   <div ref={list}>…</div>
 *
 * The stop is the line that is current (`aria-current`, `aria-selected`), else the last one that had
 * the focus, else the first: a list is never out of reach. When the line that has the focus leaves the
 * page (deleted, archived), the next one takes it.
 */
export interface Roving {
  /** What the arrows go through, when each line is one control. By default, everything that takes the focus. */
  items?: string
  /** Lines of several controls: ↑ ↓ go from line to line in the same column, ← → along the line. */
  rows?: string
  /** With `rows`: a control outside them is a line of its own (a heading, « Nouvelle session »). */
  others?: boolean
  /** `y` for a list, `x` for a toolbar, `space` for tiles and lanes: the nearest one on that side. */
  axis?: 'y' | 'x' | 'space'
  /** Past the last one comes the first: for tabs and short choices, never for a list one scrolls. */
  loop?: boolean
  /** Letters go to the next line that starts with them. */
  typeahead?: boolean
  /** The line one is on, where nothing says `aria-current` or `aria-selected`. */
  current?: string
  /** Where Tab enters before anything in the group had the focus, when it is not the first one: the keys of a bar rather than the words that open it. */
  first?: string
  /** A segmented choice is part of the group: in a toolbar the arrows go through its segments, and Enter or Space chooses. */
  choices?: boolean
  /** Lines that answer to the arrows themselves, as a tree that folds with them and selects on its way: one Tab stop, and nothing else of ours. */
  answering?: string
}

export interface Place { line: number; cell: number }

const at = (index: number, length: number, loop: boolean) =>
  loop ? (index + length) % length : Math.min(Math.max(index, 0), length - 1)

/**
 * Where a key leads from `from`, `lines` being how many controls each line has. `null` when the key
 * is not one of the group's; the same place at an end, which keeps the page from scrolling there.
 */
export function stepIn(lines: readonly number[], from: Place, key: string, { axis = 'y', loop = false }: Pick<Roving, 'axis' | 'loop'> = {}): Place | null {
  if (lines.length === 0) return null
  const line = (index: number): Place => {
    const next = at(index, lines.length, loop)
    return { line: next, cell: Math.min(from.cell, Math.max(0, lines[next]! - 1)) }
  }
  const along = (index: number): Place => ({ line: from.line, cell: at(index, lines[from.line]!, loop) })
  if (axis === 'x') {
    if (key === 'ArrowLeft') return along(from.cell - 1)
    if (key === 'ArrowRight') return along(from.cell + 1)
    if (key === 'Home') return along(0)
    if (key === 'End') return along(lines[from.line]! - 1)
    return null
  }
  if (key === 'ArrowUp') return line(from.line - 1)
  if (key === 'ArrowDown') return line(from.line + 1)
  if (key === 'Home') return line(0)
  if (key === 'End') return line(lines.length - 1)
  // A list of single controls leaves ← → to whoever wants them: a tree folds with them.
  if (Math.max(...lines) < 2) return null
  if (key === 'ArrowLeft') return { line: from.line, cell: Math.max(0, from.cell - 1) }
  if (key === 'ArrowRight') return { line: from.line, cell: Math.min(lines[from.line]! - 1, from.cell + 1) }
  return null
}

interface Box { left: number; top: number; width: number; height: number }

/** The nearest box on the side of an arrow: straight ahead first, then the one least out of line. */
export function nearestIn(boxes: readonly Box[], from: number, key: string): number | null {
  if (key === 'Home') return 0
  if (key === 'End') return boxes.length - 1
  const here = boxes[from]
  if (!here || !/^Arrow/.test(key)) return null
  const sideways = key === 'ArrowLeft' || key === 'ArrowRight'
  const sign = key === 'ArrowRight' || key === 'ArrowDown' ? 1 : -1
  const middle = (box: Box) => sideways ? box.left + box.width / 2 : box.top + box.height / 2
  const across = (box: Box) => sideways ? box.top + box.height / 2 : box.left + box.width / 2
  let best: { index: number; cost: number } | null = null
  boxes.forEach((box, index) => {
    const ahead = (middle(box) - middle(here)) * sign
    // Half its own size: two tiles of one row are not one above the other for a few pixels.
    if (index === from || ahead <= (sideways ? here.width : here.height) / 4) return
    // Out of line costs more than far: ↓ in a lane stays in the lane, however short the next one is.
    const cost = ahead + 4 * Math.abs(across(box) - across(here))
    if (!best || cost < best.cost) best = { index, cost }
  })
  return (best as { index: number } | null)?.index ?? from
}

/** Without case or accents: « e » finds « Écran ». */
const plain = (text: string) => foldForMatch(text).trim()

/** The next line whose words start with what was typed, from the one after `from`; the same letter again goes on. */
export function typedIn(words: readonly string[], from: number, typed: string): number | null {
  const letters = plain(typed)
  if (!letters) return null
  const again = [...letters].every((letter) => letter === letters[0])
  const wanted = again ? letters[0]! : letters
  const first = from + (letters.length === 1 || again ? 1 : 0)
  for (let step = 0; step < words.length; step++) {
    const index = (first + step) % words.length
    if (plain(words[index]!).startsWith(wanted)) return index
  }
  return null
}

/**
 * Who takes the focus when what had it leaves the page. `was` and `now` are the lines before and
 * after, `on` the line it was on, or null for a field that stood in place of one, `index` that place.
 */
export function heirOf<T>(was: readonly T[], now: readonly T[], index: number, on: T | null): T | undefined {
  const inPlace = now[Math.min(index, now.length - 1)]
  // Renamed, a row comes back where its field was; drawn anew, it is another element in the same place.
  if (on === null || now.length >= was.length) return on !== null && now.includes(on) ? on : inPlace
  if (now.includes(on)) return on
  return was.slice(index + 1).find((line) => now.includes(line)) ?? was.slice(0, index).findLast((line) => now.includes(line)) ?? inPlace
}

const TYPED_MS = 600
const CONTROLS = 'a[href], button, summary, input[type=checkbox], [role=button], [role=link], [role=tab], [role=switch], [role=checkbox], [role=option], [tabindex]'
/** What answers to the arrows itself, inside a group: a field, tabs. It keeps a Tab stop of its own, and so does a segmented choice but in a toolbar (`choices`). */
const FIELDS = 'input:not([type=checkbox]), textarea, select, [contenteditable=""], [contenteditable=true], [role=tablist], [role=slider], [role=listbox], [role=menu], [role=separator]'
const OWN_ARROWS = `${FIELDS}, [role=radiogroup]`
const CURRENT = '[aria-current]:not([aria-current=false]), [aria-selected=true]'

const shown = (node: HTMLElement) => node.checkVisibility({ visibilityProperty: true })

let stepping = false
/** The focus is arriving by one of these keys, on its way through a list rather than for the line it is on. */
export const isStepping = () => stepping

/** Holds `group` to one Tab stop until the returned function is called. `options` is read at each key. */
export function rove(group: HTMLElement, options: () => Roving): () => void {
  /** What each control had before: given back on the way out, and how ours is told from one kept out on purpose. */
  const before = new WeakMap<HTMLElement, string | null>()
  let lines: HTMLElement[] = []
  let cells: HTMLElement[][] = []
  /** Has the focus, whether one of ours or a field between them. */
  let focused: HTMLElement | null = null
  /** The line it is on, null for a field between two, and the place of either. */
  let on: HTMLElement | null = null
  let index = 0
  /** Had the focus last. Not the first of a list one only searched in: once cleared, that one stands in its middle. */
  let last: HTMLElement | null = null
  /** A key of ours is moving the focus: what was read for it still holds, but for the lines it leaves and goes to. */
  let passing = false
  let typed = { text: '', at: 0 }

  const ownArrows = () => options().choices ? FIELDS : OWN_ARROWS
  const setTab = (node: HTMLElement, value: '0' | '-1') => {
    if (!before.has(node)) before.set(node, node.getAttribute('tabindex'))
    if (node.getAttribute('tabindex') !== value) node.setAttribute('tabindex', value)
  }
  const reachable = (node: HTMLElement, named: boolean) => {
    if (node.matches(':disabled') || node.closest('[data-roving]') !== group) return false
    const own = node.parentElement?.closest(ownArrows())
    if (own && own !== group && group.contains(own)) return false
    // Kept out of the Tab order by whoever wrote it, a clear button for one: not ours to bring back. A segment is not: its group keeps all but one out.
    return named || before.has(node) || node.getAttribute('tabindex') !== '-1' || (options().choices === true && node.matches('[role=radio]'))
  }
  const controlsOf = (line: HTMLElement, rows: string): HTMLElement[] => {
    const inside = [...line.querySelectorAll<HTMLElement>(CONTROLS)].filter((node) => reachable(node, false) && node.checkVisibility())
    // A line that is itself the control; one that also has some is not a stop of its own.
    if (inside.length > 0) return inside
    return line.matches(CONTROLS) && (line.matches(rows) ? !line.matches(':disabled') : reachable(line, false)) ? [line] : []
  }
  /** `known`: the controls of the lines that did not change. */
  const collect = (known?: Map<HTMLElement, HTMLElement[]>) => {
    const { rows, others, items, axis } = options()
    if (rows) {
      lines = [...group.querySelectorAll<HTMLElement>(others ? `${rows}, ${CONTROLS}` : rows)]
        .filter((line) => shown(line) && (!others || line.matches(rows) || !line.parentElement!.closest(rows)))
      cells = lines.map((line) => known?.get(line) ?? controlsOf(line, rows))
      lines = lines.filter((_, row) => cells[row]!.length > 0)
      cells = cells.filter((inside) => inside.length > 0)
      return
    }
    const all = [...group.querySelectorAll<HTMLElement>(items ?? CONTROLS)].filter((node) => reachable(node, items !== undefined) && shown(node))
    lines = axis === 'x' ? (all.length ? [group] : []) : all
    cells = axis === 'x' ? (all.length ? [all] : []) : all.map((node) => [node])
  }

  /** Only these two may have changed: some controls show on the line that has the focus, and there alone. */
  const recollect = (...changed: (HTMLElement | null | undefined)[]) => {
    const { rows } = options()
    if (!rows) return
    for (const line of new Set(changed)) {
      const at = line ? lines.indexOf(line) : -1
      if (at !== -1) cells[at] = controlsOf(line!, rows)
    }
  }

  /** After a change of the page: a turn under way writes in its own line, and a column has hundreds of them. */
  const reread = (records: readonly MutationRecord[]) => {
    const { rows } = options()
    if (!rows) return collect()
    const known = new Map(lines.map((line, row) => [line, cells[row]!]))
    const changed = new Set<HTMLElement>()
    let listed = false
    for (const { target, attributeName } of records) {
      const line = (target as HTMLElement).closest<HTMLElement>(rows)
      // Outside a line, lines may have come and gone; one hidden, or without a control so far, too.
      if (!line || !group.contains(line) || !known.has(line) || (line === target && attributeName === 'hidden')) listed = true
      if (line) changed.add(line)
    }
    if (!listed) {
      recollect(...changed)
      if (cells.every((inside) => inside.length > 0)) return
    }
    // What is a line without being one of `rows` is read again: they are few.
    for (const line of known.keys()) if (changed.has(line) || !line.matches(rows)) known.delete(line)
    collect(known)
  }

  const placeOf = (node: Element | null): Place | null => {
    if (!node) return null
    for (const [line, inside] of cells.entries()) {
      const cell = inside.findIndex((one) => one === node || one.contains(node))
      if (cell !== -1) return { line, cell }
    }
    return null
  }
  const currentStop = (): HTMLElement | null => {
    const selector = options().current ?? CURRENT
    for (const [line, inside] of cells.entries()) {
      const marked = inside.find((node) => node.matches(selector))
      if (marked) return marked
      if (options().axis !== 'x' && lines[line]!.matches(selector)) return inside[0]!
    }
    return null
  }

  /** Reads everything, then writes the few that change: one write between two reads, and the browser lays the page out again for each line. */
  const settle = () => {
    const all = cells.flat()
    const held = placeOf(focused)
    if (held) last = cells[held.line]![held.cell]!
    const { first } = options()
    const next = (held ? last : currentStop()) ?? (last && all.includes(last) ? last : null) ?? (first && all.find((node) => node.matches(first))) ?? all[0] ?? null
    const lined = lines.filter((line, row) => options().rows && line.hasAttribute('tabindex') && cells[row]![0] !== line)
    for (const line of lined) setTab(line, '-1')
    for (const node of all) setTab(node, node === next ? '0' : '-1')
    if (held) locate(held)
    // Our own writes are not news.
    watcher.takeRecords()
  }
  const sync = () => {
    collect()
    settle()
  }

  /** What one goes through: lines, or the keys of a toolbar. */
  const units = () => options().axis === 'x' ? cells[0] ?? [] : lines
  const locate = ({ line, cell }: Place) => {
    index = options().axis === 'x' ? cell : line
    on = units()[index] ?? null
  }

  const onChange = (records: readonly MutationRecord[]) => {
    const was = units()
    const lost = focused !== null && !focused.isConnected
    const nowhere = document.activeElement === null || document.activeElement === document.body
    if (lost) focused = null
    reread(records)
    settle()
    // Someone else may have taken it meanwhile: a window, the field that renames the row.
    if (!lost || !nowhere) return
    const heir = heirOf(was, units(), index, on)
    if (heir) giveFocus(options().axis === 'x' ? heir : cells[lines.indexOf(heir)]?.[0])
  }
  const watcher = new MutationObserver(onChange)

  const onFocusIn = (event: FocusEvent) => {
    const from = on
    focused = event.target as HTMLElement
    if (passing && watcher.takeRecords().length === 0) recollect(from, lines.find((line) => line.contains(focused)))
    else collect()
    if (!placeOf(focused)) {
      // A field that took the place of a line: as many lines stand before it as before that line.
      on = null
      index = units().filter((line) => line.compareDocumentPosition(focused!) & Node.DOCUMENT_POSITION_FOLLOWING).length
    }
    settle()
  }
  const leave = () => {
    focused = null
    sync()
  }
  const onFocusOut = (event: FocusEvent) => {
    const to = event.relatedTarget as Node | null
    if (to && group.contains(to)) return
    if (to) return leave()
    // Nowhere in particular: the window lost it, or its element is leaving the page. `onChange` answers for the latter.
    queueMicrotask(() => { if (focused?.isConnected && document.activeElement !== focused) leave() })
  }

  const onKeyDown = (event: KeyboardEvent) => {
    const target = event.target as HTMLElement
    if (event.defaultPrevented || event.isComposing || !bare(event)) return
    const { answering } = options()
    if (answering && target.closest(answering)) return
    // Lifted by the keyboard, a line goes up and down with these keys (dnd-kit): the focus stays on its handle.
    if (target.matches('[aria-roledescription][aria-pressed=true]')) return
    const own = target.closest(ownArrows())
    if (own && own !== group && group.contains(own)) return
    collect()
    const place = placeOf(target)
    if (!place) return
    const { axis, loop, typeahead } = options()
    let next: HTMLElement | undefined
    if (!event.shiftKey && axis === 'space') {
      const all = cells.flat()
      const index = nearestIn(all.map((node) => node.getBoundingClientRect()), all.indexOf(cells[place.line]![place.cell]!), event.key)
      if (index === null) return
      next = all[index]
    } else {
      const step = event.shiftKey ? null : stepIn(cells.map((inside) => inside.length), place, event.key, { axis, loop })
      if (step) next = cells[step.line]![step.cell]
      else if (typeahead && event.key.length === 1 && /[\p{L}\p{N} ]/u.test(event.key)) {
        if (event.timeStamp - typed.at > TYPED_MS) typed.text = ''
        // Space alone presses the line.
        if (event.key === ' ' && !typed.text) return
        typed = { text: typed.text + event.key, at: event.timeStamp }
        const found = typedIn(lines.map((line) => line.textContent ?? ''), place.line, typed.text)
        next = found === null ? cells[place.line]![0] : cells[found]![0]
      } else return
    }
    // Before the controls hear of it: ↓ would open the menu whose button is one of the lines.
    event.preventDefault()
    event.stopPropagation()
    if (!next || next === document.activeElement) return
    passing = stepping = true
    if (!giveFocus(next, { ring: true })) {
      // Its column only shows on the line one is on: the line first, then.
      const line = placeOf(next)?.line
      if (line !== undefined) giveFocus(cells[line]![0], { ring: true })
    }
    passing = stepping = false
  }

  group.dataset.roving = options().axis ?? 'y'
  group.addEventListener('focusin', onFocusIn)
  group.addEventListener('focusout', onFocusOut)
  group.addEventListener('keydown', onKeyDown, { capture: true })
  watcher.observe(group, { childList: true, subtree: true, attributes: true, attributeFilter: ['aria-current', 'aria-selected', 'disabled', 'hidden', 'tabindex'] })
  if (group.contains(document.activeElement)) focused = document.activeElement as HTMLElement
  sync()

  return () => {
    watcher.disconnect()
    group.removeEventListener('focusin', onFocusIn)
    group.removeEventListener('focusout', onFocusOut)
    group.removeEventListener('keydown', onKeyDown, { capture: true })
    delete group.dataset.roving
    for (const node of group.querySelectorAll<HTMLElement>('[tabindex]')) {
      const value = before.get(node)
      if (value === null) node.removeAttribute('tabindex')
      else if (value !== undefined) node.setAttribute('tabindex', value)
    }
  }
}

/** The group's ref: `<div ref={useRovingFocus({ axis: 'x' })}>`. */
export function useRovingFocus<T extends HTMLElement = HTMLElement>(options: Roving = {}): RefCallback<T> {
  const latest = useRef(options)
  latest.current = options
  return useCallback((node: T | null) => node ? rove(node, () => latest.current) : undefined, [])
}

/** The same for a group whose element someone else already holds, a scroller for one. */
export function useRovingIn(ref: RefObject<HTMLElement | null>, options: Roving = {}): void {
  const latest = useRef(options)
  latest.current = options
  const held = useRef<{ node: HTMLElement; release: () => void } | null>(null)
  // After every render: the element may come later than the component, or be another one.
  useLayoutEffect(() => {
    const node = ref.current
    if (held.current?.node === node) return
    held.current?.release()
    held.current = node ? { node, release: rove(node, () => latest.current) } : null
  })
  useLayoutEffect(() => () => {
    held.current?.release()
    held.current = null
  }, [])
}
