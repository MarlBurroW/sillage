import { forwardRef, useEffect, useImperativeHandle, useRef, type RefObject } from 'react'
import type { BrowserClientMessage } from '@sillage/protocol'

/**
 * Driving a live browser from a phone: the page laid out at the view's size, a finger that scrolls
 * and taps, and the phone's keyboard relayed to the page. The desktop keeps its own handling
 * (mouse, wheel, physical keyboard) in `BrowserPane`.
 */

type Send = (message: BrowserClientMessage) => void

/** Below this view width, a page someone drives is laid out at the view's size. */
const FIT_BELOW = 700
/** Pixels per frame a fitted page is drawn with at most: sharp on a phone, light on a wide screen. */
const FRAME_PIXELS = 3_500_000
/** The daemon lays a page out at 2000 pixels at most each way. */
const FIT_MAX = 2000
/** A finger travelling less than this is a tap, more is a scroll. */
const TAP_SLOP = 10

/**
 * While someone drives the page, asks the daemon to lay it out at the view's size instead of
 * shrinking a 1280-pixel page; back to its own size once they hand back. `always`: at any width
 * (a profile's own screen, where the page should fill the view like a browser window); otherwise
 * only on a narrow view (a phone, a conversation panel). `inset`: the view's padding and the
 * frame's border, in CSS pixels. Resent on resize, debounced: a phone keyboard opening resizes the
 * view. Reset at each (re)connection, since the daemon forgets it when the last viewer leaves.
 */
export function useFitViewport(surface: RefObject<HTMLElement | null>, active: boolean, send: Send, connection: unknown, options: { always: boolean; inset: number }): void {
  const { always, inset } = options
  const sent = useRef<string | null>(null)
  useEffect(() => {
    const element = surface.current
    if (!element) return
    sent.current = null
    let timer: ReturnType<typeof setTimeout> | null = null
    const apply = () => {
      const width = Math.min(FIT_MAX, Math.floor(element.clientWidth - inset))
      const height = Math.min(FIT_MAX, Math.floor(element.clientHeight - inset))
      const fits = active && (always || width < FIT_BELOW) && width >= 200 && height >= 200
      // The screen's pixel ratio for sharp frames, within a pixel budget per frame.
      const budget = Math.sqrt(FRAME_PIXELS / (width * height))
      const scale = Math.min(3, Math.max(1, Math.round(Math.min(window.devicePixelRatio, budget) * 100) / 100))
      const size = fits ? { width, height, scale } : null
      const key = size ? `${size.width}x${size.height}@${size.scale}` : 'none'
      if (key === sent.current) return
      sent.current = key
      send({ t: 'viewport', size })
    }
    apply()
    const observer = new ResizeObserver(() => {
      if (timer) clearTimeout(timer)
      timer = setTimeout(apply, 250)
    })
    observer.observe(element)
    return () => {
      observer.disconnect()
      if (timer) clearTimeout(timer)
    }
  }, [surface, active, send, connection, always, inset])
}

/**
 * One finger on the page: a tap clicks where it lifted, a drag scrolls by the distance travelled
 * (as wheel events, in page pixels), instead of a mouse drag selecting text.
 */
export function useTouchGesture(send: Send) {
  const gesture = useRef<{ x: number; y: number; travelled: number } | null>(null)
  return (type: 'down' | 'move' | 'up' | 'cancel', event: { clientX: number; clientY: number }, place: (event: { clientX: number; clientY: number }) => { x: number; y: number; ratio: number } | null) => {
    if (type === 'down') {
      gesture.current = { x: event.clientX, y: event.clientY, travelled: 0 }
      return
    }
    const current = gesture.current
    if (!current) return
    if (type === 'cancel') {
      gesture.current = null
      return
    }
    if (type === 'move') {
      const dx = event.clientX - current.x
      const dy = event.clientY - current.y
      current.travelled += Math.abs(dx) + Math.abs(dy)
      current.x = event.clientX
      current.y = event.clientY
      const point = current.travelled >= TAP_SLOP ? place(event) : null
      if (point) send({ t: 'wheel', x: point.x, y: point.y, deltaX: -dx * point.ratio, deltaY: -dy * point.ratio, modifiers: 0 })
      return
    }
    gesture.current = null
    if (current.travelled >= TAP_SLOP) return
    const point = place(event)
    if (!point) return
    for (const press of ['mousePressed', 'mouseReleased'] as const) send({ t: 'mouse', type: press, x: point.x, y: point.y, button: 'left', clickCount: 1, modifiers: 0 })
  }
}

/** Kept in the field so a backspace always has something to delete, whatever the page holds. */
const SENTINEL = '_'.repeat(32)
const KEYS: Record<string, number> = { ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40, Tab: 9, Escape: 27, Delete: 46, Home: 36, End: 35, PageUp: 33, PageDown: 34 }

function press(send: Send, key: string, code: string, keyCode: number, text?: string) {
  send({ t: 'key', type: 'keyDown', key, code, keyCode, modifiers: 0, ...(text ? { text } : {}) })
  send({ t: 'key', type: 'keyUp', key, code, keyCode, modifiers: 0 })
}

/**
 * The text field a phone's keyboard types into: a phone only opens its keyboard for a focused
 * field, and the page is a picture. Whatever the keyboard does to the field (letters, words from
 * suggestions, deletions, a paste) is read as a difference from a fixed filler, relayed to the
 * page as text and Backspace presses, and the filler restored. Words being composed (Android
 * keyboards compose every word) are sent once committed.
 */
export const PhoneKeyboard = forwardRef<HTMLTextAreaElement | null, { send: Send; label: string }>(function PhoneKeyboard({ send, label }, ref) {
  const field = useRef<HTMLTextAreaElement>(null)
  const composing = useRef(false)
  useImperativeHandle(ref, () => field.current as HTMLTextAreaElement, [])

  const restore = () => {
    const element = field.current
    if (!element) return
    element.value = SENTINEL
    element.setSelectionRange(SENTINEL.length, SENTINEL.length)
  }
  useEffect(restore, [])

  const relay = () => {
    const element = field.current
    if (!element) return
    const value = element.value
    let kept = 0
    while (kept < value.length && kept < SENTINEL.length && value[kept] === SENTINEL[kept]) kept++
    for (let index = kept; index < SENTINEL.length; index++) press(send, 'Backspace', 'Backspace', 8)
    value.slice(kept).split('\n').forEach((part, index) => {
      if (index > 0) press(send, 'Enter', 'Enter', 13, '\r')
      if (part) send({ t: 'text', text: part })
    })
    restore()
  }

  return (
    <textarea
      ref={field}
      aria-label={label}
      data-browser-keyboard
      autoCapitalize="off"
      autoCorrect="off"
      autoComplete="off"
      spellCheck={false}
      // 16 px or iOS zooms the page in on focus.
      className="pointer-events-none absolute bottom-0 left-0 h-px w-px resize-none overflow-hidden opacity-0 text-[16px]"
      onCompositionStart={() => { composing.current = true }}
      onCompositionEnd={() => {
        composing.current = false
        relay()
      }}
      onInput={() => { if (!composing.current) relay() }}
      onKeyDown={(event) => {
        // The view's own key handling must not see these keys a second time.
        event.stopPropagation()
        const keyCode = KEYS[event.key]
        if (keyCode === undefined) return
        event.preventDefault()
        press(send, event.key, event.code || event.key, keyCode)
      }}
      onKeyUp={(event) => event.stopPropagation()}
      onPaste={(event) => event.stopPropagation()}
      onBlur={restore}
    />
  )
})
