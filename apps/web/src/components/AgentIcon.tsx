import type { AgentKind } from '@sillage/protocol'
import { agentMeta } from '../lib/agent-identities'

/**
 * Visual marker for a conversation's CLI. `color` overrides the mark's own colour (Claude's
 * orange), for places that tint every mark alike.
 *
 * Marks are data shared with the server-rendered shared pages (`AGENT_MARKS`): Claude from Simple
 * Icons (CC0 1.0, the recognizable Claude logo rather than Claude Code's), OpenAI and Grok from
 * @lobehub/icons-static-svg (MIT), opencode redrawn as two rectangles on the same 24-unit grid,
 * Antigravity from its official ACP registry icon. Nominative use identifies the responding CLI;
 * Sillage is not affiliated with these vendors and never presents itself as such.
 */
export function AgentIcon({ agent, size = 14, color }: { agent: AgentKind; size?: number; color?: string }) {
  const { label, mark, initials = '' } = agentMeta(agent)
  if (!mark && !initials) return <span aria-label={label} className="inline-block rounded-full bg-current opacity-40" style={{ width: size * 0.6, height: size * 0.6, margin: size * 0.2 }} />
  const ink = color ?? mark?.color ?? 'currentColor'
  return (
    <span aria-label={label} className="inline-flex">
      {mark ? (
        <svg role="img" viewBox={mark.viewBox} width={size} height={size} fill={ink} fillRule={mark.fillRule} aria-hidden>
          {mark.paths.map((path, index) => (
            <path key={index} d={path.d} opacity={path.opacity} fillRule={path.fillRule}
              {...(path.strokeWidth === undefined ? {} : { fill: 'none', stroke: ink, strokeWidth: path.strokeWidth })} />
          ))}
        </svg>
      ) : (
        <Initials text={initials} size={size} ink={ink} />
      )}
    </span>
  )
}

/** Below this size, in lists and headers, two letters are a smudge: the first one stands alone. */
const TWO_LETTERS_FROM = 20

function Initials({ text, size, ink }: { text: string; size: number; ink: string }) {
  const letters = [...text].slice(0, size < TWO_LETTERS_FROM ? 1 : 2)
  return (
    <svg role="img" viewBox="0 0 24 24" width={size} height={size} aria-hidden>
      <rect x="1" y="1" width="22" height="22" rx="5" fill="none" stroke={ink} strokeWidth="1.5" />
      <text x="12" y="12" dy="0.36em" textAnchor="middle" fontSize={letters.length > 1 ? 11 : 15} fontWeight="600" fill={ink}>{letters.join('')}</text>
    </svg>
  )
}
