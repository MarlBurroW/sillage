import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useMemo } from 'react'
import type { AgentKind, StatusBarFormat, StatusBarItem, StatusBarWindows, UserSettingsDto } from '@sillage/protocol'
import { api } from './api'
import { useUserSettings } from './user-settings'
import { queryKeys } from './query-keys'

/**
 * The status line under the composer: what it can show, the default line, and the account's
 * choice. Presentation lives in `components/chat/status-bar`; live values in `status-data.ts`.
 */

export const STATUS_ITEM_KEYS = [
  'cli', 'quota', 'context', 'tokens', 'lastTurn', 'cost', 'agents', 'clock',
  'model', 'version', 'worktree', 'files', 'tools', 'previews', 'shortcuts',
] as const
export type StatusItemKey = (typeof STATUS_ITEM_KEYS)[number]

/**
 * What a configurable line needs to know of one of its items. The composer's status line and the
 * Activity wall's indicator band share the stored form, the resolution and the saving; each keeps
 * its own catalog and pieces.
 */
export interface LineItemSpec<K extends string> {
  key: K
  /** Formats a proportion can take, the first being the default. Absent: plain text. */
  formats?: StatusBarFormat[]
}

/** An item as a line uses it: a known key, a format it accepts, the quota windows choice. */
export interface LineItem<K extends string> {
  key: K
  on: boolean
  format: StatusBarFormat | null
  windows: StatusBarWindows
}

export interface StatusItemSpec extends LineItemSpec<StatusItemKey> {
  /**
   * CLIs whose sessions report it, null for every CLI. Read from the adapters
   * (`apps/server/src/agents`) for Claude Code 2.1.332, Codex 0.172.0 and the other targets of
   * the same release: only the settings preview uses it. In a session an item without a value
   * hides by itself, whatever this says.
   */
  agents: AgentKind[] | null
}

export const STATUS_ITEMS: StatusItemSpec[] = [
  { key: 'cli', agents: null },
  // OpenCode reports no account limits: it bills whatever provider it is pointed at.
  { key: 'quota', agents: ['claude', 'codex', 'copilot', 'grok', 'antigravity'], formats: ['bar', 'ring', 'text'] },
  { key: 'context', agents: null, formats: ['ring', 'bar', 'text'] },
  { key: 'tokens', agents: null },
  { key: 'lastTurn', agents: null },
  { key: 'cost', agents: null },
  // Sub-agents from Claude, Codex and OpenCode; background shells from Antigravity and Copilot.
  { key: 'agents', agents: ['claude', 'codex', 'opencode', 'antigravity', 'copilot'] },
  { key: 'clock', agents: null },
  { key: 'model', agents: null },
  // Only Claude Code names its version when a session starts.
  { key: 'version', agents: ['claude'] },
  { key: 'worktree', agents: null },
  { key: 'files', agents: null },
  { key: 'tools', agents: null },
  { key: 'previews', agents: null },
  { key: 'shortcuts', agents: null },
]

const SPECS = new Map(STATUS_ITEMS.map((spec) => [spec.key, spec]))

export function statusItemSpec(key: StatusItemKey): StatusItemSpec {
  return SPECS.get(key)!
}

export type StatusItem = LineItem<StatusItemKey>

/**
 * The line before the account touches it: what replaced the old fixed row (CLI and session
 * state), plus the quota and tokens most asked about, and running agents, which hide when idle.
 */
export const DEFAULT_STATUS_BAR: StatusBarItem[] = [
  { key: 'cli', on: true },
  { key: 'quota', on: true, format: 'bar', windows: 'busiest' },
  { key: 'tokens', on: true },
  { key: 'agents', on: true },
  { key: 'shortcuts', on: true },
]

/**
 * Every catalog item exactly once, in the stored order: unknown keys (from a later or earlier
 * version) drop out, items added since the choice was saved come last, switched off.
 */
export function resolveLine<K extends string>(stored: StatusBarItem[] | null | undefined, catalog: readonly LineItemSpec<K>[], defaults: StatusBarItem[]): LineItem<K>[] {
  const specs = new Map<string, LineItemSpec<K>>(catalog.map((spec) => [spec.key, spec]))
  const seen = new Set<K>()
  const items: LineItem<K>[] = []
  for (const item of stored ?? defaults) {
    const spec = specs.get(item.key)
    if (!spec || seen.has(spec.key)) continue
    seen.add(spec.key)
    items.push({
      key: spec.key,
      on: item.on,
      format: spec.formats ? (item.format && spec.formats.includes(item.format) ? item.format : spec.formats[0]!) : null,
      windows: item.windows ?? 'busiest',
    })
  }
  for (const spec of catalog) {
    if (!seen.has(spec.key)) items.push({ key: spec.key, on: false, format: spec.formats?.[0] ?? null, windows: 'busiest' })
  }
  return items
}

export function resolveStatusBar(stored: StatusBarItem[] | null | undefined): StatusItem[] {
  return resolveLine(stored, STATUS_ITEMS, DEFAULT_STATUS_BAR)
}

/** The stored form: no nulls, and only the fields an item uses. */
export function storeLine<K extends string>(items: LineItem<K>[]): StatusBarItem[] {
  return items.map((item) => ({
    key: item.key,
    on: item.on,
    ...(item.format ? { format: item.format } : {}),
    ...(item.key === 'quota' ? { windows: item.windows } : {}),
  }))
}

export const storeStatusBar: (items: StatusItem[]) => StatusBarItem[] = storeLine

/** The settings fields holding a configurable line. */
type LineField = 'statusBar' | 'wallIndicators' | 'railEntries' | 'conversationToolbar'

/**
 * An account's line, and a way to change it. Applied immediately, like the composer layout: a
 * switch that takes a round trip to show its item would look broken. `null` restores the default.
 */
export function useLineSetting<K extends string>(field: LineField, catalog: readonly LineItemSpec<K>[], defaults: StatusBarItem[]): {
  items: LineItem<K>[]
  customized: boolean
  save: (items: LineItem<K>[] | null) => void
} {
  const { data } = useUserSettings()
  const queryClient = useQueryClient()
  const mutation = useMutation({
    mutationFn: (line: StatusBarItem[] | null) => api.patch<UserSettingsDto>('/api/me/settings', { [field]: line }),
    onMutate: async (line) => {
      await queryClient.cancelQueries({ queryKey: queryKeys.userSettings.root() })
      const previous = queryClient.getQueryData<UserSettingsDto>(queryKeys.userSettings.root())
      if (previous) queryClient.setQueryData(queryKeys.userSettings.root(), { ...previous, [field]: line })
      return { previous }
    },
    onError: (_error, _items, context) => {
      if (context?.previous) queryClient.setQueryData(queryKeys.userSettings.root(), context.previous)
    },
    onSuccess: (settings) => queryClient.setQueryData(queryKeys.userSettings.root(), settings),
  })
  const stored = data?.[field] ?? null
  // The same list until the setting changes: the status line under a memoized composer would
  // otherwise redraw it with each beat of a streamed reply.
  const items = useMemo(() => resolveLine(stored, catalog, defaults), [stored, catalog, defaults])
  return {
    items,
    customized: stored !== null,
    save: (items) => mutation.mutate(items ? storeLine(items) : null),
  }
}

/** The status line under the composer. */
export function useStatusBar(): { items: StatusItem[]; customized: boolean; save: (items: StatusItem[] | null) => void } {
  return useLineSetting('statusBar', STATUS_ITEMS, DEFAULT_STATUS_BAR)
}
