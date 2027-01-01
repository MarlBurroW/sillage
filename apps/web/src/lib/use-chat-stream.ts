import { recordPerformance } from './performance-diagnostics'
import { useCallback, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { useQueryClient, type QueryClient } from '@tanstack/react-query'
import type { AgentConfig, ConversationDto, ConversationStatus, SillageEvent } from '@sillage/protocol'
import { applyEvent, emptyChatState, isAwaitingUser, type ChatState } from './chat-fold'
import { fetchJournal, type JournalPage } from './conversations'
import { wsClient } from './ws-client'
import { translate } from './i18n'
import { ApiRequestError } from './api'
import { fetchThreadPage, joinThreadPage } from './thread-pages'
import { copyState, keepThread, threadSnapshotKey, type ThreadSnapshot } from './cache-budget'
import { keptThread } from './local-store'
import { currentAccount } from './persisted-map'
import { liveSeq, liveStatus, useLiveSeq, useLiveStatus } from './conversation-status'
import { isThreadBehind, followers, pendingThreadUpdate, type FollowedThread } from './thread-return'
import { atNextBeat, leaveBeat } from './thread-beat'
import { queryKeys } from './query-keys'

/**
 * Threads followed live in this tab, by each view that shows them. Another view of one of them
 * starts from where it stands: a session opened from its card has nothing to fetch nor wait for.
 */
function followedThread(conversationId: string | undefined): FollowedThread | null {
  for (const read of followers.get(conversationId ?? '') ?? []) {
    const thread = read()
    if (thread) return thread
  }
  return null
}

/** Beyond this many missed events, the server sends the rows they changed rather than each of them. */
const FAR_BEHIND = 500
/** The device answers in a few milliseconds; past this, the server is asked without it. */
const DEVICE_READ_MS = 150
const RETRY_MS = 2_000
const MAX_RETRY_MS = 30_000

/** What a conversation opens on, before anything is asked: another view of it, or how it was left. */
interface Opening {
  id: string | undefined
  thread: FollowedThread | null
  /** Followed live by another view: nothing is missing from it. */
  shared: boolean
}

function openingOf(client: QueryClient, id: string | undefined): Opening {
  const shared = followedThread(id)
  const kept = id && !shared ? client.getQueryData<ThreadSnapshot>(threadSnapshotKey(id)) : undefined
  return { id, thread: shared ?? kept ?? null, shared: shared !== null }
}

export interface ChatStream {
  state: ChatState
  status: ConversationStatus
  /** The server can be counted on: false once a lost connection lasts (`WsClient.reachable`). */
  connected: boolean
  /** A CLI process is still running for this conversation. Null while unknown. */
  warm: boolean | null
  /**
   * Configuration actually used by the CLI, `null` before startup or the first status push. Differs
   * from saved settings while a setting that cannot change live awaits a restart.
   */
  appliedConfig: AgentConfig | null
  /**
   * The initial view is not ready for placement. Older history has a separate loading state;
   * a prepared projection can reveal recent turns without folding the whole journal.
   */
  loading: boolean
  /**
   * The server confirmed what is shown. False over a thread kept from an earlier visit until it has
   * caught up: a turn or a question it left open may be long over, so neither may be acted upon.
   */
  confirmed: boolean
  /** Opened on what this page already held: shown at once, with nothing to fade in. */
  instant: boolean
  error: string | null
  hasMore: boolean
  loadingOlder: boolean
  loadOlder: () => Promise<void>
}

export function useChatStream(
  conversationId: string | undefined,
  initialStatus: ConversationStatus,
  lastNotableSeq = 0,
): ChatStream {
  const queryClient = useQueryClient()
  const [opening, setOpening] = useState(() => openingOf(queryClient, conversationId))
  const [state, setState] = useState<ChatState>(() => opening.thread?.state ?? emptyChatState())
  // A tile and the conversation opened over it must agree from the first frame. Its cached
  // detail can still say "running" after the status stream has announced an interruption.
  const status = useLiveStatus(conversationId ?? '') ?? initialStatus
  const notable = Math.max(lastNotableSeq, useLiveSeq(conversationId ?? ''))
  const [warm, setWarm] = useState<boolean | null>(null)
  const [appliedConfig, setAppliedConfig] = useState<AgentConfig | null>(null)
  const [loading, setLoading] = useState(opening.thread === null)
  // A working socket does not guarantee that the history endpoint is reachable.
  // Show the saved copy after a failed read, keeping its requests disabled.
  const [confirmation, setConfirmation] = useState<'pending' | 'offline' | 'confirmed'>(opening.shared ? 'confirmed' : 'pending')
  const confirmed = confirmation === 'confirmed'
  const [error, setError] = useState<string | null>(null)
  const [hasMore, setHasMore] = useState(opening.thread?.hasMore ?? false)
  const [loadingOlder, setLoadingOlder] = useState(false)
  const connected = useSyncExternalStore(wsClient.onReachable, () => wsClient.reachable)
  const older = useRef<() => Promise<void>>(async () => {})
  const loadOlder = useCallback(() => older.current(), [])

  // The page is not remounted between conversations. Changed during rendering, not in an effect: no
  // frame may show one conversation's thread under another's title, and the kept thread is there
  // from the first one.
  if (opening.id !== conversationId) {
    const next = openingOf(queryClient, conversationId)
    setOpening(next)
    setState(next.thread?.state ?? emptyChatState())
    setWarm(null)
    setAppliedConfig(null)
    setLoading(next.thread === null)
    setConfirmation(next.shared ? 'confirmed' : 'pending')
    setError(null)
    setHasMore(next.thread?.hasMore ?? false)
    setLoadingOlder(false)
  }

  // Before paint, and before the page's own layout effects: placing the thread at a remembered
  // message may ask at once for the pages that hold it.
  useLayoutEffect(() => {
    if (!opening.id) return
    const id = opening.id

    const controller = new AbortController()
    const { signal } = controller
    // Read again: events may have arrived while this render was prepared.
    const shared = followedThread(id)
    const snapshot = shared ?? opening.thread
    // Keep replay state local to this subscription: a late callback from the old
    // conversation must never edit the new conversation's cursor or pending events.
    let currentState = snapshot ? copyState(snapshot.state) : emptyChatState()
    let pending: JournalPage = []
    let replay: Promise<void> | null = null
    let subscription: { active: boolean; stop: () => void } | null = null
    // Coalesced deltas retain their first seq. The examined cursor can be further
    // ahead than state.lastSeq, and must also exclude those fragments from live replay.
    let cursor = snapshot?.cursor ?? 0
    let before = snapshot?.before ?? Number.MAX_SAFE_INTEGER
    let more = snapshot?.hasMore ?? false
    let initialized = !!snapshot
    /** The cursor of what is kept for the next visit. */
    let keptCursor = shared ? -1 : cursor
    let failures = 0
    let retry: ReturnType<typeof setTimeout> | undefined
    recordPerformance('thread-open', { cached: Number(!!snapshot) })
    if (shared) {
      setState(currentState)
      setConfirmation('confirmed')
    }

    const apply = (entries: JournalPage, readThrough: number) => {
      if (signal.aborted) return
      for (const { seq, ts, event } of entries) {
        if (seq <= cursor) continue
        currentState = applyEvent(currentState, seq, ts, event)
        cursor = seq
      }
      cursor = Math.max(cursor, readThrough)
      setState(currentState)
    }

    const reader = currentAccount()
    /** Leaves the thread as it stands for its next opening. Nothing of a session that ended, nor for the next account. */
    const keep = () => {
      if (!initialized || cursor === keptCursor || currentAccount() !== reader || queryClient.getQueryData(queryKeys.auth.me()) === null) return null
      keptCursor = cursor
      return keepThread(queryClient, id, { state: currentState, cursor, before, hasMore: more })
    }

    const flush = () => {
      leaveBeat(flush)
      if (pending.length === 0) return
      apply(pending, cursor)
      pending = []
    }

    const stopSubscription = () => {
      if (!subscription) return
      subscription.active = false
      subscription.stop()
      subscription = null
    }

    /** Catches up from the cursor: event by event, or by changed rows after a long absence. */
    const catchUp = async () => {
      const request = snapshot && cursor === snapshot.cursor && liveStatus(id) !== 'running' && pendingThreadUpdate(snapshot)
      if (request) {
        const updated = await request
        if (signal.aborted) return
        if (updated && updated.cursor >= liveSeq(id) && liveStatus(id) !== 'running') {
          currentState = copyState(updated.state)
          ;({ cursor, before, hasMore: more } = updated)
          setHasMore(more)
          setState(currentState)
          return
        }
      }
      const listed = queryClient.getQueryData<ConversationDto[]>(queryKeys.conversations.visible())?.find((entry) => entry.id === id)
      if (Math.max(liveSeq(id), listed?.lastSeq ?? 0) - cursor > FAR_BEHIND) {
        try {
          const page = await fetchThreadPage(id, signal, 0, cursor)
          if (signal.aborted) return
          currentState = joinThreadPage(currentState, page)
          cursor = page.cursor
          if (page.reset) {
            before = page.before
            more = page.hasMore
            setHasMore(more)
          }
          setState(currentState)
          return
        } catch (err) {
          if (signal.aborted || !(err instanceof ApiRequestError) || ![404, 503].includes(err.status)) throw err
        }
      }
      await fetchJournal(id, cursor, apply, signal)
    }

    const loadFromRest = (history = false): Promise<void> => {
      if (signal.aborted) return Promise.resolve()
      if (replay) return replay
      clearTimeout(retry)

      // Live events with larger seqs would hide missing historical entries behind
      // the idempotence guard. Stop this subscription during REST; the journal keeps
      // new events and the next subscription replays them after the completed cursor.
      stopSubscription()
      flush()
      const started = performance.now()
      let again = false
      replay = (async () => {
        try {
          if (history || !initialized) {
            try {
              const page = await fetchThreadPage(id, signal, history ? before : undefined, history ? cursor : undefined)
              if (signal.aborted) return
              currentState = history ? joinThreadPage(currentState, page) : page.state
              cursor = page.cursor
              before = page.before
              more = page.hasMore
              setHasMore(more)
              setState(currentState)
              initialized = true
            } catch (err) {
              if (signal.aborted || history || (err instanceof ApiRequestError && ![404, 503].includes(err.status))) throw err
              // Older servers and unavailable disposable projections retain the journal path.
              await fetchJournal(id, cursor, apply, signal)
              initialized = true
            }
          } else {
            await catchUp()
          }
          if (signal.aborted) return

          // Active reading state is independent of this evictable return-to-thread cache.
          keptCursor = -1
          const kept = keep()
          recordPerformance(history ? 'thread-history' : 'thread-ready', { ms: performance.now() - started, items: currentState.items.length, cursor, bytes: kept?.bytes ?? 0, cacheBytes: kept?.retained ?? 0 })
          failures = 0
          setError(null)
          setLoading(false)
          setConfirmation('confirmed')
        } catch (err) {
          if (signal.aborted) return
          recordPerformance('thread-error', { ms: performance.now() - started })
          const unreachable = !(err instanceof ApiRequestError)
          again = unreachable || err.status >= 500
          failures += 1
          if (!history) setConfirmation(previous => previous === 'pending' ? 'offline' : previous)
          // A server out of reach is said once, by the page: a thread already here only stays as it is.
          if (history || !initialized || !unreachable) setError(unreachable ? translate(history || initialized ? 'journal.content.error' : 'journal.unreachable') : err.message)
          setLoading(false)
        } finally {
          replay = null
          if (!signal.aborted) setLoadingOlder(false)
          if (!signal.aborted) subscribeLive()
          if (!signal.aborted && again) retry = setTimeout(() => void loadFromRest(), Math.min(RETRY_MS * 2 ** (failures - 1), MAX_RETRY_MS))
        }
      })()
      return replay
    }

    function subscribeLive() {
      const live = { active: true, stop: () => {} }
      subscription = live
      let subscribing = true
      let hasConnected = false
      wsClient.setCursor(id, cursor)
      live.stop = wsClient.subscribe(id, cursor, {
        onEvent: (seq: number, ts: number, event: SillageEvent) => {
          if (!live.active || signal.aborted || seq <= cursor) return
          const received = pending.at(-1)?.seq ?? cursor
          if (seq <= received) return
          // A jump can be compacted history or a late frame from the previous
          // subscription. REST resolves either case before newer state hides the gap.
          if (seq > received + 1) {
            void loadFromRest()
            return
          }
          // Fold unknown message IDs directly, even with older pages unloaded. Refetching first made
          // every send in a long conversation wait for a REST round trip, and for the projection to
          // catch up with the event just journaled: seconds on Windows, where SQLite writes are
          // slow. A new row for a genuinely new message lands at the same position as the server's,
          // and `mergeThreadPage` drops the rare duplicate when an omitted old message reappears.
          pending.push({ seq, ts, event })
          if (event.type === 'agent.notice' && event.code === 'antigravity_account_signed_out') {
            void queryClient.invalidateQueries({ queryKey: queryKeys.agentAccounts.ofAgent('antigravity') })
            void queryClient.invalidateQueries({ queryKey: queryKeys.agents.ofAgent('antigravity') })
            void queryClient.invalidateQueries({ queryKey: queryKeys.usage.ofAgent('antigravity') })
          }
          atNextBeat(flush)
        },
        onStatus: (_next, isWarm, applied) => {
          if (!live.active || signal.aborted) return
          setWarm(isWarm)
          setAppliedConfig(applied)
        },
        onTitle: () => {
          if (!live.active || signal.aborted) return
          // The title belongs to the conversation row, not the log: reread both sidebar and header.
          void queryClient.invalidateQueries({ queryKey: queryKeys.conversation.detail(id) })
          void queryClient.invalidateQueries({ queryKey: queryKeys.conversations.root() })
        },
        onCatchupNeeded: () => {
          if (live.active) void loadFromRest()
        },
        onConnectionChange: (isConnected) => {
          if (!live.active || signal.aborted) return
          // The first subscription already follows REST; reconnects need a new catch-up, and so does
          // a connection found after a load that failed for want of one.
          if (isConnected && (hasConnected || (failures > 0 && !subscribing))) void loadFromRest()
          if (isConnected) hasConnected = true
        },
      })
      subscribing = false
    }

    older.current = () => {
      if (!more || signal.aborted) return Promise.resolve()
      setLoadingOlder(true)
      // Not the catch-up in progress, which brings no older page.
      return replay ? replay.then(() => { if (!signal.aborted) setLoadingOlder(true); return loadFromRest(true) }) : loadFromRest(true)
    }

    /** What another view can start from: nothing while events are missing, or may be. */
    const read = () => {
      if (!subscription?.active || replay || failures > 0 || !wsClient.connected) return null
      let thread = copyState(currentState)
      for (const { seq, ts, event } of pending) thread = applyEvent(thread, seq, ts, event)
      return { state: thread, cursor: pending.at(-1)?.seq ?? cursor, before, hasMore: more }
    }
    const views = followers.get(id) ?? new Set()
    followers.set(id, views.add(read))

    const fromDevice = async () => {
      const kept = await Promise.race([keptThread(id), new Promise<null>((resolve) => setTimeout(() => resolve(null), DEVICE_READ_MS))])
      if (signal.aborted) return
      if (kept) {
        currentState = copyState(kept.state)
        ;({ cursor, before, hasMore: more } = kept)
        keptCursor = cursor
        initialized = true
        setHasMore(more)
        setState(currentState)
        setLoading(false)
      }
      await loadFromRest()
    }

    // A page about to be suspended may never run again: what it followed is kept now.
    const leave = () => {
      if (document.visibilityState !== 'hidden') return
      flush()
      keep()
    }
    document.addEventListener('visibilitychange', leave)

    if (shared) subscribeLive()
    else if (snapshot) void loadFromRest()
    else void fromDevice()
    return () => {
      document.removeEventListener('visibilitychange', leave)
      clearTimeout(retry)
      views.delete(read)
      if (views.size === 0) followers.delete(id)
      controller.abort()
      stopSubscription()
      leaveBeat(flush)
      for (const { seq, ts, event } of pending) {
        currentState = applyEvent(currentState, seq, ts, event)
        cursor = seq
      }
      pending = []
      // After the next screen is drawn: weighing a long thread takes a few milliseconds.
      setTimeout(keep)
    }
  }, [opening, queryClient])

  // Don't place an obsolete last message, then scroll to a different one when the
  // journal answers. Offline, the device copy is still the best available version.
  const waiting = confirmation === 'pending' && !loading && !error && connected
    && isThreadBehind(state, opening.thread?.cursor ?? state.lastSeq, notable, status)
  // A turn the kept thread left running is believed only when the lists say so too.
  const believed = confirmed || status === 'running' || status === 'awaiting_input'
  const shown = useMemo(() => waiting ? emptyChatState() : believed || !state.turnRunning ? state : { ...state, turnRunning: false }, [waiting, believed, state])

  return {
    state: shown,
    status: confirmed ? reconcileStatus(status, state) : status,
    connected,
    warm,
    appliedConfig,
    loading: loading || waiting,
    confirmed,
    instant: opening.thread !== null,
    error, hasMore, loadingOlder, loadOlder,
  }
}

/**
 * Reconcile pushed status with the log (invariant I2). The log can add activity, never remove it:
 * an open prompt or running turn takes precedence over a delayed status, but an apparently idle log
 * must not override the server. It previously converted every pushed `running` to `idle`: sidebar
 * activity remained visible while the header and composer appeared idle. Server status is
 * persisted, pushed at each transition, snapshotted on subscription, and reset to `interrupted` at
 * daemon startup after abrupt shutdown. There is no reason to contradict it.
 */
function reconcileStatus(pushed: ConversationStatus, state: ChatState): ConversationStatus {
  if (state.items.some(isAwaitingUser)) return 'awaiting_input'
  if (state.turnRunning) return 'running'
  return pushed
}
