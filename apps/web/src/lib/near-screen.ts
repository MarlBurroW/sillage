import { useEffect, useState, type RefObject } from 'react'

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
