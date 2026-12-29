import { useEffect } from 'react'
import { useLocation } from 'react-router-dom'
import { giveFocus } from '../../lib/focus-ring'

/** What a page writes the name of a setting in: a line, a group's heading, a line of a table. */
const NAMES = '.desk-row-title, .desk-group-title > h2, .desk-td-name > :first-child, .desk-td > .truncate'
/** What a setting is changed with, its explanation aside. */
const CONTROLS = ':is(button, input, textarea, select, a[href], [role=combobox]):not([data-info], [tabindex="-1"], [aria-hidden=true], :disabled)'
/** The code of a page, then what it lists, may still be on their way: OpenCode names its models after several seconds. */
const WAIT_MS = 12_000

const nameOf = (node: Element) => (node.matches('.desk-row-title') ? node.firstElementChild?.textContent : node.textContent)?.trim()

function lineOf(page: Element, name: string): HTMLElement | null {
  const title = [...page.querySelectorAll<HTMLElement>(NAMES)].find((node) => nameOf(node) === name && node.getClientRects().length > 0)
  return title?.closest<HTMLElement>('.desk-row, .desk-long, .desk-tr') ?? title?.closest<HTMLElement>('.desk-group') ?? null
}

/** Its switch before the way to more settings beside it; the line itself when nothing can be changed yet. */
const controlOf = (line: HTMLElement) =>
  (line.matches('.desk-group') ? null : line.querySelector<HTMLElement>('[role=switch]:not(:disabled)')) ?? line.querySelector<HTMLElement>(CONTROLS) ?? line

/** Lights the line up once, in place: its card's corners and its own ground stay as they are. */
function light(line: HTMLElement): void {
  const tint = 'color-mix(in oklch, var(--sg-accent) 18%, transparent)'
  const ring = line.matches('.desk-group') ? line.querySelector<HTMLElement>('.desk-card') ?? line : line
  ring.animate([{ boxShadow: `inset 0 0 0 100vmax ${tint}` }, { boxShadow: `inset 0 0 0 100vmax ${tint}`, offset: 0.6 }, { boxShadow: 'inset 0 0 0 100vmax transparent' }], { duration: 1_800, easing: 'ease-out' })
}

/**
 * A setting found in the search of the column (`SettingsColumn`) is a line of its page: brought to
 * the middle, lit once, with the focus on what changes it. The address opens its tab; the line may
 * come after it, with the answer the page waits for.
 */
export function useShownSetting(enabled: boolean): void {
  const { key, state } = useLocation()
  const name = (state as { setting?: string } | null)?.setting
  useEffect(() => {
    if (!enabled || !name) return
    const show = () => {
      const page = document.querySelector('[data-settings-page]')
      const line = page && lineOf(page, name)
      if (!line) return false
      line.scrollIntoView({ block: 'center' })
      light(line)
      giveFocus(controlOf(line), { still: true })
      return true
    }
    if (show()) return
    const watch = new MutationObserver(() => { if (show()) stop() })
    const timer = setTimeout(() => stop(), WAIT_MS)
    // Someone who has gone on to something else is not called back.
    const LEFT = ['pointerdown', 'keydown'] as const
    const stop = () => { watch.disconnect(); clearTimeout(timer); for (const event of LEFT) removeEventListener(event, stop, true) }
    for (const event of LEFT) addEventListener(event, stop, true)
    watch.observe(document.querySelector('main') ?? document.body, { childList: true, subtree: true })
    return stop
    // Each visit once: coming back to the page by itself lights nothing up.
  }, [enabled, key, name])
}
