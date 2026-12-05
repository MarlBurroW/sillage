import type { Db } from '@sillage/db'
import type {
  ConversationStatus,
  InAppNotification,
  NotificationAction,
  NotificationActionResult,
  NotificationDto,
  NotificationKind,
  NotificationPageDto,
  NotificationRecordRef,
  NotificationSource,
  PushPayload,
} from '@sillage/protocol'
import type { PushService } from '../push/push-service.js'
import { readUserSettings } from '../settings/user-settings.js'
import {
  getNotification,
  listNotifications,
  markNotificationsRead,
  notificationInbox,
  purgeNotifications,
  recordActionResult,
  recordNotification,
  resolveNotifications,
} from './store.js'

/** System notifications show at most two buttons where they show any (Chrome's `Notification.maxActions`). */
const PUSH_ACTIONS = 2

/** Open-tab state known only by the WebSocket hub: visibility, viewed content and the push subscription corresponding to each device. */
export interface Presence {
  /** Push subscriptions for devices where this account's application is visible. */
  visibleEndpoints(userId: string): Set<string>
  /** A visible tab belonging to this account is viewing this conversation. */
  watchesVisibly(conversationId: string, userId: string): boolean
  /** One toast per visible tab belonging to this account, with the record its buttons act on. */
  toast(userId: string, notification: InAppNotification, record?: NotificationRecordRef): void
  /** This account's decisions changed: its tabs reload the list. */
  decisionsChanged(userId: string): void
  /** This account's notification history changed: its tabs reload Activity's rows and the history. */
  notificationsChanged?(userId: string): void
  /** Every tab of this account, visible or not: each device decides whether to play a sound. */
  chime?(userId: string, kind: NotificationKind, conversationId: string | null): void
}

export interface OutgoingNotification {
  kind: NotificationKind
  push: PushPayload
  /** Absent: no toast, only a system notification (turn completion). */
  toast?: InAppNotification
  /** Target conversation: suppress notifications when it is already being viewed. */
  conversationId?: string
  /**
   * What the notification is about, for the history: repeats merge under `push.tag`, the source
   * resolves it once settled, and its type decides whether Activity lists it as a row. Null keeps
   * nothing: only turn completions, which Activity's unread section already shows.
   */
  source: NotificationSource | null
  projectId?: string | null
  /** Buttons, kept with the notification: only a kept one can carry them. */
  actions?: NotificationAction[]
}

/** Routes notifications: toast on devices with the app visible, system notification on others, never both on the same device, and nothing when the conversation is being viewed. Accounts may disable each kind. Filter here rather than in the service worker: Safari requires every push to display a notification and unsubscribes apps that suppress them. */
export class Notifications {
  private presence: Presence | null = null

  constructor(
    private readonly db: Db,
    private readonly push: PushService,
  ) {}

  setPresence(presence: Presence): void {
    this.presence = presence
  }

  decisionsChanged(userId: string): void {
    this.presence?.decisionsChanged(userId)
  }

  async dispatch(userId: string, notification: OutgoingNotification): Promise<void> {
    const presence = this.presence
    // Someone watching the conversation was told nothing, so there is nothing to keep either.
    if (notification.conversationId && presence?.watchesVisibly(notification.conversationId, userId)) return
    // Kept before the account's switches: they decide what interrupts, not what the history holds.
    const id = notification.source ? this.keep(userId, notification, notification.source) : null
    const actions = id ? notification.actions ?? [] : []
    // Before the account's notification switches: sounds have their own, per device.
    presence?.chime?.(userId, notification.kind, notification.conversationId ?? null)
    if (!readUserSettings(this.db, userId).notifications[notification.kind]) return
    if (notification.toast) presence?.toast(userId, notification.toast, id ? { id, actions } : undefined)
    const push: PushPayload = id ? { ...notification.push, notificationId: id, ...(actions.length ? { actions: pushActions(actions) } : {}) } : notification.push
    await this.push.notify(userId, push, { except: presence?.visibleEndpoints(userId) })
  }

  /** The source was settled: its open notifications leave Activity and show as resolved in the history. */
  resolve(source: NotificationSource, kind?: NotificationKind): void {
    try {
      for (const userId of resolveNotifications(this.db, source, kind)) this.presence?.notificationsChanged?.(userId)
    } catch (err) {
      process.stderr.write(`[notifications] ${source.type} ${source.id} not resolved: ${err instanceof Error ? err.message : String(err)}\n`)
    }
  }

  /**
   * A conversation's notifications follow its status: a request is settled once the session no
   * longer waits for anyone (answered here, on another device or in the CLI), a usage limit once a
   * turn runs again. Waiting means `awaiting_input`, the test Activity's waiting section uses, so a
   * question the agent asked without stopping (Codex's non-blocking ones) settles like it.
   */
  conversationStatus(conversationId: string, status: ConversationStatus): void {
    const source: NotificationSource = { type: 'conversation', id: conversationId }
    if (status !== 'awaiting_input') this.resolve(source, 'cliRequest')
    if (status === 'running') this.resolve(source, 'usageLimit')
  }

  list(userId: string, cursor: string | null): NotificationPageDto {
    return listNotifications(this.db, userId, cursor)
  }

  inbox(userId: string): NotificationDto[] {
    return notificationInbox(this.db, userId)
  }

  get(userId: string, id: string): NotificationDto | null {
    return getNotification(this.db, userId, id)
  }

  /** A button acted: its result replaces the buttons on every tab of the account. */
  acted(userId: string, id: string, result: NotificationActionResult): void {
    recordActionResult(this.db, userId, id, result)
    this.presence?.notificationsChanged?.(userId)
  }

  markRead(userId: string, ids: string[] | 'all'): void {
    if (markNotificationsRead(this.db, userId, ids)) this.presence?.notificationsChanged?.(userId)
  }

  purge(): number {
    return purgeNotifications(this.db)
  }

  private keep(userId: string, notification: OutgoingNotification, source: NotificationSource): string | null {
    try {
      const id = recordNotification(this.db, userId, {
        kind: notification.kind,
        source,
        projectId: notification.projectId ?? null,
        tag: notification.push.tag,
        title: notification.push.title,
        body: notification.push.body,
        url: notification.push.url,
        data: notification.toast ?? null,
        actions: notification.actions ?? [],
      })
      this.presence?.notificationsChanged?.(userId)
      return id
    } catch (err) {
      // A history that failed to record must not swallow the toast and push themselves.
      process.stderr.write(`[notifications] not kept for ${userId}: ${err instanceof Error ? err.message : String(err)}\n`)
      return null
    }
  }
}

/** Buttons as the service worker shows them: Sillage's labels by name, a decision's options as they are. */
function pushActions(actions: NotificationAction[]): NonNullable<PushPayload['actions']> {
  return actions.slice(0, PUSH_ACTIONS).map((action) => action.kind === 'reply' ? { id: action.id, text: action.option } : { id: action.id, label: action.label })
}
