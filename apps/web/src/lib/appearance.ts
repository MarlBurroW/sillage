import { useSyncExternalStore } from 'react'
import { locale } from './i18n'

/**
 * Fine theme settings applied to `<html>` for the entire app. `hue` is shared with the accent;
 * `tint` scales surface chroma without changing accents; `lift` shifts surface lightness without
 * changing text.
 */

interface AppearanceSetting {
  key: string
  property: string
  fallback: number
  min: number
  max: number
  step: number
  /** The default until it changed: see `chosenValues`. */
  former?: number
  /**
   * An iPhone draws another default, from the size of text it is set to (styles/phone.css):
   * `fallback` is a choice there like any other value, and stays one wherever it was made.
   */
  varies?: boolean
}

export const APPEARANCE_SETTINGS = {
  // Defaults match tokens.css: hue 318 and subdued ambience (0.25).
  hue: { key: 'sillage.hue', property: '--sg-hue', fallback: 318, min: 0, max: 360, step: 1 },
  tint: { key: 'sillage.tint', property: '--sg-tint', fallback: 0.25, min: 0, max: 2.5, step: 0.05 },
  // Deliberately narrow bounds: beyond them surfaces approach text colors and contrast collapses
  // instead of simply getting lighter. The light theme stops sooner, where its surfaces reach white
  // (`--sg-light-lift` in tokens.css).
  lift: { key: 'sillage.lift', property: '--sg-lift', fallback: 0, min: -0.06, max: 0.12, step: 0.005 },

  /*
   * Thread reading comfort. These three settings affect message text only: enlarging conversations
   * must not move the sidebar. `readingSoftness` blends ink toward its muted shade rather than
   * reducing opacity, which would let backgrounds show through and change rendering. Cap at 0.6:
   * beyond it text becomes unreadable rather than soft.
   */
  // One shared limit keeps the thread, draft, and composer aligned.
  conversationWidth: {
    key: 'sillage.conversationWidth',
    property: '--sg-conversation-width',
    fallback: 768,
    min: 768,
    max: 1600,
    step: 32,
  },
  readingSize: {
    key: 'sillage.readingSize',
    property: '--sg-read-size',
    fallback: 1,
    min: 0.8125,
    max: 1.25,
    step: 0.0625,
    former: 0.9375,
    varies: true,
  },
  readingLeading: {
    key: 'sillage.readingLeading',
    property: '--sg-read-leading',
    fallback: 1.5,
    min: 1.4,
    max: 2.1,
    step: 0.05,
    former: 1.65,
  },
  readingSoftness: {
    key: 'sillage.readingSoftness',
    property: '--sg-read-softness',
    fallback: 0,
    min: 0,
    max: 0.6,
    step: 0.05,
  },

  /*
   * Visual separation between a question and the following answer. Controls accent tint on the user
   * bubble: zero restores the original neutral surface, maximum produces a colored block. Alignment
   * and width already distinguish roles and do not change.
   */
  messageContrast: {
    key: 'sillage.messageContrast',
    property: '--sg-message-contrast',
    fallback: 0.45,
    min: 0,
    max: 1,
    step: 0.05,
  },
} satisfies Record<string, AppearanceSetting>

export type AppearanceKey = keyof typeof APPEARANCE_SETTINGS

function read({ key, fallback }: AppearanceSetting): number {
  const raw = localStorage.getItem(key)
  if (raw === null) return fallback
  const parsed = Number(raw)
  // `lift` accepts zero and negative values: check only finiteness.
  return Number.isFinite(parsed) ? parsed : fallback
}

/*
 * Outside React: account synchronization rewrites these values at load and all displaying screens
 * must follow without remounting.
 */
let values = Object.fromEntries(
  Object.entries(APPEARANCE_SETTINGS).map(([name, setting]) => [name, read(setting)]),
) as Record<AppearanceKey, number>
/** At their default because somebody asked for it: the others at theirs follow whatever it becomes. */
let stated: ReadonlySet<AppearanceKey> = new Set(
  (Object.entries(APPEARANCE_SETTINGS) as [AppearanceKey, AppearanceSetting][])
    .filter(([name, { key, fallback, varies }]) => varies && values[name] === fallback && localStorage.getItem(key) !== null)
    .map(([name]) => name),
)
const listeners = new Set<() => void>()

export function currentAppearance(): Record<AppearanceKey, number> {
  return values
}

export function subscribeAppearance(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** What the account keeps: only what was moved, so that a default can change for everybody else. */
export function changedValues(): Partial<Record<AppearanceKey, number>> {
  return Object.fromEntries(
    (Object.keys(APPEARANCE_SETTINGS) as AppearanceKey[]).flatMap((name) =>
      values[name] === APPEARANCE_SETTINGS[name].fallback && !stated.has(name) ? [] : [[name, values[name]]]),
  )
}

/** Whether a value is worth keeping, or no more than the default everybody has. */
export const isChoice = (name: AppearanceKey, value: number): boolean => {
  const { fallback, varies = false }: AppearanceSetting = APPEARANCE_SETTINGS[name]
  return varies || value !== fallback
}

/**
 * What an account's copy chose. One that names every slider dates from when untouched ones were
 * sent too: there the default of the time is not a choice.
 */
export function chosenValues(stored: Record<string, unknown> | undefined): Partial<Record<AppearanceKey, number>> {
  const settings = Object.entries(APPEARANCE_SETTINGS) as [AppearanceKey, AppearanceSetting][]
  const sentWhole = settings.every(([name]) => typeof stored?.[name] === 'number')
  return Object.fromEntries(
    settings.flatMap(([name, { former }]) => {
      const value = stored?.[name]
      return typeof value !== 'number' || (sentWhole && value === former) ? [] : [[name, value]]
    }),
  )
}

/**
 * Apply values, `null` for those going back to their default: untouched settings should leave
 * nothing in `localStorage` or on `<html>`.
 */
export function applyAppearance(next: Partial<Record<AppearanceKey, number | null>>): void {
  const root = document.documentElement
  const merged = { ...values }
  const asked = new Set(stated)
  for (const [name, value] of Object.entries(next) as [AppearanceKey, number | null][]) {
    const setting = APPEARANCE_SETTINGS[name]
    merged[name] = value ?? setting.fallback
    asked.delete(name)
    if (value === null || !isChoice(name, value)) {
      root.style.removeProperty(setting.property)
      localStorage.removeItem(setting.key)
    } else {
      if (value === setting.fallback) asked.add(name)
      root.style.setProperty(setting.property, String(value))
      localStorage.setItem(setting.key, String(value))
    }
  }
  values = merged
  stated = asked
  for (const listener of listeners) listener()
}

const setAppearance = (name: AppearanceKey, value: number) => applyAppearance({ [name]: value })

/**
 * Reset only currently visible settings: the button below typography sliders must not remove an
 * accent chosen elsewhere.
 */
function resetAppearance(names?: AppearanceKey[]): void {
  const targets = names ?? (Object.keys(APPEARANCE_SETTINGS) as AppearanceKey[])
  applyAppearance(Object.fromEntries(targets.map((name) => [name, null])))
}

export function useAppearance() {
  const current = useSyncExternalStore(subscribeAppearance, currentAppearance)
  return { values: current, set: setAppearance, reset: resetAppearance }
}

/** Resolved token color for displaying actual values. */
export function resolveToken(token: string): string {
  const probe = document.createElement('span')
  probe.style.color = `var(${token})`
  probe.style.display = 'none'
  document.body.appendChild(probe)
  const value = getComputedStyle(probe).color
  probe.remove()
  return value
}

/** A setting in words, beside its slider and for a screen reader. */
export function appearanceText(name: AppearanceKey, value: number): string {
  const number = (input: number, digits = 0, fixed = false) => input.toLocaleString(locale(), { maximumFractionDigits: digits, minimumFractionDigits: fixed ? digits : 0 })
  switch (name) {
    case 'hue': return `${number(value)}°`
    case 'conversationWidth': return `${number(value)} px`
    case 'readingSize': return `${number(value * 16)} px`
    case 'readingLeading': return number(value, 2, true)
    // A step either way from the theme's own light, not a share of anything.
    case 'lift': return `${value > 0 ? '+' : ''}${number(value * 100, 1)}`
    default: return `${number(value * 100)} %`
  }
}
