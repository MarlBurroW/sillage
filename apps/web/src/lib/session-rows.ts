import type { ConversationOrigin } from '@sillage/protocol'
import type { MessageKey, translate } from './i18n'
import { createPreference } from './preference'

export function sessionOriginLabel(t: typeof translate, origin: ConversationOrigin | Pick<ConversationOrigin, 'transport'>): string {
  if (!('label' in origin)) {
    if (origin.transport === 'mcp') return t('sessionRows.launch.mcp')
    return t(origin.transport === 'rest' ? 'sessionRows.launch.rest' : 'sessionRows.launch.unknown')
  }
  // The local stdio label already names MCP. Older keys may have no transport on record.
  if (!origin.tokenId || !origin.transport) return t('shell.conversation.origin', { label: origin.label })
  return t(origin.transport === 'mcp' ? 'shell.conversation.origin.mcp' : 'shell.conversation.origin.api', { label: origin.label })
}

/**
 * What each session row says in the navigation, from the least to the most. A preset is a set of
 * fields: the title's line takes the age, card number and favourite; up to three lines go under it
 * (A: state and Git, B: where the session sits, C: model and usage), then two lines of the last
 * message. Display only, per account like the tool style.
 */
export const SESSION_ROW_PRESETS = ['minimal', 'standard', 'status', 'model', 'git', 'usage', 'organisation', 'message', 'complete'] as const
type SessionRowPreset = (typeof SESSION_ROW_PRESETS)[number]
const DEFAULT_SESSION_ROWS: SessionRowPreset = 'standard'

export type SessionRowField =
  | 'age' | 'card' | 'star'
  | 'state' | 'since' | 'branch' | 'gitStats' | 'pr'
  | 'cardTitle' | 'origin' | 'owner' | 'created'
  | 'model' | 'effort' | 'account' | 'cost' | 'tokens' | 'context' | 'turns'
  | 'excerpt'

/** Which line a field fills: the title's (1), one under it, or the excerpt's two. */
const FIELD_LINE: Record<SessionRowField, 1 | 'A' | 'B' | 'C' | 'excerpt'> = {
  age: 1, card: 1, star: 1,
  state: 'A', since: 'A', branch: 'A', gitStats: 'A', pr: 'A',
  cardTitle: 'B', origin: 'B', owner: 'B', created: 'B',
  model: 'C', effort: 'C', account: 'C', cost: 'C', tokens: 'C', context: 'C', turns: 'C',
  excerpt: 'excerpt',
}

export const SESSION_ROW_FIELDS: Record<SessionRowPreset, readonly SessionRowField[]> = {
  minimal: [],
  standard: ['age', 'card', 'star'],
  status: ['card', 'star', 'state', 'since'],
  model: ['age', 'card', 'star', 'model', 'effort', 'account'],
  git: ['age', 'card', 'star', 'branch', 'gitStats', 'pr'],
  usage: ['age', 'card', 'star', 'cost', 'tokens', 'context', 'turns'],
  organisation: ['age', 'star', 'cardTitle', 'origin', 'owner', 'created'],
  message: ['age', 'card', 'star', 'excerpt'],
  complete: ['age', 'card', 'star', 'state', 'since', 'branch', 'gitStats', 'pr', 'model', 'cost', 'context', 'turns'],
}

export const SESSION_ROW_LABELS: Record<SessionRowPreset, MessageKey> = {
  minimal: 'sessionRows.minimal',
  standard: 'sessionRows.standard',
  status: 'sessionRows.status',
  model: 'sessionRows.model',
  git: 'sessionRows.git',
  usage: 'sessionRows.usage',
  organisation: 'sessionRows.organisation',
  message: 'sessionRows.message',
  complete: 'sessionRows.complete',
}

/** What a preset adds, in a few words under its name in Appearance. */
export const SESSION_ROW_HINTS: Record<SessionRowPreset, MessageKey> = {
  minimal: 'sessionRows.minimal.hint',
  standard: 'sessionRows.standard.hint',
  status: 'sessionRows.status.hint',
  model: 'sessionRows.model.hint',
  git: 'sessionRows.git.hint',
  usage: 'sessionRows.usage.hint',
  organisation: 'sessionRows.organisation.hint',
  message: 'sessionRows.message.hint',
  complete: 'sessionRows.complete.hint',
}

const FIELD_SETS = new Map(SESSION_ROW_PRESETS.map((preset) => [preset, new Set(SESSION_ROW_FIELDS[preset])]))

/** A preset's fields as a set, built once: rows read them on every render. */
export function sessionRowFields(preset: SessionRowPreset): ReadonlySet<SessionRowField> {
  return FIELD_SETS.get(preset)!
}

/** Lines a row takes with these fields: the title's, one per line under it, two for the excerpt. */
export function sessionRowLines(fields: readonly SessionRowField[]): number {
  const under = new Set(fields.map((field) => FIELD_LINE[field]).filter((line) => line !== 1))
  return 1 + [...under].filter((line) => line !== 'excerpt').length + (under.has('excerpt') ? 2 : 0)
}

/** Accounts that never chose, and values from a newer client, get the standard row. */
export const sessionRows = createPreference({
  key: 'sillage.sessionRows',
  values: SESSION_ROW_PRESETS,
  fallback: DEFAULT_SESSION_ROWS,
  synced: 'sessionRows',
})
