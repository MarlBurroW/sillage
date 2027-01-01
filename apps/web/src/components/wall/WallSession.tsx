import { configAccount, type ConversationDto } from '@sillage/protocol'
import { startTransition, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type MouseEvent } from 'react'
import { useCatalogAccount } from '../../lib/agent-accounts'
import { useAgentInstalled, useAgentModels, useConversationAgent } from '../../lib/agents'
import { useConversationConfig } from '../../lib/conversation-config'
import { giveFocus } from '../../lib/focus-ring'
import { useProjectInstructions } from '../../lib/instructions'
import { typing } from '../../lib/keys'
import { useMcpServers } from '../../lib/mcp'
import { useStatusBar } from '../../lib/status-bar'
import { useAgentUsage, usageAccountOf } from '../../lib/usage'
import { useTranslate } from '../../lib/i18n'
import { remoteSession, type RemoteLocation } from '../../lib/remote-path'
import { RemoteThread } from '../../routes/RemoteProjectPage'
import { ConversationPage } from '../../routes/ConversationPage'
import { ErrorBoundary, PageCrash } from '../ErrorBoundary'
import { closeTooltips } from '../ui/Tooltip'
import type { Wall } from './use-wall'
import { WindowMotion } from './window-motion'

/** Once drawn, the conversation may still be loading its thread. Past this it says so itself, without the card's picture. */
const PICTURE_MAX_MS = 700

/** The card that stands for a session on the wall, where its window comes from and returns to. */
function cardOf(id: string): HTMLElement | null {
  const card = document.querySelector<HTMLElement>(`.wall-grid [data-conversation-id="${CSS.escape(id)}"]`)
  if (!card) return null
  // Opened from the list, it may be below the fold. Shown in part, it is left there: to scroll would move the whole wall at once.
  const [seen, wall] = [card, card.closest('.wall-grid-area')!].map((node) => node.getBoundingClientRect()) as [DOMRect, DOMRect]
  if (seen.bottom <= wall.top || seen.top >= wall.bottom) card.scrollIntoView({ block: 'nearest' })
  return card
}

/** On its way back the window passes over cards that already answer, its own included: a click opens the one below. */
function clickThrough({ clientX, clientY }: MouseEvent): void {
  const below = document.elementsFromPoint(clientX, clientY).find((node) => node.closest('.wall-desk') !== null)
  // Never one of the card's buttons, which nobody sees under the window.
  const target = below?.closest('.wall-tile')?.querySelector('.wall-tile-title') ?? below
  if (target instanceof HTMLElement) target.click()
}

/**
 * What the header and the composer show first, asked for when the window leaves its card rather than
 * once they are drawn: nothing in them changes under the eye.
 */
function ReadAhead({ conversation }: { conversation: ConversationDto }) {
  const { config } = useConversationConfig(conversation)
  const quota = useStatusBar().items.some((item) => item.key === 'quota' && item.on)
  useProjectInstructions(conversation.projectId ?? undefined)
  useMcpServers()
  useAgentModels(conversation.agent, useConversationAgent(conversation.agent).usable, useCatalogAccount(conversation.agent, config && configAccount(config)))
  // Same condition as the status bar's reading, so the read-ahead is the request it will make.
  const installed = useAgentInstalled(conversation.agent, quota)
  useAgentUsage(conversation.agent, quota && installed, usageAccountOf(config))
  return null
}

/** The windows in front of the wall: one, and for a moment those on their way back when it opens. */
export function WallSessions({ wall: { windows, conversations, canOpen, arrived, close, left } }: { wall: Wall }) {
  const t = useTranslate()
  return windows.map(({ key, id, phase }) => {
    if (phase === 'left' || !canOpen(id)) return null
    const remote = remoteSession(id)
    const conversation = conversations.get(id) ?? (remote && { remote, id, title: t('features.machines') })
    return conversation ? <WallSession key={key} name={key} conversation={conversation} leaving={phase === 'leaving'} onArrived={arrived} onClose={close} onLeft={left} /> : null
  })
}

/**
 * A session brought to the foreground: the conversation itself, composer included, in a window that
 * grows out of the session's card and returns to it. The wall stays behind, and so does the list
 * beside it: another row of it changes what the window shows.
 */
function WallSession({ name, conversation, leaving, onArrived, onClose, onLeft }: {
  /** Tells this window from the others. */
  name: number
  conversation: ConversationDto | { id: string; title: string; remote: RemoteLocation }
  /** Asked to go: the window returns to its card, then `onLeft` is called. */
  leaving: boolean
  /** It is in front of the wall, and still. */
  onArrived: (name: number) => void
  onClose: () => void
  onLeft: (name: number) => void
}) {
  const host = useRef<HTMLDivElement>(null)
  const frame = useRef<HTMLElement>(null)
  const veil = useRef<HTMLDivElement>(null)
  const motion = useRef<WindowMotion | null>(null)
  const current = useRef(conversation.id)
  current.current = conversation.id

  /** The conversation, far heavier than the window, which leaves its card without waiting for it. */
  const [drawn, setDrawn] = useState(false)

  useLayoutEffect(() => {
    motion.current = new WindowMotion(host.current!, veil.current!, () => onArrived(name))
    return () => motion.current?.stop()
  }, [onArrived, name])

  useLayoutEffect(() => {
    if (!leaving) {
      const timer = setTimeout(() => startTransition(() => setDrawn(true)), motion.current!.open(cardOf(current.current)))
      return () => clearTimeout(timer)
    }
    // Until the window is gone, what is typed must not reach a composer nobody looks at any more.
    if (frame.current?.contains(document.activeElement)) (document.activeElement as HTMLElement).blur()
    let wanted = true
    void motion.current?.close(cardOf(current.current)).then(() => { if (wanted) onLeft(name) })
    return () => { wanted = false }
  }, [leaving, onLeft, name])

  useLayoutEffect(() => {
    if (!drawn) return
    motion.current?.contentDrawn()
    // Writing is what brings someone here, except on a touch screen, where it would raise the keyboard.
    const field = window.matchMedia('(pointer: coarse)').matches ? null
      : frame.current?.querySelector<HTMLTextAreaElement>('[data-composer-input]:not(:disabled)')
    ;(field ?? frame.current)?.focus({ preventScroll: true })
    const timer = setTimeout(() => motion.current?.contentShown(), PICTURE_MAX_MS)
    return () => clearTimeout(timer)
  }, [drawn])

  // Back to the card once the window is gone, or to its row beside a wall that has none, unless the reader has moved on to something else.
  useEffect(() => () => {
    const id = current.current
    queueMicrotask(() => {
      if (document.activeElement !== document.body) return
      const name = CSS.escape(id)
      const card = document.querySelector<HTMLElement>(`.wall-grid [data-conversation-id="${name}"] .wall-tile-title`)
      giveFocus(card ?? document.querySelector<HTMLElement>(`[data-nav-column] [data-sidebar-session="${name}"] a`), { still: card !== null })
    })
  }, [])

  useEffect(() => {
    if (leaving) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing) return
      const from = event.target
      // Pressed in the window, nowhere in particular, on the wall, which keeps the focus an instant
      // after it got out of reach, or in the navigation, whose rows brought it there. Dialogs keep
      // their own, and so do fields beside it and the side panel's fields, its shells and its editor.
      const beside = from instanceof Element && from.closest('.wall-desk, [data-nav-rail], [data-nav-column]') !== null && !typing(from)
      if (from instanceof Element && from !== document.body && !beside
        && (!frame.current?.contains(from) || from.closest('[data-panel="workspace"]'))) return
      // Once everyone has had it: a list or a search open in the window closes first.
      setTimeout(() => { if (!event.defaultPrevented) onClose() })
    }
    // The window may have brought a button under the pointer, and with it a tooltip nobody asked for.
    const beforeAll = (event: KeyboardEvent) => { if (event.key === 'Escape') closeTooltips() }
    window.addEventListener('keydown', beforeAll, true)
    window.addEventListener('keydown', onKeyDown)
    return () => {
      window.removeEventListener('keydown', beforeAll, true)
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [leaving, onClose])

  const placed = useCallback(() => motion.current?.contentShown(), [])
  const foreground = useMemo(() => 'remote' in conversation ? undefined : { conversation, close: onClose, placed }, [conversation, onClose, placed])

  return (
    <div className="wall-foreground" data-leaving={leaving || undefined}>
      <div ref={veil} className="wall-veil" onClick={onClose} />
      <div ref={host} className="wall-session">
        <section ref={frame} role="dialog" aria-label={conversation.title} tabIndex={-1} className="wall-session-frame" data-window="frame" onClick={leaving ? clickThrough : undefined}>
          <div className="wall-session-hold" data-window="hold">
            <div className="wall-session-content" data-window="content">
              <ErrorBoundary label="wall session" resetKeys={[conversation.id]} fallback={(error, reset) => <PageCrash error={error} reset={reset} />}>
                {'remote' in conversation
                  ? drawn && <RemoteThread key={conversation.id} location={conversation.remote} phone={false} onClose={onClose} onPlaced={placed} />
                  : drawn ? <ConversationPage foreground={foreground} /> : <ReadAhead conversation={conversation} />}
              </ErrorBoundary>
            </div>
          </div>
        </section>
        <div className="wall-session-picture" data-window="picture" aria-hidden inert />
      </div>
    </div>
  )
}
