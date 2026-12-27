import { useCallback, useState } from 'react'

/** For the title of a phone's page: whether it has passed under the bar, which then takes it over. */
export function usePastBar() {
  const [past, setPast] = useState(false)
  const ref = useCallback((node: HTMLElement | null) => {
    const bar = node?.closest('[data-screen]')?.querySelector<HTMLElement>('[data-screen-header]')
    if (!node || !bar) return
    let watching: IntersectionObserver | undefined
    // A second row, which may come after the title, and the size of the text move the end of the bar.
    const size = new ResizeObserver(() => {
      watching?.disconnect()
      watching = new IntersectionObserver(([entry]) => setPast(!entry!.isIntersecting), { rootMargin: `-${bar.offsetHeight}px 1000px 0px` })
      watching.observe(node)
    })
    size.observe(bar)
    return () => {
      size.disconnect()
      watching?.disconnect()
    }
  }, [])
  return { ref, past }
}
