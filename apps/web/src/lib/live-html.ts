import { useLayoutEffect, useRef, useState, type RefObject } from 'react'

/** An empty element whose content belongs to a React portal (SessionReferencePortals.tsx). */
const SLOT = '[data-sg-session-ref]'

function sameTag(a: Element, b: Element): boolean {
  return a.tagName === b.tagName && a.attributes.length === b.attributes.length
    && [...b.attributes].every(({ name, value }) => a.getAttribute(name) === value)
}

/**
 * Turns the content of one element into that of another, touching only what differs. What stays is
 * the very same DOM: the reader's selection, the focus and a tap under way go on in it.
 */
function patch(shown: Node, next: Node): void {
  let old = shown.firstChild
  for (let node = next.firstChild; node; ) {
    const following = node.nextSibling
    if (!old) shown.appendChild(node)
    else {
      const after = old.nextSibling
      if (old.isEqualNode(node)) { /* Whole paragraphs, most of the time: compared natively. */ }
      else if (old instanceof Text && node instanceof Text) {
        // Added to rather than replaced: a selection in it would collapse.
        if (node.data.startsWith(old.data)) old.appendData(node.data.slice(old.data.length))
        else old.data = node.data
      } else if (old instanceof Element && node instanceof Element && sameTag(old, node)) {
        if (!old.matches(SLOT)) patch(old, node)
      } else shown.replaceChild(node, old)
      old = after
    }
    node = following
  }
  while (old) {
    const after = old.nextSibling
    shown.removeChild(old)
    old = after
  }
}

/**
 * HTML that keeps growing, such as a message being written: pass the result to
 * `dangerouslySetInnerHTML`. React would replace it all at each change, sixteen times a second,
 * and with it the paragraphs finished long ago.
 */
export function useLiveHtml(element: RefObject<HTMLElement | null>, html: string): { __html: string } {
  // The same object from one render to the next: React then leaves the content alone.
  const [initial] = useState(() => ({ __html: html }))
  const shown = useRef(html)
  useLayoutEffect(() => {
    if (!element.current || shown.current === html) return
    shown.current = html
    const template = document.createElement('template')
    template.innerHTML = html
    patch(element.current, template.content)
  }, [element, html])
  return initial
}
