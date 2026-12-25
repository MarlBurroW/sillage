import { toolPresentation } from '@sillage/protocol'
import { KIND_NAMES } from '../../antigravity/tools.js'
import { contentText, fields, text } from '../content.js'
import type { AcpToolCall } from '../tool-tracker.js'

type Fields = Record<string, unknown>

/** A frame without its `null`s, which say that nothing changed. */
export function changesOf(frame: Fields): Fields {
  return Object.fromEntries(Object.entries(frame).filter(([, value]) => value !== null))
}

/** Some agents write the servers' names their own way. */
const alike = (name: string) => name.replaceAll('-', '_')

/**
 * The MCP call a frame is, for one of `servers`. ACP has no field for it: agents name the tool
 * `mcp__server__tool`, `server__tool` or `server/tool`, in `name` or as the title.
 */
export function mcpCall(call: Fields, servers: readonly string[]): { server: string; tool: string } | null {
  for (const named of [call.name, call.title]) {
    const native = text(named)?.replace(/^mcp__/, '')
    if (!native) continue
    for (const server of servers) {
      const tool = /^(?:__|\/)([\w-]+)$/.exec(native.slice(server.length))?.[1]
      if (tool && alike(native.slice(0, server.length)) === alike(server)) return { server, tool }
    }
  }
  return null
}

/** A call as the thread shows it, from all that its frames said. */
export function describeTool(call: Fields, servers: readonly string[]): AcpToolCall {
  const mcp = mcpCall(call, servers)
  const kind = String(call.kind)
  // The agent's word: `constructor` is on every object.
  const canonical = Object.hasOwn(KIND_NAMES, kind) ? KIND_NAMES[kind] : undefined
  const name = mcp ? `${mcp.server}/${mcp.tool}` : canonical ?? text(call.title) ?? text(call.name) ?? 'tool'
  return {
    name,
    input: fields(call.rawInput),
    presentation: {
      // A title used as the name may hold a slash, which would read as an MCP tool.
      ...(mcp || canonical ? {} : { origin: 'native' as const }),
      ...toolPresentation(call.title, [name], call.locations),
    },
  }
}

/** What the call gave back: text where there is some, else the agent's own data. */
export function outputOf(call: Fields): unknown {
  return contentText(call.content) || (call.rawOutput ?? '')
}
