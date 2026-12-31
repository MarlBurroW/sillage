import { forbidden } from '../http/errors.js'
import { MCP_SCOPE } from './grants.js'

export interface McpTool {
  name: string
  description: string
  inputSchema: { properties?: Record<string, object>; required?: string[] }
  _meta?: object
}

// Keep the project level within the consent screen's promise, even as the stdio
// catalog grows. In particular there are no shell actions or instance-wide tools.
const PROJECT_TOOLS = new Set([
  'list_projects', 'list_sessions', 'read_session', 'wait_for_session', 'read_conversation',
  'search_history', 'work_log', 'find_file_edits', 'list_worktrees', 'list_models',
  'list_cards', 'read_card', 'create_card', 'add_card_note', 'move_card', 'update_card', 'link_cards', 'unlink_cards',
  'start_session', 'schedule_task', 'list_schedules', 'update_schedule', 'run_schedule',
  'read_memory', 'write_memory', 'delete_memory',
  'read_instructions', 'edit_instructions', 'write_instructions', 'search_guide', 'read_guide',
])

export function assertGrantTool(name: string, args: Record<string, unknown>, operation: boolean) {
  if ((!operation && !PROJECT_TOOLS.has(name))
    || (name.endsWith('_instructions') && args.scope !== undefined && args.scope !== 'project')
    || (name === 'create_task' && args.webhookUrl !== undefined)) {
    throw forbidden('scope_missing', 'This operation is outside the authorized MCP access.')
  }
}

export function grantTools(project: McpTool[], operations: McpTool[], agents: string[]) {
  // ChatGPT reads the policy per tool, including the compatibility copy under _meta.
  const securitySchemes = [{ type: 'oauth2', scopes: [MCP_SCOPE] }]
  return [...project.filter((tool) => PROJECT_TOOLS.has(tool.name)), ...operations].map((tool) => {
    let { description, inputSchema } = tool
    if (tool.name === 'list_tasks') {
      description = 'List sessions in the selected projects. Use scope "user" to include existing sessions started in Sillage. The default lists only sessions started through this connection.'
    } else if (tool.name.endsWith('_instructions')) {
      if (tool.name === 'read_instructions') description = 'Read the selected project’s current SILLAGE.md instructions.'
      inputSchema = {
        ...inputSchema, required: ['project', ...(inputSchema.required ?? [])],
        properties: {
          ...inputSchema.properties,
          project: { type: 'string', description: 'Project name or ID from list_projects.' },
          scope: { type: 'string', enum: ['project'] },
        },
      }
    } else if (tool.name === 'create_task') {
      // Only personal keys issue a signing secret for task webhooks.
      const properties = { ...inputSchema.properties }
      delete properties.webhookUrl
      inputSchema = { ...inputSchema, properties }
    }
    if (inputSchema.properties?.agent) {
      const { properties } = inputSchema
      inputSchema = { ...inputSchema, properties: { ...properties, agent: { ...properties.agent, enum: agents } } }
    }
    return { ...tool, description, inputSchema, securitySchemes, _meta: { ...tool._meta, securitySchemes } }
  })
}
