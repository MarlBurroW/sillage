import type { StatusBarItem } from '@sillage/protocol'
import { useLineSetting, type LineItem, type LineItemSpec } from './status-bar'

/**
 * Which buttons stay in view and which wait one click away in a « More » menu, for the conversation
 * toolbar and the rail. Same stored form and rules as the status line, where `on` means pinned.
 *
 * The catalogs list movable buttons only. The rail's search, Activity, Notifications, projects,
 * settings and account, and the panel toggle, never move: they are the interface's spine, and the
 * welcome conversation points at some of them (`show_interface`).
 */

export const CONVERSATION_TOOL_KEYS = [
  'find', 'side-question', 'card', 'actions', 'create-project', 'concentration',
  'turns', 'details', 'usage', 'instructions', 'compact', 'export', 'handoff', 'move', 'goal',
] as const
export type ConversationToolKey = (typeof CONVERSATION_TOOL_KEYS)[number]

export const CONVERSATION_TOOLS: LineItemSpec<ConversationToolKey>[] = CONVERSATION_TOOL_KEYS.map((key) => ({ key }))

/**
 * In view, what is used mid-conversation or shows a state (the card, running actions, focus), and
 * creating a project, which only discussions offer and the welcome conversation leads to; in the
 * menu, what opens a dialog once in a while.
 */
export const DEFAULT_CONVERSATION_TOOLBAR: StatusBarItem[] = CONVERSATION_TOOL_KEYS.map((key, index) => ({ key, on: index < 6 }))

export const RAIL_ENTRY_KEYS = ['discussions', 'pulls', 'benchmarks', 'automations', 'radio', 'supervision', 'appearance'] as const
export type RailEntryKey = (typeof RAIL_ENTRY_KEYS)[number]

export const RAIL_ENTRIES: LineItemSpec<RailEntryKey>[] = RAIL_ENTRY_KEYS.map((key) => ({ key }))

/**
 * Where a pinned entry stands: spaces under the search, tools above the settings. Order within a
 * group follows the account's list.
 */
export const RAIL_ENTRY_GROUP: Record<RailEntryKey, 'spaces' | 'tools'> = {
  discussions: 'spaces',
  pulls: 'spaces',
  benchmarks: 'spaces',
  automations: 'spaces',
  radio: 'tools',
  supervision: 'tools',
  appearance: 'tools',
}

export const DEFAULT_RAIL_ENTRIES: StatusBarItem[] = RAIL_ENTRY_KEYS.map((key) => ({ key, on: key === 'discussions' || key === 'pulls' }))

export type ToolbarItem<K extends string> = LineItem<K>

/**
 * What a bar shows and what its menu lists. Only buttons available here count. Pinned ones beyond
 * `capacity` join the menu ahead of the others, so a narrow thread gives up its last pinned button
 * first and the menu still lists everything in the account's order.
 */
export function splitToolbar<K extends string>(
  items: readonly ToolbarItem<K>[],
  available: (key: K) => boolean,
  capacity = Number.POSITIVE_INFINITY,
): { shown: K[]; more: K[] } {
  const pinned = items.filter((item) => item.on && available(item.key)).map((item) => item.key)
  const fits = Math.max(0, Math.floor(capacity))
  const shown = pinned.slice(0, fits)
  const rest = items.filter((item) => !item.on && available(item.key)).map((item) => item.key)
  return { shown, more: [...pinned.slice(fits), ...rest] }
}

/**
 * Pins or unpins one button. It moves to the boundary between the two groups: a button brought out
 * of the menu shows last in the bar, beside the menu it left, and one put away heads the menu.
 */
export function setPinned<K extends string>(items: readonly ToolbarItem<K>[], key: K, on: boolean): ToolbarItem<K>[] {
  const moving = items.find((item) => item.key === key)
  if (!moving) return [...items]
  const rest = items.filter((item) => item.key !== key)
  let boundary = 0
  rest.forEach((item, index) => { if (item.on) boundary = index + 1 })
  return [...rest.slice(0, boundary), { ...moving, on }, ...rest.slice(boundary)]
}

export type ToolbarTarget = 'conversation' | 'rail'

export function useConversationToolbar() {
  return useLineSetting('conversationToolbar', CONVERSATION_TOOLS, DEFAULT_CONVERSATION_TOOLBAR)
}

export function useRailEntries() {
  return useLineSetting('railEntries', RAIL_ENTRIES, DEFAULT_RAIL_ENTRIES)
}
