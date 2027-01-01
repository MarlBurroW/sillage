import { createHash, randomUUID } from 'node:crypto'
import { and, asc, desc, eq, gt, inArray, isNotNull, isNull, sql } from 'drizzle-orm'
import { attachments, messageDeliveries, writeTransaction, type Db, type Tx } from '@sillage/db'
import type { SillageEvent } from '@sillage/protocol'
import type { EventLog } from '../events/event-log.js'
import type { OutgoingAttachment } from '../agents/types.js'
import { badRequest, conflict } from '../errors.js'

interface Payload {
  text: string
  attachments: OutgoingAttachment[]
  mentions: string[]
  skills: string[]
  /** Spoken in voice mode. Not part of the message's identity: a retry carries the same words. */
  voice?: boolean
}

type DeliveryRow = typeof messageDeliveries.$inferSelect
export type DeliveryInput = Payload & { clientMessageId: string }
interface RequestIdentity {
  text: string
  attachmentIds: string[]
  mentions: string[]
  skills: string[]
}

function fingerprint(input: RequestIdentity): string {
  return createHash('sha256').update(JSON.stringify([input.text, input.attachmentIds, input.mentions, input.skills])).digest('hex')
}

export function identity(input: Payload): RequestIdentity {
  return { ...input, attachmentIds: input.attachments.map((file) => file.id) }
}

function readPayload(row: DeliveryRow): Payload & { recoveryToken?: string } {
  if (row.payload === null) throw new Error('The delivery no longer has a pending payload.')
  return JSON.parse(row.payload) as Payload & { recoveryToken?: string }
}

function queuedEvent(queueId: string, payload: Payload, hold?: { recovery: 'held' | 'uncertain'; recoveryToken: string }): SillageEvent {
  return { type: 'message.queued', queueId, text: payload.text, attachmentCount: payload.attachments.length,
    ...hold }
}

// For a reconnecting editor that still has its original ID, possibly long
// after the corresponding message left the visible page. No content or replay.
export function receivedMessage(db: Db, conversationId: string, clientMessageId: string): boolean {
  const receipt = db.select({ state: messageDeliveries.state }).from(messageDeliveries)
    .where(and(eq(messageDeliveries.conversationId, conversationId), eq(messageDeliveries.clientMessageId, clientMessageId))).get()
  return !!receipt && receipt.state !== 'steering'
}

export function hasMessageReceipt(db: Db, conversationId: string, clientMessageId: string, input: RequestIdentity, operation?: 'send' | 'steer'): boolean {
  const row = db.select({ fingerprint: messageDeliveries.fingerprint, state: messageDeliveries.state })
    .from(messageDeliveries).where(and(eq(messageDeliveries.conversationId, conversationId),
      eq(messageDeliveries.clientMessageId, clientMessageId))).get()
  if (!row) return false
  // Internal relays try steer first, then fall back to send for the very same envelope.
  const [submittedAs, digest] = row.fingerprint.split(':')
  if ((operation && operation !== submittedAs) || digest !== fingerprint(input)) {
    throw conflict('message_id_conflict', 'This message ID already belongs to a different message.')
  }
  if (row.state === 'steering') throw conflict('message_delivery_pending', 'The CLI has not yet acknowledged the steering request.')
  return true
}

/** A remote thread only needs the presence of a pending message. Its payload stays on the host. */
export function hasPendingMessage(db: Db, conversationId: string): boolean {
  return !!db.select({ id: messageDeliveries.position }).from(messageDeliveries).where(and(
    eq(messageDeliveries.conversationId, conversationId),
    inArray(messageDeliveries.state, ['queued', 'preparing', 'handing', 'steering', 'held', 'uncertain']),
    isNotNull(messageDeliveries.payload),
  )).limit(1).get()
}

/** Receipts outlive the daemon. Only messages still awaiting a decision keep a second copy of the input. */
export class MessageQueue {
  constructor(private readonly db: Db, private readonly log: EventLog) {}

  accept(conversationId: string, input: DeliveryInput, state: 'queued' | 'preparing' | 'steering'): string {
    const { clientMessageId, ...payload } = input
    // The sender's own ID also names the message in the journal: a client that shows it before this
    // answer recognizes it there, whatever it says. Queue IDs are unique across conversations, so an
    // ID already taken elsewhere gets a new one.
    const taken = this.db.select({ id: messageDeliveries.position }).from(messageDeliveries)
      .where(eq(messageDeliveries.queueId, clientMessageId)).limit(1).get()
    const queueId = taken ? randomUUID() : clientMessageId
    const request = identity(payload)
    const reserve = (tx: Tx) => {
      if (request.attachmentIds.length) {
        const ids = [...new Set(request.attachmentIds)]
        const claimed = tx.update(attachments).set({ conversationId }).where(and(
          inArray(attachments.id, ids), isNull(attachments.conversationId), isNull(attachments.cardId),
        )).run()
        if (claimed.changes !== ids.length) {
          throw badRequest('attachment_unavailable', 'An attachment is unavailable or has already been sent.', { id: ids.join(', ') })
        }
      }
      tx.insert(messageDeliveries).values({ conversationId, clientMessageId, queueId, fingerprint: [state === 'steering' ? 'steer' : 'send', fingerprint(request)].join(':'),
        state, visible: state === 'queued', payload: JSON.stringify(payload) }).run()
    }
    if (state === 'queued') this.log.append(conversationId, queuedEvent(queueId, payload), undefined, undefined, reserve)
    else writeTransaction(this.db, reserve)
    return queueId
  }

  /** Whether the message now on its way to the CLI, sent or steered, was spoken. */
  spoken(conversationId: string): boolean {
    const row = this.db.select({ voice: sql<number | null>`json_extract(${messageDeliveries.payload}, '$.voice')` })
      .from(messageDeliveries).where(and(eq(messageDeliveries.conversationId, conversationId),
        inArray(messageDeliveries.state, ['handing', 'steering']), isNotNull(messageDeliveries.payload)))
      .orderBy(desc(messageDeliveries.position)).limit(1).get()
    return row?.voice === 1
  }

  has(conversationId: string): boolean {
    return !!this.next(conversationId)
  }

  /** Background work must not jump ahead of a message held for a decision after a restart. */
  hasPending(conversationId: string): boolean {
    return hasPendingMessage(this.db, conversationId)
  }

  next(conversationId: string) {
    return this.db.select().from(messageDeliveries).where(and(eq(messageDeliveries.conversationId, conversationId),
      eq(messageDeliveries.state, 'queued'), isNotNull(messageDeliveries.payload))).orderBy(asc(messageDeliveries.position)).limit(1).get()
  }

  get(conversationId: string, queueId: string) {
    return this.db.select().from(messageDeliveries).where(and(eq(messageDeliveries.conversationId, conversationId),
      eq(messageDeliveries.queueId, queueId))).get()
  }

  take(row: DeliveryRow, state: 'preparing' | 'steering'): Payload {
    this.db.update(messageDeliveries).set({ state }).where(eq(messageDeliveries.position, row.position)).run()
    return readPayload(row)
  }

  /** Retrying this logical message opens another turn but must not duplicate its journal/search entry. */
  announce(conversationId: string, event: Extract<SillageEvent, { type: 'message.completed' }>): void {
    const target = and(eq(messageDeliveries.conversationId, conversationId), eq(messageDeliveries.queueId, event.messageId))
    const row = this.db.select({ announced: sql<number | null>`json_extract(${messageDeliveries.payload}, '$.announced')` })
      .from(messageDeliveries).where(target).get()
    if (row?.announced) return
    this.log.append(conversationId, event, undefined, undefined, (tx) => {
      tx.update(messageDeliveries).set({ payload: sql`json_set(${messageDeliveries.payload}, '$.announced', 1)` }).where(target).run()
    })
  }

  handing(conversationId: string, queueId: string): void {
    const result = this.db.update(messageDeliveries).set({ state: 'handing' }).where(and(eq(messageDeliveries.conversationId, conversationId),
      eq(messageDeliveries.queueId, queueId), eq(messageDeliveries.state, 'preparing'))).run()
    if (!result.changes) throw new Error('The message is no longer waiting for the CLI.')
  }

  finish(conversationId: string, queueId: string, reason: 'sent' | 'steered' | 'cancelled' | 'expired'): void {
    const row = this.get(conversationId, queueId)
    if (!row?.payload) return
    const complete = (tx: Tx) => tx.update(messageDeliveries).set({ state: reason === 'cancelled' || reason === 'expired' ? 'discarded' : 'done', payload: null, visible: false })
      .where(eq(messageDeliveries.position, row.position)).run()
    if (row.visible) this.log.append(conversationId, { type: 'message.dequeued', queueId, reason }, undefined, undefined, complete)
    else writeTransaction(this.db, complete)
  }

  /** Once accepted, even a failed cold start leaves the user's complete input available for review. */
  fail(conversationId: string, queueId: string): void {
    const row = this.get(conversationId, queueId)
    if (!row?.payload || row.state === 'held' || row.state === 'uncertain') return
    this.hold(row, row.state === 'handing' || row.state === 'steering' ? 'uncertain' : 'held')
  }

  /** The synchronous send failed before acceptance, or the CLI explicitly declined the steer. */
  reject(conversationId: string, queueId: string): void {
    const row = this.get(conversationId, queueId)
    if (!row?.payload) return
    if (row.visible) {
      this.db.update(messageDeliveries).set({ state: 'queued' }).where(eq(messageDeliveries.position, row.position)).run()
      return
    }
    const ids = readPayload(row).attachments.map((file) => file.id)
    writeTransaction(this.db, (tx) => {
      tx.delete(messageDeliveries).where(eq(messageDeliveries.position, row.position)).run()
      if (ids.length) tx.update(attachments).set({ conversationId: null })
        .where(and(inArray(attachments.id, ids), eq(attachments.conversationId, conversationId))).run()
    })
  }

  private hold(row: DeliveryRow, recovery: 'held' | 'uncertain'): void {
    const recoveryToken = randomUUID()
    this.log.append(row.conversationId, queuedEvent(row.queueId, readPayload(row), { recovery, recoveryToken }), undefined, undefined, (tx) => {
      tx.update(messageDeliveries).set({
        state: recovery, visible: true, payload: sql`json_set(${messageDeliveries.payload}, '$.recoveryToken', ${recoveryToken})`,
      }).where(eq(messageDeliveries.position, row.position)).run()
    })
  }

  /** A restart cannot prove what an external process did between our write and its acknowledgement. */
  recover(): void {
    let after = 0
    for (;;) {
      const ids = this.db.select({ position: messageDeliveries.position }).from(messageDeliveries).where(and(
        gt(messageDeliveries.position, after), isNotNull(messageDeliveries.payload),
        inArray(messageDeliveries.state, ['queued', 'preparing', 'handing', 'steering']),
      )).orderBy(asc(messageDeliveries.position)).limit(128).all()
      if (!ids.length) return
      for (const { position } of ids) {
        const row = this.db.select().from(messageDeliveries).where(eq(messageDeliveries.position, position)).get()!
        this.hold(row, row.state === 'handing' || row.state === 'steering' ? 'uncertain' : 'held')
        after = position
      }
    }
  }

  resume(conversationId: string, queueId: string, recoveryToken: string): 'released' | 'already-released' | 'gone' {
    const row = this.get(conversationId, queueId)
    if (!row || row.state === 'discarded') return 'gone'
    if (row.state !== 'held' && row.state !== 'uncertain') return 'already-released'
    const input = readPayload(row)
    if (recoveryToken !== input.recoveryToken) throw conflict('queue_recovery_changed', 'This message needs a new delivery confirmation.')
    this.log.append(conversationId, queuedEvent(queueId, input), undefined, undefined, (tx) => {
      tx.update(messageDeliveries).set({ state: 'queued' }).where(eq(messageDeliveries.position, row.position)).run()
    })
    return 'released'
  }

  cancel(conversationId: string, queueId: string): boolean {
    const row = this.get(conversationId, queueId)
    if (!row) {
      if (!this.log.isQueuedMessageOpen(conversationId, queueId)) return false
      this.log.append(conversationId, { type: 'message.dequeued', queueId, reason: 'cancelled' })
      return true
    }
    if (!['queued', 'held', 'uncertain'].includes(row.state)) return false
    this.finish(conversationId, queueId, 'cancelled')
    return true
  }

  expire(conversationId: string): void {
    for (let row = this.next(conversationId); row; row = this.next(conversationId)) this.finish(conversationId, row.queueId, 'expired')
  }
}
