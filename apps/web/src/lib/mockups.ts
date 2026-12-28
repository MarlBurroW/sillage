import { createContext, useCallback, useContext, useEffect, useState, useSyncExternalStore, type RefObject } from 'react'
import type { MockupInsideMessage, MockupLeftMessage, MockupSizeMessage, MockupState, MockupThemeMessage } from '@sillage/protocol'
import type { ImageVersion } from './files-io'
import { GlanceContext } from './glance'

/**
 * HTML mockups shown by agent messages: addresses, sizes and theme of their sandboxed frames.
 * `components/chat/MockupCard.tsx` presents them.
 */

/** Agent message whose images and mockups get their own copies. Elsewhere HTML stays a link. */
export const AgentMessageContext = createContext<ImageVersion | null>(null)

export type Scheme = MockupThemeMessage['scheme']

export function mockupUrl(conversationId: string, path: string, messageId: string | undefined, scheme: Scheme): string {
  const query = new URLSearchParams({ path, scheme, ...(messageId ? { message: messageId } : {}) })
  return `/api/conversations/${conversationId}/mockup?${query}`
}

export interface MockupInfo {
  height: number
  themed: boolean
  state: MockupState
}

/**
 * Last size of each mockup. A frame unloads far from the screen and the thread unmounts old
 * turns: coming back at the right height at once keeps the reader's place.
 */
const sizes = new Map<string, MockupInfo>()
const sizeListeners = new Set<() => void>()
function onSizes(listener: () => void): () => void {
  sizeListeners.add(listener)
  return () => { sizeListeners.delete(listener) }
}

/** What the frame says about its page, remembered under `key`, and the theme it is told. Without a page, what it said elsewhere. */
export function useMockupFrame(frame: RefObject<HTMLIFrameElement | null>, key: string, scheme: Scheme): { info: MockupInfo | null; tellScheme: () => void } {
  const [info, setInfo] = useState(() => ({ key, value: sizes.get(key) ?? null }))
  const elsewhere = useSyncExternalStore(onSizes, () => sizes.get(key) ?? null)
  const value = useContext(GlanceContext) === null && info.key === key ? info.value : elsewhere

  const tellScheme = useCallback(() => {
    const message: MockupThemeMessage = { type: 'sillage-mockup-theme', scheme }
    // A sandboxed page has an opaque origin, which no target can name; the scheme is no secret.
    frame.current?.contentWindow?.postMessage(message, '*')
  }, [frame, scheme])

  useEffect(tellScheme, [tellScheme])

  useEffect(() => {
    const leave = (event: PointerEvent) => {
      if (event.target === frame.current) return
      window.removeEventListener('pointerover', leave)
      frame.current?.contentWindow?.postMessage({ type: 'sillage-mockup-left' } satisfies MockupLeftMessage, '*')
    }
    const receive = (event: MessageEvent) => {
      if (event.source !== frame.current?.contentWindow || event.source === null) return
      const message = event.data as Partial<MockupSizeMessage | MockupInsideMessage> | null
      if (message?.type === 'sillage-mockup-inside') window.addEventListener('pointerover', leave)
      if (message?.type !== 'sillage-mockup-size' || typeof message.height !== 'number' || !Number.isFinite(message.height)) return
      const next: MockupInfo = { height: Math.max(0, message.height), themed: message.themed === true, state: message.state ?? 'current' }
      sizes.set(key, next)
      setInfo({ key, value: next })
      for (const listener of sizeListeners) listener()
    }
    window.addEventListener('message', receive)
    return () => {
      window.removeEventListener('message', receive)
      window.removeEventListener('pointerover', leave)
    }
  }, [frame, key])

  return { info: value, tellScheme }
}

/** True while the element is on screen or close to it. */
export function useNearScreen(element: RefObject<Element | null>): boolean {
  const [near, setNear] = useState(false)
  useEffect(() => {
    const node = element.current
    if (!node) return
    const observer = new IntersectionObserver((entries) => setNear(entries.at(-1)!.isIntersecting), { rootMargin: '600px 0px' })
    observer.observe(node)
    return () => observer.disconnect()
  }, [element])
  return near
}
