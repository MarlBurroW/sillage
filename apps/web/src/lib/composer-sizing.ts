import { useLayoutEffect, type RefObject } from 'react'

export function useComposerSizing(textarea: RefObject<HTMLTextAreaElement | null>, text: string) {
  // Older engines lack field-sizing. Their integer scrollHeight can round a line down at
  // fractional zoom, so leave a pixel for the remainder. CSS caps both paths.
  useLayoutEffect(() => {
    const node = textarea.current
    if (!node || CSS.supports('field-sizing', 'content')) return
    node.style.height = 'auto'
    node.style.height = `${node.scrollHeight + 1}px`
  }, [textarea, text])
}
