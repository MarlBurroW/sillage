import { basename } from 'node:path'
import type { Db } from '@sillage/db'
import {
  NOTIFICATION_MAX_ATTACHMENT_BYTES,
  NOTIFICATION_MAX_ATTACHMENTS,
  NOTIFICATION_MAX_MARKDOWN_CHARS,
  NOTIFICATIONS_PATH,
  featureOn,
  notificationPath,
  toastPrefs,
  type AttachmentDto,
  type ConversationStatus,
  type DeleteNotificationsBody,
  type InterfaceLandmark,
  type InAppNotification,
  type MarkNotificationsReadBody,
  type NotificationAction,
  type NotificationActionResult,
  type NotificationDetailDto,
  type NotificationDto,
  type NotificationKind,
  type NotificationMuteDto,
  type NotificationPageDto,
  type NotificationSenderDto,
  type NotificationSource,
  type PushPayload,
} from '@sillage/protocol'
import type { AttachmentStore } from '../attachments/store.js'
import type { PushService } from '../push/push-service.js'
import { PresencePort, type Presence } from './presence.js'
import { readUserSettings } from '../settings/user-settings.js'
import {
  countFromSource,
  deleteNotificationRows,
  getNotification,
  isMuted,
  listMutes,
  listNotifications,
  listSenders,
  markNotificationsRead,
  notificationInbox,
  notificationsToDelete,
  purgeNotifications,
  recordActionResult,
  recordNotification,
  resolveNotifications,
  setMute,
  type NotificationListScope,
} from './store.js'
import { Refusal } from '../errors.js'
import { subsystemLogger, type Logger } from '../logging/logger.js'
import { waitingCount } from './waiting.js'

/** System notifications show at most two buttons where they show any (Chrome's `Notification.maxActions`). */
const PUSH_ACTIONS = 2

/** A file sent with a notification: read by the producer, copied into Sillage when sent. */
export interface NotificationFile {
  filename: string
  content: Buffer
}

/** Rich content over the limits: the producer hears why and nothing is sent. */
export class NotificationContentError extends Refusal {}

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
  /** Where notification files go; without it (tests), files are dropped and the text still goes. */
  private readonly attachments?: Pick<AttachmentStore, 'save' | 'removeForNotification'>
  private readonly presence: Presence
  private readonly logger: Logger

  constructor(
    private readonly db: Db,
    private readonly push: PushService,
    options: {
      attachments?: Pick<AttachmentStore, 'save' | 'removeForNotification'>
      /** Open tabs, which the WebSocket hub fills (`PresencePort`); absent in tests, where nobody is present. */
      presence?: Presence
      logger?: Logger
    } = {},
  ) {
    this.attachments = options.attachments
    this.presence = options.presence ?? new PresencePort()
    this.logger = options.logger ?? subsystemLogger('notifications')
  }

  decisionsChanged(userId: string): void {
    this.presence.decisionsChanged(userId)
  }

  settingsChanged(userId: string): void {
    this.presence.settingsChanged?.(userId)
  }

  /** Tabs that showed it: zero when the person has no window on the conversation. */
  highlight(userId: string, conversationId: string, landmark: InterfaceLandmark, caption: string): number {
    return this.presence.highlight?.(userId, conversationId, landmark, caption) ?? 0
  }

  async dispatch(userId: string, notification: OutgoingNotification): Promise<void> {
    checkNotificationContent(notification)
    const presence = this.presence
    // Someone watching the conversation was told nothing, so there is nothing to keep either.
    if (notification.conversationId && presence.watchesVisibly(notification.conversationId, userId)) return
    // Kept before the account's switches: they decide what interrupts, not what the history holds.
    const kept = notification.source ? await this.keep(userId, notification, notification.source) : null
    // A source the account silenced is kept for the history and interrupts nothing, sound included.
    if (notification.source && isMuted(this.db, userId, notification.source)) return
    const id = kept?.id ?? null
    const actions = id ? notification.actions ?? [] : []
    // Before the account's notification switches: sounds have their own, per device.
    presence.chime?.(userId, notification.kind, notification.conversationId ?? null)
    // Two switches per kind: the toast in the open app, and the push on the account's other devices.
    const settings = readUserSettings(this.db, userId)
    if (notification.toast && toastPrefs(settings)[notification.kind]) presence.toast(userId, notification.toast, kept ? { id: kept.id, actions, attachments: kept.attachments } : undefined)
    // The account switched its devices' notifications off altogether (`features.ts`).
    if (!settings.notifications[notification.kind] || !featureOn(settings, 'phoneNotifications')) return
    // A push stays plain text: the service worker has no session to fetch a file with. A message
    // whose producer pointed at the Notifications space opens on itself there, now that it has an ID.
    // A repeat carries its row's tag, so a device replaces what it shows instead of stacking copies.
    // Each one also brings the icon's number up to date, whatever it announces.
    const badge = waitingCount(this.db, userId)
    const push: PushPayload = kept
      ? {
          ...notification.push,
          badge,
          tag: kept.tag,
          ...(notification.push.url === NOTIFICATIONS_PATH ? { url: notificationPath(kept.id) } : {}),
          notificationId: kept.id,
          ...(actions.length ? { actions: pushActions(actions) } : {}),
        }
      : { ...notification.push, badge }
    await this.push.notify(userId, push, { except: presence.visibleEndpoints(userId) })
  }

  /** The source was settled: its open notifications leave Activity and show as resolved in the history. */
  resolve(source: NotificationSource, kind?: NotificationKind): void {
    try {
      for (const userId of resolveNotifications(this.db, source, kind)) this.presence.notificationsChanged?.(userId)
    } catch (err) {
      this.logger.warn({ err, source }, 'notifications not resolved')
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

  list(userId: string, cursor: string | null, scope?: NotificationListScope): NotificationPageDto {
    return listNotifications(this.db, userId, cursor, scope)
  }

  /** Who the account's messages come from, with what is left of each. */
  senders(userId: string): NotificationSenderDto[] {
    return listSenders(this.db, userId)
  }

  inbox(userId: string): NotificationDto[] {
    return notificationInbox(this.db, userId)
  }

  get(userId: string, id: string): NotificationDto | null {
    return getNotification(this.db, userId, id)
  }

  /** One notification for its page, with how many listed messages its source sent. */
  detail(userId: string, id: string): NotificationDetailDto | null {
    const notification = getNotification(this.db, userId, id)
    return notification ? { ...notification, sameSource: countFromSource(this.db, userId, notification.source) } : null
  }

  /** Deletes messages from the account's list, files first: once a row is gone, its files no longer name it. */
  async delete(userId: string, target: DeleteNotificationsBody): Promise<number> {
    const ids = notificationsToDelete(this.db, userId, target)
    for (const id of ids) await this.attachments?.removeForNotification(id)
    const deleted = deleteNotificationRows(this.db, userId, ids)
    if (deleted > 0) this.presence.notificationsChanged?.(userId)
    return deleted
  }

  /** A button acted: its result replaces the buttons on every tab of the account. */
  acted(userId: string, id: string, result: NotificationActionResult): void {
    recordActionResult(this.db, userId, id, result)
    this.presence.notificationsChanged?.(userId)
  }

  markRead(userId: string, target: MarkNotificationsReadBody): void {
    if (markNotificationsRead(this.db, userId, target)) this.presence.notificationsChanged?.(userId)
  }

  purge(): number {
    return purgeNotifications(this.db)
  }

  mutes(userId: string): NotificationMuteDto[] {
    return listMutes(this.db, userId)
  }

  /** Silences or restores a source; Activity rereads, since its rows follow the mutes. */
  setMute(userId: string, source: NotificationSource, muted: boolean): void {
    if (setMute(this.db, userId, source, muted)) this.presence.notificationsChanged?.(userId)
  }

  private async keep(userId: string, notification: OutgoingNotification, source: NotificationSource): Promise<{ id: string; attachments: AttachmentDto[]; tag: string } | null> {
    // `basename`: a name is shown and downloaded, never a path into someone's tree.
    const files = (notification.attachments ?? []).map((file) => ({ filename: basename(file.filename).slice(0, 200) || 'file', content: file.content }))
    let recorded: ReturnType<typeof recordNotification>
    try {
      recorded = recordNotification(this.db, userId, {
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
        files: files.map((file) => ({ filename: file.filename, size: file.content.byteLength })),
      })
      // The same news replaces the content it merges into, files included.
      if (recorded.merged === 'tag') await this.attachments?.removeForNotification(recorded.id)
    } catch (err) {
      // A history that failed to record must not swallow the toast and push themselves.
      this.logger.warn({ err, userId }, 'notification not kept in the history')
      return null
    }
    const { id, tag } = recorded
    // The same message sent again keeps the files it already has: a check repeating itself costs no disk.
    if (recorded.merged === 'content') {
      this.presence.notificationsChanged?.(userId)
      return { id, tag, attachments: getNotification(this.db, userId, id)?.attachments ?? [] }
    }
    const saved: AttachmentDto[] = []
    for (const file of files) {
      try {
        const kept = await this.attachments?.save({ userId, notificationId: id, filename: file.filename, content: file.content })
        if (kept) saved.push(kept)
      } catch (err) {
        // A full disk loses the file, not the notification.
        this.logger.warn({ err, userId, filename: file.filename }, 'notification file not kept')
      }
    }
    this.presence.notificationsChanged?.(userId)
    return { id, tag, attachments: saved }
  }
}

/** Buttons as the service worker shows them: Sillage's labels by name, a decision's options as they are. */
function pushActions(actions: NotificationAction[]): NonNullable<PushPayload['actions']> {
  return actions.slice(0, PUSH_ACTIONS).map((action) => {
    if (action.kind === 'reply') return { id: action.id, text: action.option }
    return action.label ? { id: action.id, label: action.label } : { id: action.id, text: action.text }
  })
}
