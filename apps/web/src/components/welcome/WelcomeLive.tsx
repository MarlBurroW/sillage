import { lazy, Suspense, useEffect, useState } from 'react'
import { useSettingsLive } from '../../lib/welcome'
import { wsClient, type InterfaceHighlightMessage } from '../../lib/ws-client'

const InterfaceHighlight = lazy(() => import('./InterfaceHighlight').then((module) => ({ default: module.InterfaceHighlight })))

/**
 * What the welcome agent does to the interface from its conversation: settings it applied show at
 * once, and the part it points at lights up. Mounted once in the shell; the overlay's code loads
 * with the first highlight.
 */
export function WelcomeLive() {
  useSettingsLive()
  const [highlight, setHighlight] = useState<InterfaceHighlightMessage | null>(null)
  useEffect(() => wsClient.onHighlight(setHighlight), [])
  if (!highlight) return null
  return (
    <Suspense fallback={null}>
      <InterfaceHighlight key={`${highlight.landmark}:${highlight.caption}`} highlight={highlight} onClose={() => setHighlight(null)} />
    </Suspense>
  )
}
