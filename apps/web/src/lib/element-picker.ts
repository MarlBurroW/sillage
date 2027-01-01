import { useEffect, useRef, useState, type RefObject } from 'react'
import type { useTranslate } from './i18n'

/**
 * Pointing at an element of a framed page to describe it to the agent: the Preview tab and the
 * thread's mockups both frame pages carrying the server's picker script
 * (`apps/server/src/previews/picker.ts`). Each decides what its message says first.
 */

/** What the page's picker sends back. */
interface PickedElement {
  selector: string
  tag: string
  text: string
  html: string
  truncated: boolean
  path: string
  rect: { x: number; y: number; width: number; height: number }
  viewport: { width: number; height: number }
}

/**
 * `origin` is the page's own, or 'null' for a sandboxed page, whose messages can only be told
 * apart by their window. `pickable` waits for the page's hello, so the button never offers what a
 * page cannot do. `page` changes when another page takes the frame.
 */
export function useElementPicker({ frame, origin, page, onPicked }: {
  frame: RefObject<HTMLIFrameElement | null>
  origin: string | null
  page: string | undefined
  onPicked: (picked: PickedElement) => void
}): { pickable: boolean; picking: boolean; toggle: () => void } {
  const [pickable, setPickable] = useState(false)
  const [picking, setPicking] = useState(false)
  const requested = useRef(false)
  const picked = useRef(onPicked)
  picked.current = onPicked
  useEffect(() => { requested.current = false; setPickable(false); setPicking(false) }, [page])
  useEffect(() => {
    if (!origin) return
    const receive = (event: MessageEvent) => {
      if (event.origin !== origin || event.source !== frame.current?.contentWindow) return
      if (!event.data || typeof event.data !== 'object') return
      const message = event.data as { type?: string } & Partial<PickedElement>
      if (message.type === 'sillage-picker-ready') setPickable(true)
      else if (message.type === 'sillage-picker-stopped' || message.type === 'sillage-picked') {
        // A preview is an app, not trusted UI. Only an explicit pick may add one
        // bounded excerpt to a draft, even if the frame sends unsolicited messages.
        if (!requested.current) return
        requested.current = false
        setPicking(false)
        if (message.type === 'sillage-picked' && typeof message.truncated === 'boolean' &&
          [message.selector, message.tag, message.text, message.html, message.path].every(s => typeof s === 'string' && s.length <= 16_384)
          && [message.rect?.x, message.rect?.y, message.rect?.width, message.rect?.height,
            message.viewport?.width, message.viewport?.height].every(Number.isFinite)) {
          picked.current(message as PickedElement)
        }
      }
    }
    window.addEventListener('message', receive)
    return () => window.removeEventListener('message', receive)
  }, [origin, frame, page])
  const toggle = () => {
    if (!origin) return
    const next = !picking
    requested.current = next
    // An opaque origin cannot be named as a target; the window receives nothing but this order.
    frame.current?.contentWindow?.postMessage({ type: 'sillage-picker', action: next ? 'start' : 'stop' }, origin === 'null' ? '*' : origin)
    setPicking(next)
  }
  return { pickable, picking, toggle }
}

/**
 * The picked element as the user's message to the agent: `heading` says where it is, then how to
 * find it in the code, and its markup. Text the person goes on writing below.
 */
export function describePicked(picked: PickedElement, heading: string, t: ReturnType<typeof useTranslate>): string {
  const fence = picked.html.includes('```') ? '~~~' : '```'
  return [
    heading,
    `- ${t('preview.pick.selector')} \`${picked.selector}\``,
    picked.text ? `- ${t('preview.pick.text', { text: picked.text })}` : null,
    `- ${t('preview.pick.box', { width: picked.rect.width, height: picked.rect.height, x: picked.rect.x, y: picked.rect.y, viewport: `${picked.viewport.width}×${picked.viewport.height}` })}`,
    '',
    `${fence}html`,
    picked.html + (picked.truncated ? '\n<!-- … -->' : ''),
    fence,
    '',
  ].filter((line) => line !== null).join('\n')
}
