import type { PermissionItem } from './chat-fold'
import type { MessageKey } from './i18n'
import { toolLabel, toolOrigin } from './tool-presentation'
import { text } from './tool-payload'

/** What a call does, in the words of someone asked to allow it. */
const BY_TOOL: Record<string, MessageKey> = {
  Edit: 'permission.ask.edit',
  ApplyPatch: 'permission.ask.edit',
  NotebookEdit: 'permission.ask.edit',
  Write: 'permission.ask.write',
  Read: 'permission.ask.read',
  ViewImage: 'permission.ask.read',
  WebFetch: 'permission.ask.page',
  WebSearch: 'permission.ask.search',
  ExternalDirectory: 'permission.ask.folder',
}

/** Beyond this, the command would be read twice, once in a sentence too long to be one. */
const LONG = 60

/**
 * The CLI's own sentence, or null when it only says once more what the question and the content
 * under it already do: « Claude wants to run npm test ». Anything else it says is kept whole.
 */
function sentence(line: string, shown: string[]): string | null {
  for (const value of shown) {
    if (!line.includes(value)) continue
    const rest = line.replace(value, ' ').replace(/^\s*\w+ wants to\b/i, ' ')
    if ((rest.match(/[\p{L}\p{N}]+/gu) ?? []).length <= 2) return null
    return value.length > LONG ? line.replace(value, '…') : line
  }
  return line
}

/**
 * A permission as one short question, for a card where the title is all one reads before answering.
 * `said` is what the CLI adds in its own words.
 */
export function permissionQuestion({ toolName, input, title, description }: Pick<PermissionItem, 'toolName' | 'input' | 'title' | 'description'>): {
  key: MessageKey
  vars?: Record<string, string>
  said: string[]
} {
  const origin = toolOrigin(toolName)
  // An MCP server names its tools and fields as it likes: a `command` of its own is no shell command.
  const native = origin.kind === 'native'
  const command = native ? text(input, 'command') : null
  const shown = [command, text(input, 'file_path'), text(input, 'path'), text(input, 'url'), toolName].filter((value) => value !== null)
  const said = [...new Set([title, description].flatMap((line) => line?.trim() ? sentence(line.trim(), shown) ?? [] : []))]
  const key = command ? 'permission.ask.command' : native ? BY_TOOL[toolName] : undefined
  if (key) return { key, said }
  const label = toolLabel(toolName)
  return { key: 'permission.ask.tool', vars: { tool: origin.kind === 'mcp' ? `${label} (${origin.server})` : label }, said }
}
