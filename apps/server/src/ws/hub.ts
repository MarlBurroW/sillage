import type { Socket } from 'node:net'
import type { FastifyInstance } from 'fastify'
import type { WebsocketPluginOptions } from '@fastify/websocket'
import type { WebSocket } from 'ws'
import {
  CATCHUP_THRESHOLD,
  HEARTBEAT_INTERVAL_MS,
  clientMessageSchema,
  type JournalEntry,
  type ServerMessage,
  type TreeScope,
} from '@sillage/protocol'
import type { EventLog } from '../events/event-log.js'
import { LAG_CHECK_MS, LAG_HIGH_WATER, LAG_LOW_WATER } from './backpressure.js'
import type { ListsChange, StatusBroadcast } from '../events/app-events.js'
import type { SessionManager } from '../sessions/session-manager.js'
import type { Services } from '../composition.js'
import type { AppContext } from '../context.js'
import { canReadConversation, readConversationState } from '../conversations/access.js'
import { watchDirectory } from '../tree-watch.js'
import { scopeDirectory } from '../workspace-scopes.js'
import { DomainError } from '../errors.js'
import { resolveInside } from '../workspace.js'

/** Routes whose success changes other tabs' sidebar contents. Sockets previously pushed only statuses, leaving deleted, renamed or archived sessions stale elsewhere until reload; new sessions appeared only because initial statuses exposed unknown IDs. `personal` notifies only the caller's tabs: bookmarks concern nobody else. Exclude read cursors, which advance every two seconds during turns and would trigger constant list reloads. Scheduler and webhook creations bypass routes; their first status reveals them. */
export const LIST_ROUTES: Record<string, 'shared' | 'personal'> = {
  'POST /api/discussions': 'personal',
  'POST /api/discussions/order': 'personal',
  'POST /api/conversations/:id/project': 'shared',
  'POST /api/projects/:id/conversations': 'shared',
  'POST /api/v1/projects/:id/tasks': 'shared',
  'POST /api/projects/:id/conversations/order': 'shared',
  'POST /api/projects/:id/claude-sessions/:sessionId/import': 'shared',
  'POST /api/conversations/:id/fork': 'shared',
  'PATCH /api/conversations/:id': 'shared',
  'DELETE /api/conversations/:id': 'shared',
  'PUT /api/conversations/:id/favorite': 'personal',
  'DELETE /api/conversations/:id/favorite': 'personal',
  'POST /api/projects': 'shared',
  'POST /api/projects/order': 'shared',
  'PATCH /api/projects/:id': 'shared',
  'POST /api/projects/:id/folders': 'shared',
  'DELETE /api/projects/:id/folders/:folderId': 'shared',
  'DELETE /api/projects/:id': 'shared',
  'PUT /api/projects/:id/pin': 'personal',
  'DELETE /api/projects/:id/pin': 'personal',
  'POST /api/projects/:id/schedules': 'shared',
  'POST /api/schedules': 'personal',
  'PATCH /api/schedules/:id': 'shared',
  'DELETE /api/schedules/:id': 'shared',
  'POST /api/schedules/:id/run': 'shared',
  'POST /api/schedules/:id/check/approve': 'shared',
  'POST /api/projects/:id/actions': 'shared',
  'PATCH /api/actions/:id': 'shared',
  'POST /api/actions/:id/approve': 'shared',
  'DELETE /api/actions/:id': 'shared',
  'PATCH /api/schedules/:id/webhook': 'shared',
  'POST /api/schedules/:id/webhook/rotate': 'shared',
  'POST /api/schedules/:id/webhook/replay': 'shared',
}

function eventMessage(entry: JournalEntry): ServerMessage {
  return { t: 'event', conversationId: entry.conversationId, seq: entry.seq, ts: entry.ts, event: entry.event }
}

/**
 * Live `event` frames by entry and representation. Every tab following a conversation receives the
 * same entry from one `append`: the body projection (an SQL read of the row) and the stringify then
 * run once for all of them, not once per subscriber on the loop that also serves the CLIs. Weak:
 * frames leave with their entry.
 */
const liveFrames = new WeakMap<JournalEntry, { bodies?: string; full?: string }>()

function liveFrame(log: EventLog, entry: JournalEntry, bodies: boolean): string {
  let frames = liveFrames.get(entry)
  if (!frames) {
    frames = {}
    liveFrames.set(entry, frames)
  }
  if (bodies) return (frames.bodies ??= JSON.stringify(eventMessage(log.withBodies(entry))))
  return (frames.full ??= JSON.stringify(eventMessage(entry)))
}

/** A followed conversation and where its reader stands. */
interface Subscription {
  stop: () => void
  /** Last `seq` handed to the socket, or the cursor the client subscribed from. */
  sentSeq: number
  /** Latest `seq` withheld while the socket lagged; null when nothing was. */
  withheldSeq: number | null
}

/** One socket per tab, multiplexed across conversations: sidebars track statuses while main views follow conversations. Sockets only broadcast persisted journals (invariant I1). Disconnects interrupt and lose nothing: clients resubscribe from their cursors. */
class Connection {
  private readonly subscriptions = new Map<string, Subscription>()
  /** Per-conversation disk watches for this client's expanded directories. */
  private readonly treeWatches = new Map<string, Map<string, () => void>>()
  private alive = true
  /** Journal events are withheld from this socket until its queue drains (see `deliver`). */
  private lagging = false
  private lagTimer: NodeJS.Timeout | null = null

  constructor(
    private readonly socket: WebSocket,
    private readonly userId: string,
    private readonly ctx: AppContext,
    private readonly log: EventLog,
    private readonly sessions: SessionManager,
  ) {}

  send(message: ServerMessage): void {
    this.sendFrame(JSON.stringify(message))
  }

  private sendFrame(frame: string): void {
    if (this.socket.readyState !== this.socket.OPEN) return
    this.socket.send(frame)
  }

  /**
   * Journal events are what a slow reader piles up (a phone on a bad network following a busy
   * conversation) and the only messages it can fetch again by itself, over REST from its cursor.
   * Past the high water mark they are withheld without building their frame, and once the queue
   * drains the reader gets the range it missed as a `catchup`. Statuses and the other signals still
   * go out: they are few, small, and have no log to reload them from.
   */
  private deliver(subscription: Subscription, seq: number, frame: () => string): void {
    if (!this.lagging && this.socket.bufferedAmount > LAG_HIGH_WATER) {
      this.lagging = true
      this.lagTimer = setTimeout(() => this.checkDrained(), LAG_CHECK_MS)
    }
    if (this.lagging) {
      subscription.withheldSeq = seq
      return
    }
    this.sendFrame(frame())
    subscription.sentSeq = seq
  }

  private checkDrained(): void {
    this.lagTimer = null
    if (this.socket.readyState !== this.socket.OPEN) return
    if (this.socket.bufferedAmount > LAG_LOW_WATER) {
      this.lagTimer = setTimeout(() => this.checkDrained(), LAG_CHECK_MS)
      return
    }
    this.lagging = false
    for (const [conversationId, subscription] of this.subscriptions) {
      if (subscription.withheldSeq === null) continue
      this.send({ t: 'catchup', conversationId, fromSeq: subscription.sentSeq, toSeq: subscription.withheldSeq })
      subscription.sentSeq = subscription.withheldSeq
      subscription.withheldSeq = null
    }
  }

  /** `bodies` false sends events as stored, images and tool bodies inline. Current clients always subscribe with `bodies: 1`; the full form stays for a PWA cached before that opt-in, which still connects without it. */
  subscribe(conversationId: string, afterSeq: number, bodies = false): void {
    if (!canReadConversation(this.ctx.db, conversationId, this.userId)) {
      this.send({ t: 'error', code: 'conversation_not_found', message: 'Conversation not found.' })
      return
    }

    this.unsubscribe(conversationId)
    const subscription: Subscription = { stop: () => {}, sentSeq: afterSeq, withheldSeq: null }

    // Catch up before subscribing: reread missed events from the database,
    // then switch to live streaming.
    const missed = bodies
      ? this.log.readWithBodies(conversationId, afterSeq, CATCHUP_THRESHOLD + 1)
      : this.log.read(conversationId, afterSeq, CATCHUP_THRESHOLD + 1)
    if (missed.length > CATCHUP_THRESHOLD) {
      // Too far behind for socket replay: clients reload through paginated REST routes.
      const last = missed[missed.length - 1]
      this.send({
        t: 'catchup',
        conversationId,
        fromSeq: afterSeq,
        toSeq: last ? last.seq : afterSeq,
      })
    } else {
      // Capped in rows, not bytes: past the high water mark the rest is withheld like live
      // events and reaches the client as a `catchup` once the socket drains.
      for (const entry of missed) this.deliver(subscription, entry.seq, () => JSON.stringify(eventMessage(entry)))
    }

    // Status snapshots prevent clients subscribing after the last change from keeping
    // their initial stale state. Sidebars have no journal
    // from which to derive it themselves.
    this.sendStatus(conversationId)

    subscription.stop = this.log.subscribe(conversationId, (entry) => {
      this.deliver(subscription, entry.seq, () => liveFrame(this.log, entry, bodies))
    })
    this.subscriptions.set(conversationId, subscription)
  }

  sendStatus(conversationId: string): void {
    const state = readConversationState(this.ctx.db, conversationId, this.sessions.prices)
    if (!state) return
    this.send({
      t: 'status',
      conversationId,
      status: state.status,
      warm: this.sessions.isWarm(conversationId),
      background: this.sessions.backgroundCount(conversationId),
      loops: this.sessions.loopCount(conversationId),
      appliedConfig: this.sessions.appliedConfig(conversationId),
      lastNotableSeq: state.lastNotableSeq,
      metrics: state.metrics,
    })
  }

  /** Status of every live session this account can read when sockets open. Clients clear statuses on reconnect because pre-disconnect pushes no longer hold, falling back to REST lists. Those lists know nothing about in-process background work or loops; without snapshots, their badges disappear until another status change. Cold conversations have nothing beyond list information. */
  sendLiveStatuses(): void {
    for (const conversationId of this.sessions.warmConversationIds()) {
      if (canReadConversation(this.ctx.db, conversationId, this.userId)) this.sendStatus(conversationId)
    }
  }

  /** Whether this connection belongs to the account and follows this conversation. */
  watches(conversationId: string, userId: string): boolean {
    return this.userId === userId && this.subscriptions.has(conversationId)
  }

  /** Tab-reported visibility and device push subscription. False until first declaration: silent tabs count as absent and receive system notifications rather than nothing. */
  private visible = false
  private endpoint: string | null = null

  setPresence(visible: boolean, endpoint: string | null): void {
    this.visible = visible
    this.endpoint = endpoint
  }

  isVisibleFor(userId: string): boolean {
    return this.visible && this.userId === userId
  }

  visibleEndpoint(userId: string): string | null {
    return this.isVisibleFor(userId) ? this.endpoint : null
  }

  unsubscribe(conversationId: string): void {
    this.subscriptions.get(conversationId)?.stop()
    this.subscriptions.delete(conversationId)
  }

  /** Aligns conversation disk watches with declared directories. Independent of journal subscriptions: side panels browse conversations without running sessions. Recheck read access on every declaration like statuses rather than retain initial permissions. */
  watchTree(scope: TreeScope, id: string, paths: string[]): void {
    const key = `${scope}:${id}`
    const current = this.treeWatches.get(key) ?? new Map<string, () => void>()

    let cwd: string | null = null
    if (paths.length > 0) {
      try {
        cwd = scopeDirectory[scope](this.ctx.db, id, this.userId)
      } catch (err) {
        this.send({
          t: 'error',
          code: err instanceof DomainError ? err.code : 'workspace_not_found',
          message: err instanceof DomainError ? err.message : 'Directory not found.',
        })
      }
    }

    const wanted = new Set(cwd === null ? [] : paths)

    for (const [path, stop] of current) {
      if (wanted.has(path)) continue
      stop()
      current.delete(path)
    }

    try {
      for (const path of wanted) {
        if (current.has(path) || cwd === null) continue
        const absolute = resolveInside(cwd, path)
        current.set(
          path,
          watchDirectory(absolute, () => this.send({ t: 'tree-changed', scope, id, path })),
        )
      }
    } catch {
      // `resolveInside` rejects paths outside working directories. Clients offer only
      // server-supplied paths, so reaching this branch signals a defect;
      // existing watches remain valid.
      this.send({
        t: 'error',
        code: 'path_outside_workspace',
        message: 'Path is outside the working directory.',
      })
    }

    if (current.size > 0) this.treeWatches.set(key, current)
    else this.treeWatches.delete(key)
  }

  /** Broadcast statuses for every readable conversation, not just subscribed ones: sidebars track unopened conversations whose running badges otherwise changed only on reload. Recheck access on each push instead of retaining subscription permissions: changes happen only a few times per turn, reads are local, and revoked sharing can never leave stale access. */
  notifyStatus(update: StatusBroadcast): void {
    if (
      !this.subscriptions.has(update.conversationId) &&
      !canReadConversation(this.ctx.db, update.conversationId, this.userId)
    ) {
      return
    }
    this.send({ t: 'status', ...update })
  }

  notifyTitle(conversationId: string, title: string): void {
    if (this.subscriptions.has(conversationId)) {
      this.send({ t: 'title', conversationId, title })
      return
    }
    // Other tabs have only sidebar rows retaining the provisional
    // title: they must reread the list.
    if (canReadConversation(this.ctx.db, conversationId, this.userId)) this.notifyListsChanged()
  }

  notifyListsChanged(): void {
    for (const id of this.subscriptions.keys()) {
      if (!canReadConversation(this.ctx.db, id, this.userId)) this.unsubscribe(id)
    }
    // Detaching a folder or making its project private also revokes active directory watches.
    for (const [key, watches] of this.treeWatches) {
      if (!key.startsWith('project-folder:')) continue
      try {
        scopeDirectory['project-folder'](this.ctx.db, key.slice('project-folder:'.length), this.userId)
      } catch {
        for (const stop of watches.values()) stop()
        this.treeWatches.delete(key)
      }
    }
    this.send({ t: 'lists-changed' })
  }

  notifyWorkspaceChanged(conversationId: string): void {
    const key = `conversation:${conversationId}`
    const current = this.treeWatches.get(key)
    const paths = [...(current?.keys() ?? [])]
    for (const stop of current?.values() ?? []) stop()
    this.treeWatches.delete(key)
    if (!canReadConversation(this.ctx.db, conversationId, this.userId)) return
    this.watchTree('conversation', conversationId, paths)
    for (const path of new Set(['', ...paths])) this.send({ t: 'tree-changed', scope: 'conversation', id: conversationId, path })
  }

  belongsTo(userId: string): boolean {
    return this.userId === userId
  }

  markAlive(): void {
    this.alive = true
  }

  /**
   * Returns false when nothing arrived since the previous heartbeat. Also sends a WebSocket ping so clients without application pings remain detectable.
   *
   * Lagging is no reason to close: `bufferedAmount` only shrinks when a whole write completes, and
   * the frames queued behind a slow link go out as one write that can take minutes on a bad phone
   * network, so a socket that is still draining looks exactly like a stuck one. Withheld events
   * already bound what a stuck socket holds, and the web client drops a socket on which nothing
   * arrives within its own heartbeat.
   */
  checkAlive(): boolean {
    if (!this.alive) return false
    this.alive = false
    if (this.socket.readyState === this.socket.OPEN) this.socket.ping()
    return true
  }

  close(): void {
    if (this.lagTimer) clearTimeout(this.lagTimer)
    this.lagTimer = null
    for (const subscription of this.subscriptions.values()) subscription.stop()
    this.subscriptions.clear()
    for (const watches of this.treeWatches.values()) {
      for (const stop of watches.values()) stop()
    }
    this.treeWatches.clear()
  }

  /** Dead sockets left open by mobile sleep are terminated immediately. */
  terminate(): void {
    this.close()
    this.socket.terminate()
  }
}

/**
 * How long a socket the server closes waits for the client's own closing frame before it is
 * dropped; `ws` waits 30 s. A tab on a laptop gone to sleep, or a phone that lost its network,
 * never answers, the heartbeat drops it 50 to 100 s later, and a stopping server waits for
 * every connection: the shutdown ran into its 12 s deadline and exited with the database still
 * open. A client that is there answers within a round trip.
 */
export const CLOSE_HANDSHAKE_MS = 1_000

export async function registerWebSocketHub(
  app: FastifyInstance,
  ctx: AppContext,
  { log, sessions, events, presence }: Pick<Services, 'log' | 'sessions' | 'events' | 'presence'>,
): Promise<void> {
  const { default: websocket } = await import('@fastify/websocket')
  // Read by the `ws` server (8.21) for every socket it upgrades: this hub's, the terminals',
  // dictation's, the browsers' screencasts and the extension's. @types/ws 8.18 lacks it.
  const options: NonNullable<WebsocketPluginOptions['options']> & { closeTimeout: number } = { closeTimeout: CLOSE_HANDSHAKE_MS }
  await app.register(websocket, { options })

  // The plugin closes the connection of an upgrade answered in plain HTTP, but only for a
  // request its own `onRequest` hook has seen. One refused by a hook declared before it
  // (the origin guard, the session check) kept its socket for as long as the client did,
  // and a stopping server waits for every connection. `injectWS` requests have no socket.
  app.addHook('onResponse', async (request) => {
    const socket = request.raw.socket as Socket | undefined
    if (request.raw.headers.upgrade !== undefined) socket?.destroy()
  })

  const connections = new Set<Connection>()

  // Only the hub knows visible tabs and their viewed conversations:
  // this determines whether to toast, push a system notification or do nothing. The
  // notifications and the sessions routing to them were built with the port, before the hub.
  presence.fill({
    visibleEndpoints: (userId) =>
      new Set([...connections].map((connection) => connection.visibleEndpoint(userId)).filter((endpoint): endpoint is string => endpoint !== null)),
    watchesVisibly: (conversationId, userId) =>
      [...connections].some((connection) => connection.isVisibleFor(userId) && connection.watches(conversationId, userId)),
    toast: (userId, notification, record) => {
      for (const connection of connections) {
        if (connection.isVisibleFor(userId)) connection.send({ t: 'notify', notification, ...(record ? { record } : {}) })
      }
    },
    decisionsChanged: (userId) => {
      for (const connection of connections) {
        if (connection.belongsTo(userId)) connection.send({ t: 'decisions-changed' })
      }
    },
    notificationsChanged: (userId) => {
      for (const connection of connections) {
        if (connection.belongsTo(userId)) connection.send({ t: 'notifications-changed' })
      }
    },
    chime: (userId, kind, conversationId) => {
      for (const connection of connections) {
        if (connection.belongsTo(userId)) connection.send({ t: 'chime', kind, conversationId })
      }
    },
    settingsChanged: (userId) => {
      for (const connection of connections) {
        if (connection.belongsTo(userId)) connection.send({ t: 'settings-changed' })
      }
    },
    // Only where the conversation is shown: a highlight elsewhere would point at nothing the
    // person is reading about.
    highlight: (userId, conversationId, landmark, caption) => {
      let shown = 0
      for (const connection of connections) {
        if (!connection.belongsTo(userId) || !connection.watches(conversationId, userId)) continue
        connection.send({ t: 'highlight', conversationId, landmark, caption })
        shown++
      }
      return shown
    },
  })

  // The hub only presents what the daemon announces: who changed what is the domain's to say.
  const listsChanged = (change: ListsChange) => {
    for (const connection of connections) {
      if (change.reach === 'shared' || connection.belongsTo(change.userId)) connection.notifyListsChanged()
    }
  }
  const unsubscribe = [
    events.on('status', (update) => {
      for (const connection of connections) connection.notifyStatus(update)
    }),
    events.on('title', ({ conversationId, title }) => {
      for (const connection of connections) connection.notifyTitle(conversationId, title)
    }),
    events.on('listsChanged', listsChanged),
    events.on('workspace', ({ conversationId }) => {
      for (const connection of connections) connection.notifyWorkspaceChanged(conversationId)
    }),
  ]

  app.get('/api/ws', { websocket: true }, (socket, request) => {
    // The authentication hook already resolved the session from cookies.
    const user = request.user
    if (!user) {
      socket.close(4401, 'unauthorized')
      return
    }

    const connection = new Connection(socket, user.id, ctx, log, sessions)
    connections.add(connection)
    connection.sendLiveStatuses()

    socket.on('message', (raw: Buffer) => {
      let parsed
      try {
        parsed = clientMessageSchema.parse(JSON.parse(raw.toString()))
      } catch {
        connection.send({ t: 'error', code: 'bad_message', message: 'Unreadable message.' })
        return
      }

      connection.markAlive()
      switch (parsed.t) {
        case 'subscribe':
          connection.subscribe(parsed.conversationId, parsed.afterSeq, parsed.bodies === 1)
          return
        case 'unsubscribe':
          connection.unsubscribe(parsed.conversationId)
          return
        case 'watch-tree':
          connection.watchTree(parsed.scope, parsed.id, parsed.paths)
          return
        case 'ping':
          connection.send({ t: 'pong' })
          return
        case 'presence':
          connection.setPresence(parsed.visible, parsed.endpoint)
          return
      }
    })

    socket.on('pong', () => connection.markAlive())

    socket.on('close', () => {
      connection.close()
      connections.delete(connection)
    })
  })

  // Registered after routes but applied to all: Fastify assembles route hooks
  // at startup rather than declaration time.
  app.addHook('onResponse', async (request, reply) => {
    if (reply.statusCode >= 400) return
    const reach = LIST_ROUTES[`${request.method} ${request.routeOptions.url}`]
    if (!reach) return
    const userId = request.user?.id
    if (reach === 'shared') listsChanged({ reach })
    else if (userId !== undefined) listsChanged({ reach, userId })
  })

  // Mobile sleep can kill sockets without cleanly closing server connections.
  // Heartbeats remove these instead of accumulating them.
  const heartbeat = setInterval(() => {
    for (const connection of connections) {
      if (!connection.checkAlive()) {
        connection.terminate()
        connections.delete(connection)
      }
    }
  }, HEARTBEAT_INTERVAL_MS * 2)
  heartbeat.unref()

  app.addHook('onClose', async () => {
    for (const stop of unsubscribe) stop()
    clearInterval(heartbeat)
    for (const connection of connections) connection.close()
    connections.clear()
  })
}
