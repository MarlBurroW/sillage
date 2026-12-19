import { useSyncExternalStore } from 'react'
import type { AppearancePrefs } from '@sillage/protocol'

/**
 * One display choice kept in this browser's `localStorage`, declared like `APPEARANCE_SETTINGS`
 * rather than written out as its own current/subscribe/apply/use set. Read once at load and held
 * outside React: account synchronization rewrites it, and every screen showing it must follow
 * without remounting.
 */

export interface PreferenceOptions<T, K extends keyof AppearancePrefs | undefined> {
  /** `localStorage` key, also read by `index.html` for the few applied before the bundle. */
  key: string
  /** The values this client knows, or a parser returning null for anything else. */
  values: readonly T[] | ((raw: unknown) => T | null)
  /** In effect while nothing known is stored: never chosen, or chosen on a newer client. */
  fallback: T
  /**
   * The `AppearancePrefs` field the account keeps it under. Typed against the protocol, whose
   * fields `appearance-sync` must each list; absent for a choice that stays on this device.
   */
  synced?: K
  /**
   * Store the fallback too when it is chosen, instead of forgetting the key: the choice then
   * stands even if a later release changes the default.
   */
  storeFallback?: boolean
  /**
   * What the value changes on the page (an attribute, a CSS variable), on every `apply`. Not at
   * load: what must show before the first paint is set by `index.html` or at boot (`restoreFonts`).
   */
  effect?: (value: T) => void
}

export interface Preference<T, K extends keyof AppearancePrefs | undefined = keyof AppearancePrefs | undefined> {
  current(): T
  subscribe(listener: () => void): () => void
  apply(next: T): void
  use(): T
  /** A known value from storage or the account, else `otherwise` (the fallback by default). */
  resolve(raw: unknown, otherwise?: T): T
  readonly synced: K
}

export function createPreference<T extends string | number | null, K extends keyof AppearancePrefs | undefined = undefined>(
  options: PreferenceOptions<T, K>,
): Preference<T, K> {
  const { key, values, fallback, storeFallback = false, effect } = options
  const resolve = (raw: unknown, otherwise: T = fallback): T => {
    if (typeof values === 'function') return values(raw) ?? otherwise
    return values.includes(raw as T) ? raw as T : otherwise
  }
  let value = resolve(localStorage.getItem(key))
  const listeners = new Set<() => void>()
  const current = () => value
  const subscribe = (listener: () => void) => {
    listeners.add(listener)
    return () => {
      listeners.delete(listener)
    }
  }
  // Untouched choices leave nothing in `localStorage`, like the appearance sliders.
  const apply = (next: T) => {
    if (next === fallback && !storeFallback) localStorage.removeItem(key)
    else localStorage.setItem(key, String(next))
    value = next
    effect?.(next)
    for (const listener of listeners) listener()
  }
  return {
    current,
    subscribe,
    apply,
    // Also the server snapshot: a render outside a browser, as in tests, must not throw.
    use: () => useSyncExternalStore(subscribe, current, current),
    resolve,
    synced: options.synced as K,
  }
}

/**
 * A choice that stays null until the person picks, standing on a default their profile sets after
 * load (card 285, `appearance-sync`). Storage and the account keep the choice alone, even one that
 * matches the default: someone who picked it keeps it whatever their profile says. Screens read
 * `current`.
 */
export interface ProfiledPreference<T> {
  choice: Preference<T | null>
  current(): T
  subscribe(listener: () => void): () => void
  /** Null forgets the choice. */
  apply(next: T | null): void
  use(): T
  /** The default for someone who has not chosen, from their profile. */
  setFallback(next: T): void
}

export function withProfileDefault<T extends string>(choice: Preference<T | null>, initial: T): ProfiledPreference<T> {
  let fallback = initial
  const listeners = new Set<() => void>()
  const current = () => choice.current() ?? fallback
  const subscribe = (listener: () => void) => {
    listeners.add(listener)
    const stop = choice.subscribe(listener)
    return () => {
      listeners.delete(listener)
      stop()
    }
  }
  return {
    choice,
    current,
    subscribe,
    apply: choice.apply,
    use: () => useSyncExternalStore(subscribe, current, current),
    setFallback: (next) => {
      if (next === fallback) return
      fallback = next
      for (const listener of listeners) listener()
    },
  }
}
