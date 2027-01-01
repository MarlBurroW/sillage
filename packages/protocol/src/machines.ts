import { z } from 'zod'
import { gitRefSchema } from './git.js'
import { slashCommandSchema } from './commands.js'
import { machineGitRequest, machineGitResult, machineTerminalRequest, machineTerminalResult, machinePreviewList } from './machine-workspace.js'
import { machineAttachmentProof, machineFileRequest, machineFileResult, machineMentions } from './machine-files.js'
import { MAX_ATTACHMENTS_PER_MESSAGE, createWorktreeBodySchema, sideQuestionBodySchema, updateConversationBodySchema, SEARCH_MIN_QUERY, SEARCH_RESULT_LIMIT, conversationStatusSchema, sessionTransportSchema } from './api.js'
import { machineComposerSchema, machineEdits, machineRevision, machineSelectionSchema } from './machine-composer.js'
import { acpAgentKeySchema, agentKindSchema } from './events.js'
import { agentUsageSchema, usageWindowSchema } from './usage.js'
import { MACHINE_MESSAGE_CHARS, machineControlOutcome, machineControlSchema, machineCursor, machinePageSchema, machineParent, machineSubmission, machineToolRefSchema } from './machine-turn.js'
import {
  MAX_ACTION_COMMAND_CHARS, MAX_ACTION_DESCRIPTION_CHARS, MAX_ACTION_LABEL_CHARS, MAX_ACTION_OUTPUT_CHARS,
  MAX_ACTION_SUBDIR_CHARS, MAX_ACTIONS_PER_PROJECT, projectActionKindSchema,
} from './actions.js'
import { createTopicBodySchema, TOPIC_NAME_MAX } from './topics.js'

// Leave space for the request envelope in the LAN listener's 220 kB frame.
export const MACHINE_ASIDE_BYTES = 210_000
export const MACHINE_LIMIT = 50
export const MACHINE_FOLLOW_PAGE = 150
export const MACHINE_SESSION_PAGE = 1000
const pageTag = z.string().regex(/^[a-f0-9]{64}$/)
export const MACHINE_INVITE_MINUTES = 10
export const MACHINE_PAIR_MINUTES = 3

// These permissions are negotiated per link. Existing links keep exactly their previous rights.
export const machineAccessSchema = z.array(z.enum(['entries', 'git', 'terminal', 'preview', 'organize', 'actions', 'worktrees'])).max(7)
export type MachineAccess = z.infer<typeof machineAccessSchema>

const id = z.string().regex(/^[a-zA-Z0-9_-]{1,100}$/)
export const machineProjectSelection = z.array(id).min(1).max(5000).refine(ids => new Set(ids).size === ids.length)
export const machineGrantEdit = z.object({
  accessVersion: machineCursor, writable: z.boolean(), files: z.boolean(), access: machineAccessSchema,
  projectIds: machineProjectSelection.nullable().optional(),
}).strict()
export type MachineGrantEdit = z.infer<typeof machineGrantEdit>
export function allowedMachineAccess(requested: MachineAccess, writable: boolean, files: boolean, previewNeedsTerminal = false): MachineAccess {
  return [...new Set(requested)].filter(key => {
    if (key === 'git') return true
    if (!writable) return false
    if (key === 'entries') return files
    if (key === 'preview' && previewNeedsTerminal) return requested.includes('terminal')
    return true
  })
}

// Only dedicated file operations can resolve a path. Machine and session IDs are never URLs or paths.
export const machinePinsSchema = z.array(id).max(5000)
const project = z.object({
  id, name: z.string().max(512), color: z.string().regex(/^#[0-9a-f]{6}$/i).nullable(),
  awaiting: z.number().int().nonnegative().optional(), running: z.number().int().nonnegative().optional(),
})
const time = z.number().int().nonnegative().max(8_640_000_000_000_000)
const machineTopic = z.object({ id, name: z.string().max(TOPIC_NAME_MAX), color: z.string().regex(/^#[0-9a-f]{6}$/i) })
export const MACHINE_TOPIC_LIMIT = 5000
const machineTopics = z.array(machineTopic).max(MACHINE_TOPIC_LIMIT)
const session = z.object({
  id, projectId: id.nullable(), title: z.string().max(512), agent: agentKindSchema, status: conversationStatusSchema,
  tree: z.object({
    state: z.enum(['missing', 'dirty', 'unmerged', 'leftovers', 'merged', 'untouched', 'unpushed', 'unknown']),
    branch: z.string().max(256).nullable(),
  }).optional(),
  updatedAt: time,
  // Share the launch badge only. A null transport is an older external launch.
  origin: z.object({ transport: sessionTransportSchema.nullable() }).optional(),
  topic: machineTopic.nullable().optional(),
  organize: z.object({ archiveSeq: machineCursor.nullable() }).optional(),
  // Personal to the granting account. Never exposed through a read-only link.
  marks: z.object({ favorite: z.boolean(), unreadAt: machineCursor }).optional(),
})

const followed = session.extend({
  createdAt: time, statusChangedAt: time.nullable(), background: z.boolean(),
  metrics: z.object({
    turnCount: machineCursor, model: z.string().max(512).nullable(),
    costUsd: z.number().finite().nonnegative().nullable(), tokens: machineCursor.nullable(),
    context: machinePageSchema.shape.context.unwrap().omit({ ratio: true }).nullable(),
  }).optional(),
  customLabel: z.string().max(512).optional(), silent: z.literal(true).optional(),
})
export type MachineFollowed = z.infer<typeof followed>
export const HANDOFF_BUDGETS = [8000, 16000, 32000, 64000] as const
const continuation = { source: id, projectId: id.nullable(), requestId: machineSubmission.clientMessageId }
const continued = z.object({
  ...continuation,
  result: z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('created'), id }),
    z.object({ kind: z.literal('error'), code: z.enum(['changed', 'busy', 'handoff_empty', 'handoff_too_large', 'no_agent_session', 'fork_failed']) }),
  ]),
})
const launch = { projectId: id, agent: agentKindSchema, ...machineSubmission, ...machineEdits }
const placement = { projectId: id.nullable(), worktreeId: id.nullable(), topicId: id.nullable() }
// Worktree names double as folder names, and a linked base must be a
// branch, tag or commit identifier, never an arbitrary git argument.
export const machineBranchName = createWorktreeBodySchema.shape.name.and(gitRefSchema)
  .refine(name => !name.endsWith('.') && !name.split('/').some(part => part.startsWith('.')))
const fileLocation = { projectId: id.nullable(), sessionId: id.nullable(), worktreeId: id.nullable() }
// A peer selects a host-defined action. It cannot supply shell input, directories,
// service names, terminal ids or approvals. Output is a bounded, plain-text tail.
const machineActionRequest = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('list') }).strict(),
  z.object({ kind: z.literal('output'), id }).strict(),
  z.object({ kind: z.literal('run'), id, revision: pageTag }).strict(),
  z.object({ kind: z.literal('stop'), id, revision: pageTag }).strict(),
])
const runInfo = { startedAt: time.nullable(), state: z.string().max(64) }
const ports = z.array(z.number().int().positive().max(65535)).max(128)
const actionExit = z.number().int().nullable()
const machineProjectAction = z.object({
  id, revision: pageTag, status: z.enum(['approved', 'proposed']), kind: projectActionKindSchema,
  label: z.string().max(MAX_ACTION_LABEL_CHARS), description: z.string().max(MAX_ACTION_DESCRIPTION_CHARS).nullable(),
  command: z.string().max(MAX_ACTION_COMMAND_CHARS), subdir: z.string().max(MAX_ACTION_SUBDIR_CHARS).nullable(),
  service: z.object({ ...runInfo, ports }).nullable(),
  lastRun: z.object({ alive: z.boolean(), exitCode: actionExit, startedAt: time, ports }).nullable(),
})
export type MachineProjectAction = z.infer<typeof machineProjectAction>
const machineActionResult = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('list'), rows: z.array(machineProjectAction).max(MAX_ACTIONS_PER_PROJECT) }),
  z.object({ kind: z.literal('output'), id, ...runInfo, exitCode: actionExit, source: z.enum(['terminal', 'journal', 'none']),
    text: z.string().max(MAX_ACTION_OUTPUT_CHARS), truncated: z.boolean() }),
  z.object({ kind: z.literal('run'), id, alreadyRunning: z.boolean(), startedAt: time.nullable() }),
  z.object({ kind: z.literal('stop'), id }),
  z.object({ kind: z.literal('error'), code: z.enum(['changed', 'review', 'limit', 'directory', 'failed']) }),
])

const withFile = { ...machineSubmission, text: z.string().trim().max(MACHINE_MESSAGE_CHARS) }
const commandScope = { ...fileLocation, agent: agentKindSchema, account: id.nullable() }
const commandName = z.string().regex(/^[a-zA-Z0-9_:-]{1,256}$/)
export const machineSlashCommand = slashCommandSchema.extend({
  name: commandName, description: z.string().max(2048), argumentHint: z.string().max(512),
  aliases: z.array(commandName).max(32),
})
export const machineActionSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('actions'), ...fileLocation, projectId: id, request: machineActionRequest }).strict(),
  z.object({ action: z.literal('preview'), projectId: id.nullable(), sessionId: id }),
  z.object({ action: z.literal('terminal'), ...fileLocation, request: machineTerminalRequest }),
  z.object({ action: z.literal('git'), ...fileLocation, request: machineGitRequest }),
  z.object({ action: z.literal('file'), ...fileLocation, request: machineFileRequest }),
  // A separate verb ensures older hosts cannot silently send the text without its attachments.
  z.object({ action: z.literal('postFiles'), attachments: z.array(machineAttachmentProof).max(MAX_ATTACHMENTS_PER_MESSAGE),
    mentions: machineMentions.optional(),
    message: z.discriminatedUnion('action', [
      z.object({ action: z.literal('launchIn'), ...launch, ...withFile, ...placement }),
      z.object({ action: z.literal('send'), id, projectId: id.nullable(), revision: machineRevision, ...withFile }),
      z.object({ action: z.literal('steer'), id, projectId: id.nullable(), revision: machineRevision, ...withFile, turn: machineCursor }),
    ]),
  }),
  z.object({ action: z.literal('receipt'), id: id.nullable(), projectId: id.nullable(), clientMessageId: machineSubmission.clientMessageId }),
  z.object({ action: z.literal('follow'), projectId: id.optional(), after: id.optional(), directory: z.enum(['titles', 'wall']).optional(), known: pageTag.optional() }),
  z.object({ action: z.literal('find'), query: z.string().trim().min(SEARCH_MIN_QUERY).max(200) }),
  z.object({ action: z.literal('mark'), id, projectId: id.nullable(),
    change: z.union([z.object({ read: machineCursor }).strict(), z.object({ favorite: z.boolean() }).strict()]) }),
  z.object({ action: z.literal('organize'), id, projectId: id.nullable(), change: z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('rename'), previous: z.string().max(512),
      title: z.string().trim().pipe(updateConversationBodySchema.shape.title.unwrap()).refine(value => !/[\r\n]/.test(value)) }),
    z.object({ kind: z.literal('archive'), last: machineCursor, previous: z.string().max(512) }),
    z.object({ kind: z.literal('restore') }),
    z.object({ kind: z.literal('newTopic'), name: createTopicBodySchema.shape.name, previous: id.nullable() }).strict(),
    z.object({ kind: z.literal('topic'), previous: id.nullable(), topicId: id.nullable() }).strict(),
  ]) }),
  z.object({ action: z.literal('list'), archived: z.literal(true).optional(), catalog: z.boolean().optional(), projectId: id.nullable().optional(), offset: z.number().int().min(0).max(1_000_000).default(0) }),
  z.object({ action: z.literal('thread'), id, projectId: id.nullable(), before: z.number().int().positive().optional() }),
  z.object({ action: z.literal('timeline'), parent: machineParent.optional(), files: z.boolean().optional(), id, projectId: id.nullable(), after: machineCursor.optional(),
    before: machineCursor.optional(), wait: z.boolean().optional() }),
  z.object({ action: z.literal('toolBody'), id, projectId: id.nullable(), ref: machineToolRefSchema }),
  z.object({ action: z.literal('fork'), ...continuation, position: machineCursor, seq: machineCursor.positive(), revision: machineRevision }).strict(),
  z.object({ action: z.literal('targets'), projectId: id.nullable(), id }).strict(),
  z.object({ action: z.literal('handoff'), ...continuation, cursor: machineCursor, agent: agentKindSchema,
    budgetTokens: z.number().refine((value): value is typeof HANDOFF_BUDGETS[number] => HANDOFF_BUDGETS.some(budget => budget === value)), ...machineEdits }).strict(),
  z.object({ action: z.literal('aside'), id, projectId: id.nullable(), body: sideQuestionBodySchema }).strict(),
  z.object({ action: z.literal('commands'), ...commandScope }).strict(),
  z.object({ action: z.literal('control'), id, projectId: id.nullable(), command: machineControlSchema }),
  z.object({ action: z.literal('send'), id, projectId: id.nullable(), revision: machineRevision.optional(), ...machineSubmission }),
  z.object({ action: z.literal('start'), projectId: id, agent: agentKindSchema, ...machineSubmission }),
  z.object({ action: z.literal('draft'), projectId: id.nullable() }),
  z.object({ action: z.literal('topics'), projectId: id, request: z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('list') }).strict(),
    z.object({ kind: z.literal('create'), name: createTopicBodySchema.shape.name }).strict(),
  ]) }).strict(),
  z.object({ action: z.literal('worktree'), projectId: id, name: machineBranchName, baseRef: gitRefSchema }).strict(),
  z.object({ action: z.literal('usage'), projectId: id.nullable(), agent: agentKindSchema, account: id.nullable() }),
  z.object({ action: z.literal('settings'), id: id.optional(), projectId: id.nullable(), agent: agentKindSchema,
    account: id.nullable().optional(), refresh: z.boolean().optional() }),
  z.object({ action: z.literal('configure'), id, projectId: id.nullable(), agent: agentKindSchema, ...machineEdits }),
  // A v1 host that ignores extra fields on "start" must never silently discard the user's choices.
  z.object({ action: z.literal('launch'), ...launch }),
  // An older host must never ignore a worktree and run in the project root instead.
  z.object({ action: z.literal('launchIn'), ...launch, ...placement }),
])
export const machineActivitySchema = z.object({
  version: z.literal(1), composer: z.number().int().positive().optional(), writable: z.boolean(), more: z.boolean(), personal: z.boolean(),
  files: z.number().int().positive().optional(),
  access: machineAccessSchema.optional(), accessVersion: machineCursor.optional(),
  timeline: z.number().int().positive().optional(),
  follow: z.literal(1).optional(), directory: z.literal(1).optional(),
  receipts: z.literal(1).optional(), references: z.literal(1).optional(),
  draft: z.number().int().positive().optional(), personalDraft: z.literal(1).optional(),
  customAgents: z.array(z.object({ agent: acpAgentKeySchema, label: z.string().max(512) })).max(550).optional(),
  projects: z.array(project).max(5000), agents: z.array(agentKindSchema).max(500),
  sessions: z.array(session).max(MACHINE_LIMIT),
})
export const machineThreadSchema = z.object({
  session, revision: machineRevision.optional(), writable: z.boolean(), before: z.number().int().positive().nullable(), pending: z.boolean().default(false),
  messages: z.array(z.object({ role: z.enum(['user', 'assistant']), text: z.string().max(64_000), seq: z.number().int() })).max(60),
})
export const machineReceiptSchema = z.object({ id })

const machineDraftSchema = z.object({
  projectId: id.nullable(),
  agents: z.array(z.object({
    agent: agentKindSchema, installed: z.boolean().nullable(), version: z.string().max(128).nullable(), lastUsed: time.nullable(),
  })).max(500),
  treeBase: gitRefSchema.optional(),
  worktrees: z.array(z.object({ id, name: z.string().max(512) })).max(5000),
  topics: machineTopics, newTopic: z.literal(1).optional(),
})

// Drafts compare subscription windows. Billing, reset credits and login details stay on the host.
const quotaLabel = z.string().max(256)
export const machineUsageSchema = z.object({
  projectId: id.nullable(), agent: agentKindSchema, account: id.nullable(),
  usage: agentUsageSchema.pick({ agent: true, limitsAvailable: true, limitsUnread: true }).extend({
    plan: quotaLabel.nullable(), credits: z.null(), fetchedAt: time,
    windows: z.array(usageWindowSchema.extend({
      id: quotaLabel, label: quotaLabel, shortLabel: quotaLabel.optional(), resetsAt: time.nullable(),
      utilization: z.number().finite().nonnegative().nullable(),
    })).max(128),
  }).nullable(),
})

export type MachineAction = z.infer<typeof machineActionSchema>
/** Both transports and the UI use this contract. A new operation needs a bounded response schema. */
export const machineReplies = {
  receipt: z.object({ receivedIn: id.nullable(), projectId: id.nullable(), clientMessageId: machineSubmission.clientMessageId }),
  follow: z.object({ rows: z.array(followed).max(MACHINE_SESSION_PAGE), next: id.nullable(),
    tag: pageTag.optional(), unchanged: z.literal(true).optional() }),
  find: z.object({ matches: z.array(z.object({
    conversationId: id, projectId: id.nullable(), seq: machineCursor,
    excerpt: z.string().max(2048), role: z.enum(['user', 'assistant']),
  })).max(SEARCH_RESULT_LIMIT) }),
  mark: z.object({ id, projectId: id.nullable() }),
  organize: z.object({ id, projectId: id.nullable(), outcome: z.enum(['ok', 'changed', 'busy', 'duplicate', 'limit']) }),
  preview: z.object({ projectId: id.nullable(), sessionId: id, items: machinePreviewList, discovery: z.boolean() }),
  actions: z.object({ ...fileLocation, projectId: id, result: machineActionResult }),
  terminal: z.object({ ...fileLocation, result: machineTerminalResult }),
  git: z.object({ ...fileLocation, result: machineGitResult }),
  file: z.object({ ...fileLocation, result: machineFileResult }),
  postFiles: z.object({ id, outcome: machineControlOutcome }),
  timeline: machineThreadSchema.pick({ session: true, revision: true, writable: true, pending: true }).extend({
    continuation: z.object({ id, title: z.string().max(512), agent: agentKindSchema, budgetTokens: machineCursor }).optional(),
    page: machinePageSchema.nullable(), parent: machineParent.optional(), unavailable: z.boolean().optional(),
  }),
  toolBody: z.object({ id, projectId: id.nullable(), ref: machineToolRefSchema,
    value: z.unknown().transform(value => value ?? null), truncated: z.boolean() }),
  fork: continued, handoff: continued,
  targets: z.object({ projectId: id.nullable(), id, agents: z.array(z.object({
    agent: agentKindSchema, version: z.string().max(128).nullable(),
  })).max(500) }),
  aside: z.object({ id, projectId: id.nullable(), answer: z.string().max(512_000) }),
  commands: z.object({ ...commandScope, commands: z.array(machineSlashCommand).max(1000), more: z.boolean() }),
  control: z.object({ id, outcome: machineControlOutcome }),
  list: machineActivitySchema, thread: machineThreadSchema, settings: machineComposerSchema,
  topics: z.object({ projectId: id, result: z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('list'), topics: machineTopics }),
    z.object({ kind: z.literal('created'), topic: machineTopic }),
    z.object({ kind: z.literal('duplicate') }), z.object({ kind: z.literal('limit') }),
  ]) }),
  worktree: z.object({ projectId: id, name: machineBranchName, result: z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('created'), id }),
    z.object({ kind: z.literal('error'), code: z.enum(['exists', 'noRepo', 'failed']) }),
  ]) }),
  draft: machineDraftSchema, usage: machineUsageSchema, configure: machineSelectionSchema,
  launch: machineReceiptSchema, launchIn: machineReceiptSchema, start: machineReceiptSchema, send: machineReceiptSchema,
} satisfies Record<MachineAction['action'], z.ZodTypeAny>
export type MachineReply<K extends MachineAction['action']> = z.infer<(typeof machineReplies)[K]>
export type MachineActivity = z.infer<typeof machineActivitySchema>
export type MachineThread = z.infer<typeof machineThreadSchema>
export interface MachinePair {
  id: string
  address: string
  verification: string
  expiresAt: number
}
export interface Machines {
  /** The host can only attribute a server to a session via the link's own shell. */
  previewNeedsTerminal?: boolean
  origin: string | null
  lan: { addresses: string[]; active: boolean; address: string | null; requests: MachinePair[] } | null
  links: { id: string; name: string; origin: string; project: string | null; projectCount?: number | null; writable: boolean; files?: boolean; access?: MachineAccess; accessVersion?: number; pins: string[] | null }[]
  grants: { id: string; label: string; project: string | null; projectIds?: string[] | null; expiresAt: number | null; writable: boolean; files?: boolean; access?: MachineAccess; accessVersion?: number; local: boolean }[]
}
export interface MachineInvite { code: string; expiresAt: number }
