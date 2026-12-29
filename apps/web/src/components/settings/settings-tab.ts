import { useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { usePhoneLayout } from '../../lib/viewport'

/**
 * The tab a section is on. On larger screens the address says it (`?section=`), so that a search, a
 * link or a reload leads back to it; going from one to another adds nothing to the history. A phone
 * keeps it to itself: there one goes back from the page.
 */
export function useSettingsTab<T extends string>(tabs: readonly T[]): [T, (tab: T) => void] {
  const phone = usePhoneLayout()
  const [params, setParams] = useSearchParams()
  const [own, setOwn] = useState<T | null>(null)
  const first = tabs[0]!
  const asked = phone ? own : params.get('section')
  return [tabs.find((tab) => tab === asked) ?? first, (tab) => {
    setOwn(tab)
    if (phone) return
    const next = new URLSearchParams(params)
    if (tab === first) next.delete('section')
    else next.set('section', tab)
    setParams(next, { replace: true })
  }]
}
