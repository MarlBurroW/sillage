import { useEffect, useRef, useState } from 'react'
import { liveStatus } from './conversation-status'
import { conversationOfPath } from './last-context'
import { currentAccount } from './persisted-map'
import { useMediaQuery } from './viewport'

/**
 * On a phone, a new version takes over while nobody is looking: the app reopens on it, where it
 * was left. A card asking to reload was the first thing seen on many returns, over the message one
 * came back to read. A desktop tab keeps the card: hidden, it still plays its sounds, which a
 * reload would mute until the next click.
 */

/** The app is leaving the screen: long enough to come straight back to it, short enough to run before the phone suspends it. */
const AWAY_MS = 4_000
/** Away this long, one comes back to read rather than to go on: the reload goes unnoticed then too. */
const LONG_AWAY_MS = 3 * 60_000
/** Without a pause all this time, the card asks after all: old code may no longer suit the server. */
const PATIENCE_MS = 15 * 60_000

/** Fields written in since the page loaded, beyond the composer, whose text is kept as it is typed. */
const written = new Set<HTMLElement>()
if (typeof document !== 'undefined') {
  document.addEventListener('input', (event) => {
    const field = event.target
    if (field instanceof HTMLElement && !field.closest('.sg-composer-frame')) written.add(field)
  }, { capture: true, passive: true })
}

function holdsText(field: HTMLElement): boolean {
  const text = field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement ? field.value : field.isContentEditable ? field.textContent : ''
  return Boolean(text?.trim())
}

/** Whether a reload now would cost anything: text in a form, a recording, a file being sent. */
export function safeToReload(): boolean {
  for (const field of written) if (!field.isConnected) written.delete(field)
  // Without storage the composer's text lives in the page only.
  if (!currentAccount() || [...written].some(holdsText)) return false
  if (document.querySelector('[data-holds-page], [data-voice], [data-radio-player], [role="dialog"][data-state="open"], [role="alertdialog"]')) return false
  // The turn being watched goes on without this page, but its reader should find it as it was.
  const open = conversationOfPath(window.location.pathname)
  const status = open && liveStatus(open)
  return status !== 'running' && status !== 'awaiting_input'
}

/** Applies a waiting update as soon as nobody can notice. True once it is time to ask instead. */
export function useSilentUpdate(ready: boolean, apply: () => void): boolean {
  const phone = useMediaQuery('(pointer: coarse)')
  const [asking, setAsking] = useState(false)
  const latest = useRef(apply)
  latest.current = apply

  useEffect(() => {
    if (!ready || !phone) return
    let leftAt = document.visibilityState === 'hidden' ? Date.now() : null
    let away: ReturnType<typeof setTimeout> | undefined
    const attempt = () => { if (safeToReload()) latest.current() }
    const onVisibility = () => {
      clearTimeout(away)
      if (document.visibilityState === 'hidden') {
        leftAt = Date.now()
        away = setTimeout(attempt, AWAY_MS)
      } else {
        if (leftAt !== null && Date.now() - leftAt > LONG_AWAY_MS) attempt()
        leftAt = null
      }
    }
    if (leftAt !== null) away = setTimeout(attempt, AWAY_MS)
    const patience = setTimeout(() => setAsking(true), PATIENCE_MS)
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      clearTimeout(away)
      clearTimeout(patience)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [ready, phone])

  return !phone || asking
}
