import { z } from 'zod'
import { conversationStatusSchema, type ConversationMetrics } from './api.js'
import type { AgentConfig } from './agent-config.js'
import type { SillageEvent } from './events.js'
import type { InAppNotification, NotificationKind, NotificationRecordRef } from './notifications.js'
import type { ToolPresentation } from './tools.js'
import type { InterfaceLandmark } from './welcome.js'

/**
 * One WebSocket connection per tab, multiplexed across conversations: the sidebar follows
 * statuses while the main view follows a thread.
 */

/** Beyond this, the expanded explorer consumes more watchers than the machine allows. */
export const MAX_WATCHED_PATHS = 200

const treeScopeSchema = z.enum(['conversation', 'project', 'personal', 'folder', 'project-folder'])
export type TreeScope = z.infer<typeof treeScopeSchema>

/**
 * What a list change touched, named by the data that changed rather than by the views to reread:
 * the server knows what it wrote, the client knows which of its views show it (a card lists its
 * sessions, a project counts them). Shared by the server's event bus and the client's mapping, so
 * neither can name a family the other does not know.
 */
export const LIST_KINDS = [
  /** Sessions and discussions: creation, deletion, title, archive, pin, order, bookmark, card or topic link. */
  'conversations',
  /** Project rows: creation, settings, visibility, order, pin, image. */
  'projects',
  /** Folders attached to a project. */
  'folders',
  /** Board cards and their tags. */
  'cards',
  'topics',
  /** Scheduled tasks and webhook automations, with their runs and deliveries. */
  'schedules',
  /** Personal watches and the project policy they use. */
  'pullRequestWatches',
  'pullRequestPolicies',
  /** Guided reviews of a conversation's changes. */
  'reviewGuides',
  /** Project actions (buttons). */
  'actions',
] as const
export type ListKind = (typeof LIST_KINDS)[number]

export const clientMessageSchema = z.discriminatedUnion('t', [
  z.object({
    t: z.literal('subscribe'),
    conversationId: z.string(),
    afterSeq: z.number().int().min(0),
    bodies: z.literal(1).optional(),
  }),
  z.object({ t: z.literal('unsubscribe'), conversationId: z.string() }),
  /**
   * Directories whose contents the client displays and therefore wants watched on disk. The
   * entire set is declared each time rather than added/removed incrementally: the client knows
   * expanded levels, and a lost delta could leave a directory watched forever or not at all.
   */
  z.object({
    t: z.literal('watch-tree'),
    /**
     * The explorer also works in project view without a conversation: watch the project
     * workspace rather than a thread's directory.
     */
    scope: treeScopeSchema,
    id: z.string(),
    // Bounded because each directory consumes an inotify watcher, a resource counted
    // per user on the host machine.
    paths: z.array(z.string()).max(MAX_WATCHED_PATHS),
  }),
  z.object({ t: z.literal('ping') }),
  /**
   * Is the tab visible, and which push subscription identifies its device? The server sends a
   * toast instead of a system notification to devices where the app is visible. A hidden tab
   * counts as absent.
   */
  z.object({
    t: z.literal('presence'),
    visible: z.boolean(),
    endpoint: z.string().max(2000).nullable(),
  }),
])
export type ClientMessage = z.infer<typeof clientMessageSchema>

/**
 * What a running session is at, in what a list needs to say it: the call under way, with only the
 * arguments that name it, or what it asked for.
 */
export type SessionDoing =
  | { kind: 'tool'; name: string; title?: string; presentation?: ToolPresentation; input: Record<string, string | number>; since: number }
  | { kind: 'asks'; what: 'permission' | 'question' | 'plan' | 'form'; /** What a permission is for. */ toolName?: string; since: number }

export type ServerMessage =
  | {
      t: 'event'
      conversationId: string
      seq: number
      ts: number
      event: SillageEvent
    }
  | {
      t: 'status'
      conversationId: string
      status: z.infer<typeof conversationStatusSchema>
      /**
       * True if a CLI process is still alive for this conversation.
       *
       * Separate from status: an idle conversation may retain its loaded session or let it
       * expire. The next message then requires restarting the CLI and reloading context, useful
       * to know before wondering why the reply is slow.
       */
      warm: boolean
      /**
       * Active background job count for this conversation.
       *
       * Duplicates journal `background.updated` for the same reason as `warm`: the sidebar
       * follows unopened conversations without journals to fold. Process state, never
       * persisted: a cold conversation has no CLI and hence no background work.
       */
      background: number
      /**
       * Armed loop count for this conversation.
       *
       * Duplicates `loops.updated` for the same reason as `background`: the sidebar must
       * distinguish idle conversations from ones that will restart themselves without folding
       * their journals.
       */
      loops: number
      /**
       * Configuration actually used by the session; `null` when cold.
       *
       * Settings the CLI cannot change live remain at launch values until restart, while
       * requested values are already saved and displayed. This reveals when the current turn is
       * not yet using on-screen settings. Sent in full rather than limited to problematic
       * settings because those differ between CLIs; the client compares and reports only
       * differences. Cold sessions have nothing to compare: the next launch uses saved
       * configuration.
       */
      appliedConfig: AgentConfig | null
      /**
       * Latest `seq` worth notifying the reader about, for the same reason as the three
       * preceding fields.
       *
       * Carried by status rather than a dedicated stream: the sidebar cares about turn
       * completion, not every token. When a thread becomes idle it has finished producing
       * output; that is when the unread dot should appear. Following every event would make it
       * blink throughout the reply.
       *
       * Raw journal `seq` is unsuitable: it advances after everyone leaves when sessions cool
       * down or usage reports arrive.
       */
      lastNotableSeq: number
      /**
       * Volume metrics reread from the database on every broadcast.
       *
       * Carried by status for the same reason and cost as `lastNotableSeq`: the conversation
       * row is already read for it. They change at turn completion, when status changes anyway.
       */
      metrics: ConversationMetrics
    }
  /**
   * What a session is at, pushed like `status` to whoever can read it, a moment after it changes.
   * Null between two calls and once the turn is over. Apart from `status`: it changes far more
   * often, and carries nothing read from the database.
   */
  | { t: 'doing'; conversationId: string; doing: SessionDoing | null }
  /**
   * The CLI suggested a conversation title. Push rather than rediscover by refresh: titles
   * arrive after turn completion, so invalidation triggered by that same signal would race
   * them.
   */
  | { t: 'title'; conversationId: string; title: string }
  /** Toast for this visible tab: a decision or a CLI awaiting input elsewhere. */
  | { t: 'notify'; notification: InAppNotification; record?: NotificationRecordRef }
  /**
   * Something this account would be notified about happened away from what it is watching. Sent to
   * every tab of the account, hidden ones included, so each device can play its own sound: sound
   * preferences live per device, and the notification preferences do not gate it.
   */
  | { t: 'chime'; kind: NotificationKind; conversationId: string | null }
  /** This account's decisions changed: the client rereads the list. */
  | { t: 'decisions-changed' }
  /** This account's notification history changed (new, read, resolved): the client rereads it. */
  | { t: 'notifications-changed' }
  /** This account's settings changed outside this tab (the welcome agent applied one): the client rereads them. */
  | { t: 'settings-changed' }
  /**
   * The welcome agent points at a part of the interface (`show_interface`), sent to this account's
   * tabs showing the conversation: the tab highlights it with the caption.
   */
  | { t: 'highlight'; conversationId: string; landmark: InterfaceLandmark; caption: string }
  /**
   * A watched directory changed on disk: the client rereads that level.
   *
   * One path per message, since watches are already amortized server-side: batching would delay
   * quiet directories behind active ones.
   *
   * Catches changes missed by end-of-turn refresh: panel terminals, external editors, or
   * another conversation using the same worktree.
   */
  | { t: 'tree-changed'; scope: TreeScope; id: string; path: string }
  /**
   * The client must reload through paginated REST from its cursor instead of receiving socket
   * deltas: on subscribing it missed more than CATCHUP_THRESHOLD events, or its socket fell so far
   * behind on sending that the server withheld events until the queue drained. `fromSeq` is the
   * cursor it subscribed from or the last `seq` sent before the server held back, `toSeq` the
   * latest it knows was missed.
   */
  | { t: 'catchup'; conversationId: string; fromSeq: number; toSeq: number }
  /**
   * A list changed: the client rereads it.
   *
   * The signal does not describe the change. Deletions, renames, archiving and reordering occur
   * only a few times per minute; rereading gives authoritative state without a delta for every
   * action. `kinds` names what changed when the server knows; absent, or naming a kind the client
   * does not know (a newer server), the client rereads every list. Servers before `kinds` never
   * send it, and clients before it ignore it, so either side may be older.
   */
  | { t: 'lists-changed'; kinds?: ListKind[] }
  | { t: 'pong' }
  | { t: 'error'; code: string; message: string; params?: Record<string, string | number> }

export const CATCHUP_THRESHOLD = 500
export const HEARTBEAT_INTERVAL_MS = 25_000
