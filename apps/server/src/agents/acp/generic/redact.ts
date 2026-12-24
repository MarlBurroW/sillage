import { isSensitiveVariable, type McpServer } from '@sillage/protocol'
import { fields } from '../content.js'

/** Values an added agent was given and must not be shown repeating, each with what stands for it. */
export type HiddenValues = ReadonlyMap<string, string>

/** What stands for a value that has no name in the secret store. */
export const REDACTED = '[redacted]'

/** A shorter line of a longer value (`}`, `],`) tells nothing, and is in every text. */
const MIN_LINE_CHARS = 4

/** An MCP server's value from this length on may be a secret, whatever its name says. */
const MIN_MCP_VALUE_CHARS = 8

/**
 * Replaces `hidden` in a text. The transport cuts what an agent writes at its line ends, so that a
 * private key or a JSON credential comes in pieces: each of its lines is recognised alone.
 */
export function redactor(hidden: HiddenValues): (text: string) => string {
  const shown = new Map<string, string>()
  for (const [value, stand] of hidden) {
    const lines = value.split('\n').map((line) => line.trim()).filter(Boolean)
    for (const line of lines.length > 1 ? lines.filter((line) => line.length >= MIN_LINE_CHARS) : lines) {
      shown.set(line, stand)
      // As it reads inside a structured log.
      shown.set(JSON.stringify(line).slice(1, -1), stand)
    }
  }
  if (shown.size === 0) return (text) => text
  // The longest first: a value can start like another one, whose end would be left.
  const values = [...shown.keys()].sort((a, b) => b.length - a.length)
  const pattern = new RegExp(values.map((value) => value.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&')).join('|'), 'g')
  return (text) => text.replace(pattern, (value) => shown.get(value)!)
}

/** What a list says in words. The rest (`id`, `value`) goes back to the agent, which has to know it again. */
const WORDS: ReadonlySet<string> = new Set(['name', 'title', 'version', 'description', 'label', 'group', 'argumentHint'])

/** The same in what an agent lists, which is stored and read by every member. */
export function redactWords<Listed>(listed: Listed, redact: (text: string) => string): Listed {
  return JSON.parse(JSON.stringify(listed), (key, value: unknown) => typeof value === 'string' && WORDS.has(key) ? redact(value) : value) as Listed
}

/**
 * What a session's MCP servers were given. Once resolved, a server no longer says which of its
 * values was a secret, so all are hidden, except the short ones (`1`, `true`) whose name does not
 * say credential: hiding these everywhere would make a message unreadable.
 */
export function mcpHiddenValues(servers: readonly McpServer[]): HiddenValues {
  const values = servers.flatMap(({ transport }) => transport.type === 'stdio'
    ? Object.entries(transport.env)
    // The agent may name the token without its scheme.
    : Object.entries(transport.headers).map(([name, value]) => [name.replaceAll('-', '_'), value.replace(/^(?:Bearer|Basic|Token)\s+/i, '')] as const))
  return new Map(values
    .filter(([name, value]) => value.length >= MIN_MCP_VALUE_CHARS || isSensitiveVariable(name, value))
    .map(([, value]) => [value, REDACTED]))
}

/**
 * What an agent says in an error it answers. Many put "Internal error" in `message` and the cause
 * in `data`, as text (goose) or under a name of their own (poolside, gemini).
 */
export function agentErrorText(error: { message: string; data?: unknown }, redact: (text: string) => string): string {
  const { message, details, error: nested } = fields(error.data)
  const cause = [error.data, message, details, nested].find((text) => typeof text === 'string' && text !== '')
  return redact(typeof cause === 'string' && !error.message.includes(cause) ? `${error.message}: ${cause}` : error.message)
}
