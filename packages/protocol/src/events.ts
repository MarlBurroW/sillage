import { z } from 'zod'
import { mcpInstallScopeSchema, mcpTransportSchema } from './mcp.js'
import { librarySkillScopeSchema } from './skill-library.js'
import { elicitationContentSchema, elicitationFieldSchema } from './elicitation.js'
import { mcpServerStatusSchema } from './mcp.js'
import { slashCommandSchema } from './commands.js'
import { agentSkillSchema } from './skills.js'
import { turnOutcomeSchema } from './turn-outcome.js'
import { toolPresentationSchema } from './tools.js'
import { acpOptionSchema } from './acp-agents.js'
import { ChosenSchema } from './chosen-schema.js'

/**
 * Normalized event schema (spec invariant I3).
 *
 * Each CLI adapter translates its native stream into these events. The frontend knows only this
 * schema, regardless of the underlying CLI. Raw native payloads are retained separately in
 * `events.raw` for specialized renderers.
 */

/** The CLIs Sillage ships an adapter for. Code that lists them, or keeps a row for each, names these. */
export const builtinAgentSchema = z.enum(['claude', 'codex', 'opencode', 'grok', 'antigravity', 'copilot'])
export type BuiltinAgent = z.infer<typeof builtinAgentSchema>

/**
 * An agent an administrator added (docs/ACP-AGENTS.md): `acp-` and a slug, valid as a file name, a CSS
 * identifier and a URL segment on every system. The key never changes and is never reused.
 */
export const ACP_AGENT_KEY = /^acp-[a-z0-9][a-z0-9-]{0,39}$/
export type AcpAgentKey = `acp-${string}`

/** Whatever can hold a conversation. */
export type AgentKind = BuiltinAgent | AcpAgentKey

export const isAcpAgent = (agent: string): agent is AcpAgentKey => ACP_AGENT_KEY.test(agent)

export const acpAgentKeySchema = z.custom<AcpAgentKey>((value) => typeof value === 'string' && isAcpAgent(value))

/**
 * Accepts both. An unknown value reports the built-in enum's own issue. No `.options`: a list of six
 * that calls itself every agent must not compile, `builtinAgentSchema.options` says what it is.
 */
export const agentKindSchema: z.ZodType<AgentKind, z.ZodTypeDef, unknown> = new ChosenSchema<AgentKind, unknown>(
  (value) => (typeof value === 'string' && isAcpAgent(value) ? acpAgentKeySchema : builtinAgentSchema),
)

/**
 * The row of a table about the built-in CLIs. Undefined for any other agent, so the caller has to
 * say what holds for one nobody described; indexing such a table directly does not compile.
 */
export function builtinRow<Row>(table: Partial<Record<BuiltinAgent, Row>>, agent: AgentKind): Row | undefined {
  return isAcpAgent(agent) || !Object.hasOwn(table, agent) ? undefined : table[agent]
}

export const planStatusSchema = z.enum(['pending', 'in_progress', 'completed'])

export const eventBodyRefSchema = z.object({
  seq: z.number().int().positive(),
  field: z.enum(['input', 'output', 'patch']),
  block: z.number().int().nonnegative().optional(),
})
export type EventBodyRef = z.infer<typeof eventBodyRefSchema>

export const contentBlockSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('text'),
    text: z.string(),
    /**
     * User text only: what left with it as more than text, so the thread can mark it like the
     * composer did. Workspace paths sent as file mentions (written `@path`) and skills attached by
     * name (written `$name`). Absent on messages from before, or when nothing was attached.
     */
    mentions: z.array(z.string()).optional(),
    skills: z.array(z.string()).optional(),
    /** Leading slash command the CLI had published when the message left (`review` for `/review`). */
    command: z.string().optional(),
    /**
     * Agent text only: the API returned its own summary of what the agent wrote, not the wording.
     * Recent Claude models do so for longer notes between tool calls, answers to messages sent
     * mid-turn included.
     */
    summarized: z.boolean().optional(),
  }),
  z.object({ type: z.literal('thinking'), text: z.string() }),
  z.object({ type: z.literal('image'), mimeType: z.string(), url: z.string(), width: z.number().positive().optional(), height: z.number().positive().optional() }),
  /**
   * Attachment that cannot display inline. The path passed to the agent is absent here: the
   * thread shows the file, not its location on server disk.
   */
  z.object({
    type: z.literal('file'),
    name: z.string(),
    mimeType: z.string(),
    sizeBytes: z.number(),
    url: z.string(),
  }),
  z.object({
    type: z.literal('tool_use'),
    toolCallId: z.string(),
    name: z.string(),
    input: z.unknown(),
    inputRef: eventBodyRefSchema.optional(),
  }),
  z.object({
    type: z.literal('tool_result'),
    toolCallId: z.string(),
    output: z.unknown(),
    outputRef: eventBodyRefSchema.optional(),
    isError: z.boolean(),
  }),
])
export type ContentBlock = z.infer<typeof contentBlockSchema>

/**
 * Parent tool call for events from a sub-agent: the call that launched it. Null for main-agent
 * output.
 *
 * Defaults to null rather than being required: the journal is replayed indefinitely (I2), and
 * events written before this field existed must remain readable.
 */
const parentToolCallIdSchema = z.string().nullable().default(null)

/** An option offered by the CLI in a permission request. */
export const permissionOptionSchema = z.object({
  id: z.string(),
  label: z.string(),
  scope: z.enum(['once', 'session', 'always']),
  behavior: z.enum(['allow', 'deny']),
})
export type PermissionOption = z.infer<typeof permissionOptionSchema>

/**
 * Approvals a permission request can honour, read from the options its runner sent. A scope the
 * CLI cannot retain must not be offered: Claude, for instance, proposes only a mode switch for a
 * file edit, which a tool approval does not apply, so "for the session" would silently mean "once".
 * Refusing stays possible whatever the options; allowing once is the fallback when none is listed.
 */
export function offeredApprovals(options: readonly PermissionOption[]): { once: boolean; session: boolean } {
  const allow = options.filter((option) => option.behavior === 'allow')
  const session = allow.some((option) => option.scope !== 'once')
  return { once: allow.some((option) => option.scope === 'once') || !session, session }
}

/** A choice offered for an agent question. */
export const questionOptionSchema = z.object({
  label: z.string(),
  description: z.string(),
  /** Optional preview: mockup, code excerpt or configuration example. */
  preview: z.string().nullable().default(null),
})
export type QuestionOption = z.infer<typeof questionOptionSchema>

/**
 * An agent question, normalized across both CLIs.
 *
 * Claude uses `AskUserQuestion`, Codex uses `item/tool/requestUserInput`. Both describe the
 * same thing: a title, options and how to answer.
 */
export const agentQuestionSchema = z.object({
  /** Answer key. Codex supplies it; Claude uses the title itself. */
  id: z.string(),
  header: z.string(),
  question: z.string(),
  /** Multiple options may be selected together. */
  multiSelect: z.boolean().default(false),
  /** Free-form answers are accepted alongside suggested options. */
  allowOther: z.boolean().default(false),
  /** Input must not be displayed in cleartext. */
  secret: z.boolean().default(false),
  /** Empty when only a free-form answer is expected. */
  options: z.array(questionOptionSchema).default([]),
})
export type AgentQuestion = z.infer<typeof agentQuestionSchema>

/**
 * A continuation option after plan approval, offered by the adapter.
 *
 * Like `permission.requested.suggestions`: the CLI, not the shared schema, knows which modes it
 * accepts next. `id` is opaque to the journal and UI, meaningful only to the emitting adapter
 * (a permission mode for Claude).
 */
export const planFollowUpOptionSchema = z.object({
  id: z.string(),
  label: z.string(),
  hint: z.string().default(''),
})
export type PlanFollowUpOption = z.infer<typeof planFollowUpOptionSchema>

/**
 * One run of a task. A resumed sub-agent keeps its task id and gets a new run id; run ids of one
 * task sort as plain strings in the order the runs opened, so a frame naming an older run than the
 * one on record is late and must not overwrite it. Absent from CLIs that do not send it.
 */
const runIdSchema = z.object({ runId: z.string().optional() })

/**
 * Work continuing outside the turn: a workflow, background sub-agent or command, or service
 * monitoring.
 *
 * `kind` stays a free-form string rather than an enum: CLIs add kinds across versions and fall
 * back to raw discriminants for unnamed ones. The UI translates known kinds and displays
 * unknown ones verbatim rather than rejecting an event merely for being new.
 */
export const backgroundTaskSchema = z.object({
  id: z.string(),
  kind: z.string(),
  description: z.string(),
  /**
   * Task that launched this one (a sub-agent starting a shell or another sub-agent). Absent when
   * the main thread launched it or the CLI does not say; an id matching no known task means the
   * same, so the work stays at the root.
   */
  parentTaskId: z.string().optional(),
  /** Agent type of a sub-agent task (`general-purpose`, a custom agent's name). */
  subagentType: z.string().optional(),
  /**
   * This task can be stopped even though the CLI cannot stop background work in general
   * (`AgentCapabilities.stopBackgroundTask`): a Codex goal, which stopping pauses.
   */
  stoppable: z.boolean().optional(),
}).merge(runIdSchema)
export type BackgroundTask = z.infer<typeof backgroundTaskSchema>

/**
 * End of what a background shell wrote, read on demand rather than streamed: the CLI keeps the
 * output in a file and hands back its last 8 KiB, so the log never carries it. `totalBytes` counts
 * the whole output; `truncated` says the text starts mid-way.
 */
export const backgroundTaskOutputSchema = z.object({
  output: z.string(),
  totalBytes: z.number().int().nonnegative(),
  truncated: z.boolean(),
})
export type BackgroundTaskOutput = z.infer<typeof backgroundTaskOutputSchema>

/**
 * Where a workflow agent stands. `queued` is the CLI's `start` before a slot opened: it counts
 * agents as running only once `startedAt` is set, and the panel must not claim more parallelism
 * than the CLI does.
 */
export const workflowAgentStateSchema = z.enum(['queued', 'running', 'done', 'error'])
export type WorkflowAgentState = z.infer<typeof workflowAgentStateSchema>

/** One agent of a workflow script, as the CLI last described it. */
export const workflowAgentSchema = z.object({
  /** Position in the script, stable across reports: the key the CLI merges updates on. */
  index: z.number(),
  label: z.string(),
  /**
   * The CLI's id for the agent, naming its transcript on disk (`agent-<agentId>.jsonl`), which is
   * the only place its thread exists: the stream never carries it. Null in journals written before.
   */
  agentId: z.string().nullable().default(null),
  /** Null for agents launched outside any `phase()`. */
  phaseIndex: z.number().nullable().default(null),
  state: workflowAgentStateSchema,
  model: z.string().nullable().default(null),
  /** Last tool name and its target, the closest description of what the agent is doing. */
  lastTool: z.string().nullable().default(null),
  lastToolSummary: z.string().nullable().default(null),
  tokens: z.number().default(0),
  toolCalls: z.number().default(0),
  /** Retry number, from 1: above 1 the CLI restarted a stalled or failed agent. */
  attempt: z.number().default(1),
  /** Failure or safety-classifier block, null otherwise. */
  error: z.string().nullable().default(null),
})
export type WorkflowAgent = z.infer<typeof workflowAgentSchema>

/**
 * Full state of a running workflow: its declared phases and every agent started so far.
 *
 * Read from an undocumented `workflow_progress` field of Claude Code's `task_progress` (probed on
 * 2.1.312): absent from the SDK types, so the adapter parses it defensively and drops it rather
 * than fail when its shape changes.
 */
export const workflowProgressSchema = z.object({
  phases: z.array(z.object({ index: z.number(), title: z.string() })),
  agents: z.array(workflowAgentSchema),
})
export type WorkflowProgress = z.infer<typeof workflowProgressSchema>

/**
 * A scheduled task that reopens the session itself: `/loop`, at a fixed interval or an
 * agent-chosen cadence. Both use the same CLI registry; the latter registers as a one-shot task
 * rearmed each turn.
 *
 * `schedule` is a five-field cron expression interpreted in the server's timezone. It does not
 * give the next run time: CLI jitter can reach half the interval, so display cadence and last
 * observed wakeup rather than a misleading countdown.
 *
 * The CLI truncates `prompt` to 1000 characters with an end marker.
 */
export const loopSchema = z.object({
  id: z.string(),
  /** Claude's five-field cron expression, or Copilot's interval as `/every` writes it (`1h30m`). */
  schedule: z.string(),
  recurring: z.boolean(),
  prompt: z.string(),
})
export type Loop = z.infer<typeof loopSchema>

/** A file changed by a turn between the two snapshots. Null for binary files. */
export const checkpointFileSchema = z.object({
  path: z.string(),
  oldPath: z.string().nullable().default(null),
  kind: z.enum(['added', 'modified', 'deleted', 'renamed', 'copied', 'typechange']),
  added: z.number().nullable().default(null),
  removed: z.number().nullable().default(null),
})
export type CheckpointFile = z.infer<typeof checkpointFileSchema>

/** A model answering in place of the configured one, after the provider's safeguards stopped a message. */
export const modelFallbackSchema = z.object({
  from: z.string(),
  to: z.string(),
  /** What the safeguards flagged (`bio`, `cyber`…), in the provider's own words; null when it does not say. */
  category: z.string().nullable(),
  /** How long it stands in: Claude Code keeps it until the process ends or a model is set, Codex for one turn. */
  until: z.enum(['session', 'turn']),
})
export type ModelFallback = z.infer<typeof modelFallbackSchema>

export const sillageEventSchema = z.discriminatedUnion('type', [
  // Lifecycle
  z.object({
    type: z.literal('session.started'),
    agent: agentKindSchema,
    agentSessionId: z.string(),
    model: z.string(),
    cwd: z.string(),
    tools: z.array(z.string()),
    /**
     * Version of the CLI process holding the session, as it reports itself. A conversation keeps
     * the binary it started with: after a CLI update, open sessions still run the old version
     * and only this field says so. Absent from older CLIs and from CLIs that do not report it.
     */
    cliVersion: z.string().nullish(),
    /**
     * Model as configured when the CLI resolved `model`: an alias (`haiku`, `default`) or a full
     * id. Pairs the two so a later session can tell that the same alias now resolves elsewhere
     * (Claude Code 2.1.293 moved `haiku` from Haiku 4.5 to 5.5 without a word). Claude only;
     * absent from older journals.
     */
    requestedModel: z.string().nullish(),
  }),
  /**
   * The CLI answers with another model than the configured one: the provider's safeguards stopped
   * the message and it went to a fallback. The configuration does not change. Null once the
   * configured model answers again, or another one was picked.
   */
  z.object({
    type: z.literal('model.fallback'),
    fallback: modelFallbackSchema.nullable(),
  }),
  z.object({
    type: z.literal('session.ended'),
    reason: z.enum(['completed', 'interrupted', 'error']),
  }),
  z.object({ type: z.literal('turn.started') }),
  z.object({
    type: z.literal('turn.completed'),
    /** The CLI's own word for the end, in its own vocabulary: read `turnOutcome`, not this. */
    stopReason: z.string(),
    /**
     * The end of the turn whatever the CLI (see `turn-outcome.ts`; no usage-limit value). Absent
     * from journals written before it: `turnOutcome` falls back on `stopReason` for those.
     */
    outcome: turnOutcomeSchema.optional(),
    costUsd: z.number(),
    inputTokens: z.number(),
    outputTokens: z.number(),
    /**
     * Most CLI context comes through cache: counting only `inputTokens` produces totals
     * unrelated to actual consumption (2 versus 33,231 on an observed turn). Defaults to 0 for
     * events journaled before these fields existed.
     */
    cacheCreationTokens: z.number().default(0),
    cacheReadTokens: z.number().default(0),
    /**
     * Model that consumed these totals, when the CLI said and it may differ from the session's:
     * GitHub Copilot's Auto routes every request to a model of its choice. Absent otherwise.
     */
    model: z.string().optional(),
    /** AI credits the plan charged for these totals (GitHub Copilot), when the CLI said. */
    aiCredits: z.number().optional(),
  }),
  /**
   * Consumption billed outside the main turn's totals: Codex sub-agents report usage on their
   * own thread, and may finish after the turn that spawned them; Copilot reports the models of
   * a turn other than the one `turn.completed` names. Same counters as `turn.completed`, with
   * `inputTokens` excluding cache. `model` is the one that ran, null when the CLI did not say.
   */
  z.object({
    type: z.literal('usage.consumed'),
    model: z.string().nullable(),
    costUsd: z.number(),
    inputTokens: z.number(),
    outputTokens: z.number(),
    cacheCreationTokens: z.number(),
    cacheReadTokens: z.number(),
    aiCredits: z.number().optional(),
  }),

  // Content
  z.object({
    type: z.literal('message.started'),
    messageId: z.string(),
    role: z.enum(['user', 'assistant']),
  }),
  z.object({
    type: z.literal('message.delta'),
    messageId: z.string(),
    text: z.string(),
    parentToolCallId: parentToolCallIdSchema,
  }),
  /**
   * One `messageId` can receive successive `message.completed` events: CLIs deliver assistant
   * messages in pieces (reasoning, then tool calls). Rendering folds append blocks rather than
   * replacing them.
   */
  z.object({
    type: z.literal('message.completed'),
    messageId: z.string(),
    role: z.enum(['user', 'assistant']),
    blocks: z.array(contentBlockSchema),
    parentToolCallId: parentToolCallIdSchema,
  }),
  z.object({
    type: z.literal('thinking.delta'),
    messageId: z.string(),
    text: z.string(),
    parentToolCallId: parentToolCallIdSchema,
  }),
  /**
   * Size of ongoing reasoning in estimated tokens.
   *
   * Accompanies `thinking.delta` frame by frame when reasoning is exposed, and replaces it
   * entirely when hidden: the stream otherwise cannot distinguish a thinking agent from a stuck
   * one, so this counter is its only sign of life.
   *
   * `estimatedTokens` is a CLI estimate reset for every reasoning block: it animates an
   * indicator, not billing, which only `turn.completed` finalizes.
   *
   * No message or thread ID: the CLI attaches neither; this progress belongs to the turn, not a
   * bubble.
   */
  z.object({
    type: z.literal('thinking.progress'),
    estimatedTokens: z.number(),
  }),

  // Tools
  /**
   * A tool call begins. `name` is canonical (`CANONICAL_TOOLS`), an MCP call, or one of the other
   * names that list documents (the CLI's own for a tool without an equivalent, the advisor, Codex's
   * namespaces); `input` holds the model's arguments, in Claude-style fields for a canonical name.
   *
   * How the call reads to a person travels in `presentation`, the contract for it:
   * `presentation.title` is the harness's human title for this call (OpenCode 1.x's state title,
   * Grok's ACP title), never a tool argument.
   */
  z.object({
    type: z.literal('tool.started'),
    /**
     * A human title in the channel the ACP adapters adopted first (Antigravity, then Copilot),
     * which still write it instead of `presentation.title`. Unlike that field it may repeat an
     * argument (Copilot's shell `description`, Antigravity's `toolAction`), so moving these titles
     * over is more than a rename. Kept so their journals stay readable: readers take it ahead of
     * `presentation.title`. New adapters write `presentation`.
     */
    title: z.string().nullable().optional(),
    toolCallId: z.string(),
    name: z.string(),
    presentation: toolPresentationSchema.optional(),
    input: z.unknown(),
    inputRef: eventBodyRefSchema.optional(),
    parentToolCallId: z.string().nullable(),
  }),
  z.object({
    type: z.literal('tool.output_delta'),
    toolCallId: z.string(),
    chunk: z.string(),
  }),
  /**
   * Later arguments for a running call, as the CLI completes them. `name` may refine the call's
   * name (a Codex search that opened a page becomes `WebFetch`); `presentation`, when present,
   * replaces the call's presentation whole; `title`, the legacy channel of `tool.started`, keeps
   * the previous one when absent and clears it when null.
   */
  z.object({
    type: z.literal('tool.input_updated'),
    title: z.string().nullable().optional(),
    toolCallId: z.string(),
    name: z.string().optional(),
    presentation: toolPresentationSchema.optional(),
    input: z.unknown(),
    inputRef: eventBodyRefSchema.optional(),
  }),
  z.object({
    type: z.literal('tool.completed'),
    toolCallId: z.string(),
    output: z.unknown(),
    outputRef: eventBodyRefSchema.optional(),
    isError: z.boolean(),
    durationMs: z.number(),
    /**
     * Actual output size, present only when `output` was omitted. History replay removes large
     * outputs to avoid transferring unread megabytes; the tool-call card requests the full body
     * when opened. Also used by live connections that opt into body references.
     */
    outputBytes: z.number().optional(),
    /**
     * Original output size when the storage retention replaced the output with its beginning
     * (`storage/retention.ts`): the full body is gone, the card says so instead of fetching it.
     */
    outputLightened: z.number().optional(),
  }),

  // Interaction required
  z.object({
    type: z.literal('permission.requested'),
    requestId: z.string(),
    toolName: z.string(),
    input: z.unknown(),
    suggestions: z.array(permissionOptionSchema),
    /**
     * The suggestions are the agent's own choices, in its words, and the answer is one of them. Set
     * for an added agent, which alone knows how long and how widely it keeps a lasting one: Sillage
     * says no more than it does, and cannot take it back.
     */
    exact: z.literal(true).optional(),
    /**
     * Labels written by the CLI itself. They describe the action better than text reconstructed
     * from a tool name, which lacks context (path outside allowed directories, triggered rule,
     * requested scope).
     *
     * Nullable and optional: the journal is replayed indefinitely (I2), so events written
     * before these fields existed must remain readable.
     */
    title: z.string().nullable().optional(),
    description: z.string().nullable().optional(),
    displayName: z.string().nullable().optional(),
    /**
     * Why the CLI asks at all, in its own words: a safety check that the session's permission mode
     * does not lift (Claude's dangerous `rm`) reads as a mystery in bypass mode without it.
     */
    reason: z.string().nullable().optional(),
    /**
     * Asked although the session allows everything, and `ClaudeOptions.neverAskInBypass` would have
     * accepted it: the card says so and offers to turn the option on, where its lack is felt.
     */
    neverAskOffer: z.literal(true).optional(),
  }),
  z.object({
    type: z.literal('permission.resolved'),
    requestId: z.string(),
    decision: z.enum(['allowed', 'denied', 'expired']),
    scope: z.enum(['once', 'session', 'always']),
    /** The choice of an `exact` request that the agent was given. */
    option: z.string().optional(),
    decidedBy: z.string().nullable(),
  }),

  // Agent questions
  z.object({
    type: z.literal('question.requested'),
    requestId: z.string(),
    questions: z.array(agentQuestionSchema),
    /** Absent in older journals: the question then blocks the turn. */
    blocking: z.boolean().optional(),
  }),
  z.object({
    type: z.literal('question.resolved'),
    requestId: z.string(),
    status: z.enum(['answered', 'cancelled', 'expired']),
    /** Selected answers by question ID. */
    answers: z.record(z.string(), z.array(z.string())).default({}),
    decidedBy: z.string().nullable(),
  }),

  /**
   * Message written while a turn is already running.
   *
   * Not sent to the CLI immediately: messages pushed mid-turn mix into that turn's context, as
   * observed on the installed CLI (the second reply appeared before the first finished, then
   * appeared again). The queue therefore lives server-side, with these two events making it
   * visible.
   */
  z.object({
    type: z.literal('message.queued'),
    queueId: z.string(),
    recovery: z.enum(['held', 'uncertain']).optional(),
    recoveryToken: z.string().uuid().optional(),
    text: z.string(),
    /** Attachment count, displayed without exposing their contents. */
    attachmentCount: z.number().default(0),
  }),
  z.object({
    type: z.literal('message.dequeued'),
    queueId: z.string(),
    /**
     * `sent`: the message goes to the CLI and becomes a normal thread message.
     * `steered`: also sent, but into the current turn rather than the next.
     */
    reason: z.enum(['sent', 'steered', 'cancelled', 'expired']),
  }),

  /**
   * A message from another session that Sillage has not delivered.
   *
   * The relay wakes idle sessions to deliver messages, unless an exchange loops or the
   * recipient has been woken too often unattended. It then holds the message; these two events
   * make that visible so a person can deliver or discard it instead of leaving it silently
   * waiting. `text` is the full envelope; see `parseSessionMessage`.
   */
  z.object({
    type: z.literal('session_message.held'),
    messageId: z.string(),
    text: z.string(),
    reason: z.enum(['loop', 'rate']),
  }),
  z.object({
    type: z.literal('session_message.released'),
    messageId: z.string(),
    /** `delivered` sent to the CLI, `read` read by the tool, `discarded` dismissed, `expired` too old. */
    reason: z.enum(['delivered', 'read', 'discarded', 'expired']),
  }),

  // Input requested by an MCP server (elicitation/create)
  z.object({
    type: z.literal('elicitation.requested'),
    requestId: z.string(),
    /** Requesting MCP server, displayed because it is untrusted. */
    serverName: z.string(),
    /**
     * `form` requests input, `url` asks to open a page (authentication). Codex's third mode,
     * `openai/form`, is normalized as a form here.
     */
    mode: z.enum(['form', 'url']),
    message: z.string(),
    /** Populated only in `url` mode. */
    url: z.string().nullable().default(null),
    fields: z.array(elicitationFieldSchema).default([]),
    title: z.string().nullable().default(null),
  }),
  z.object({
    type: z.literal('elicitation.resolved'),
    requestId: z.string(),
    /** `expired` does not exist in MCP: it closes an unanswered request. */
    status: z.enum(['accept', 'decline', 'cancel', 'expired']),
    content: elicitationContentSchema.default({}),
    decidedBy: z.string().nullable(),
  }),

  // Plan approval before execution
  z.object({
    type: z.literal('plan.review_requested'),
    requestId: z.string(),
    /** The plan in markdown, as proposed by the agent. */
    plan: z.string(),
    /**
     * Post-approval continuations supplied by the adapter. Defaults to empty for older journal
     * events: the UI then offers approval without changing modes.
     */
    followUpOptions: z.array(planFollowUpOptionSchema).default([]),
  }),
  z.object({
    type: z.literal('plan.review_resolved'),
    requestId: z.string(),
    decision: z.enum(['approved', 'rejected', 'expired']),
    /**
     * Continuation selected on approval: a suggested option's `id`. Distinguishes “approve and
     * keep asking” from “approve and allow writes”. Opaque here: the emitting adapter validates
     * it; the shared schema need not know a CLI's permission modes.
     */
    followUpMode: z.string().nullable().default(null),
    decidedBy: z.string().nullable(),
  }),

  /**
   * An agent proposes a registry MCP server through the Sillage tool `install_mcp_server`.
   * Non-blocking like a decision: the turn continues and the outcome returns as a message.
   * Secrets travel only as `{{secret.NAME}}` references; the user types values in the form.
   */
  z.object({
    type: z.literal('mcp_install.requested'),
    requestId: z.string(),
    name: z.string(),
    transport: mcpTransportSchema,
    /** One sentence from the agent on why the server helps, shown above the form. */
    purpose: z.string().nullable().default(null),
    scope: mcpInstallScopeSchema,
    /** Where to obtain each referenced secret, keyed by secret name. */
    secretHints: z.record(z.string()).default({}),
  }),
  z.object({
    type: z.literal('mcp_install.resolved'),
    requestId: z.string(),
    decision: z.enum(['installed', 'declined', 'expired']),
    /** Registry entry created on installation, null otherwise. */
    serverId: z.string().nullable().default(null),
    /** Final name and scope, which the user may have edited before confirming. */
    name: z.string().nullable().default(null),
    scope: mcpInstallScopeSchema.nullable().default(null),
    decidedBy: z.string().nullable(),
  }),

  /**
   * An agent offers to set up the user's own browser (`offer_user_browser`): a card walks the
   * owner through the Sillage extension. Resolved when a browser gets linked to their account or
   * when they dismiss it; the agent hears either way.
   */
  z.object({
    type: z.literal('user_browser.offered'),
    requestId: z.string(),
    /** One sentence from the agent on what the browser is for, shown on the card. */
    purpose: z.string().nullable().default(null),
  }),
  z.object({
    type: z.literal('user_browser.resolved'),
    requestId: z.string(),
    outcome: z.enum(['linked', 'dismissed']),
    /** The linked browser, “Chrome · macOS”; null when dismissed. */
    label: z.string().nullable().default(null),
  }),
  /**
   * An agent asks the user to sign in to a site in its Sillage browser (`request_browser_signin`,
   * card #234): a login form, a single sign-on, a second factor or a bot check it should not pass
   * itself. A card opens the panel on the page; the user's answer reaches the agent as a message.
   */
  z.object({
    type: z.literal('browser.signin_requested'),
    requestId: z.string(),
    /** Host to sign in to, as the card names it. */
    site: z.string(),
    /** Page opened for it in the conversation's browser; null for the tab the agent is on. */
    url: z.string().nullable().default(null),
    /** One sentence from the agent on why. */
    reason: z.string().nullable().default(null),
  }),
  z.object({
    type: z.literal('browser.signin_resolved'),
    requestId: z.string(),
    outcome: z.enum(['done', 'dismissed']),
  }),
  /**
   * An agent whose git command failed for want of credentials asks the user for an access token
   * to a forge (`request_git_access`). A card in the conversation takes the token into the
   * account's Git access settings; the agent never sees it, and learns the answer as a message.
   */
  z.object({
    type: z.literal('git.access_requested'),
    requestId: z.string(),
    /** Forge host, as Git access stores it: `github.com`, `gitlab.example.com`. */
    host: z.string(),
    /** One sentence from the agent on what failed. */
    reason: z.string().nullable().default(null),
    /** The account already has a token for this host: the request is to replace it. */
    replace: z.boolean().default(false),
  }),
  z.object({
    type: z.literal('git.access_resolved'),
    requestId: z.string(),
    outcome: z.enum(['added', 'dismissed']),
  }),
  /**
   * A settings card of the welcome conversation (`welcome.ts`): posted by Sillage when the
   * conversation opens (the profile), then by the agent through `show_welcome_card`. The person
   * answers on the card, and the answer reaches the agent as their message.
   */
  z.object({
    type: z.literal('welcome.card_requested'),
    requestId: z.string(),
    /**
     * One of `WELCOME_CARDS`, as a plain string: a card removed later must not make the journal
     * unreadable, and the interface skips what it does not know.
     */
    card: z.string(),
    /** The agent's draft, for the personal instructions card. */
    content: z.string().nullable().default(null),
    /** Posted by Sillage as the conversation opens, under its greeting, before any agent runs. */
    opening: z.boolean().default(false),
  }),
  z.object({
    type: z.literal('welcome.card_resolved'),
    requestId: z.string(),
    /** `superseded` when the agent showed another card before this one was answered. */
    outcome: z.enum(['answered', 'skipped', 'superseded']),
    /** What the person told the agent, when anything. */
    summary: z.string().nullable().default(null),
  }),
  /**
   * An agent offers to turn on a feature off in the person's interface (`propose_feature`, card
   * 285): one they never switched off themselves. The owner turns it on from the card, or declines,
   * which switches it off for good; the agent is not told, it goes on with its turn.
   */
  z.object({
    type: z.literal('feature.proposed'),
    requestId: z.string(),
    /** A `FeatureId`, as a plain string: a feature removed later must not break the journal. */
    feature: z.string(),
    /** The agent's sentence on what it would help with, shown on the card. */
    reason: z.string().nullable().default(null),
  }),
  z.object({
    type: z.literal('feature.proposal_resolved'),
    requestId: z.string(),
    outcome: z.enum(['accepted', 'declined']),
  }),
  /**
   * An agent turned a feature on because the person asked for it in their own words
   * (`propose_feature` with `asked`). Already on: the card only says so and offers what it still
   * needs.
   */
  z.object({
    type: z.literal('feature.enabled'),
    requestId: z.string(),
    /** A `FeatureId`, as a plain string, like `feature.proposed`. */
    feature: z.string(),
  }),

  /**
   * An agent proposes a skill from a git repository through the Sillage tool `install_skill`.
   * The daemon has already read the skill at `commit`: the user reviews exactly what would be
   * installed, and the answer refuses to install anything whose fingerprint differs.
   */
  z.object({
    type: z.literal('skill_install.requested'),
    requestId: z.string(),
    /** Library name to install under, editable by the user. */
    name: z.string(),
    /** Name in the repository's `SKILL.md`, which `name` may rename. */
    skill: z.string(),
    description: z.string().default(''),
    /** Readable repository (`owner/repo`) and the URL cloned. */
    repository: z.string(),
    url: z.string(),
    /** Library source already pointing at the repository, null when installing would add one. */
    sourceId: z.string().nullable().default(null),
    /** Skill directory in the repository; empty when the repository is the skill. */
    path: z.string(),
    commit: z.string(),
    /** Source fingerprint read at proposal time (`CatalogEntry.hash`). */
    hash: z.string(),
    files: z.array(z.string()).default([]),
    /** `SKILL.md` as read, possibly cut at `SKILL_INSTALL_PREVIEW_CHARS`. */
    main: z.string(),
    mainTruncated: z.boolean().default(false),
    /** The skill tells the agent to run scripts it ships. */
    scripts: z.boolean().default(false),
    purpose: z.string().nullable().default(null),
    scope: librarySkillScopeSchema,
  }),
  z.object({
    type: z.literal('skill_install.resolved'),
    requestId: z.string(),
    decision: z.enum(['installed', 'declined', 'expired']),
    skillId: z.string().nullable().default(null),
    name: z.string().nullable().default(null),
    scope: librarySkillScopeSchema.nullable().default(null),
    decidedBy: z.string().nullable(),
  }),

  /**
   * Context summarization has started.
   *
   * Without this marker, compaction looks like an ordinary turn: the agent appears to think
   * while rewriting its memory, which can take much longer than a reply and produces none.
   *
   * Neither CLI reports numeric progress: the event says compaction is underway, all that can
   * be asserted.
   */
  z.object({ type: z.literal('context.compaction_started') }),

  /**
   * The agent modified a workspace file.
   *
   * A normalized event instead of client-side inference from tool names, as invariant I3
   * requires: CLIs report this differently (Claude `Write`/`Edit` tools, Codex `fileChange`
   * items). Edit history can thus be derived solely from the journal, replayed identically for
   * both.
   *
   * `toolCallId` associates the edit with its originating call so history can link back to the
   * thread.
   */
  z.object({
    type: z.literal('file.edited'),
    toolCallId: z.string(),
    /** Relative to the working directory when inside it; otherwise absolute. */
    path: z.string(),
    action: z.enum(['created', 'modified', 'deleted']),
  }),

  /**
   * Context has just been summarized.
   *
   * Journaled because nothing else reveals it: the thread loses no messages, but the agent's
   * memory changed. Without a marker, replies ignoring earlier details seem inexplicable.
   *
   * `preTokens` and `postTokens` are nullable: Claude supplies them, whereas Codex's item has
   * only an ID. Inventing a number would be worse than omitting it.
   */
  z.object({
    type: z.literal('context.compacted'),
    trigger: z.enum(['manual', 'auto', 'idle', 'unknown']),
    preTokens: z.number().nullable().default(null),
    postTokens: z.number().nullable().default(null),
  }),

  /**
   * Active background work changed: a workflow started, a background command finished, or a
   * sub-agent moved to the background.
   *
   * Replacement, not incremental, semantics: every event carries the complete list, replacing
   * display state rather than pairing events. Unlike the rest of the journal, starts and ends
   * need not match; missing an event cannot leave an indicator permanently active.
   *
   * Otherwise a workflow runs for minutes with no indication: the turn ends, the thread becomes
   * idle, yet files change before the user's eyes in a supposedly inactive session.
   */
  z.object({
    type: z.literal('background.updated'),
    tasks: z.array(backgroundTaskSchema),
  }),

  /**
   * The session's MCP inventory changed: a server connected, failed or requests authentication.
   *
   * Same replacement semantics as `background.updated`: the CLI publishes all server states
   * together, never a delta. The list includes servers from CLI files marked `external`,
   * because users experience those failures too and must see them.
   *
   * Otherwise a misconfigured server fails silently: the agent simply lacks the expected tool,
   * indistinguishable from a model choosing not to use it.
   */
  z.object({
    type: z.literal('mcp.updated'),
    servers: z.array(mcpServerStatusSchema),
  }),

  /**
   * Slash commands recognized by the CLI for this session.
   *
   * Same replacement semantics as `mcp.updated`: the CLI republishes the whole list whenever it
   * changes, including during a session when a skill is discovered in a subdirectory.
   *
   * Already limited to commands Sillage can offer: filtering happens at the source, where the
   * CLI is known.
   */
  z.object({
    type: z.literal('commands.updated'),
    commands: z.array(slashCommandSchema),
  }),

  /**
   * Skills the CLI makes available to the session, referenced with `$`.
   *
   * Same replacement semantics and volatility as `commands.updated`: the CLI watches skill
   * files and reports changes. Published only by Codex; Claude exposes skills among slash
   * commands.
   */
  z.object({
    type: z.literal('skills.updated'),
    skills: z.array(agentSkillSchema),
  }),

  /**
   * What an added agent lets this session choose, with the values in force: the settings its composer
   * shows. Same replacement semantics as `commands.updated`, journaled when the list or a current
   * value changed. The built-in CLIs describe their settings through their catalog instead.
   */
  z.object({
    type: z.literal('agent_options.updated'),
    options: z.array(acpOptionSchema),
  }),

  /**
   * Loops armed for this session: sampled at the end of every turn for Claude, published as
   * Copilot announces each `/every` or `/after` schedule and its end.
   *
   * Same replacement semantics as `background.updated`, for an even stronger reason: Claude
   * announces neither loop creation nor completion, only answering list requests. An expired
   * loop disappears without an event; only the next sample removes it.
   *
   * Otherwise a self-waking conversation looks finished, and its new turn appears
   * user-authored.
   */
  z.object({
    type: z.literal('loops.updated'),
    loops: z.array(loopSchema),
  }),

  /**
   * An instruction entered the session without Sillage sending it: the CLI reinjected it,
   * usually for a due loop.
   *
   * Recognized because the CLI delivers text, while Sillage messages are always blocks and CLI
   * messages are tool results. This drives loop iteration counts because the CLI supplies no
   * counter.
   */
  z.object({
    type: z.literal('prompt.injected'),
    text: z.string(),
  }),

  /**
   * The CLI just registered a job.
   *
   * Adds what the state list omits: the originating tool call. It distinguishes a sub-agent
   * already followed in the thread from work no longer being watched, although both appear in
   * the same list.
   */
  z.object({
    type: z.literal('task.started'),
    taskId: z.string(),
    /** Null for work launched directly by the harness without a tool. */
    toolCallId: z.string().nullable().default(null),
    kind: z.string(),
    description: z.string(),
    /** Script name (`meta.name`) for workflows, null for other jobs. */
    workflowName: z.string().nullable().default(null),
    /** Same meaning as on `background.updated`. */
    parentTaskId: z.string().optional(),
    subagentType: z.string().optional(),
  }).merge(runIdSchema),

  /**
   * A job made progress.
   *
   * Emitted on every tool call in that job, enough to describe activity: an agent making no
   * calls is thinking, so the latest tool remains the most accurate description of its work.
   *
   * `activity` is the CLI's description of the present moment, not a cumulative log: each event
   * replaces the previous one.
   */
  z.object({
    type: z.literal('task.progress'),
    taskId: z.string(),
    activity: z.string(),
    lastTool: z.string().nullable().default(null),
    toolUses: z.number(),
    totalTokens: z.number(),
    durationMs: z.number(),
    /**
     * One-line status written by the model about the job, for a subagent every ~30 s (Claude
     * `agentProgressSummaries`). Null on reports without one: the last summary stays current.
     */
    summary: z.string().nullable().default(null),
    /**
     * Phases and agents of a workflow, null for other jobs and for reports that omit it. The CLI
     * sends a full snapshot, not a delta, but skips it on some reports: null keeps the last one.
     */
    workflow: workflowProgressSchema.nullable().default(null),
  }).merge(runIdSchema),

  /**
   * A job stopped, with its outcome.
   *
   * `summary` is the CLI's report. For work followed in the thread, it duplicates the tool
   * result; for background work, it is the only answer to “what did it do meanwhile?”, since
   * the state list merely removes it.
   */
  z.object({
    type: z.literal('task.completed'),
    taskId: z.string(),
    status: z.enum(['completed', 'failed', 'stopped']),
    summary: z.string(),
    durationMs: z.number().nullable().default(null),
    /** Maintenance work the CLI asks not to display in the thread. */
    ambient: z.boolean().default(false),
  }).merge(runIdSchema),

  // Metadata
  z.object({
    type: z.literal('agent.notice'),
    /** Stable identifier for replacing repeated state in rendering. */
    id: z.string().optional(),
    code: z.string(),
    message: z.string(),
    level: z.enum(['info', 'warning']),
    /** Collapsible details, also useful for events from newer CLIs. */
    details: z.unknown().optional(),
  }),
  /**
   * Next message predicted by the CLI, once per turn after `result`.
   *
   * Replaced, never appended: a suggestion applies only to the next turn and is cleared as soon
   * as any message is sent.
   */
  z.object({
    type: z.literal('suggestion.updated'),
    text: z.string(),
  }),
  z.object({
    type: z.literal('plan.updated'),
    items: z.array(z.object({ text: z.string(), status: planStatusSchema })),
  }),
  /**
   * `costUsd` is the API-equivalent cost calculated by the CLI. On subscription accounts it is
   * not an actual charge: `rateLimit` describes the consumed resource. The UI chooses which to
   * display according to the account.
   */
  z.object({
    type: z.literal('usage.updated'),
    costUsd: z.number(),
    inputTokens: z.number(),
    outputTokens: z.number(),
    /**
     * The two fields below are tolerant: the journal replays indefinitely (invariant I2), so
     * events predating a field must remain readable. Without these defaults, older
     * `usage.updated` events produced `NaN`.
     *
     * Context-window usage determines when a conversation needs compaction, independently of
     * billing quota.
     */
    context: z
      .object({
        usedTokens: z.number(),
        maxTokens: z.number(),
        /** From 0 to 1, as calculated by the CLI when provided. */
        ratio: z.number(),
        /**
         * Token count at which the CLI compacts on its own, below `maxTokens`: Claude's
         * `autoCompactThreshold`, and later OpenCode's `window.compactionTrigger` (card 230).
         * Absent when the CLI does not say or auto-compaction is off: the gauge then reads against
         * the window, as before.
         */
        autoCompactTokens: z.number().optional(),
      })
      .nullable()
      .optional(),
    rateLimit: z
      .object({
        type: z.string(),
        status: z.enum(['allowed', 'allowed_warning', 'rejected']).default('allowed'),
        /** Consumed quota fraction, from 0 to 1. Absent if not reported by the CLI. */
        utilization: z.number().nullish().default(null),
        /**
         * Whether the account has extra usage enabled, i.e. whether going over the window bills
         * the session or stops it. Claude only; absent when the CLI does not say. No default, so
         * CLIs without the notion need not state it.
         */
        overageEnabled: z.boolean().nullish(),
        /**
         * The window as a usage read names it (Codex's `<limit>:primary`), so the two can be told
         * apart from two different windows. Absent when `type` already is that name (Claude) and in
         * events recorded before it existed.
         */
        window: z.string().nullish(),
        /**
         * Window reset time in milliseconds. Older events store seconds: any timestamp below
         * 1e12 predates 2001, so must be seconds. Conversion is idempotent.
         */
        resetsAt: z
          .number()
          .nullish()
          .default(null)
          .transform((value) =>
            value === null || value === undefined ? null : value < 1e12 ? value * 1000 : value,
          ),
      })
      .nullable()
      .optional(),
  }),
  /**
   * Turn checkpoints: workspace state captured before and after.
   *
   * Two events because these are distinct moments: `checkpoint.started` follows the user message
   * that opens the turn; `checkpoint.completed` arrives after the final snapshot, after
   * `turn.completed` and possibly the next message. Their key links them and identifies the
   * snapshot's git refs.
   */
  z.object({
    type: z.literal('checkpoint.started'),
    key: z.string(),
    /**
     * The user message that opens the captured turn. The marker is journaled while the CLI starts,
     * so anything can sit between the two, and a message sent again after a failed delivery is far
     * above it. Absent from older journals, where the thread guesses from the marker's position.
     */
    messageId: z.string().optional(),
  }),
  z.object({
    type: z.literal('checkpoint.completed'),
    key: z.string(),
    /** `failed`: the final snapshot could not be captured; `reason` explains why. */
    status: z.enum(['ready', 'failed']),
    reason: z.string().nullable().default(null),
    files: z.array(checkpointFileSchema).default([]),
    /** True when the list was truncated: the full diff remains available through the API. */
    truncated: z.boolean().default(false),
    /** Excluded files introduced by a pull, merge or rebase during the turn. */
    excluded: z.number().default(0),
  }),
  /** Workspace restored to its state before this turn at the user's request, or, with `undone`, put back as it was just before that restoration. */
  z.object({
    type: z.literal('checkpoint.restored'),
    key: z.string(),
    written: z.number(),
    deleted: z.number(),
    /** Paths that could not be removed: the restoration went on without them. */
    skipped: z.number().default(0),
    /** The workspace was captured first, so this restoration can be undone. */
    undoable: z.boolean().default(false),
    /** This entry undoes the previous restoration of the turn. */
    undone: z.boolean().default(false),
  }),
  z.object({
    type: z.literal('diff.updated'),
    /** Native unified diff, when provided. */
    patch: z.string().optional(),
    patchRef: eventBodyRefSchema.optional(),
    files: z.array(
      z.object({ path: z.string(), added: z.number(), removed: z.number() }),
    ),
  }),
  z.object({
    type: z.literal('error'),
    code: z.string(),
    message: z.string(),
    recoverable: z.boolean(),
  }),
])

export type SillageEvent = z.infer<typeof sillageEventSchema>
export type SillageEventType = SillageEvent['type']

/** An event read from the journal: payload plus position and timestamp. */
export interface JournalEntry {
  conversationId: string
  seq: number
  ts: number
  event: SillageEvent
}

/**
 * Notice of an action Codex's automatic review denied. Its details keep the review (`reviewId`,
 * `threadId`, the action, the rationale) so the user can allow the action from the thread.
 */
export const AUTO_REVIEW_DENIED_NOTICE = 'codex_auto_review_denied'
/**
 * Journaled once the user allowed a denied action, with `details.reviewId`: the thread draws it as
 * the denial's new state, not as a line of its own, and the server refuses a second approval.
 */
export const AUTO_REVIEW_ALLOWED_NOTICE = 'codex_auto_review_allowed'

/** Notice journaled when the session limit stops a CLI that still hosted background tasks or loops. */
export const DETACHED_WORK_EVICTED_NOTICE = 'detached_work_evicted'
/** A request Claude Code made in `bypassPermissions`, accepted without asking (`ClaudeOptions.neverAskInBypass`). */
export const PERMISSION_AUTO_ACCEPTED_NOTICE = 'claude_permission_auto_accepted'
/** Its details: the tool, and Claude Code's own words on why it asked, null when it gave none. */
export interface PermissionAutoAcceptedDetails { tool: string; reason: string | null }

/** Notice journaled when the kernel ended a process of the session for memory; `details` carry `reason` and `limitMb`. */
export const MEMORY_LIMIT_NOTICE = 'memory_limit_reached'
