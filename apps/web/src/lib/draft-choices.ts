import { agentConfigSchema, agentKindSchema, type AgentConfig, type AgentKind } from '@sillage/protocol'
import { useState } from 'react'
import { persistedMap } from './persisted-map'

/** Where the agent will work. */
export type DraftTree =
  /** The project's own directory. */
  | { kind: 'root' }
  | { kind: 'tree'; id: string }
  /** One that does not exist yet: it is created with the conversation, never by opening a page. */
  | { kind: 'new'; name: string; baseRef: string }

/**
 * What was chosen for a conversation not yet created, beside its text (lib/composer-drafts.ts). What
 * is absent was not touched: it goes on following the project, its last session or its card.
 */
export interface DraftChoices {
  agent?: AgentKind
  /** One set of options for each agent, its account included: trying another one loses none. */
  configs: Partial<Record<AgentKind, AgentConfig>>
  tree?: DraftTree
  /** Null for none, chosen as such. */
  topic?: string | null
  /** For the page that starts anywhere: null without a project. */
  project?: string | null
}

const NONE: DraftChoices = { configs: {} }

const isText = (value: unknown): value is string => typeof value === 'string'

function readTree(stored: unknown): DraftTree | undefined {
  const tree = stored as Partial<{ kind: string; id: string; name: string; baseRef: string }> | null | undefined
  if (tree?.kind === 'root') return { kind: 'root' }
  if (tree?.kind === 'tree' && isText(tree.id)) return { kind: 'tree', id: tree.id }
  if (tree?.kind === 'new' && isText(tree.name) && isText(tree.baseRef)) return { kind: 'new', name: tree.name, baseRef: tree.baseRef }
  return undefined
}

/** Stored values outlive schema changes: what no longer parses is dropped, the rest stays. */
export function readChoices(stored: unknown): DraftChoices | null {
  if (!stored || typeof stored !== 'object') return null
  const raw = stored as Record<string, unknown>
  const agent = agentKindSchema.safeParse(raw.agent)
  const choices: DraftChoices = { configs: {} }
  if (agent.success) choices.agent = agent.data
  for (const value of Object.values((raw.configs as Record<string, unknown> | undefined) ?? {})) {
    const config = agentConfigSchema.safeParse(value)
    if (config.success) choices.configs[config.data.agent] = config.data
  }
  const tree = readTree(raw.tree)
  if (tree) choices.tree = tree
  if (raw.topic === null || isText(raw.topic)) choices.topic = raw.topic
  if (raw.project === null || isText(raw.project)) choices.project = raw.project
  return choices
}

const kept = persistedMap<DraftChoices>('draft-choices', {
  maxEntries: 60,
  // As long as the text they go with.
  maxAge: 90 * 24 * 60 * 60 * 1000,
  validate: readChoices,
})

/** The choices of one draft, found again on return. `forget` once it has become a conversation. */
export function useDraftChoices(key: string) {
  const [held, setHeld] = useState(() => ({ key, choices: kept.get(key) ?? NONE }))
  if (held.key !== key) setHeld({ key, choices: kept.get(key) ?? NONE })
  const choices = held.key === key ? held.choices : kept.get(key) ?? NONE
  return {
    choices,
    choose: (change: Partial<DraftChoices> | ((now: DraftChoices) => Partial<DraftChoices>)) => {
      // From the map rather than from this render: two choices may be made before the next one.
      const now = kept.get(key) ?? choices
      const next = { ...now, ...(typeof change === 'function' ? change(now) : change) }
      kept.set(key, next)
      setHeld({ key, choices: next })
    },
    forget: () => kept.delete(key),
  }
}

/** What still holds once a draft is no longer about its card: who answers, and how. Its tree and its topic were the card's. */
export function carryChoices(from: string, to: string): void {
  const { agent, configs } = kept.get(from) ?? NONE
  const there = kept.get(to) ?? NONE
  kept.set(to, { ...there, ...(agent ? { agent } : null), configs: { ...there.configs, ...configs } })
}
