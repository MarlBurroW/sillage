import { z } from 'zod'
import { acpOptionSchema } from './acp-agents.js'
import { agentConfigSchema, defaultConfigFor, type AcpAgentConfig, type AgentConfig } from './agent-config.js'
import type { AgentConfigOf } from './config-descriptors.js'
import { isAcpAgent, type AgentKind, type BuiltinAgent } from './events.js'

// This is the boundary in both directions. Newly added CLI fields stay on the
// host until explicitly exposed here. In particular a peer never supplies paths.
const common = ['model', 'mcpServers', 'sillageMcp', 'skillLibrary'] as const
const fields = {
  claude: [...common, 'account', 'effort', 'permissionMode', 'strictMcp', 'fastMode', 'ultracode',
    'promptSuggestions', 'bashSandbox', 'outputStyle', 'advisorModel', 'webSearchModel', 'maxBudgetUsd'],
  codex: [...common, 'account', 'reasoningEffort', 'collaborationMode', 'askForApproval',
    'approvalsReviewer', 'sandbox', 'networkAccess', 'serviceTier'],
  opencode: [...common, 'variant', 'primaryAgent', 'permissions'],
  grok: [...common, 'account', 'reasoningEffort', 'permissionMode', 'webSearch'],
  antigravity: [...common, 'account', 'reasoningEffort', 'permissionMode'],
  copilot: [...common, 'account', 'reasoningEffort', 'autoTier', 'mode', 'allowAll'],
} as const satisfies { [K in BuiltinAgent]: readonly (keyof AgentConfigOf<K>)[] }
const acp = [...common, 'effort', 'mode', 'options'] as const satisfies readonly (keyof AcpAgentConfig)[]

export const machineFields = (agent: AgentKind): readonly string[] => isAcpAgent(agent) ? acp : fields[agent]

/** The browser sends edits only. The host merges them with its own authoritative configuration. */
export function machineChanges(config: AgentConfig, base?: AgentConfig): Record<string, unknown> {
  const values: Record<string, unknown> = config
  const previous: Record<string, unknown> = base ?? {}
  return Object.fromEntries(machineFields(config.agent)
    .filter(key => JSON.stringify(previous[key]) !== JSON.stringify(values[key]))
    .map(key => [key, values[key]]))
}

// Recreate the shape the shared composer consumes, leaving host-only fields empty.
const selection = agentConfigSchema.transform(config =>
  agentConfigSchema.parse({ ...defaultConfigFor(config.agent), ...machineChanges(config) }))
const label = z.string().max(512)
const detail = z.string().max(8192)
const model = z.object({
  value: label, displayName: label, description: detail, hint: detail.nullable(), isDefault: z.boolean(),
  efforts: z.array(z.object({ value: label, label, hint: detail.nullable() })).max(128),
  defaultEffort: label.nullable(), supportsFastMode: z.boolean(),
  serviceTiers: z.array(z.object({ id: label, name: label, description: detail })).max(64).optional(),
  contextWindow: z.number().int().nonnegative().nullable().optional(), group: label.optional(), publicName: label.nullable().optional(),
})
const options = z.array(acpOptionSchema).max(256)
const catalog = z.object({
  models: z.array(model).max(5000), modes: z.array(z.object({ mode: label, label, hint: detail.nullable().optional() })).max(500),
  outputStyles: z.array(label).max(500), options: options.optional(), fetchedAt: z.number(),
  fastMode: z.object({ available: z.boolean(), reason: z.null() }).nullable(),
  // Account details, recent models from other projects and subagent prompts stay on the host.
  account: z.null(), agents: z.array(z.never()).max(0),
})
export const machineRevision = z.string().regex(/^[a-f0-9]{64}$/)
export const machineEdits = {
  revision: machineRevision,
  changes: z.record(z.string().regex(/^[a-zA-Z]+$/).max(64), z.unknown())
    .refine(value => Object.keys(value).length <= 32 && JSON.stringify(value).length <= 32_000),
}
export const machineSelectionSchema = z.object({
  config: selection, applied: selection.nullable(), revision: machineRevision,
  projectId: label.nullable(), sessionId: label.nullable(),
})
export const machineComposerSchema = machineSelectionSchema.extend({
  draftCommands: z.object({ skillsAsCommands: z.boolean() }).optional(),
  catalog: catalog.nullable(), agentOptions: options.optional(),
  accounts: z.array(z.object({ id: label, label, quota: z.enum(['free', 'turn']).nullable().optional() })).max(500), catalogAccount: label.nullable(),
  sandbox: z.object({ state: z.enum(['available', 'unavailable', 'unknown']), checkedAt: z.number(), reason: z.null() }).nullable(),
  libraryAvailable: z.boolean(), sillageAvailable: z.boolean(),
  servers: z.array(z.object({ id: label, name: label, projectId: label.nullable(), enabled: z.boolean() })).max(1000),
})
export type MachineSelection = z.infer<typeof machineSelectionSchema>
export type MachineComposer = z.infer<typeof machineComposerSchema>
