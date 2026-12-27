import type { KeyboardEvent as ReactKeyboardEvent, PointerEvent as ReactPointerEvent } from 'react'

/**
 * Width handle shared by the sidebar, side panel, card drawer, and explorer column. Only
 * pointer-position-to-width mapping differs: window left for sidebar, window right for panel and
 * drawer, container left for explorer. Pointer capture, temporary cursor and text-selection
 * suppression, and persistence only on release were otherwise duplicated identically.
 */

/** Keyboard adjustment step: fine enough for precision, large enough for practical movement. */
const KEY_STEP_PX = 16

/**
 * How a handle looks and is caught; its place is the caller's. The line shows under the mouse. A
 * finger finds a grip at mid-height instead, on a strip three times as wide, where the page does
 * not scroll.
 */
export const RESIZE_HANDLE = [
  'w-2 cursor-col-resize outline-none',
  'after:absolute after:inset-y-0 after:left-1/2 after:w-0.5 after:-translate-x-1/2',
  'after:transition-colors hover:after:bg-accent focus-visible:after:bg-accent',
  'pointer-coarse:touch-none pointer-coarse:before:absolute pointer-coarse:before:inset-y-0 pointer-coarse:before:-inset-x-2',
  'pointer-coarse:after:inset-y-[calc(50%-1.25rem)] pointer-coarse:after:w-1 pointer-coarse:after:rounded-full pointer-coarse:after:bg-line-strong',
].join(' ')

interface ResizeHandle {
  onPointerDown: (event: ReactPointerEvent<HTMLDivElement>) => void
  onKeyDown: (event: ReactKeyboardEvent<HTMLDivElement>) => void
}

export function resizeHandle({
  widthAt,
  current,
  apply,
}: {
  /** Desired width at this pointer x-coordinate. */
  widthAt: (clientX: number) => number
  /** Current width adjusted by keyboard when no pointer exists. `null` if unreadable. */
  current: () => number | null
  /**
   * `persist` is false during dragging: a gesture emits one event per frame and writing
   * `localStorage` every frame would make resizing sluggish.
   */
  apply: (width: number, persist: boolean) => void
}): ResizeHandle {
  return {
    onPointerDown: (event) => {
      if (event.button !== 0) return
      event.preventDefault()

      // Capture the pointer on the handle: without it, an iframe under the cursor (the Preview tab,
      // the agent browser) swallows every move and the release, so the panel stops following and the
      // drag stays stuck until the next click.
      const target = event.currentTarget
      const pointerId = event.pointerId
      target.setPointerCapture(pointerId)

      const move = (moved: PointerEvent) => {
        if (moved.pointerId === pointerId) apply(widthAt(moved.clientX), false)
      }
      const stop = (released: PointerEvent) => {
        if (released.pointerId !== pointerId) return
        // A cancelled pointer has no meaningful position: keep the last applied width.
        if (released.type === 'pointerup') apply(widthAt(released.clientX), true)
        else {
          const width = current()
          if (width !== null) apply(width, true)
        }
        target.removeEventListener('pointermove', move)
        target.removeEventListener('pointerup', stop)
        target.removeEventListener('pointercancel', stop)
        target.removeEventListener('lostpointercapture', stop)
        if (target.hasPointerCapture(pointerId)) target.releasePointerCapture(pointerId)
        document.body.style.removeProperty('cursor')
        document.body.style.removeProperty('user-select')
      }

      target.addEventListener('pointermove', move)
      target.addEventListener('pointerup', stop)
      target.addEventListener('pointercancel', stop)
      target.addEventListener('lostpointercapture', stop)
      // Otherwise dragging selects underlying text and the cursor becomes an arrow outside the handle.
      document.body.style.cursor = 'col-resize'
      document.body.style.userSelect = 'none'
    },

    onKeyDown: (event) => {
      const arrow = event.key === 'ArrowLeft' ? -1 : event.key === 'ArrowRight' ? 1 : 0
      if (arrow === 0) return

      const width = current()
      if (width === null) return

      event.preventDefault()
      // Infer direction from `widthAt`: right-edge handles expand rightward, left-edge handles
      // leftward. Deriving it avoids repeating the direction at every call site and forgetting to
      // reverse it.
      const step = widthAt(1) > widthAt(0) ? arrow * KEY_STEP_PX : -arrow * KEY_STEP_PX
      apply(width + step, true)
    },
  }
}
