import { AGENT_MARKS, builtinAgentSchema, type AgentKind, type AgentMark, type BuiltinAgent } from '@sillage/protocol'
import { translate } from './i18n'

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
}

/**
 * Label, publisher, description, and brand of the built-in CLIs. Exhaustive enum table instead of
 * scattered ternaries: adding a protocol CLI without metadata fails compilation, whereas previous
 * binary logic showed OpenAI logos for any new agent. Descriptions explain real distinctions rather
 * than promotional adjectives.
 *
 * Kept private: JSX renders `undefined` as nothing, so a screen reading a row by index would show
 * no name at all for an agent without one. `agentMeta` and `agentLabel` always answer.
 */
const BUILTIN_META: Record<BuiltinAgent, AgentMeta> = {
  claude: {
    label: 'Claude Code',
    vendor: 'Anthropic',
    brand: '#D97757',
    blurb: translate('agent.blurb.claude'),
    mark: AGENT_MARKS.claude,
  },
  codex: {
    label: 'Codex',
    vendor: 'OpenAI',
    brand: '#10A37F',
    blurb: translate('agent.blurb.codex'),
    mark: AGENT_MARKS.codex,
  },
  opencode: {
    label: 'OpenCode',
    vendor: 'Anomaly',
    blurb: translate('agent.blurb.opencode'),
    mark: AGENT_MARKS.opencode,
  },
  antigravity: { label: 'Google Antigravity', short: 'Antigravity', vendor: 'Google', brand: '#4285F4', blurb: translate('agent.blurb.antigravity'), mark: AGENT_MARKS.antigravity },
  copilot: { label: 'GitHub Copilot', short: 'Copilot', vendor: 'GitHub', brand: '#A371F7', blurb: translate('agent.blurb.copilot'), mark: AGENT_MARKS.copilot },
  grok: {
    label: 'Grok Build',
    vendor: 'xAI',
    blurb: translate('agent.blurb.grok'),
    mark: AGENT_MARKS.grok,
  },
}

/**
 * Identity of any agent. One this build does not know, which a newer server or a database a newer
 * version wrote may name, shows its key and a neutral mark: session lists show every agent.
 */
export function agentMeta(agent: AgentKind): AgentMeta {
  // `Record` lookups are typed as always present; such a key is not.
  return (BUILTIN_META[agent] as AgentMeta | undefined) ?? { label: agent }
}

/** Name of any agent, outside React too. */
export function agentLabel(agent: AgentKind): string {
  return agentMeta(agent).label
}

/**
 * The agents a person can choose from, in display order. A hook because those an administrator adds
 * will come from the server (docs/ACP-AGENTS.md); code that means the CLIs Sillage ships an adapter
 * for reads `builtinAgentSchema.options`.
 */
export function useAgentList(): readonly AgentKind[] {
  return builtinAgentSchema.options
}
