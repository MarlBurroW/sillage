import { useSyncExternalStore } from 'react'
import { useTranslate, type MessageKey } from './i18n'

/** Lists whose rows a newer version of Sillage may have saved, and what tells how many are missing. */
const NOTICES = {
  conversations: { one: 'shell.unreadable.conversations.one', many: 'shell.unreadable.conversations.many' },
  schedules: { one: 'shell.unreadable.schedules.one', many: 'shell.unreadable.schedules.many' },
  benchmarks: { one: 'shell.unreadable.benchmarks.one', many: 'shell.unreadable.benchmarks.many' },
} as const satisfies Record<string, { one: MessageKey; many: MessageKey }>
type UnreadableList = keyof typeof NOTICES

// Beside the query cache, not in it: these lists are bare arrays, which many places edit in place.
const counts: Record<UnreadableList, number> = { conversations: 0, schedules: 0, benchmarks: 0 }
const listeners = new Set<() => void>()
const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

/** What the list's last answer left out; zero once every row reads again, after an update. */
export function setUnreadable(list: UnreadableList, count: number): void {
  if (counts[list] === count) return
  counts[list] = count
  for (const listener of listeners) listener()
}

/** The line a list shows about its missing rows, or null when it has them all. */
export function useUnreadableNotice(list: UnreadableList): string | null {
  const t = useTranslate()
  const count = useSyncExternalStore(subscribe, () => counts[list], () => 0)
  return count > 0 ? t(count === 1 ? NOTICES[list].one : NOTICES[list].many, { count }) : null
}
