import { useEffect, useRef } from 'react'
import { menuKey } from '../components/ui/Menu'
import { giveFocus, lastGestureWasKey } from './focus-ring'
import { layerOpen, pressed, windowOpen } from './shortcuts'

/**
 * Where the keyboard is in the frame: the four places F6 goes through, and what keeps it from being
 * nowhere. A page only says where it wants the focus when that is not obvious; a control that leaves
 * with the focus on it, whatever the page, is answered for here.
 */

type Region = 'rail' | 'column' | 'page' | 'panel'

/** In reading order, which is also that of the document. */
const REGIONS: { region: Region; within: string }[] = [
  { region: 'rail', within: '[data-nav-rail]' },
  { region: 'column', within: '[data-nav-column]' },
  { region: 'page', within: 'main' },
  { region: 'panel', within: '[data-panel="workspace"]' },
]

const CURRENT = '[aria-current]:not([aria-current=false]), [role=tab][aria-selected=true]'
const FOCUSABLE = 'a[href], button:not(:disabled), input:not(:disabled), textarea:not(:disabled), select:not(:disabled), summary, [tabindex]:not([tabindex="-1"])'

/** On screen and not behind something that took the page over. */
const reachable = (node: HTMLElement | null): node is HTMLElement =>
  node !== null && node.isConnected && !node.closest('[inert]') && !node.matches(':disabled') && node.checkVisibility({ visibilityProperty: true })

const find = (root: ParentNode, selector: string) => [...root.querySelectorAll<HTMLElement>(selector)].find(reachable) ?? null

const rootOf = (region: Region) => find(document, REGIONS.find((entry) => entry.region === region)!.within)

/** The last place the focus had in each: one comes back to the line, the field or the tab one left. */
const left = new Map<Region, HTMLElement>()

function regionOf(node: Element | null): Region | null {
  // The panel stands inside the page's own element: the innermost one wins.
  const at = node?.closest(REGIONS.map(({ within }) => within).join())
  return at ? REGIONS.find(({ within }) => at.matches(within))!.region : null
}

/** The line a region is on. A page without one takes the focus itself: Tab then goes into it. */
function lineOf(region: Region, root: HTMLElement): HTMLElement {
  const last = left.get(region) ?? null
  if (region === 'rail') return find(root, CURRENT) ?? find(root, FOCUSABLE) ?? root
  if (region === 'column') {
    const list = root.querySelector<HTMLElement>('.nav-column-scroll') ?? root
    return find(list, CURRENT) ?? find(list, FOCUSABLE) ?? find(root, FOCUSABLE) ?? root
  }
  if (reachable(last) && root.contains(last)) return last
  if (region === 'panel') return find(root, CURRENT) ?? find(root, '[data-panel-initial-focus]') ?? find(root, FOCUSABLE) ?? root
  return find(root, '.wall-session-frame') ?? root
}

export function focusRegion(region: Region, { ring = true }: { ring?: boolean } = {}): boolean {
  const root = rootOf(region)
  return root !== null && giveFocus(lineOf(region, root), { ring })
}

/** From one place of the frame to the next one that is there: the column may be folded, the panel closed. */
export function stepRegion(step: 1 | -1): boolean {
  const there = REGIONS.filter(({ region }) => rootOf(region) !== null).map(({ region }) => region)
  if (there.length === 0) return false
  const from = there.indexOf(regionOf(document.activeElement)!)
  // From nowhere, F6 starts at the first one and ⇧F6 at the last.
  const next = from === -1 ? (step === 1 ? 0 : there.length - 1) : (from + step + there.length) % there.length
  return focusRegion(there[next]!)
}

/** Past this, what a key asked for is there: a page that changes, a row that goes, a window that closes. */
const SETTLED_MS = 300

/** What covers the page and goes: once closed, the place it was called from is the one to go back to. */
const LAYER = '[role=menu], [role=listbox], [role=dialog], [role=alertdialog], [data-radix-popper-content-wrapper]'

interface Held { node: HTMLElement; trail: HTMLElement[] }

function around(node: HTMLElement): HTMLElement[] {
  const trail: HTMLElement[] = []
  for (let box = node.parentElement; box && box !== document.body; box = box.parentElement) trail.push(box)
  return trail
}

const nowhere = () => document.activeElement === null || document.activeElement === document.body

/**
 * Who takes the focus when a key made what had it disappear. The nearest thing around it that is
 * still there gives it to what it holds now: a form that lost its button, a row its field.
 */
function heirIn(trail: readonly HTMLElement[]): HTMLElement | null {
  for (const box of trail) {
    if (!reachable(box)) continue
    if (box.matches('main, [data-panel="workspace"], [data-nav-column], [data-nav-rail]')) return lineOf(regionOf(box)!, box)
    const inside = find(box, FOCUSABLE)
    if (inside) return inside
  }
  return null
}

/**
 * For what leaves the page with the focus on it, called just before: whatever takes its place gets
 * it, however long after the key that asked for it. Whoever holds a mouse has no need of it.
 */
export function focusAfter(leaving: HTMLElement): void {
  const { parentElement: box, previousElementSibling: before } = leaving
  if (!box || !lastGestureWasKey()) return
  queueMicrotask(() => {
    if (!nowhere() || !box.isConnected) return
    const there = [...box.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(reachable)
    const next = there.find((node) => !before || (before.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_FOLLOWING && !before.contains(node)))
    giveFocus(next ?? there[0] ?? rootOf('page'))
  })
}

/**
 * F6 between the places of the frame, and the focus never left on the body after a key. Only a key:
 * whoever holds a mouse goes on from where they click, and a ring or a scroll would be in their way.
 */
export function useFrameFocus(enabled: boolean, pathname: string): void {
  useEffect(() => {
    if (!enabled) return
    let held: Held | null = null
    /** The same, outside every layer: a question asked from the menu of a row leaves nothing of either. */
    let behind: Held | null = null
    let timer: ReturnType<typeof setTimeout> | undefined
    const waits = new Set<MutationObserver>()

    const onFocusIn = ({ target }: FocusEvent) => {
      if (!(target instanceof HTMLElement)) return
      held = { node: target, trail: around(target) }
      // The mouse opens a menu without giving its key the focus: a window opened from there still goes back to it.
      const from = menuKey(target)
      if (from instanceof HTMLElement && from !== document.body && !from.closest(LAYER)) behind = from === target ? held : { node: from, trail: around(from) }
      const region = regionOf(target)
      if (region) left.set(region, target)
    }
    /** A button put out of use while its action runs loses the focus; it takes it back with its use. */
    const giveBack = (node: HTMLElement) => {
      const stand = document.activeElement
      const observer = new MutationObserver(() => {
        const free = document.activeElement === stand || nowhere()
        if (free && node.matches(':disabled')) return
        observer.disconnect()
        waits.delete(observer)
        if (free && reachable(node)) giveFocus(node, { still: true })
      })
      observer.observe(node, { attributes: true, attributeFilter: ['disabled'] })
      waits.add(observer)
    }
    const settle = () => {
      if (!nowhere() || !held || layerOpen() || !lastGestureWasKey()) return
      const { node, trail } = held
      if (node.isConnected && node.matches(':disabled')) return giveBack(node)
      // Left on purpose, as Escape leaves a search field: the browser remembers the place for Tab.
      if (reachable(node)) return
      const inside = heirIn(trail)
      if (inside || !behind || behind === held) return void giveFocus(inside ?? rootOf('page'))
      giveFocus(reachable(behind.node) ? behind.node : heirIn(behind.trail) ?? rootOf('page'))
    }
    /** A layer that closes gives the focus back in a moment, if it does; the next arrow is not long after. */
    const onFocusOut = ({ target, relatedTarget }: FocusEvent) => {
      if (relatedTarget === null && target instanceof Element && target.closest(LAYER)) setTimeout(settle, 40)
    }
    const later = () => {
      clearTimeout(timer)
      timer = setTimeout(settle, SETTLED_MS)
    }
    const onKeyDown = (event: KeyboardEvent) => {
      later()
      if (!pressed(event, 'regions') || windowOpen()) return
      // A shell reads F6; ⇧F6 is the way out of it, which Tab cannot be there.
      if (!event.shiftKey && event.target instanceof Element && event.target.closest('.xterm')) return
      if (!stepRegion(event.shiftKey ? -1 : 1)) return
      event.preventDefault()
      event.stopPropagation()
    }
    // Captured: xterm and the editor keep the keys they know from whoever listens further up.
    document.addEventListener('focusin', onFocusIn, { capture: true })
    document.addEventListener('focusout', onFocusOut, { capture: true })
    window.addEventListener('keydown', onKeyDown, { capture: true })
    window.addEventListener('keyup', later, { capture: true })
    return () => {
      clearTimeout(timer)
      for (const observer of waits) observer.disconnect()
      document.removeEventListener('focusin', onFocusIn, { capture: true })
      document.removeEventListener('focusout', onFocusOut, { capture: true })
      window.removeEventListener('keydown', onKeyDown, { capture: true })
      window.removeEventListener('keyup', later, { capture: true })
    }
  }, [enabled])

  // Opened from inside the page, the next one takes the focus its link had; a key of the rail or a
  // line of the column is still there, and keeps it.
  const before = useRef(pathname)
  useEffect(() => {
    if (before.current === pathname) return
    before.current = pathname
    if (!enabled) return
    const timer = setTimeout(() => {
      if (nowhere() && !layerOpen() && lastGestureWasKey()) giveFocus(rootOf('page'), { still: true })
    }, 60)
    return () => clearTimeout(timer)
  }, [pathname, enabled])
}
