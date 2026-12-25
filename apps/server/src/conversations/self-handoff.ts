import { and, asc, eq, sql } from 'drizzle-orm'
import { conversationHandoffs, conversations, events, writeTransaction, type Db } from '@sillage/db'
import { addedAgents, type AddedAgents } from '../acp-agents/identities.js'
import type { EventLog } from '../events/event-log.js'
import { buildHandoff, inheritedBefore, inheritedReference, itemBytes, MAX_HANDOFF_TOKENS, readHandoffItems, THREAD_HEADING, type HandoffItem, type HandoffSource, type InheritedHandoff } from './handoff.js'

/** What the texts of a copy may weigh together, at one byte per token: the rest is for the references `buildHandoff` counts. */
const TEXT_BYTES = MAX_HANDOFF_TOKENS - 1_000

const CUT = '\n[... the middle of this text is left out ...]\n'

/** How a project move opens the thread in what it writes: it removes the header (`project-transfer.ts`). */
const MOVED_THREAD = `\n\n\n\n${THREAD_HEADING}\n\n`

/**
 * Hands a conversation to a new native session of its own agent, which can no longer reopen the
 * former one: the copy takes the place of any earlier handoff, whose context it keeps. False when
 * nothing was said yet, and the new session then lacks nothing.
 *
 * `sending` is the message on its way to the agent. It is in the journal already, and reaches the
 * agent as a prompt: the copy leaves it out, or the agent would read it twice.
 */
export function carryConversation(db: Db, log: EventLog, id: string, sending?: string): boolean {
  const conversation = db.select().from(conversations).where(eq(conversations.id, id)).get()
  if (!conversation) return false
  const { title, agent, forkedFromId, lastSeq } = conversation
  const items = readHandoffItems(log, id)
  const said = saidBefore(db, id, items, sending)
  const former = db.select().from(conversationHandoffs).where(eq(conversationHandoffs.conversationId, id)).get()
  const copy = said.length === 0 ? null : {
    fromConversationId: id, throughSeq: lastSeq, budgetTokens: MAX_HANDOFF_TOKENS, createdAt: Date.now(),
    text: copyOf(said, former ? inherited(former, id, forkedFromId, items) : '', { id, title, agent }, addedAgents(db)),
  }
  writeTransaction(db, (tx) => {
    if (copy) tx.insert(conversationHandoffs).values({ conversationId: id, ...copy }).onConflictDoUpdate({ target: conversationHandoffs.conversationId, set: copy }).run()
    // What the former session was told, the new one was not. The former ID stays until the new
    // session has one: should it not open, the next message asks for the former again.
    tx.update(conversations).set({ instructionsSent: null }).where(eq(conversations.id, id)).run()
  })
  return copy !== null
}

/**
 * Without the message being sent, nor the end of a turn in which nothing else was said. A failed
 * delivery is such a turn, and one sent again was journaled the first time only: "the work above is
 * partial" would then be read of another turn.
 */
function saidBefore(db: Db, id: string, items: HandoffItem[], sending?: string): HandoffItem[] {
  const seqs = (type: string, messageId?: string) => db.select({ seq: events.seq }).from(events)
    .where(and(eq(events.conversationId, id), eq(events.type, type), messageId === undefined ? undefined : sql`${events.payload} ->> '$.messageId' = ${messageId}`))
    .orderBy(asc(events.seq)).all().map(({ seq }) => seq)
  const [sent] = sending === undefined ? [] : seqs('message.completed', sending)
  const ends = seqs('turn.completed')
  const said: HandoffItem[] = []
  let last = 0
  for (const item of items) {
    if (item.seq === sent) continue
    if (item.kind !== 'interrupted') last = item.seq
    else if (last === 0 || ends.some((end) => end > last && end < item.seq)) continue
    said.push(item)
  }
  return said
}

/** What the former context holds from before the thread, which the journal gives. */
function inherited(former: InheritedHandoff, id: string, forkedFromId: string | null, items: HandoffItem[]): string {
  let context = inheritedBefore(former, id)
  // As it stands, a project move wrote it, with the thread there was then.
  if (context === former && former.fromConversationId === id && items.some(({ seq }) => seq <= former.throughSeq)) {
    context = { ...former, text: former.text.slice(0, former.text.lastIndexOf(MOVED_THREAD)) }
  }
  // A fork's journal holds the thread it was made from, which its handoff repeats.
  if (context && forkedFromId) context = inheritedBefore(context, forkedFromId)
  if (!context) return ''
  return context.fromConversationId === id ? context.text : `${inheritedReference(context)}\n\n${context.text}`
}

/**
 * The inherited context, then the thread. That context has no other copy, and the agent may lack the
 * tools to read it elsewhere: it takes what the thread leaves, half at least, and is cut rather than
 * dropped. In a thread that does not fit, the first request takes half the room at most and is cut
 * too: refused, as `buildHandoff` does, it would leave the conversation without a session for good.
 */
function copyOf(said: HandoffItem[], inherited: string, source: HandoffSource, added: AddedAgents): string {
  const thread = said.reduce((bytes, item) => bytes + itemBytes(item), 0)
  const prefix = inherited && `${shortened(inherited, Math.max(TEXT_BYTES / 2, TEXT_BYTES - thread) - 2)}\n\n`
  const left = TEXT_BYTES - Buffer.byteLength(prefix)
  const first = said.findIndex(({ kind }) => kind === 'user')
  const items = thread <= left ? said : said.map((item, index) => index === first && item.kind === 'user' ? { ...item, text: shortened(item.text, left / 2) } : item)
  return prefix + buildHandoff(items, source, source.agent, MAX_HANDOFF_TOKENS - Buffer.byteLength(prefix), added).text
}

/** The start and the end of a text longer than `bytes`: who it is about, then what was said last. */
function shortened(text: string, bytes: number): string {
  const source = Buffer.from(text)
  if (source.length <= bytes) return text
  /** The start of the character that holds this byte. */
  const at = (index: number): number => (source[index]! & 0xc0) === 0x80 ? at(index - 1) : index
  // The last bytes are for a character the end would cut.
  const kept = bytes - CUT.length - 4
  return `${source.subarray(0, at(Math.floor(kept / 4)))}${CUT}${source.subarray(at(source.length - Math.floor(kept * 3 / 4)))}`
}
