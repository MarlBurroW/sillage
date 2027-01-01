import { createHash } from 'node:crypto'
import { and, eq, inArray } from 'drizzle-orm'
import type { WebSocket } from 'ws'
import { conversationFavorites, conversations, projects, topics, type Db, type machineGrants } from '@sillage/db'
import { NOTABLE } from '../events/event-log.js'
import { allowed, sessionsFor, type Runtime } from './operations.js'

type Grant = typeof machineGrants.$inferSelect
type Watch = { socket: WebSocket; current: () => Grant; lists: string }

/** A broad list change (e.g. archiving a project) carries no id. Even a wake-up
 * must not report that work is happening in somebody else's private project. */
function listStamp(db: Db, grant: Grant) {
  const hash = createHash('sha256')
  const visible = db.select({ id: projects.id, name: projects.name, color: projects.color, position: projects.position })
    .from(projects).where(allowed(grant))
  for (const project of visible.all()) hash.update(JSON.stringify(project))
  const rows = db.select({ id: conversations.id, project: conversations.projectId, title: conversations.title,
    topicId: topics.id, topicName: topics.name, topicColor: topics.color, favorite: conversationFavorites.createdAt }).from(conversations)
    .leftJoin(topics, and(eq(conversations.topicId, topics.id), eq(conversations.projectId, topics.projectId)))
    .leftJoin(conversationFavorites, and(eq(conversationFavorites.conversationId, conversations.id), eq(conversationFavorites.userId, grant.userId)))
    .where(sessionsFor(db, grant))
  for (const row of rows.all()) hash.update(JSON.stringify(grant.writable ? row : [row.id, row.project, row.title]))
  return hash.digest('base64url')
}

/** One listener per instance, only while somebody is following it. This channel
 * carries no ids or text. The same scoped reads serve initial load and recovery. */
export class MachineWatches {
  private readonly watches = new Set<Watch>()
  private readonly statuses = new Map<string, string>()
  private readonly changed = new Set<string>()
  private readonly readers = new Map<string, Set<string>>()
  private readonly lists = new Set<string>()
  private stop?: () => void

  listen(db: Db, runtime: Runtime, socket: WebSocket, current: () => Grant) {
    const watch = { socket, current, lists: listStamp(db, current()) }
    this.watches.add(watch)
    if (!this.stop) this.stop = this.start(db, runtime)
    socket.once('message', () => socket.close(4400))
    socket.once('close', () => {
      this.watches.delete(watch)
      if (!this.watches.size) {
        this.stop?.()
        this.stop = undefined
      }
    })
    socket.send('sync')
  }

  private start(db: Db, { events, log }: Runtime) {
    let timer: NodeJS.Timeout | undefined
    const queue = () => {
      timer ??= setTimeout(() => {
        timer = undefined
        this.broadcast(db)
      }, 100).unref()
    }
    const change = (id: string) => {
      this.changed.add(id)
      queue()
    }
    const off = [
      events.on('status', ({ conversationId, status, background, lastNotableSeq }) => {
        const key = [status, background > 0, lastNotableSeq].join('/')
        if (key === this.statuses.get(conversationId)) return
        if (this.statuses.size >= 4096) this.statuses.clear()
        this.statuses.set(conversationId, key)
        change(conversationId)
      }),
      events.on('title', ({ conversationId }) => change(conversationId)),
      log.subscribeAll(({ conversationId, event }) => {
        if (NOTABLE.has(event.type)) change(conversationId)
      }),
      events.on('read', ({ conversationId, userId }) => {
        const rows = this.readers.get(userId) ?? new Set<string>()
        rows.add(conversationId)
        this.readers.set(userId, rows)
        queue()
      }),
      events.on('listsChanged', change => {
        if (change.kinds && !change.kinds.some(kind => kind === 'projects' || kind === 'conversations' || kind === 'topics')) return
        this.lists.add(change.reach === 'personal' ? change.userId : '*')
        queue()
      }),
    ]
    const heartbeat = setInterval(() => {
      for (const { socket } of this.watches) {
        if (socket.readyState === socket.OPEN && !socket.bufferedAmount) socket.send('alive')
      }
    }, 4000).unref()
    return () => {
      clearTimeout(timer)
      clearInterval(heartbeat)
      off.forEach(unsubscribe => unsubscribe())
      this.changed.clear()
      this.statuses.clear()
      this.lists.clear()
      this.readers.clear()
    }
  }

  private broadcast(db: Db) {
    for (const watch of this.watches) {
      const { socket } = watch
      if (socket.readyState !== socket.OPEN) continue
      try {
        const grant = watch.current()
        const ids = [...this.changed, ...(grant.writable ? this.readers.get(grant.userId) ?? [] : [])]
        let dirty = false
        if (this.lists.has('*') || this.lists.has(grant.userId)) {
          const stamp = listStamp(db, grant)
          dirty = stamp !== watch.lists
          watch.lists = stamp
        }
        for (let i = 0; !dirty && i < ids.length; i += 500) {
          dirty = !!db.select({ id: conversations.id }).from(conversations)
            .where(and(sessionsFor(db, grant), inArray(conversations.id, ids.slice(i, i + 500)))).limit(1).get()
        }
        if (dirty) socket.send('sync')
      } catch {
        socket.close(4401, 'unauthorized')
      }
    }
    this.changed.clear()
    this.lists.clear()
    this.readers.clear()
  }
}

/** A peer can only ask the browser to refresh. Never relay arbitrary frames, in
 * either direction. A half-open link after a network change must fall back to reads. */
export function relayWatch(browser: WebSocket, connect: Promise<WebSocket>) {
  let peer: WebSocket | undefined
  let alive = true
  const stop = () => {
    peer?.terminate()
    if (browser.readyState === browser.OPEN) browser.close()
  }
  browser.once('message', stop)
  browser.once('error', stop)
  browser.on('pong', () => { alive = true })
  const timer = setInterval(() => {
    if (!alive) return browser.terminate()
    alive = false
    if (browser.readyState === browser.OPEN) browser.ping()
  }, 15_000).unref()
  const deadline = setTimeout(stop, 11_000).unref()
  browser.once('close', () => {
    clearInterval(timer)
    clearTimeout(deadline)
    stop()
  })
  connect.then(socket => {
    peer = socket
    if (browser.readyState !== browser.OPEN) return stop()
    socket.once('close', stop)
    socket.on('message', (raw: Buffer, binary) => {
      if (binary || raw.length > 5 || browser.bufferedAmount > 8192) return stop()
      const frame = raw.toString()
      if (frame !== 'sync' && frame !== 'alive') return stop()
      deadline.refresh()
      if (browser.readyState === browser.OPEN) browser.send(frame)
    })
  }, stop)
}
