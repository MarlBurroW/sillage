import { eq } from 'drizzle-orm'
import { users, type ConversationRow, type Db } from '@sillage/db'
import type { MachineControl, MachineReply } from '@sillage/protocol'
import { interruptByUser } from '../conversations/interrupt.js'
import { deliverMessage } from '../conversations/send.js'
import { readStoredConfig } from '../conversations/stored-config.js'
import { unauthorized } from '../errors.js'
import { hasMessageReceipt, hasPendingMessage } from '../sessions/message-queue.js'
import { replyToPrompt, type PromptReply } from '../sessions/prompt-replies.js'
import { revision } from './composer.js'
import type { Runtime } from './operations.js'
import { agentStop, turnBoundary, visibleItem } from './timeline.js'

function promptReply(command: Extract<MachineControl, { requestId: string }>, decidedBy: string): PromptReply {
  switch (command.kind) {
    case 'permission': return { kind: command.kind, decision: { ...command.body, decidedBy } }
    case 'question': return { kind: command.kind, answer: { ...command.body, decidedBy } }
    case 'plan': return { kind: command.kind, review: { ...command.body, decidedBy } }
    case 'elicitation': return { kind: command.kind, answer: { ...command.body, decidedBy } }
  }
}

export async function control(
  db: Db, runtime: Runtime, row: ConversationRow, command: MachineControl, attachmentIds: string[] = [], mentions: string[] = [],
  current?: () => ConversationRow,
): Promise<MachineReply<'control'>['outcome']> {
  const { sessions, log, events, registry } = runtime
  const { id, userId } = row
  if ('requestId' in command) {
    const { requestId, position } = command
    const item = log.thread.pendingRequests(id).find(candidate =>
      candidate.kind === command.kind && candidate.id === requestId && candidate.position === position)
    if (!item || !visibleItem(item, true) || log.currentRequestPosition(id, requestId) !== position) return 'expired'
    const result = await replyToPrompt(log, sessions, id, requestId, promptReply(command, userId))
    return result.answered ? 'ok' : 'expired'
  }
  if (command.kind === 'stopAgent') {
    const { parent, taskId, runId, turn } = command.target
    const page = log.thread.page(id, undefined, row.lastSeq, { through: row.lastSeq, textOnly: false, parent })
    if (page.building) return 'changed'
    const caller = log.thread.spawningTool(id, parent)
    const target = agentStop(runtime, row, page, parent, caller, log.thread.spawnProgress(id, [caller]).get(parent.position))
    if (!target || target.taskId !== taskId || target.runId !== runId || target.turn !== turn) return 'changed'
    return await sessions.stopBackgroundTask(id, target.taskId) ? 'ok' : 'unavailable'
  }
  if (command.kind === 'compact') {
    const idle = (session: ConversationRow) => session.agent === row.agent && session.status === 'idle'
      && !hasPendingMessage(db, id) && turnBoundary(log, id) === command.turn
      && revision(readStoredConfig('conversation', session.config)) === command.revision
    if (!current || row.lastSeq !== command.cursor || !idle(row)) return 'changed'
    const page = log.thread.page(id, undefined, row.lastSeq, { through: row.lastSeq, textOnly: false })
    if (page.building || page.state.compacting) return 'changed'
    if (!registry.adapter(row.agent).capabilities(page.state.cliVersion ?? null).compact) return 'unavailable'
    const ok = await sessions.compact(id, () => idle(current()))
    return ok ? 'ok' : 'unavailable'
  }
  if (command.kind === 'leaveFallback') {
    // The CLI may have switched models again while this picker was open.
    const page = log.thread.page(id, undefined, row.lastSeq, { through: row.lastSeq, textOnly: false })
    const active = !page.building && page.state.modelFallback
    if (!active || active.until !== 'session' || active.from !== command.from || active.to !== command.to ||
      turnBoundary(log, id) !== command.turn) return 'changed'
    await sessions.leaveModelFallback(id)
    return 'ok'
  }
  if (command.kind === 'cancelQueued') return sessions.cancelQueued(id, command.queueId) ? 'ok' : 'gone'
  if (command.kind === 'resumeQueued') return sessions.resumeQueued(id, command.queueId, command.recoveryToken) ? 'ok' : 'gone'
  if (command.kind === 'steer' && hasMessageReceipt(db, id, command.clientMessageId,
    { text: command.text, attachmentIds, mentions, skills: [] }, 'steer')) return 'ok'
  if ((row.status !== 'running' && row.status !== 'awaiting_input') || turnBoundary(log, id) !== command.turn) return 'changed'
  if (command.kind === 'stop') {
    const owner = db.select({ id: users.id, displayName: users.displayName }).from(users).where(eq(users.id, userId)).get()
    if (!owner) throw unauthorized()
    await interruptByUser(runtime, id, owner)
    return 'ok'
  }
  const started = log.latest(id, ['session.started'], 1, { bodies: true })[0]?.event
  const version = started?.type === 'session.started' ? started.cliVersion ?? null : null
  if (!registry.adapter(row.agent).capabilities(version).steer) return 'unavailable'
  if (command.kind === 'steerQueued') {
    const outcome = await sessions.steerQueued(id, command.queueId)
    return outcome === 'steered' ? 'ok' : outcome
  }
  if (command.revision !== revision(readStoredConfig('conversation', row.config))) return 'changed'
  const accepted = await deliverMessage({ db, sessions, events }, row,
    { clientMessageId: command.clientMessageId, text: command.text, mentions, attachments: attachmentIds.length ? runtime.attachments.outgoing(userId, attachmentIds) : [] }, { origin: 'user', mode: 'steer' })
  return accepted ? 'ok' : 'unavailable'
}
