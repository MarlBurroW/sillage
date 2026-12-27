import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'

/**
 * Content that outlives the frame around it. A phone and a wide screen frame a page with different
 * elements, and React starts what they hold afresh when one replaces the other: narrowing a window
 * or splitting a tablet's screen would close an open sign-in and lose what a field held.
 *
 * `content` is rendered once, beside the frame rather than in it, into a box of its own; the frame
 * says where the box goes with `place`, and only the box moves. Contexts reach `content` from where
 * it is rendered, not from the frame.
 */
export function useKeptContent(): { place: ReactNode; keep: (content: ReactNode, key?: string) => ReactNode } {
  const [box] = useState(() => {
    const node = document.createElement('div')
    node.className = 'contents'
    return node
  })
  return { place: <Place box={box} />, keep: (content, key) => createPortal(content, box, key) }
}

function Place({ box }: { box: HTMLElement }) {
  const spot = useRef<HTMLDivElement>(null)
  // Before the effects of the content, rendered after the frame: they measure it in the page.
  useLayoutEffect(() => { spot.current?.append(box) }, [box])
  return <div ref={spot} className="contents" />
}
