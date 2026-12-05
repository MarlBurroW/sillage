import { basename } from 'node:path'
import type { Db } from '@sillage/db'
import {
  NOTIFICATION_MAX_ATTACHMENT_BYTES,
  NOTIFICATION_MAX_ATTACHMENTS,
  NOTIFICATION_MAX_MARKDOWN_CHARS,
  NOTIFICATIONS_PATH,
  notificationPath,
  type AttachmentDto,
  type ConversationStatus,
  type InAppNotification,
  type NotificationAction,
  type NotificationActionResult,
  type NotificationDto,
  type NotificationKind,
  type NotificationMuteDto,
  type NotificationPageDto,
  type NotificationRecordRef,
  type NotificationSource,
  type PushPayload,
} from '@sillage/protocol'
import type { AttachmentStore } from '../attachments/store.js'
import type { PushService } from '../push/push-service.js'
import { readUserSettings } from '../settings/user-settings.js'
import {
  getNotification,
  isMuted,
  listMutes,
  listNotifications,
  markNotificationsRead,
  notificationInbox,
  purgeNotifications,
  recordActionResult,
  recordNotification,
  resolveNotifications,
  setMute,
} from './store.js'

/** System notifications show at most two buttons where they show any (Chrome's `Notification.maxActions`). */
const PUSH_ACTIONS = 2

/** A file sent with a notification: read by the producer, copied into Sillage when sent. */
export interface NotificationFile {
  filename: string
  content: Buffer
}

/** Rich content over the limits: the producer hears why and nothing is sent. */
export class NotificationContentError extends Error {}

/** Checks rich content against the limits before anything is kept or sent. */
export function checkNotificationContent(content: { markdown?: string; attachments?: NotificationFile[] }): void {
  if (content.markdown && content.markdown.length > NOTIFICATION_MAX_MARKDOWN_CHARS) {
    throw new NotificationContentError(`The text is ${content.markdown.length} characters long; the limit is ${NOTIFICATION_MAX_MARKDOWN_CHARS}.`)
  }
  const files = content.attachments ?? []
  if (files.length > NOTIFICATION_MAX_ATTACHMENTS) {
    throw new NotificationContentError(`${files.length} files attached; the limit is ${NOTIFICATION_MAX_ATTACHMENTS}.`)
  }
  for (const file of files) {
    if (file.content.byteLength === 0) throw new NotificationContentError(`${file.filename} is empty.`)
    if (file.content.byteLength > NOTIFICATION_MAX_ATTACHMENT_BYTES) {
      throw new NotificationContentError(`${file.filename} is larger than ${NOTIFICATION_MAX_ATTACHMENT_BYTES / 1024 / 1024} MB.`)
    }
  }
}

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
  /** Rich text for the history, in Markdown; `push.body` stays the plain line. */
  markdown?: string
  /** Files copied with the notification, each recipient its own copy (see `checkNotificationContent`). */
  attachments?: NotificationFile[]
}

/** Routes notifications: toast on devices with the app visible, system notification on others, never both on the same device, and nothing when the conversation is being viewed. Accounts may disable each kind. Filter here rather than in the service worker: Safari requires every push to display a notification and unsubscribes apps that suppress them. */
export class Notifications {
  private presence: Presence | null = null

  constructor(
    private readonly db: Db,
    private readonly push: PushService,
    /** Where notification files go; without it (tests), files are dropped and the text still goes. */
    private readonly attachments?: Pick<AttachmentStore, 'save' | 'removeForNotification'>,
  ) {}

  setPresence(presence: Presence): void {
    this.presence = presence
  }

  decisionsChanged(userId: string): void {
    this.presence?.decisionsChanged(userId)
  }

  async dispatch(userId: string, notification: OutgoingNotification): Promise<void> {
    checkNotificationContent(notification)
    const presence = this.presence
    // Someone watching the conversation was told nothing, so there is nothing to keep either.
    if (notification.conversationId && presence?.watchesVisibly(notification.conversationId, userId)) return
    // Kept before the account's switches: they decide what interrupts, not what the history holds.
    const kept = notification.source ? await this.keep(userId, notification, notification.source) : null
    // A source the account silenced is kept for the history and interrupts nothing, sound included.
    if (notification.source && isMuted(this.db, userId, notification.source)) return
    const id = kept?.id ?? null
    const actions = id ? notification.actions ?? [] : []
    // Before the account's notification switches: sounds have their own, per device.
    presence?.chime?.(userId, notification.kind, notification.conversationId ?? null)
    if (!readUserSettings(this.db, userId).notifications[notification.kind]) return
    if (notification.toast) presence?.toast(userId, notification.toast, kept ? { id: kept.id, actions, attachments: kept.attachments } : undefined)
    // A push stays plain text: the service worker has no session to fetch a file with. A message
    // whose producer pointed at the Notifications space opens on itself there, now that it has an ID.
    const push: PushPayload = id
      ? {
          ...notification.push,
          ...(notification.push.url === NOTIFICATIONS_PATH ? { url: notificationPath(id) } : {}),
          notificationId: id,
          ...(actions.length ? { actions: pushActions(actions) } : {}),
        }
      : notification.push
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

  mutes(userId: string): NotificationMuteDto[] {
    return listMutes(this.db, userId)
  }

  /** Silences or restores a source; Activity rereads, since its rows follow the mutes. */
  setMute(userId: string, source: NotificationSource, muted: boolean): void {
    if (setMute(this.db, userId, source, muted)) this.presence?.notificationsChanged?.(userId)
  }

  private async keep(userId: string, notification: OutgoingNotification, source: NotificationSource): Promise<{ id: string; attachments: AttachmentDto[] } | null> {
    let id: string
    try {
      const recorded = recordNotification(this.db, userId, {
        kind: notification.kind,
        source,
        projectId: notification.projectId ?? null,
        tag: notification.push.tag,
        title: notification.push.title,
        body: notification.push.body,
        url: notification.push.url,
        data: notification.toast ?? null,
        actions: notification.actions ?? [],
        markdown: notification.markdown ?? null,
      })
      id = recorded.id
      // A repeat replaces the content it merges into, files included.
      if (recorded.merged) await this.attachments?.removeForNotification(id)
    } catch (err) {
      // A history that failed to record must not swallow the toast and push themselves.
      process.stderr.write(`[notifications] not kept for ${userId}: ${err instanceof Error ? err.message : String(err)}\n`)
      return null
    }
    const files: AttachmentDto[] = []
    for (const file of notification.attachments ?? []) {
      try {
        // `basename`: a name is shown and downloaded, never a path into someone's tree.
        const saved = await this.attachments?.save({ userId, notificationId: id, filename: basename(file.filename).slice(0, 200) || 'file', content: file.content })
        if (saved) files.push(saved)
      } catch (err) {
        // A full disk loses the file, not the notification.
        process.stderr.write(`[notifications] file ${file.filename} not kept for ${userId}: ${err instanceof Error ? err.message : String(err)}\n`)
      }
    }
    this.presence?.notificationsChanged?.(userId)
    return { id, attachments: files }
  }
}

/** Buttons as the service worker shows them: Sillage's labels by name, a decision's options as they are. */
function pushActions(actions: NotificationAction[]): NonNullable<PushPayload['actions']> {
  return actions.slice(0, PUSH_ACTIONS).map((action) => {
    if (action.kind === 'reply') return { id: action.id, text: action.option }
    return action.label ? { id: action.id, label: action.label } : { id: action.id, text: action.text }
  })
}
