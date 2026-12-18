import { useSyncExternalStore } from 'react'
import type { ToolItem } from './chat-fold'
import type { MessageKey } from './i18n'
import { toolActivity } from './tool-presentation'

export const TOOL_STYLES = ['inline', 'timeline', 'intent', 'cards', 'console', 'classic', 'sober'] as const
export type ToolStyle = (typeof TOOL_STYLES)[number]
export const DEFAULT_TOOL_STYLE: ToolStyle = 'inline'
export const TOOL_STYLE_LABELS: Record<ToolStyle, MessageKey> = {
  inline: 'toolStyle.inline', timeline: 'toolStyle.timeline', intent: 'toolStyle.intent',
  cards: 'toolStyle.cards', console: 'toolStyle.console', classic: 'toolStyle.classic',
  sober: 'toolStyle.sober',
}

/**
 * How one call row is drawn. Minimal is about what is shown, not how: it keeps each sequence on
 * one line, and a sequence the reader opens, like the calls kept apart, looks like the default.
 */
export function callLook(style: ToolStyle): ToolStyle {
  return style === 'sober' ? DEFAULT_TOOL_STYLE : style
}

const STORAGE_KEY = 'sillage.toolStyle'

/** A style this client knows, else null: never chosen, or chosen on a newer client. */
export function knownToolStyle(value: unknown): ToolStyle | null {
  return TOOL_STYLES.includes(value as ToolStyle) ? value as ToolStyle : null
}

/** Un ancien compte ou une valeur inconnue retrouve les lignes discrètes. */
export function resolveToolStyle(value: unknown): ToolStyle {
  return knownToolStyle(value) ?? DEFAULT_TOOL_STYLE
}

// Null until the person chooses: their profile's default stands in meanwhile (`appearance-sync`).
let chosen = knownToolStyle(localStorage.getItem(STORAGE_KEY))
let fallback: ToolStyle = DEFAULT_TOOL_STYLE
const listeners = new Set<() => void>()

function notify(): void {
  for (const listener of listeners) listener()
}

/** The style in effect: the one chosen, else the default for this person's profile. */
export function currentToolStyle(): ToolStyle {
  return chosen ?? fallback
}

/** What the account keeps: null until the person chooses. */
export function chosenToolStyle(): ToolStyle | null {
  return chosen
}

export function subscribeToolStyle(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/**
 * Kept even when it matches the default, which depends on the profile: someone who picked Inline
 * keeps it whatever their profile says. Null forgets the choice.
 */
export function applyToolStyle(next: ToolStyle | null): void {
  if (next === null) localStorage.removeItem(STORAGE_KEY)
  else localStorage.setItem(STORAGE_KEY, next)
  chosen = next
  notify()
}

/** The default for someone who has not chosen, from their profile. */
export function setToolStyleFallback(next: ToolStyle): void {
  if (next === fallback) return
  fallback = next
  notify()
}

export function useToolStyle(): [ToolStyle, (next: ToolStyle) => void] {
  return [useSyncExternalStore(subscribeToolStyle, currentToolStyle), applyToolStyle]
}

/**
 * How activity lines word a running call, for `describeActivity`: Minimal says what kind of work it
 * is, the other styles name the tool their rows show.
 */
export function useRunningToolLabel(): ((tool: ToolItem) => string) | undefined {
  const [style] = useToolStyle()
  return style === 'sober' ? toolActivity : undefined
}
