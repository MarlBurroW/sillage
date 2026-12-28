import { useEffect, useLayoutEffect } from 'react'
import type { AppearancePrefs, WelcomeProfile } from '@sillage/protocol'
import {
  APPEARANCE_SETTINGS,
  applyAppearance,
  changedValues,
  chosenValues,
  isChoice,
  subscribeAppearance,
  type AppearanceKey,
} from './appearance'
import { api } from './api'
import { fonts, type FontSlot } from './fonts'
import type { Preference } from './preference'
import { sessionRows } from './session-rows'
import { syntaxTheme } from './syntax-theme'
import { THEMES, applyTheme, currentTheme, subscribeTheme, type Theme } from './theme'
import { DEFAULT_THINKING_DISPLAY, thinkingDisplay } from './thinking-display'
import { DEFAULT_TOOL_STYLE, toolStyle } from './tool-style'
import { typingIndicator } from './typing-indicator'
import { useUserSettings } from './user-settings'

/**
 * Display preferences stored on the account, field by field in `SYNCED_APPEARANCE`. `localStorage`
 * remains the pre-hydration cache read by `index.html` to prevent default-color flashes. The
 * account is authoritative: apply its copy when received and send every local change back.
 */

/** How this client reads, adopts and watches one field of the account's appearance. */
interface SyncedField<V> {
  read: () => V
  /** The account's copy: absent on older accounts, or written by another version of the client. */
  adopt: (stored: unknown) => void
  subscribe: (listener: () => void) => () => void
}

/**
 * Adopt the account's copy of a preference when it differs. Unknown values (removed since, or
 * from a newer client) resolve like stored ones, to the fallback; `keepUnknown` leaves the local
 * value instead.
 */
function adoptPreference<T>(preference: Preference<T>, stored: unknown, keepUnknown = false): void {
  const next = keepUnknown ? preference.resolve(stored, preference.current()) : preference.resolve(stored)
  if (next !== preference.current()) preference.apply(next)
}

function preferenceField<T>(preference: Preference<T>, keepUnknown = false): SyncedField<T> {
  return {
    read: preference.current,
    adopt: (stored) => adoptPreference(preference, stored, keepUnknown),
    subscribe: preference.subscribe,
  }
}

const FONT_SLOTS: readonly FontSlot[] = ['sans', 'mono']

/**
 * Every field of `AppearancePrefs`, in the order sent. Typed over the protocol's interface, so a
 * field added there does not compile until it is listed here; a test holds the list to the schema
 * the server validates with.
 */
export const SYNCED_APPEARANCE: { [K in keyof AppearancePrefs]-?: SyncedField<AppearancePrefs[K]> } = {
  theme: {
    read: currentTheme,
    // Ignore names removed since saving rather than applying them unchanged.
    adopt: (stored) => {
      if (THEMES.includes(stored as Theme) && stored !== currentTheme()) applyTheme(stored as Theme)
    },
    subscribe: subscribeTheme,
  },
  // Like the theme: a palette removed since saving leaves the local one.
  syntax: preferenceField(syntaxTheme, true),
  typingIndicator: preferenceField(typingIndicator),
  // Null until chosen, so the profile's default keeps applying on every device.
  toolStyle: preferenceField(toolStyle.choice),
  thinkingDisplay: preferenceField(thinkingDisplay.choice),
  sessionRows: preferenceField(sessionRows),
  fonts: {
    read: () => ({ sans: fonts.sans.current(), mono: fonts.mono.current() }),
    // A missing or unknown family means the system stack, like a reset on another device.
    adopt: (stored) => {
      const ids = stored as Partial<Record<FontSlot, unknown>> | null | undefined
      for (const slot of FONT_SLOTS) adoptPreference(fonts[slot], ids?.[slot])
    },
    subscribe: (listener) => {
      const stops = FONT_SLOTS.map((slot) => fonts[slot].subscribe(listener))
      return () => {
        for (const stop of stops) stop()
      }
    },
  },
  values: {
    read: changedValues,
    // Apply all known sliders, including defaults for omitted ones: a reset on another device must
    // reset this one too.
    adopt: (stored) => {
      const values = chosenValues(stored as Record<string, unknown> | undefined)
      const current = changedValues()
      const next: Partial<Record<AppearanceKey, number | null>> = {}
      for (const [name, setting] of Object.entries(APPEARANCE_SETTINGS) as [AppearanceKey, typeof APPEARANCE_SETTINGS[AppearanceKey]][]) {
        const value = values[name]
        const clamped = value === undefined ? null : Math.min(setting.max, Math.max(setting.min, value))
        const wanted = clamped !== null && isChoice(name, clamped) ? clamped : null
        if (wanted !== (current[name] ?? null)) next[name] = wanted
      }
      if (Object.keys(next).length > 0) applyAppearance(next)
    },
    subscribe: subscribeAppearance,
  },
}

const SYNCED_FIELDS = Object.entries(SYNCED_APPEARANCE) as [keyof AppearancePrefs, SyncedField<unknown>][]

/** Sliders move continuously: write only after the gesture settles. */
const PUSH_DELAY_MS = 500

let timer: ReturnType<typeof setTimeout> | null = null
let inFlight = 0
// True while applying the server copy: do not send that back as a local change.
let adopting = false

/** What the account keeps of this browser's appearance. */
export function appearanceSnapshot(): AppearancePrefs {
  return Object.fromEntries(SYNCED_FIELDS.map(([name, field]) => [name, field.read()])) as unknown as AppearancePrefs
}

function schedulePush(): void {
  if (adopting) return
  if (timer) clearTimeout(timer)
  timer = setTimeout(() => {
    timer = null
    push()
  }, PUSH_DELAY_MS)
}

function push(): void {
  inFlight += 1
  // Do not update query cache: the reply adds nothing to the sent data and reapplying it could undo
  // a newer gesture.
  void api
    .patch('/api/me/settings', { appearance: appearanceSnapshot() })
    .catch(() => {
      // Offline or expired session: local cache retains settings and the next change retries sending.
    })
    .finally(() => {
      inFlight -= 1
    })
}

/** Apply the account's copy, without sending it back as a local change. */
export function adoptAppearance(prefs: AppearancePrefs): void {
  adopting = true
  try {
    for (const [name, field] of SYNCED_FIELDS) field.adopt(prefs[name])
  } finally {
    adopting = false
  }
}

/**
 * Someone who said they are not technical reads what agents say and do, not how (card 285): no
 * reasoning and one line per sequence of calls, until they choose otherwise in Appearance.
 */
function adoptProfile(profile: WelcomeProfile | null): void {
  const novice = profile === 'nonTechnical'
  adopting = true
  try {
    toolStyle.setFallback(novice ? 'sober' : DEFAULT_TOOL_STYLE)
    thinkingDisplay.setFallback(novice ? 'hidden' : DEFAULT_THINKING_DISPLAY)
  } finally {
    adopting = false
  }
}

/** Mount once in the authenticated shell. */
export function useAppearanceSync(): void {
  const { data: settings } = useUserSettings()

  // Before the first paint of a thread, which would otherwise show the reasoning for a moment.
  const profile = settings?.onboarding?.answers.profile ?? null
  useLayoutEffect(() => adoptProfile(profile), [profile])

  useEffect(() => {
    const unsubscribe = SYNCED_FIELDS.map(([, field]) => field.subscribe(schedulePush))
    return () => {
      for (const stop of unsubscribe) stop()
    }
  }, [])

  const appearance = settings?.appearance
  useEffect(() => {
    if (appearance === undefined) return
    // Never saved: adopt this browser's existing settings for the account instead of overwriting
    // them with defaults.
    if (appearance === null) {
      push()
      return
    }
    // A pending or in-flight send is newer than this copy.
    if (timer || inFlight > 0) return
    adoptAppearance(appearance)
  }, [appearance])
}
