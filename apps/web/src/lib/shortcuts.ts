import { conversationPath, newConversationPath } from '@sillage/protocol'
import { useEffect, useRef, useSyncExternalStore } from 'react'
import { useMatch, useNavigate } from 'react-router-dom'
import { useAllConversations } from './conversations'
import type { MessageKey } from './i18n'
import { isPanelOpen, setPanelOpen } from './panel'
import { isNavColumnFolded, setNavColumnFolded } from './sidebar'

const mac = navigator.userAgent.includes('Mac')

/** Keys as the platform's keyboards print them. */
export const MOD = mac ? '⌘' : 'Ctrl'
const SHIFT = mac ? '⇧' : 'Shift'
const ALT = mac ? '⌥' : 'Alt'

type ShortcutId =
  | 'palette'
  | 'find'
  | 'newConversation'
  | 'previousSession'
  | 'nextSession'
  | 'togglePanel'
  | 'toggleColumn'
  | 'focusComposer'
  | 'help'

/**
 * Every shortcut the interface answers, in the order the help lists them. Browser-reserved combos
 * (Ctrl N, T, W) and the desktop window's Alt ←/→ stay free.
 */
export const SHORTCUTS: { id: ShortcutId; keys: string[]; label: MessageKey }[] = [
  { id: 'palette', keys: [MOD, 'K'], label: 'shortcuts.palette' },
  { id: 'find', keys: [MOD, 'F'], label: 'shortcuts.find' },
  { id: 'newConversation', keys: [MOD, SHIFT, 'O'], label: 'shortcuts.newConversation' },
  { id: 'previousSession', keys: [ALT, '↑'], label: 'shortcuts.previousSession' },
  { id: 'nextSession', keys: [ALT, '↓'], label: 'shortcuts.nextSession' },
  { id: 'togglePanel', keys: [MOD, '.'], label: 'shortcuts.togglePanel' },
  { id: 'toggleColumn', keys: [MOD, 'B'], label: 'shortcuts.toggleColumn' },
  { id: 'focusComposer', keys: ['/'], label: 'shortcuts.focusComposer' },
  { id: 'help', keys: ['?'], label: 'shortcuts.help' },
]

export function shortcutKeys(id: ShortcutId): string {
  return SHORTCUTS.find((entry) => entry.id === id)?.keys.join(' ') ?? ''
}

/** Only the shortcuts handled here: the palette and thread search keep their own listeners. */
function matchShortcut(event: KeyboardEvent): ShortcutId | null {
  const mod = event.metaKey || event.ctrlKey
  const key = event.key.toLowerCase()
  if (mod && event.shiftKey && !event.altKey && key === 'o') return 'newConversation'
  if (event.altKey && !mod && !event.shiftKey && key === 'arrowup') return 'previousSession'
  if (event.altKey && !mod && !event.shiftKey && key === 'arrowdown') return 'nextSession'
  // Shift is allowed where the layout needs it: on AZERTY, '.', '/' and '?' are all shifted.
  if (mod && !event.altKey && key === '.') return 'togglePanel'
  if (mod && !event.altKey && !event.shiftKey && key === 'b') return 'toggleColumn'
  if (!mod && !event.altKey && key === '/') return 'focusComposer'
  if (!mod && !event.altKey && key === '?') return 'help'
  return null
}

/** Typing somewhere: single-key shortcuts must not swallow the character. */
function typing(target: EventTarget | null): boolean {
  return target instanceof HTMLElement
    && (target.isContentEditable || target.matches('input, textarea, select'))
}

/** Shell and editor have their own meanings for these keys: Ctrl B in tmux, Alt ↑ moves a line. */
function ownsKeys(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest('.xterm, .cm-editor') !== null
}

let helpOpen = false
const helpListeners = new Set<() => void>()

export function useShortcutHelpOpen(): boolean {
  return useSyncExternalStore(
    (listener) => { helpListeners.add(listener); return () => helpListeners.delete(listener) },
    () => helpOpen,
    () => false,
  )
}

export function setShortcutHelpOpen(next: boolean): void {
  if (next === helpOpen) return
  helpOpen = next
  for (const listener of helpListeners) listener()
}

/** Put the caret at the end of the page's message field. */
function focusComposer(): boolean {
  const field = [...document.querySelectorAll<HTMLTextAreaElement>('[data-composer-input]')]
    .find((element) => element.offsetParent !== null)
  if (!field) return false
  field.focus()
  field.setSelectionRange(field.value.length, field.value.length)
  return true
}

/** The entry before or after the current one; from none, the first or the last. */
function neighbor<T>(entries: T[], current: number, step: 1 | -1): T | undefined {
  return entries[current === -1 ? (step === 1 ? 0 : entries.length - 1) : current + step]
}

/**
 * Go to the session listed before or after the open one, as the column shows it: its order, its
 * filter, Activity's grouping. The row's own link is followed, since it alone knows where it leads:
 * a page of its own, or the foreground of the wall. With the column folded, the project's followed
 * sessions in server order, which is the column's.
 */
function stepSession(step: 1 | -1, followed: string[], navigate: (path: string) => void): boolean {
  const listed = [...document.querySelectorAll<HTMLAnchorElement>('[data-nav-column] [data-sidebar-session] a')]
  if (listed.length > 0) {
    // Activity can list a session twice, waiting and unread: stepping onto the second row would
    // then start again from the first.
    const links = listed.filter((entry, index) => listed.findIndex((other) => other.href === entry.href) === index)
    // Found from the address rather than from the marked row, which a key held down outruns.
    const tile = (search: string) => new URLSearchParams(search).get('tile')
    const link = neighbor(links, links.findIndex((entry) => entry.pathname === location.pathname && tile(entry.search) === tile(location.search)), step)
    link?.click()
    return link !== undefined
  }
  const path = neighbor(followed, followed.indexOf(location.pathname), step)
  if (path) navigate(path)
  return path !== undefined
}

/** Answer the shortcuts the shell owns. Mounted once, by the shell. */
export function useGlobalShortcuts({ wide, panelRoute }: { wide: boolean; panelRoute: boolean }) {
  const navigate = useNavigate()
  const projectId = useMatch('/p/:projectId/*')?.params.projectId
  const { data: conversations } = useAllConversations()
  // Read at key time: the listener stays attached across renders.
  const state = useRef({ wide, panelRoute, projectId, conversations })
  state.current = { wide, panelRoute, projectId, conversations }

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || ownsKeys(event.target)) return
      const id = matchShortcut(event)
      if (!id) return
      if ((id === 'focusComposer' || id === 'help') && typing(event.target)) return
      // An open dialog, the palette or this help included, owns the keyboard.
      if (document.querySelector('[role=dialog][data-state=open], [role=alertdialog][data-state=open]')) return
      const { wide, panelRoute, projectId, conversations } = state.current

      if (id === 'newConversation') navigate(newConversationPath(projectId ?? null))
      else if (id === 'previousSession' || id === 'nextSession') {
        const followed = (conversations ?? [])
          .filter((entry) => (entry.projectId ?? undefined) === projectId && !entry.archivedAt && !entry.scheduleId)
          .map((entry) => conversationPath(entry))
        if (!stepSession(id === 'nextSession' ? 1 : -1, followed, navigate)) return
      } else if (id === 'togglePanel') {
        if (!panelRoute) return
        setPanelOpen(!isPanelOpen())
      } else if (id === 'toggleColumn') {
        if (!wide) return
        setNavColumnFolded(!isNavColumnFolded())
      } else if (id === 'focusComposer') {
        if (!focusComposer()) return
      } else setShortcutHelpOpen(true)
      event.preventDefault()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [navigate])
}
