import { z } from 'zod'

/** OAuth action scopes live in the token's existing scope list, never on a personal API key. */
export const MCP_PERMISSION_GROUPS = {
  project: ['mcp:context', 'mcp:board:read', 'mcp:board:create', 'mcp:board:write'],
  sessions: ['mcp:delegate', 'mcp:history', 'mcp:history:project', 'mcp:control', 'mcp:approve'],
  settings: ['mcp:memory:write', 'mcp:instructions:write', 'mcp:schedules'],
} as const
export const mcpPermissionSchema = z.enum([
  ...MCP_PERMISSION_GROUPS.project, ...MCP_PERMISSION_GROUPS.sessions, ...MCP_PERMISSION_GROUPS.settings,
  // Separate opt-in beside every preset that can launch sessions. No preset grants it.
  'mcp:autonomous',
])
export type McpPermission = z.infer<typeof mcpPermissionSchema>

const requires: Partial<Record<McpPermission, McpPermission[]>> = {
  'mcp:board:create': ['mcp:board:read'],
  'mcp:board:write': ['mcp:board:read', 'mcp:board:create'],
  'mcp:history:project': ['mcp:history'],
  'mcp:control': ['mcp:history', 'mcp:delegate'],
  'mcp:approve': ['mcp:delegate'],
  'mcp:autonomous': ['mcp:delegate'],
  'mcp:memory:write': ['mcp:context'],
  'mcp:instructions:write': ['mcp:context'],
  'mcp:schedules': ['mcp:delegate'],
}

export function missingMcpPermissions(permission: McpPermission, selected: readonly McpPermission[]): McpPermission[] {
  return requires[permission]?.filter((dependency) => !selected.includes(dependency)) ?? []
}

export const mcpPermissionsSchema = z.array(mcpPermissionSchema).min(1).max(mcpPermissionSchema.options.length)
  .refine((value) => new Set(value).size === value.length && value.every((item) => !missingMcpPermissions(item, value).length), {
    message: 'Select each permission once, together with its prerequisites.',
  })

// Save the scopes, never the preset name. A later change to a preset cannot change an existing grant.
const observer: McpPermission[] = ['mcp:context', 'mcp:board:read']
const manager: McpPermission[] = [...observer, 'mcp:board:create', 'mcp:delegate']
export const MCP_PRESETS = {
  observer,
  manager,
  developer: [...manager, 'mcp:history', 'mcp:history:project', 'mcp:control', 'mcp:memory:write', 'mcp:instructions:write', 'mcp:schedules'],
} satisfies Record<string, McpPermission[]>
export type McpPreset = keyof typeof MCP_PRESETS

export function mcpPresetFor(permissions: readonly McpPermission[]): McpPreset | 'custom' {
  const actions = permissions.filter((item) => item !== 'mcp:autonomous')
  return (Object.keys(MCP_PRESETS) as McpPreset[]).find((key) => {
    const preset = MCP_PRESETS[key]
    return actions.length === preset.length && preset.every((item) => permissions.includes(item))
  }) ?? 'custom'
}
