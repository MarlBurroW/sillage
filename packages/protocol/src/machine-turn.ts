import { z } from 'zod'
import {
  elicitationAnswerBodySchema, permissionDecisionBodySchema, planDecisionBodySchema, questionAnswerBodySchema,
  resumeQueuedBodySchema,
} from './api.js'
import { agentQuestionSchema, modelFallbackSchema, permissionOptionSchema, planFollowUpOptionSchema, planStatusSchema } from './events.js'
import { elicitationFieldSchema } from './elicitation.js'
import { machineFileBlock, machineMentions } from './machine-files.js'
import { machineRevision } from './machine-composer.js'
import { toolPresentationSchema } from './tools.js'

export const MACHINE_MESSAGE_CHARS = 32_000
export const machineSubmission = { clientMessageId: z.string().uuid(), text: z.string().trim().min(1).max(MACHINE_MESSAGE_CHARS) }

const key = z.string().min(1).max(2048)
export const machineCursor = z.number().int().safe().nonnegative()
// The native CLI can reuse a tool ID. A thread belongs to one occurrence.
export const machineParent = z.object({ id: key, position: machineCursor }).strict()
export type MachineParent = z.infer<typeof machineParent>

const agentStop = z.object({ parent: machineParent, taskId: key, runId: key.nullable(), turn: machineCursor }).strict()
const prompt = { requestId: key, position: machineCursor }
const queued = { queueId: key }
const turn = { turn: machineCursor }

// The receiver supplies the acting account. Bind destructive / immediate actions to the
// turn or prompt the user actually saw, even when the network was down for a while.
export const machineControlSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('compact'), ...turn, revision: machineRevision, cursor: machineCursor }).strict(),
  z.object({ kind: z.literal('stopAgent'), target: agentStop }).strict(),
  z.object({ kind: z.literal('stop'), ...turn }),
  z.object({ kind: z.literal('leaveFallback'), ...turn, from: key, to: key }),
  z.object({ kind: z.literal('steer'), ...turn, revision: machineRevision, ...machineSubmission }),
  z.object({ kind: z.literal('cancelQueued'), ...queued }),
  resumeQueuedBodySchema.extend({ kind: z.literal('resumeQueued'), ...queued }),
  z.object({ kind: z.literal('steerQueued'), ...queued, ...turn }),
  z.object({ kind: z.literal('permission'), ...prompt, body: permissionDecisionBodySchema }),
  z.object({ kind: z.literal('question'), ...prompt, body: questionAnswerBodySchema }),
  z.object({ kind: z.literal('plan'), ...prompt, body: planDecisionBodySchema }),
  z.object({ kind: z.literal('elicitation'), ...prompt, body: elicitationAnswerBodySchema }),
])
export type MachineControl = z.infer<typeof machineControlSchema>
export const machineControlOutcome = z.enum(['ok', 'expired', 'gone', 'unavailable', 'changed'])

// The link names a projected tool, never a journal path or block index.
export const machineToolRefSchema = z.object({
  position: machineCursor, seq: machineCursor, field: z.enum(['input', 'output']), parent: machineParent.optional(),
})
export type MachineToolRef = z.infer<typeof machineToolRefSchema>

// A display contract, independent of the host's internal ChatState serialization.
// No arbitrary journal access, attachment URLs, executable actions or persisted form answers.
const row = { position: machineCursor, id: key }
const text = z.string().max(128_000)
const detail = z.unknown().transform(value => value ?? null)
const block = z.discriminatedUnion('type', [
  machineFileBlock,
  z.object({ type: z.literal('text'), text, mentions: machineMentions.optional(), summarized: z.boolean().optional() }),
  z.object({ type: z.literal('thinking'), text }),
])
const machineToolSchema = z.object({ ...row, kind: z.literal('tool'), ts: machineCursor, name: key, parentToolCallId: z.null(),
  title: text.nullish(), presentation: toolPresentationSchema.optional(), input: detail, output: detail,
  // Progress is attached to the spawning call. A workflow or a background
  // shell in the same journal must not become a second source of messages.
  task: z.object({ id: key, toolCallId: key, done: z.boolean(), durationMs: machineCursor,
    outcome: z.enum(['completed', 'failed', 'stopped']).nullable(), toolUses: machineCursor, totalTokens: machineCursor,
    activity: z.string().max(2048).nullable(), summary: z.string().max(4096).nullable() }).optional(),
  inputRef: machineToolRefSchema.extend({ field: z.literal('input') }).optional(),
  outputRef: machineToolRefSchema.extend({ field: z.literal('output') }).optional(),
  outputBytes: z.null(), outputLightened: machineCursor.optional(), durationMs: z.number().finite().nullable(),
  status: z.enum(['running', 'done', 'failed', 'interrupted']) })
export type MachineTool = z.infer<typeof machineToolSchema>

export const machineTurnItemSchema = z.discriminatedUnion('kind', [
  z.object({ ...row, kind: z.literal('message'), role: z.enum(['user', 'assistant']), ts: machineCursor,
    seq: machineCursor, parentToolCallId: z.null(), blocks: z.array(block).max(512),
    streamingText: text, streamingThinking: text, thinkingEndedAt: machineCursor.optional(),
    thinkingPending: z.boolean().optional(), cutOff: z.boolean().optional() }),
  machineToolSchema,
  z.object({ ...row, kind: z.literal('permission'), toolName: key, input: detail,
    suggestions: z.array(permissionOptionSchema).max(256), exact: z.literal(true).optional(), option: key.optional(),
    status: z.enum(['pending', 'allowed', 'denied', 'expired']),
    title: text.nullable(), description: text.nullable(), reason: text.nullable() }),
  z.object({ ...row, kind: z.literal('question'), questions: z.array(agentQuestionSchema.extend({ secret: z.literal(false) })).max(128),
    status: z.enum(['pending', 'answered', 'cancelled', 'expired']), blocking: z.boolean(),
    answers: z.record(z.string(), z.array(z.string())) }),
  z.object({ ...row, kind: z.literal('plan'), plan: text, status: z.enum(['pending', 'approved', 'rejected', 'expired']),
    followUpOptions: z.array(planFollowUpOptionSchema).max(128), followUpMode: z.string().nullable() }),
  z.object({ ...row, kind: z.literal('elicitation'), mode: z.literal('form'), serverName: key, message: text, url: z.null(),
    fields: z.array(elicitationFieldSchema).max(128), title: text.nullable(),
    status: z.enum(['pending', 'accept', 'decline', 'cancel', 'expired']), content: z.object({}) }),
  z.object({ ...row, kind: z.literal('plan_progress'), items: z.array(z.object({ text, status: planStatusSchema })).max(512) }),
  z.object({ ...row, kind: z.literal('error'), code: key, message: text, recoverable: z.boolean() }),
  z.object({ ...row, kind: z.literal('notice'), text, level: z.enum(['info', 'warning']).optional() }),
])
export type MachineTurnItem = z.infer<typeof machineTurnItemSchema>

export const machinePageSchema = z.object({
  cursor: machineCursor, before: machineCursor.nullable(), delta: z.boolean(),
  items: z.array(machineTurnItemSchema).max(512), removed: z.array(machineCursor).max(512),
  queued: z.array(z.object({ ...queued, text, attachmentCount: machineCursor,
    recoveryToken: z.string().uuid().optional(), recovery: z.enum(['held', 'uncertain']).optional() })).max(512),
  hostOnly: z.boolean(), turnRunning: z.boolean(), turnStartedAt: machineCursor.nullable(), turn: machineCursor,
  modelFallback: modelFallbackSchema.extend({ from: key, to: key, category: key.nullable() }).nullable().optional(),
  continuations: z.literal(1).optional(),
  subagents: z.literal(1).optional(), spawn: machineToolSchema.optional(), stopAgent: agentStop.optional(),
  shortcuts: z.object({ commands: z.boolean(), skillsAsCommands: z.boolean(), compact: z.boolean(), sideQuestion: z.boolean().optional() }).optional(),
  canSteer: z.boolean(), compacting: z.boolean(), thinkingTokens: machineCursor.nullable(),
  context: z.object({ usedTokens: machineCursor, maxTokens: machineCursor, ratio: z.number().finite(),
    autoCompactTokens: machineCursor.optional() }).nullable(),
})
export type MachinePage = z.infer<typeof machinePageSchema>
