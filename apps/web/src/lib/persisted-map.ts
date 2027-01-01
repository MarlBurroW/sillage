/**
 * What must survive the system closing the app: unsent text, reading positions, a list's filter.
 * A phone removes an installed app from memory without telling it, sometimes a minute after it
 * was left, so each value is written shortly after it changes and again as the page is hidden.
 *
 * localStorage rather than IndexedDB: its writes finish before the call returns, while an
 * IndexedDB transaction opened as the page is suspended may never commit. It is small, though,
 * and shared with every display preference: keep large content in `local-store`.
 *
 * Each account has its own copy, forgotten when it signs out.
 */

const ACCOUNT_KEY = 'sillage.account'
const PREFIX = 'sillage.kept:'
/** Long enough to skip the keystrokes of a word, short enough to lose none when the app is killed. */
const WRITE_DELAY_MS = 300

/** Storage may be refused, where even reading it throws: values then last as long as the page. */
export function attempt<T>(run: () => T): T | undefined {
  try {
    return run()
  } catch {
    return undefined
  }
}

let account: string | null = attempt(() => localStorage.getItem(ACCOUNT_KEY)) ?? null
const maps = new Set<{ reload: () => void; flush: () => void; tab: boolean }>()

/** Also drop in-tab copies when the server ends the session while it is open. */
export function forgetTabData(): void {
  if (!account) return
  clearKept(attempt(() => sessionStorage), ':' + account)
  for (const map of maps) if (map.tab) map.reload()
}

function clearKept(store: Storage | undefined, mine: string) {
  if (!store) return
  for (const key of attempt(() => Array.from({ length: store.length }, (_, index) => store.key(index) ?? '')) ?? []) {
    if (key.startsWith(PREFIX) && key.endsWith(mine)) attempt(() => store.removeItem(key))
  }
}

/** The account this browser last opened, known before the server confirms the session. */
export function currentAccount(): string | null {
  return account
}

/** From here on, values are read from and written to this account. */
export function openAccount(userId: string): void {
  if (userId === account) return
  for (const map of maps) map.flush()
  account = userId
  attempt(() => localStorage.setItem(ACCOUNT_KEY, userId))
  for (const map of maps) map.reload()
}

/** Signed out: nothing this account typed or looked at stays on the device. */
export function forgetAccount(): void {
  const mine = account && `:${account}`
  account = null
  attempt(() => localStorage.removeItem(ACCOUNT_KEY))
  if (mine) {
    clearKept(attempt(() => localStorage), mine)
    clearKept(attempt(() => sessionStorage), mine)
  }
  for (const map of maps) map.reload()
}

export interface PersistedMap<T> {
  get(key: string): T | undefined
  set(key: string, value: T): void
  delete(key: string): void
  keys(): string[]
  readonly size: number
  /** Told on every change, whoever made it. */
  subscribe(listener: () => void): () => void
  /** Whether the value comes from an earlier run of the app rather than from this one. */
  restored(key: string): boolean
}

type Entry<T> = { at: number; value: T }

export function persistedMap<T>(name: string, { maxEntries, maxAge = Infinity, tab = false, validate }: {
  /** Keep independent work in each tab, surviving a reload but not a new sign-in. */
  tab?: boolean
  /** The least recently written go first. */
  maxEntries: number
  /** Milliseconds after which a value no longer means anything. */
  maxAge?: number
  /** Turns what an older build stored into a value, or null to drop it. */
  validate: (stored: unknown) => T | null
}): PersistedMap<T> {
  let entries = new Map<string, Entry<T>>()
  /** Keys this page changed since the last write: only they replace what another tab stored. */
  const dirty = new Set<string>()
  const fromBefore = new Set<string>()
  const listeners = new Set<() => void>()
  let timer: ReturnType<typeof setTimeout> | null = null

  const storage = () => tab ? sessionStorage : localStorage
  const storageKey = () => account === null ? null : `${PREFIX}${name}:${account}`

  const read = (): Map<string, Entry<T>> => {
    const key = storageKey()
    const stored = key && attempt(() => JSON.parse(storage().getItem(key) ?? '[]') as unknown)
    const found = new Map<string, Entry<T>>()
    if (!Array.isArray(stored)) return found
    for (const row of stored) {
      if (!Array.isArray(row) || typeof row[0] !== 'string' || typeof row[1] !== 'number' || Date.now() - row[1] > maxAge) continue
      const value = attempt(() => validate(row[2]))
      if (value !== null && value !== undefined) found.set(row[0], { at: row[1], value })
    }
    return found
  }

  const notify = () => { for (const listener of listeners) listener() }

  /** Oldest first, so that trimming and iterating agree. */
  const trim = (from: Map<string, Entry<T>>) => {
    while (from.size > maxEntries) from.delete(from.keys().next().value!)
  }

  const flush = () => {
    if (timer !== null) clearTimeout(timer)
    timer = null
    const key = storageKey()
    if (!key || dirty.size === 0) return
    // Another tab may have written since: change only our keys in what is there now.
    const stored = read()
    for (const changed of dirty) {
      const entry = entries.get(changed)
      stored.delete(changed)
      if (entry) stored.set(changed, entry)
    }
    trim(stored)
    while (true) {
      const rows = [...stored].map(([id, { at, value }]) => [id, at, value])
      const written = attempt(() => {
        if (rows.length) storage().setItem(key, JSON.stringify(rows))
        else storage().removeItem(key)
        return true
      })
      // Out of room: the oldest half goes, rather than the text being typed now.
      if (written || stored.size <= 1) break
      for (const old of [...stored.keys()].slice(0, Math.ceil(stored.size / 2))) stored.delete(old)
    }
    dirty.clear()
  }

  const changed = (key: string) => {
    dirty.add(key)
    fromBefore.delete(key)
    timer ??= setTimeout(flush, WRITE_DELAY_MS)
    notify()
  }

  const reload = () => {
    dirty.clear()
    entries = read()
    fromBefore.clear()
    for (const key of entries.keys()) fromBefore.add(key)
    notify()
  }

  reload()
  maps.add({ reload, flush, tab })
  if (typeof document !== 'undefined') {
    window.addEventListener('pagehide', flush)
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flush() })
    // Another tab wrote: take its values, except those being changed here.
    window.addEventListener('storage', (event) => {
      if (event.key !== storageKey()) return
      const theirs = read()
      for (const key of dirty) {
        const ours = entries.get(key)
        theirs.delete(key)
        if (ours) theirs.set(key, ours)
      }
      entries = theirs
      notify()
    })
  }

  return {
    get: (key) => entries.get(key)?.value,
    set(key, value) {
      entries.delete(key)
      entries.set(key, { at: Date.now(), value })
      trim(entries)
      changed(key)
    },
    delete(key) {
      if (entries.delete(key)) changed(key)
    },
    keys: () => [...entries.keys()],
    get size() { return entries.size },
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    restored: (key) => fromBefore.has(key),
  }
}
