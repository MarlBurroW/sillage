import { setImmediate as yieldLoop } from 'node:timers/promises'
import { sql } from 'drizzle-orm'
import { isSpawnTool, type MachineParent } from '@sillage/protocol'
import { unauthorized } from '../errors.js'
import { writeTransaction, type Db } from '@sillage/db'
import {
  applyEvent, emptyChatState, serializeChatState, deserializeChatState, eventItemKeys, isMessageOpen,
  type ChatItem, type ChatState, type TaskState, type SerializedChatState, type ThreadPage,
} from '@sillage/protocol/chat-state'
import type { EventLog } from './event-log.js'
import { coalesceDeltas } from './coalesce.js'
import { detach } from '../detach.js'

/** Bump whenever fold semantics or the stored projection format change. */
export const THREAD_PROJECTION_VERSION = 9
const PAGE_ITEMS = 200
const PAGE_BYTES = 512 * 1024
const BATCH_ROWS = 256
// Associate a task (alias t) with the latest use of that tool id before it
// started. A progress patch and a full page must select the very same call.
const taskCallPosition = sql`(select max(c.position) from thread_projection_rows c where c.conversation_id=t.conversation_id
  and c.category='item' and c.item_kind='tool' and c.entry_key=t.related and c.position<=t.position)`
interface Header { version: number; cursor: number; state: string }
interface Row {
  category: 'item' | 'task' | 'edit' | 'checkpoint'
  position: number
  entry_key: string
  payload: string
}

/** One bounded batch at a time, including for existing journals. No startup-wide migration. */
export class ThreadProjection {
  private queue = new Set<string>()
  private working = false
  private stopped = false
  private errors = new Map<string, number>()
  private readers = new Map<string, Set<() => void>>()
  constructor(private db: Db, private log: EventLog) {}

  stop(): void {
    this.stopped = true
    this.queue.clear()
    for (const id of this.readers.keys()) this.wakeReaders(id)
  }

  /** A linked reader that got a building page can wait for the journal's normal
   * batch, without forcing a second fold or sleeping past its completion. */
  onReady(id: string, callback: () => void) {
    const group = this.readers.get(id) ?? new Set<() => void>()
    this.readers.set(id, group)
    group.add(callback)
    return () => {
      group.delete(callback)
      if (!group.size) this.readers.delete(id)
    }
  }

  private wakeReaders(id: string) {
    const group = this.readers.get(id)
    if (!group) return
    this.readers.delete(id)
    for (const callback of group) callback()
  }

  schedule(id: string): void {
    if (this.stopped || this.queue.size >= 32 || (this.errors.get(id) ?? 0) > Date.now()) return
    this.queue.add(id)
    if (!this.working) {
      this.working = true
      setTimeout(() => detach(this.drain(), 'thread projection'), 60).unref()
    }
  }

  private async drain(): Promise<void> {
    try {
      while (this.queue.size && !this.stopped) {
        const id = this.queue.values().next().value!
        this.queue.delete(id)
        try {
          if (!this.advance(id)) this.queue.add(id)
        } catch {
          // A closing/deleted database or an incompatible cache must never break journal writes.
          // Back off; the next explicit opening can retry without an unbounded error log.
          this.errors.set(id, Date.now() + 5000)
          if (this.errors.size > 32) this.errors.delete(this.errors.keys().next().value!)
        }
        if (!this.queue.has(id)) this.wakeReaders(id)
        await yieldLoop()
      }
    } finally { this.working = false }
  }

  private header(id: string): Header | undefined {
    return this.db.get<Header>(sql`select version, cursor, state from thread_projections where conversation_id=${id}`)
  }
  private target(id: string): number | undefined {
    return this.db.get<{ last_seq: number }>(sql`select last_seq from conversations where id=${id}`)?.last_seq
  }

  /** Public for offline verification. Each successful transaction is a restart-safe checkpoint. */
  advance(id: string): boolean {
    const target = this.target(id)
    if (target === undefined) return true
    let header = this.header(id)
    if (!header || header.version !== THREAD_PROJECTION_VERSION || header.cursor > target) {
      writeTransaction(this.db, (tx) => {
        tx.run(sql`delete from thread_projection_rows where conversation_id=${id}`)
        tx.run(sql`insert or replace into thread_projections values (${id}, ${THREAD_PROJECTION_VERSION}, 0, ${JSON.stringify(serializeChatState(emptyChatState()))})`)
      })
      header = this.header(id)!
    }
    if (header.cursor >= target) return true
    // Building the disposable view must not first scan a whole-journal supersession index.
    const page = this.log.readForReplay(id, header.cursor, { rows: BATCH_ROWS, bytes: 1024 * 1024, bodies: true, unfiltered: true })
    if (page.nextAfter <= header.cursor) return true
    const entries = coalesceDeltas(page.entries)
    const keys = new Set<string>()
    // The fold's own list of what each event may look up: a key missing here leaves the stored
    // thread behind the fold without an error (the auto-review allowance did until version 7).
    for (const { event } of entries) for (const key of eventItemKeys(event)) keys.add(key)
    let state = deserializeChatState(JSON.parse(header.state) as SerializedChatState)
    if (state.planId) keys.add(state.planId)
    if (state.diffId) keys.add(state.diffId)
    const wanted = JSON.stringify([...keys])
    // Last user/edit supply turn attribution, and the checkpoints of that last message tell a
    // marker without a message ID whether it is still free. Live rows include nonblocking
    // questions, unfinished checkpoints and tools; targeted historical rows handle late/reused
    // native identifiers. Specify every category so SQLite can seek on the full
    // (conversation_id, category, entry_key) index even for a single incoming token.
    const rows = this.db.all<Row>(sql`
      select * from thread_projection_rows where conversation_id=${id} and live=1
      union select * from thread_projection_rows where conversation_id=${id} and category in ('item','task','edit','checkpoint') and entry_key in (select value from json_each(${wanted}))
      union select * from thread_projection_rows where conversation_id=${id} and category='task' and related in (select value from json_each(${wanted}))
      union select * from (select * from thread_projection_rows where conversation_id=${id} and category='item' order by position desc limit 1)
      union select * from (select * from thread_projection_rows where conversation_id=${id} and item_kind='user' order by position desc limit 1)
      union select * from thread_projection_rows where conversation_id=${id} and category='checkpoint' and related=(
        select entry_key from thread_projection_rows where conversation_id=${id} and item_kind='user' order by position desc limit 1)
      union select * from (select * from thread_projection_rows where conversation_id=${id} and category='edit' order by position desc limit 1)
      order by position`)
    state = hydrate(state, rows)
    // Background snapshots ask about spawning calls that need not occur in this batch.
    const toolKeys = JSON.stringify([...state.tasks.values()].flatMap((task) => task.toolCallId ? [task.toolCallId] : []))
    const taskTools = this.db.all<Row>(sql`select * from thread_projection_rows where conversation_id=${id} and category='item' and entry_key in (select value from json_each(${toolKeys}))`)
    const knownPositions = new Set(state.items.map((item) => item.position))
    for (const row of taskTools) if (!knownPositions.has(row.position)) { state.items.push(JSON.parse(row.payload) as ChatItem); rows.push(row) }
    state.items.sort((a, b) => a.position! - b.position!)
    const original = new Map(rows.map((row) => [`${row.category}:${row.position}`, row.payload]))
    const positions = new Map(rows.map((row) => [`${row.category}:${row.entry_key}`, row.position]))
    const changed = new Map<string, { category: Row['category']; position: number; value: unknown; updated: number }>()
    const collect = (category: Row['category'], values: { key: string; position?: number; value: unknown }[], seq: number) => {
      for (const entry of values) {
        const lookup = `${category}:${entry.key}`
        const position = entry.position ?? positions.get(lookup) ?? seq
        positions.set(lookup, position)
        changed.set(`${category}:${position}`, { category, position, value: entry.value, updated: seq })
      }
    }
    for (const { seq, ts, event } of entries) {
      state = applyEvent(state, seq, ts, event)
      collect('item', state.items.map((value) => ({ key: value.id, position: value.position, value })), seq)
      collect('task', [...state.tasks.values()].map((value) => ({ key: value.id, value })), seq)
      collect('edit', state.editTurns.map((value) => ({ key: value.id, value })), seq)
      collect('checkpoint', state.checkpoints.map((value) => ({ key: value.key, position: value.seq, value })), seq)
    }
    writeTransaction(this.db, (tx) => {
      for (const [key, row] of changed) {
        const payload = JSON.stringify(row.value)
        if (payload === original.get(key)) continue
        const info = describeRow(row.category, row.value)
        tx.run(sql`insert into thread_projection_rows
          (conversation_id,category,position,entry_key,item_kind,related,live,updated_seq,bytes,payload)
          values (${id},${row.category},${row.position},${info.key},${info.kind},${info.related},${info.live},${row.updated},${Buffer.byteLength(payload)},${payload})
          on conflict(conversation_id,category,position) do update set payload=excluded.payload, live=excluded.live,
          related=excluded.related, item_kind=excluded.item_kind, updated_seq=excluded.updated_seq, bytes=excluded.bytes`)
      }
      const scalar = serializeChatState({ ...state, items: [], tasks: new Map(), editTurns: [], checkpoints: [] })
      tx.run(sql`update thread_projections set cursor=${page.nextAfter}, state=${JSON.stringify(scalar)} where conversation_id=${id}`)
    })
    return page.nextAfter >= target
  }

  /** Bound a child thread to the actual spawn, including when a CLI recycles
   * an identifier. An arbitrary related key must never select journal rows. */
  private linkedRows(id: string, parent?: MachineParent) {
    const scope = sql`conversation_id=${id} and category='item'`
    if (!parent) return scope.append(sql` and related is null`)
    type Call = { name: string; related: string | null; position: number }
    const calls = sql`select json_extract(payload,'$.name') name, related, position from thread_projection_rows
      where ${scope} and item_kind='tool'`
    let call = this.db.get<Call>(sql`${calls} and position=${parent.position} and entry_key=${parent.id}`)
    // Each ancestor has to be reachable from the main thread. A detached
    // workflow can also emit tools with a parent, outside this navigation.
    for (let depth = 0; ; depth++) {
      if (!call || !isSpawnTool(call.name) || depth >= 32) throw unauthorized()
      if (call.related === null) break
      call = this.db.get<Call>(sql`${calls} and entry_key=${call.related} and position<${call.position} order by position desc limit 1`)
    }
    const next = this.db.get<{ position: number }>(sql`select position from thread_projection_rows where ${scope}
      and item_kind='tool' and entry_key=${parent.id} and position>${parent.position} order by position limit 1`)
    scope.append(sql` and related=${parent.id} and position>${parent.position} and item_kind in ('user','assistant','tool')`)
    if (next) scope.append(sql` and position<${next.position}`)
    return scope
  }

  /** The cut is right before a user message from the main thread. A remote
   * client cannot supply an arbitrary journal offset or a subagent message. */
  linkedForkPoint(id: string, position: number, seq: number): boolean {
    const row = this.db.get<{ payload: string }>(sql`select payload from thread_projection_rows
      where ${this.linkedRows(id)} and position=${position} and item_kind='user'`)
    const item = row && JSON.parse(row.payload) as ChatItem
    return item?.kind === 'message' && item.role === 'user' && item.parentToolCallId === null && item.seq === seq
  }

  /** The machine link names a row. Its reference to a stored body comes only from this projection. */
  linkedTool(id: string, position: number, parent?: MachineParent) {
    const row = this.db.get<{ payload: string }>(sql`select payload from thread_projection_rows
      where ${this.linkedRows(id, parent)} and position=${position} and item_kind='tool'`)
    const item = row && JSON.parse(row.payload) as ChatItem
    return item?.kind === 'tool' && item.parentToolCallId === (parent?.id ?? null) ? item : undefined
  }

  /** Called after the page read verified the entire chain. */
  spawningTool(id: string, parent: MachineParent) {
    const row = this.db.get<{ payload: string }>(sql`select payload from thread_projection_rows
      where conversation_id=${id} and category='item' and position=${parent.position} and item_kind='tool' and entry_key=${parent.id}`)
    const item = row && JSON.parse(row.payload) as ChatItem
    if (item?.kind !== 'tool' || !isSpawnTool(item.name)) throw unauthorized()
    return item
  }

  /** Only request progress for calls on this page. Pair by occurrence and
   * discard workflow snapshots rather than hydrating their entire payload. */
  spawnProgress(id: string, items: ChatItem[]) {
    const calls = items.flatMap(item => item.kind === 'tool' && isSpawnTool(item.name) ? [item.id] : [])
    const byPosition = new Map<number, TaskState>()
    if (calls.length) {
      const tasks = this.db.all<{ pos: number; body: string }>(sql`select
        ${taskCallPosition} pos,
        json_remove(t.payload,'$.workflow') body from thread_projection_rows t
        where t.conversation_id=${id} and t.category='task' and t.related in (select value from json_each(${JSON.stringify(calls)}))
          and t.bytes<=65536 order by t.position desc limit ${PAGE_ITEMS}`)
      for (const { pos, body } of tasks) if (!byPosition.has(pos)) byPosition.set(pos, JSON.parse(body) as TaskState)
    }
    return byPosition
  }

  /** Include requests from older turns, even when the current page is only a patch. */
  pendingRequests(id: string): ChatItem[] {
    return this.db.all<{ payload: string }>(sql`select payload from thread_projection_rows
      where conversation_id=${id} and category='item' and live=1 and item_kind not in ('user','assistant','tool')`)
      .map(row => JSON.parse(row.payload) as ChatItem)
  }

  page(id: string, before = Number.MAX_SAFE_INTEGER, after?: number, live?: { through: number; textOnly: boolean; parent?: MachineParent }): ThreadPage {
    const target = this.target(id) ?? 0
    if ((this.errors.get(id) ?? 0) > Date.now()) return { building: true, cursor: 0, target, unavailable: true }
    const header = this.header(id)
    if (!header || header.version !== THREAD_PROJECTION_VERSION || header.cursor < (live?.through ?? target) || header.cursor > target) {
      this.schedule(id)
      return { building: true, cursor: header?.cursor ?? 0, target }
    }
    // Filter before paging so a busy child cannot crowd out its parent.
    if (live?.parent && live.textOnly) throw unauthorized()
    const scope = live ? this.linkedRows(id, live.parent) : sql`conversation_id=${id} and category='item'`
    if (live?.textOnly) scope.append(sql` and item_kind in ('user','assistant')`)
    // Pin the minimum cursor at the start of a read so fast streams cannot starve it.
    // Count bytes before loading potentially large tool outputs into the JS heap.
    if (live && after !== undefined && after <= header.cursor) {
      // A detached task can finish after the spawning tool returned. Fold
      // its progress into that tool's patch, even when no main text changed.
      const progress = !live.textOnly && after < header.cursor && this.db.get(sql`select 1 from thread_projection_rows
        where conversation_id=${id} and category='task' and related is not null and updated_seq>${after} limit 1`)
      const changed = progress ? sql`${scope} and (updated_seq>${after} or position in (
        select ${taskCallPosition}
        from thread_projection_rows t where t.conversation_id=${id} and t.category='task' and t.related is not null and t.updated_seq>${after}))`
        : sql`${scope} and updated_seq>${after}`
      const batch = this.db.get<{ n: number; bytes: number }>(sql`select count(*) n, coalesce(sum(bytes), 0) bytes
        from (select bytes from thread_projection_rows where ${changed} limit ${PAGE_ITEMS + 1})`)!
      if (batch.n <= PAGE_ITEMS && batch.bytes <= PAGE_BYTES) {
        const updated = batch.n ? this.db.all<Row>(sql`select * from thread_projection_rows where ${changed} order by position`) : []
        const scalar = deserializeChatState(JSON.parse(header.state) as SerializedChatState)
        const state = hydrate(scalar, updated)
        return { building: false, state: serializeChatState(state), cursor: header.cursor, before: 0, hasMore: false, reset: false }
      }
    }
    const reset = after !== undefined && (!!live || after > header.cursor || this.db.get<{ n: number }>(sql`select count(*) n
      from (select 1 from thread_projection_rows where conversation_id=${id} and updated_seq>${after} limit 2001)`)!.n > 2000)
    if (reset) before = Number.MAX_SAFE_INTEGER
    const candidates = this.db.all<{ position: number; bytes: number; item_kind: string }>(sql`select position, bytes, item_kind
      from thread_projection_rows where ${scope} and position<${before} order by position desc limit ${PAGE_ITEMS}`)
    let first = before
    let bytes = 0
    let turns = 0
    for (const row of candidates) {
      if (first < before && bytes + row.bytes > PAGE_BYTES) break
      first = row.position
      bytes += row.bytes
      if (row.item_kind === 'user' && ++turns >= 6) break
    }
    const page = this.db.all<Row>(sql`select * from thread_projection_rows where ${scope} and position>=${first} and position<${before} order by position desc`)
    const hasMore = !!this.db.get(sql`select 1 from thread_projection_rows where ${scope} and position<${first} limit 1`)
    if (live) {
      // A prompt can still require a decision far above the most recent messages.
      if (hasMore && !live.textOnly && !live.parent && before === Number.MAX_SAFE_INTEGER) {
        page.push(...this.db.all<Row>(sql`select * from thread_projection_rows where ${scope} and live=1 and position<${first}
          and item_kind in ('permission','question','plan','elicitation') order by position desc`))
      }
      const scalar = deserializeChatState(JSON.parse(header.state) as SerializedChatState)
      const state = hydrate(scalar, page.reverse())
      return { building: false, state: serializeChatState(state), cursor: header.cursor, before: first, hasMore, reset }
    }
    const updates = after === undefined || reset ? [] : this.db.all<Row>(sql`select * from thread_projection_rows where conversation_id=${id} and updated_seq>${after}`)
    const rows = new Map([...page, ...updates].map((row) => [`${row.category}:${row.position}`, row]))
    const add = (entries: Row[]) => { for (const row of entries) rows.set(`${row.category}:${row.position}`, row) }
    add(this.db.all<Row>(sql`select * from thread_projection_rows where conversation_id=${id} and live=1`))
    // Enumerate the metadata categories so the index skips the entire item history.
    const keys = JSON.stringify([...rows.values()].filter((row) => row.category === 'item').map((row) => row.entry_key))
    add(this.db.all<Row>(sql`select * from thread_projection_rows where conversation_id=${id} and category in ('task','edit','checkpoint') and (position>=${first} or entry_key in (select value from json_each(${keys})) or related in (select value from json_each(${keys})))`))
    const scalar = deserializeChatState(JSON.parse(header.state) as SerializedChatState)
    const contextKeys = JSON.stringify([scalar.planId, scalar.diffId])
    add(this.db.all<Row>(sql`select * from thread_projection_rows where conversation_id=${id} and category='item' and entry_key in (select value from json_each(${contextKeys}))`))
    add(this.db.all<Row>(sql`select * from thread_projection_rows where conversation_id=${id} and item_kind='user' order by position desc limit 1`))
    const visited = new Set<string>()
    for (;;) {
      const parents = [...new Set([...rows.values()].flatMap((row) => {
        const item = JSON.parse(row.payload) as { parentToolCallId?: string; toolCallId?: string }
        return [item.parentToolCallId, item.toolCallId].filter((key): key is string => !!key && !visited.has(key))
      }))]
      if (!parents.length) break
      for (const key of parents) visited.add(key)
      const keys = JSON.stringify(parents)
      add(this.db.all<Row>(sql`select * from thread_projection_rows where conversation_id=${id} and category='item' and entry_key in (select value from json_each(${keys}))`))
    }
    const toolKeys = JSON.stringify([...rows.values()].filter((row) => row.category === 'item').map((row) => row.entry_key))
    add(this.db.all<Row>(sql`select * from thread_projection_rows where conversation_id=${id} and category='task' and related in (select value from json_each(${toolKeys}))`))
    const state = hydrate(scalar, [...rows.values()].sort((a,b) => a.position-b.position))
    return { building: false, state: serializeChatState(state), cursor: header.cursor, before: first,
      hasMore, reset }
  }
}

function hydrate(state: ChatState, rows: Row[]): ChatState {
  for (const row of rows) {
    const value = JSON.parse(row.payload)
    switch (row.category) {
      case 'item': state.items.push(value); break
      case 'task': state.tasks.set(value.id, value); break
      case 'edit': state.editTurns.push(value); break
      case 'checkpoint': state.checkpoints.push(value); break
    }
  }
  return state
}

function describeRow(category: Row['category'], value: unknown): { key: string; kind: string; related: string | null; live: number } {
  if (category === 'item') {
    const item = value as ChatItem
    return { key: item.id, kind: item.kind === 'message' ? item.role : item.kind,
      related: 'parentToolCallId' in item ? item.parentToolCallId : null,
      live: Number(('status' in item && (item.status === 'pending' || item.status === 'running')) ||
        (item.kind === 'message' && isMessageOpen(item))) }
  }
  if (category === 'task') {
    const task = value as ChatState['tasks'] extends Map<string, infer T> ? T : never
    return { key: task.id, kind: category, related: task.toolCallId, live: Number(!task.done) }
  }
  if (category === 'checkpoint') {
    const checkpoint = value as ChatState['checkpoints'][number]
    return { key: checkpoint.key, kind: category, related: checkpoint.openerId, live: Number(checkpoint.openerId === null || checkpoint.status === 'pending') }
  }
  const edit = value as ChatState['editTurns'][number]
  return { key: edit.id, kind: category, related: edit.id, live: 0 }
}
