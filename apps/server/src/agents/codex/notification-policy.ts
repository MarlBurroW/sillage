import type { ServerNotification } from '@sillage/codex-bindings'
import { z } from 'zod'

// Validate the fields read by the translator before it changes the reply buffer or closes a turn.
// New protocol fields and new item kinds still reach the existing translation policy.
const itemIds = { threadId: z.string(), turnId: z.string(), itemId: z.string() }
const delta = z.object({ ...itemIds, delta: z.string() })
const item = z.object({ id: z.string(), type: z.string() })
const itemFrame = z.object({ threadId: z.string(), turnId: z.string(), item })
const question = z.object({ title: z.string(), options: z.array(z.string()).nullish() })
const completedTextItems = new Map<string, z.ZodTypeAny>([
  ['agentMessage', itemFrame.extend({ item: item.extend({ text: z.string(), questions: z.array(question).nullish() }) })],
  ['plan', itemFrame.extend({ item: item.extend({ text: z.string() }) })],
  ['reasoning', itemFrame.extend({ item: item.extend({ summary: z.array(z.string()), content: z.array(z.string()) }) })],
])

const notifications = new Map<string, z.ZodTypeAny>(Object.entries({
  'item/agentMessage/delta': delta,
  'item/plan/delta': delta,
  'item/reasoning/textDelta': delta,
  'item/reasoning/summaryTextDelta': delta,
  'item/commandExecution/outputDelta': delta,
  'item/fileChange/outputDelta': delta,
  'item/reasoning/summaryPartAdded': z.object({ ...itemIds, summaryIndex: z.number().int().nonnegative() }),
  'item/started': itemFrame,
  'item/completed': itemFrame,
  'turn/started': z.object({ threadId: z.string(), turn: z.object({ id: z.string(), rootTurnId: z.string().nullish() }) }),
  'turn/completed': z.object({
    threadId: z.string(),
    turn: z.object({
      id: z.string(),
      status: z.enum(['completed', 'failed', 'interrupted']),
      items: z.array(z.object({ type: z.string(), text: z.unknown() })
        .refine((entry) => entry.type !== 'agentMessage' || typeof entry.text === 'string', { path: ['text'] })),
      error: z.object({
        message: z.string(), codexErrorInfo: z.union([z.string(), z.object({})]).nullable(),
        additionalDetails: z.string().nullish(),
      }).nullish(),
    }),
  }),
} satisfies Partial<Record<ServerNotification['method'], z.ZodTypeAny>>))

export function notificationShapeError(method: string, params: unknown): string | null {
  let schema = notifications.get(method)
  if (method === 'item/completed') {
    const type = (params as { item?: { type?: string } } | null)?.item?.type
    if (type) schema = completedTextItems.get(type) ?? schema
  }
  if (!schema) return null
  const result = schema.safeParse(params)
  if (result.success) return null
  // Only schema field names enter the journal. Normalize array indices to bound distinct notices.
  const issue = result.error.issues[0]!
  const path = issue.path.map((part) => typeof part === 'number' ? '[]' : part).join('.')
  return `${path || 'params'} (${issue.code})`
}

/** Every notification added by regeneration requires an explicit policy decision. */
export const NOTIFICATION_POLICY: Record<string, 'handled' | 'notice' | 'ignore' | undefined> = {
  'error': 'handled',
  'thread/started': 'handled',
  'thread/status/changed': 'handled',
  // CLI read/unread state does not control Sillage journal state.
  'thread/readState/changed': 'ignore',
  // Native sections do not control Sillage navigation.
  'thread/section/changed': 'ignore',
  'thread/archived': 'notice',
  'thread/deleted': 'notice',
  'thread/unarchived': 'notice',
  'thread/closed': 'notice',
  'thread/reverted': 'ignore',
  'skills/changed': 'handled',
  'thread/name/updated': 'handled',
  'thread/goal/updated': 'handled',
  'thread/goal/cleared': 'handled',
  'thread/queue/changed': 'ignore',
  'project/changed': 'ignore',
  'thread/project/updated': 'ignore',
  'thread/environment/connected': 'notice',
  'thread/environment/disconnected': 'notice',
  'thread/settings/updated': 'handled',
  'thread/tokenUsage/updated': 'handled',
  'turn/started': 'handled',
  'hook/started': 'handled',
  'turn/completed': 'handled',
  'hook/completed': 'handled',
  'turn/diff/updated': 'handled',
  'turn/plan/updated': 'handled',
  'item/started': 'handled',
  'item/autoApprovalReview/started': 'handled',
  'item/autoApprovalReview/completed': 'handled',
  'autoApprovalReview/strictReviewRequired': 'notice',
  'item/completed': 'handled',
  'rawResponseItem/completed': 'ignore',
  'rawResponse/completed': 'ignore',
  'item/agentMessage/delta': 'handled',
  'item/plan/delta': 'handled',
  'command/exec/outputDelta': 'notice',
  'process/outputDelta': 'notice',
  'process/exited': 'notice',
  'item/commandExecution/outputDelta': 'handled',
  'item/commandExecution/terminalInteraction': 'handled',
  'item/fileChange/outputDelta': 'handled',
  'item/fileChange/patchUpdated': 'handled',
  'serverRequest/resolved': 'handled',
  'item/mcpToolCall/progress': 'handled',
  'mcpServer/oauthLogin/completed': 'notice',
  'mcpServer/startupStatus/updated': 'handled',
  'mcpServer/event/stream/notification': 'notice',
  'account/updated': 'handled',
  'account/rateLimits/updated': 'handled',
  'app/list/updated': 'ignore',
  'remoteControl/status/changed': 'ignore',
  'externalAgentConfig/import/progress': 'notice',
  'externalAgentConfig/import/completed': 'notice',
  'fs/changed': 'ignore',
  'item/reasoning/summaryTextDelta': 'handled',
  'item/reasoning/summaryPartAdded': 'handled',
  'item/reasoning/textDelta': 'handled',
  'thread/compacted': 'notice',
  'model/rerouted': 'handled',
  'model/verification': 'handled',
  'modelProvider/authRecoveryStarted': 'notice',
  'modelProvider/authRecoveryCompleted': 'notice',
  'turn/moderationMetadata': 'ignore',
  'model/safetyBuffering/updated': 'handled',
  'warning': 'handled',
  'guardianWarning': 'handled',
  'deprecationNotice': 'handled',
  'configWarning': 'handled',
  'fuzzyFileSearch/sessionUpdated': 'ignore',
  'fuzzyFileSearch/sessionCompleted': 'ignore',
  'thread/realtime/started': 'notice',
  'thread/realtime/itemAdded': 'notice',
  'thread/realtime/item/started': 'notice',
  'thread/realtime/item/transcript/delta': 'notice',
  'thread/realtime/item/completed': 'notice',
  'thread/realtime/transcript/delta': 'notice',
  'thread/realtime/transcript/done': 'notice',
  'thread/realtime/outputAudio/delta': 'notice',
  'thread/realtime/sdp': 'notice',
  'thread/realtime/error': 'notice',
  'thread/realtime/closed': 'notice',
  'windows/worldWritableWarning': 'notice',
  'windowsSandbox/setupCompleted': 'notice',
  'account/login/completed': 'notice',
  // Enterprise gateway OAuth login is not initiated by Sillage, but account
  // changes deserve thread notices like other account events.
  'account/gatewayOAuth/changed': 'notice',
  // Per-thread persisted attachments (0.155): Sillage maintains its own log.
  'thread/attachment/updated': 'ignore',
  // Thread continuation prediction (0.162) provides nothing to display.
  'thread/prediction/updated': 'ignore',
  // Partial results of thread/search/stream (0.171), a method Sillage never calls.
  'thread/search/partial': 'ignore',
  // Provisional text of a side question (thread/sample, 0.175): Sillage asks without `stream` and
  // waits for the final text, which alone says whether the answer is usable.
  'thread/sample/textDelta': 'ignore',
} satisfies Record<ServerNotification['method'], 'handled' | 'notice' | 'ignore'>
