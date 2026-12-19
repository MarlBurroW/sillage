import { z } from 'zod'

/**
 * How a tool call reads to a person, kept apart from its arguments: the channel adapters fill for
 * that (see `tool.started`). Every field is optional and none is ever read as an argument.
 */
export const toolPresentationSchema = z.object({
  /** Overrides what the name suggests: Codex's dynamic tools are `native` though slashed, its MCP calls `mcp`. */
  origin: z.enum(['native', 'mcp']).optional(),
  /** The harness's human title for this one call, never the bare tool name (`toolPresentation`). */
  title: z.string().optional(),
  /** A static label for the operation (a Codex connector's action name), shown in place of the name. */
  label: z.string().optional(),
  /** Files the harness says the call concerns (Grok's ACP locations), shown when no argument names one. */
  paths: z.array(z.string()).optional(),
})
export type ToolPresentation = z.infer<typeof toolPresentationSchema>

/** Preserve harness-authored labels without treating a raw tool name as a description. */
export function toolPresentation(title: unknown, names: string[], locations?: unknown): ToolPresentation {
  const result: ToolPresentation = {}
  if (typeof title === 'string' && title.trim() && !names.some(name => name.toLowerCase() === title.trim().toLowerCase())) {
    result.title = title.trim().slice(0, 512)
  }
  if (Array.isArray(locations)) {
    const paths = locations.slice(0, 20).flatMap((location: unknown) => {
      const path = (location as { path?: unknown } | null)?.path
      return typeof path === 'string' && path.trim() ? [path.slice(0, 512)] : []
    })
    if (paths.length) result.paths = [...new Set(paths)]
  }
  return result
}

/**
 * Canonical tool names carried by `tool.started.name` and `tool.input_updated.name`.
 *
 * This list is normative: it is the vocabulary the web keys its views, icons, intents and
 * summaries on. Its names are Claude Code's, the first adapter, whose calls pass through untouched;
 * tools Claude Code lacks (`ApplyPatch`, `ViewImage`…) got names in the same style. Every other
 * adapter MUST journal a native tool that has an equivalent here under this name, with the
 * Claude-style input fields the views read (`file_path`, `command`, `pattern`…, or a shape the
 * view also reads, like Codex's `changes`): Codex journals command execution as `Bash` and file
 * changes as `Edit`, OpenCode's `apply_patch` becomes `ApplyPatch`. Adapters type the names they
 * translate to as `CanonicalToolName` (their tables, `satisfies` in switches), so a typo or an
 * invented name fails to compile; a new shared name is added here first, with the view it needs.
 *
 * A journal may carry other names:
 * - MCP tools, as `server/tool`. Claude Code's own `mcp__server__tool` passes through as the CLI
 *   writes it; the web reads both (`toolOrigin`).
 * - Native tools without an equivalent keep the CLI's own name (Copilot's `sql` or `read_bash`, a
 *   Grok or Antigravity tool no table maps) and get the generic view. An adapter passes such a
 *   name through unchanged rather than inventing one. An ACP call that arrives with no name at all
 *   carries its ACP title or kind instead (Grok, Copilot, Antigravity); Grok renames it through
 *   `tool.input_updated` once the name follows.
 * - `ADVISOR_TOOL` below: Claude Code's advisor, an API server tool journaled as a call.
 * - The Codex adapter's `Collaboration/…`, `Codex/…` and `Hook/…` namespaces and Codex's dynamic
 *   tools (`presentation.origin: 'native'`): slashed like MCP names, but native.
 *
 * File-change detection never relies on these names: `file.edited` exists for that purpose.
 */
export const CANONICAL_TOOLS = [
  'Bash',
  'Read',
  'Write',
  'Edit',
  /** A patch over one or more files (`patch`, `*** Begin Patch` or unified): OpenCode's `apply_patch`. */
  'ApplyPatch',
  'NotebookEdit',
  /** A directory listing (`path`): Grok's and Antigravity's `list_dir`. */
  'LS',
  'Glob',
  'Grep',
  /** An image the agent looked at (`path`): Codex's `imageView`. */
  'ViewImage',
  /** An image the agent made: Codex's `imageGeneration`, Antigravity's `generate_image`. */
  'ImageGeneration',
  'WebSearch',
  'WebFetch',
  'TodoWrite',
  /** Claude Code's task list; Antigravity journals its `task_boundary` as `TaskUpdate`. */
  'TaskCreate',
  'TaskGet',
  'TaskUpdate',
  'TaskStop',
  /** Output of a background shell or task (`task_id`): also Antigravity's `command_status`. */
  'TaskOutput',
  /** `Task` and `Agent` name the same sub-agent tool depending on CLI version. */
  'Task',
  'Agent',
  /** Claude Code's workflow run, whose progress the thread shows under the call. */
  'Workflow',
  'ExitPlanMode',
  /** A skill the agent loads (`skill`): Claude Code, OpenCode and Copilot. */
  'Skill',
  /** Search for a deferred or MCP tool: Claude Code, Grok's `search_tool`. */
  'ToolSearch',
  /** Claude Code's reads of MCP resources (`uri`, `server`). */
  'ReadMcpResource',
  'ReadMcpResourceDir',
  /** A wait the agent chose (`durationMs`): Codex's `sleep`. */
  'Sleep',
  /** Codex's automatic approval reviewer judging a request, journaled while it decides. */
  'AutoApprovalReview',
] as const

export type CanonicalToolName = (typeof CANONICAL_TOOLS)[number]

/** Both sub-agent tool names, grouped where the contract declares them. */
const SPAWN_TOOLS: ReadonlySet<string> = new Set<CanonicalToolName>(['Task', 'Agent'])

/** True if this call launches a sub-agent whose work is associated with it. */
export function isSpawnTool(name: string): boolean {
  return SPAWN_TOOLS.has(name)
}

/**
 * Claude Code's advisor (`/advisor`, probed on 2.1.332): the API runs it as a server tool named
 * `advisor`, so the call arrives as `server_tool_use` with an empty input, since the advisor model
 * rereads the whole conversation rather than answering a question, and its answer as an
 * `advisor_tool_result` block. The adapter journals the pair as an ordinary tool call under this
 * name, with an `AdvisorOutcome` as output.
 */
export const ADVISOR_TOOL = 'advisor'

/**
 * What one consultation gave. `advised` carries the advice; `redacted` means the API returned it
 * encrypted, readable by the model only (the usual case on a subscription); `refused` is an
 * advisor that declined; `unavailable` an API error, with its code.
 */
export interface AdvisorOutcome {
  status: 'advised' | 'redacted' | 'refused' | 'unavailable'
  text: string | null
  errorCode: string | null
  /** Model that answered, resolved by the API; null when its usage was not reported. */
  model: string | null
  /** Tokens the advisor model consumed for this consultation, billed apart from the main model. */
  usage: { inputTokens: number; outputTokens: number; cacheReadTokens: number; cacheCreationTokens: number } | null
}

const ADVISOR_STATUSES: ReadonlySet<string> = new Set(['advised', 'redacted', 'refused', 'unavailable'])

/** Reads a journaled advisor output back; null for anything else, so views can fall back. */
export function readAdvisorOutcome(value: unknown): AdvisorOutcome | null {
  if (!value || typeof value !== 'object') return null
  const outcome = value as Partial<AdvisorOutcome>
  return typeof outcome.status === 'string' && ADVISOR_STATUSES.has(outcome.status) ? {
    status: outcome.status,
    text: typeof outcome.text === 'string' ? outcome.text : null,
    errorCode: typeof outcome.errorCode === 'string' ? outcome.errorCode : null,
    model: typeof outcome.model === 'string' ? outcome.model : null,
    usage: outcome.usage && typeof outcome.usage === 'object' ? outcome.usage : null,
  } : null
}
