import { FocusScope } from '@radix-ui/react-focus-scope'
import { cloneElement, useEffect, useRef, type HTMLAttributes, type ReactElement } from 'react'
import { giveFocus } from '../lib/focus-ring'
import { useBackClosesLayers } from '../lib/overlay-history'

// Only the foreground fullscreen panel disables the rest. Recompute the stack so two panels cannot
// make each other inert.
const modals: HTMLElement[] = []
let restoreOutside = () => {}

function updateModalBackground() {
  restoreOutside()
  const changed: Array<[HTMLElement, boolean]> = []
  let current = modals.at(-1)
  while (current && current.parentElement && current.parentElement !== document.body) {
    for (const sibling of current.parentElement.children) {
      if (!(sibling instanceof HTMLElement) || sibling === current) continue
      changed.push([sibling, sibling.inert])
      sibling.inert = true
    }
    current = current.parentElement
  }
  restoreOutside = () => {
    for (const [element, inert] of changed) element.inert = inert
  }
}

/**
 * A dialog opened over the page holds focus, such as the search palette. A panel appearing under it,
 * as one does while the page loads, must not take the keystrokes being typed there.
 */
function heldByDialog(node: HTMLElement): boolean {
  const dialog = document.activeElement?.closest('[role="dialog"], [role="alertdialog"]')
  return Boolean(dialog) && !dialog?.contains(node) && !node.contains(dialog ?? null)
}

/** Tools that stay alive behind the one shown each have their own: the one that can be seen. */
function focusFirst(node: HTMLElement): void {
  const targets = node.querySelectorAll<HTMLElement>('[data-panel-initial-focus]')
  giveFocus([...targets].find((target) => target.getClientRects().length > 0), { still: true })
}

/** Shared free/fullscreen content without remounting editors on resize. */
export function PanelFocus({ open, modal, onClose, takesFocus, fallbackFocus, protectEditor = false, children }: {
  open: boolean
  modal: boolean
  onClose: () => void
  /** Asked as it opens: false when nobody has just opened it, a page that comes back with it for one. */
  takesFocus?: () => boolean
  fallbackFocus?: string
  protectEditor?: boolean
  children: ReactElement<HTMLAttributes<HTMLElement>>
}) {
  const container = useRef<HTMLDivElement>(null)
  const returnTo = useRef<HTMLElement | null>(null)
  const fallback = useRef(fallbackFocus)
  fallback.current = fallbackFocus
  const asks = useRef(takesFocus)
  asks.current = takesFocus
  const shown = useRef(false)
  const touch = useRef(false)
  touch.current = useBackClosesLayers()

  useEffect(() => {
    const node = container.current
    if (!node || !open) return
    shown.current = true
    const previous = document.activeElement
    if (previous instanceof HTMLElement && previous !== document.body && !node.contains(previous)) returnTo.current = previous
    if (!node.contains(document.activeElement) && !heldByDialog(node) && (asks.current?.() ?? true)) focusFirst(node)
    return () => {
      shown.current = false
      // Let focus trapping and background deactivation finish.
      queueMicrotask(() => {
        // StrictMode replays the effect at once in development: the panel is still open, and handing
        // focus back would leave it on the control the panel has just replaced.
        if (shown.current) return
        const focused = document.activeElement
        if (focused !== document.body && focused?.isConnected && !node.contains(focused)) return
        // Not to a field on touch: the keyboard would come up over what the panel has just uncovered.
        const back = touch.current && returnTo.current?.matches('input, textarea, [contenteditable="true"]') ? null : returnTo.current
        const candidates = [back, ...document.querySelectorAll<HTMLElement>(fallback.current ?? '[data-back]')]
        candidates.find((target) => target?.isConnected && !target.closest('[inert]') && target.getClientRects().length > 0)?.focus({ preventScroll: true })
      })
    }
  }, [open])

  useEffect(() => {
    const node = container.current
    if (!node || !open || !modal) return
    if (!node.contains(document.activeElement) && !heldByDialog(node)) focusFirst(node)
    modals.push(node)
    updateModalBackground()
    return () => {
      const index = modals.indexOf(node)
      if (index !== -1) modals.splice(index, 1)
      updateModalBackground()
    }
  }, [open, modal])

  return (
    <FocusScope
      asChild
      ref={container}
      trapped={open && modal}
      loop={open && modal}
      onMountAutoFocus={(event) => event.preventDefault()}
      onUnmountAutoFocus={(event) => event.preventDefault()}
    >
      {cloneElement(children, { onKeyDown: (event) => {
        children.props.onKeyDown?.(event)
        if (!open || event.key !== 'Escape' || event.defaultPrevented) return
        const target = event.target
        if (!(target instanceof HTMLElement) || !container.current?.contains(target)) return
        // Preserve Escape for completion and terminal programs.
        if (protectEditor && target.closest('input, textarea, [contenteditable="true"], .cm-editor, .xterm')) return
        event.preventDefault()
        event.stopPropagation()
        onClose()
      } })}
    </FocusScope>
  )
}
