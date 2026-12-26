import type { AcpAgentKey } from './events.js'
import {
  acpConfigOf,
  agentConfigSchema,
  agentRecord,
  claudeConfigSchema,
  codexConfigSchema,
  opencodeConfigSchema,
  grokConfigSchema,
  antigravityConfigSchema,
  copilotConfigSchema,
  type AcpAgentConfig,
  type ClaudeConfig,
  type CodexConfig,
  type OpencodeConfig,
  type GrokConfig,
  type AntigravityConfig,
  type CopilotConfig,
} from './agent-config.js'

/**
 * Project presets: initial conversation settings before account defaults.
 *
 * Shared rather than personal, unlike `AgentDefaults`: they describe the project, not its
 * reader. MCP servers useful to a repository are useful to everyone, and additional
 * directories, excluded from account defaults because they name specific folders, belong here.
 * Only the project owner can write them.
 *
 * One preset per agent, as for accounts and for the same reason: Claude and Codex safeguards do
 * not map onto each other. `null`, or no entry for an added agent, means “this project says
 * nothing about this agent”, leaving account defaults in control; it differs from an empty preset.
 */
export interface ProjectAgentDefaults {
  claude: ClaudeConfig | null
  codex: CodexConfig | null
  opencode: OpencodeConfig | null
  grok: GrokConfig | null
  antigravity: AntigravityConfig | null
  copilot: CopilotConfig | null
  [agent: AcpAgentKey]: AcpAgentConfig | null
}

export const NO_PROJECT_DEFAULTS: ProjectAgentDefaults = {
  claude: null,
  codex: null,
  opencode: null,
  grok: null,
  antigravity: null,
  copilot: null,
}

/**
 * Tolerant like account settings: CLI configurations that drifted from the protocol fall back
 * to “unspecified” rather than making the project unreadable.
 */
export const projectAgentDefaultsSchema = agentRecord({
  claude: claudeConfigSchema.nullable().default(null).catch(null),
  codex: codexConfigSchema.nullable().default(null).catch(null),
  opencode: opencodeConfigSchema.nullable().default(null).catch(null),
  grok: grokConfigSchema.nullable().default(null).catch(null),
  antigravity: antigravityConfigSchema.nullable().default(null).catch(null),
  copilot: copilotConfigSchema.nullable().default(null).catch(null),
}, (agent) => acpConfigOf(agent).nullable()).catch(NO_PROJECT_DEFAULTS)

/**
 * Reads `projects.default_config`.
 *
 * The previous format may still exist: one configuration without a CLI key. Store it under the
 * CLI named by its discriminant rather than silently losing it on first read.
 */
export function readProjectDefaults(raw: string | null | undefined): ProjectAgentDefaults {
  if (!raw) return NO_PROJECT_DEFAULTS

  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return NO_PROJECT_DEFAULTS
  }

  const legacy = agentConfigSchema.safeParse(parsed)
  if (legacy.success) return { ...NO_PROJECT_DEFAULTS, [legacy.data.agent]: legacy.data }

  return projectAgentDefaultsSchema.parse(parsed)
}

/**
 * Column value for a replaced preset.
 *
 * `null` when no agent has a preset: restores the new-project state, with no distinction between
 * “cleared” and “never configured”.
 */
export function serializeProjectDefaults(defaults: ProjectAgentDefaults): string | null {
  return Object.values(defaults).some(Boolean) ? JSON.stringify(defaults) : null
}
