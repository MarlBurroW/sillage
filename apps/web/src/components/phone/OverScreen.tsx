import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { usePhoneLayout } from '../../lib/viewport'

/**
 * Draws over the whole screen what is mounted in its dock. The dock lies over the thread on a phone:
 * it is positioned, and would keep a cover to its own height. Anywhere else, in place.
 */
export function OverScreen({ children }: { children: ReactNode }) {
  const phone = usePhoneLayout()
  const mark = useRef<HTMLSpanElement>(null)
  const [screen, setScreen] = useState<Element | null>(null)
  useLayoutEffect(() => { setScreen(phone ? mark.current?.closest('[data-screen]') ?? null : null) }, [phone])
  if (!phone) return children
  return screen ? createPortal(children, screen) : <span ref={mark} hidden />
}
