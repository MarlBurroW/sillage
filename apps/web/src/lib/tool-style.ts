import type { ToolItem } from './chat-fold'
import type { MessageKey } from './i18n'
import { createPreference, withProfileDefault } from './preference'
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

/**
 * The style in effect: the one chosen, else the default for this person's profile. The choice is
 * null until made, and unknown values (a style removed since, or one from a newer client) count as
 * none.
 */
export const toolStyle = withProfileDefault(createPreference({
  key: 'sillage.toolStyle',
  values: TOOL_STYLES,
  fallback: null,
  synced: 'toolStyle',
}), DEFAULT_TOOL_STYLE)

/**
 * How activity lines word a running call, for `describeActivity`: Minimal says what kind of work it
 * is, the other styles name the tool their rows show.
 */
export function useRunningToolLabel(): ((tool: ToolItem) => string) | undefined {
  return toolStyle.use() === 'sober' ? toolActivity : undefined
}
