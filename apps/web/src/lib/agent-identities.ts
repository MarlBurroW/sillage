import {
  AGENT_MARKS,
  agentInitials,
  builtinAgentSchema,
  builtinRow,
  type AgentAvailabilityListDto,
  type AgentKind,
  type AgentMark,
  type BuiltinAgent,
} from '@sillage/protocol'
import { textsChanged, translate, useTranslate } from './i18n'

/** What screens show of an agent. Every agent has a name; the rest is absent when nobody gave it. */
interface AgentMeta {
  label: string
  /** Name on narrow tiles, where the vendor prefix would wrap. */
  short?: string
  vendor?: string
  blurb?: string
  /**
   * Vendor colour lighting the selected agent tile. Omitted for black or white brands (xAI,
   * OpenCode): any fixed colour would vanish in one theme, so the tile lights in ink instead.
   */
  brand?: string
  /** Drawn by `AgentIcon`, which has a neutral mark for an agent without one. */
  mark?: AgentMark
  /** Drawn instead for an added agent whose mark nobody gave: its name tells it from another. */
  initials?: string
}

/**
 * Label, publisher, description, and brand of the built-in CLIs. Exhaustive enum table instead of
 * scattered ternaries: adding a protocol CLI without metadata fails compilation, whereas previous
 * binary logic showed OpenAI logos for any new agent. Descriptions explain real distinctions rather
 * than promotional adjectives.
 *
 * Kept private: JSX renders `undefined` as nothing, so a screen reading a row by index would show
 * no name at all for an agent without one. `agentMeta` and `agentLabel` always answer.
 * The account's language loads after this module, so read each translation
 * when it is displayed, even for an identity cached by the CLI picker.
 */
const BUILTIN_META: Record<BuiltinAgent, AgentMeta> = {
  claude: {
    label: 'Claude Code',
    vendor: 'Anthropic',
    brand: '#D97757',
    get blurb() { return translate('agent.blurb.claude') },
    mark: AGENT_MARKS.claude,
  },
  codex: {
    label: 'Codex',
    vendor: 'OpenAI',
    brand: '#10A37F',
    get blurb() { return translate('agent.blurb.codex') },
    mark: AGENT_MARKS.codex,
  },
  opencode: {
    label: 'OpenCode',
    vendor: 'Anomaly',
    get blurb() { return translate('agent.blurb.opencode') },
    mark: AGENT_MARKS.opencode,
  },
  antigravity: { label: 'Google Antigravity', short: 'Antigravity', vendor: 'Google', brand: '#4285F4', get blurb() { return translate('agent.blurb.antigravity') }, mark: AGENT_MARKS.antigravity },
  copilot: { label: 'GitHub Copilot', short: 'Copilot', vendor: 'GitHub', brand: '#A371F7', get blurb() { return translate('agent.blurb.copilot') }, mark: AGENT_MARKS.copilot },
  grok: {
    label: 'Grok Build',
    vendor: 'xAI',
    get blurb() { return translate('agent.blurb.grok') },
    mark: AGENT_MARKS.grok,
  },
}

/** The agents an administrator added, removed ones included, as the server last described them. */
let added: ReadonlyMap<AgentKind, AgentMeta> = new Map()
let choosable: readonly AgentKind[] = builtinAgentSchema.options
let described = '[]'

/**
 * Keeps what `/api/agents` says of the agents an administrator added (docs/ACP-AGENTS.md). Outside
 * React, because an export, a notification or a list row asks for a name with no query at hand; a
 * change therefore writes every text on screen again, as a new date format does.
 */
export function rememberAgents({ agents, retired = [] }: AgentAvailabilityListDto): void {
  const entries = [
    // Turned off is turned off for everyone: the agent keeps its name, and nobody is offered it.
    ...agents.flatMap(({ agent, enabled, custom }) => (custom ? [{ ...custom, agent, offered: enabled }] : [])),
    ...retired.map((entry) => ({ ...entry, description: null, offered: false })),
  ].map(({ agent, offered, label, vendor, description, mark }) => ({
    agent,
    offered,
    meta: { label, vendor: vendor ?? undefined, blurb: description ?? undefined, mark: mark ?? undefined, initials: agentInitials(label) },
  }))
  const next = JSON.stringify(entries)
  if (next === described) return
  described = next
  added = new Map(entries.map(({ agent, meta }) => [agent, meta]))
  choosable = [...builtinAgentSchema.options, ...entries.filter(({ offered }) => offered).map(({ agent }) => agent)]
  textsChanged()
}

/**
 * Identity of any agent. One nobody described, which a newer server or a database a newer version
 * wrote may name, shows its key and a neutral mark: session lists show every agent.
 */
export function agentMeta(agent: AgentKind, remote?: readonly { agent: AgentKind; label: string }[]): AgentMeta {
  const builtIn = builtinRow(BUILTIN_META, agent)
  if (builtIn) return builtIn
  // The key of an added agent belongs to one installation. Do not mix the two registries.
  if (remote) {
    const label = remote.find(row => row.agent === agent)?.label || agent
    return { label, initials: agentInitials(label) }
  }
  return added.get(agent) ?? { label: agent }
}

/** Name of any agent, outside React too. */
export function agentLabel(agent: AgentKind): string {
  return agentMeta(agent).label
}

/**
 * The agents a person can choose from, in display order: the CLIs Sillage ships an adapter for,
 * then those an administrator added. Code that means the first ones reads
 * `builtinAgentSchema.options`.
 */
export function useAgentList(): readonly AgentKind[] {
  // `rememberAgents` announces a change with the texts it writes again.
  useTranslate()
  return agentList()
}

/** The same outside React, for lists built with the `t` of a component, which changes with them. */
export const agentList = (): readonly AgentKind[] => choosable
