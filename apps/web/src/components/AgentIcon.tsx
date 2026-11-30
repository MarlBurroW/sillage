import type { ComponentType } from 'react'
import { AGENT_MARKS, type AgentKind } from '@sillage/protocol'
import { translate } from '../lib/i18n'

/**
 * Marks are data shared with the server-rendered shared pages (`AGENT_MARKS`): Claude from Simple
 * Icons (CC0 1.0, the recognizable Claude logo rather than Claude Code's), OpenAI and Grok from
 * @lobehub/icons-static-svg (MIT), opencode redrawn as two rectangles on the same 24-unit grid,
 * Antigravity from its official ACP registry icon. Nominative use identifies the responding CLI;
 * Sillage is not affiliated with these vendors and never presents itself as such.
 */
function markOf(agent: AgentKind): ComponentType<{ size: number; color?: string }> {
  const mark = AGENT_MARKS[agent]
  return function Mark({ size, color }: { size: number; color?: string }) {
    return (
      <svg role="img" viewBox={mark.viewBox} width={size} height={size} fill={color ?? mark.color ?? 'currentColor'} fillRule={mark.fillRule} aria-hidden>
        {mark.paths.map((path, index) => <path key={index} d={path.d} opacity={path.opacity} />)}
      </svg>
    )
  }
}

/**
 * UI CLI metadata: label, publisher, description, and brand. Exhaustive enum table instead of
 * scattered ternaries: adding a protocol CLI without metadata fails compilation, whereas previous
 * binary logic showed OpenAI logos for any new agent. Descriptions explain real distinctions rather
 * than promotional adjectives.
 */
export interface AgentMeta {
  label: string
  vendor: string
  blurb: string
  /**
   * Vendor colour lighting the selected agent tile. Omitted for black or white brands (xAI,
   * OpenCode): any fixed colour would vanish in one theme, so the tile lights in ink instead.
   */
  brand?: string
  /** Name on narrow tiles, where the vendor prefix would wrap. */
  short?: string
  Mark: ComponentType<{ size: number; color?: string }>
}

export const AGENT_META: Record<AgentKind, AgentMeta> = {
  claude: {
    label: 'Claude Code',
    vendor: 'Anthropic',
    brand: '#D97757',
    blurb: translate('agent.blurb.claude'),
    Mark: markOf('claude'),
  },
  codex: {
    label: 'Codex',
    vendor: 'OpenAI',
    brand: '#10A37F',
    blurb: translate('agent.blurb.codex'),
    Mark: markOf('codex'),
  },
  opencode: {
    label: 'OpenCode',
    vendor: 'Anomaly',
    blurb: translate('agent.blurb.opencode'),
    Mark: markOf('opencode'),
  },
  antigravity: { label: 'Google Antigravity', short: 'Antigravity', vendor: 'Google', brand: '#4285F4', blurb: translate('agent.blurb.antigravity'), Mark: markOf('antigravity') },
  copilot: { label: 'GitHub Copilot', short: 'Copilot', vendor: 'GitHub', brand: '#A371F7', blurb: translate('agent.blurb.copilot'), Mark: markOf('copilot') },
  grok: {
    label: 'Grok Build',
    vendor: 'xAI',
    blurb: translate('agent.blurb.grok'),
    Mark: markOf('grok'),
  },
}

export const AGENT_LABELS: Record<AgentKind, string> = Object.fromEntries(
  Object.entries(AGENT_META).map(([kind, meta]) => [kind, meta.label]),
) as Record<AgentKind, string>

/**
 * Visual marker for a conversation's CLI. `color` overrides the mark's own colour (Claude's
 * orange), for places that tint every mark alike.
 */
export function AgentIcon({ agent, size = 14, color }: { agent: AgentKind; size?: number; color?: string }) {
  // A build older than the server can receive a CLI it does not know (session lists show every
  // CLI): draw a neutral dot rather than take the whole list down.
  const meta = AGENT_META[agent] as AgentMeta | undefined
  if (!meta) return <span aria-label={agent} className="inline-block rounded-full bg-current opacity-40" style={{ width: size * 0.6, height: size * 0.6, margin: size * 0.2 }} />
  const { label, Mark } = meta
  return (
    <span aria-label={label} className="inline-flex">
      <Mark size={size} color={color} />
    </span>
  )
}
