import { z } from 'zod'
import type { AttachmentDto } from './api.js'
import type { BrowserLaunchCode } from './browser.js'
import type { DecisionSourceKind } from './decisions.js'
import type { PullRequestEvent, PullRequestWatchIssue } from './pull-request-watch.js'
import type { SessionMemoryReason } from './resources.js'
import type { UsageLimitResumeReason } from './usage-limit-resume.js'

/**
 * What Sillage reports outside the currently viewed conversation: a system notification on
 * subscribed devices or a toast in the open app. Never both on one device: the device with a
 * visible app gets the toast.
 */

/** Notification kinds, individually disableable by each account. */
export const notificationKindSchema = z.enum(['decision', 'cliRequest', 'turnCompleted', 'usageLimit', 'credentialExpiry', 'scheduleFailed', 'pullRequest', 'storage', 'serverMemory', 'sessionMemory', 'update', 'notice', 'browserSite', 'terminal'])
export type NotificationKind = z.infer<typeof notificationKindSchema>

export const notificationPrefsSchema = z.object({
  decision: z.boolean(),
  cliRequest: z.boolean(),
  turnCompleted: z.boolean(),
  /** Added later: stored preferences predating it lack the key and must keep parsing. */
  usageLimit: z.boolean().default(true),
  credentialExpiry: z.boolean().default(true),
  scheduleFailed: z.boolean().default(true),
  pullRequest: z.boolean().default(true),
  storage: z.boolean().default(true),
  serverMemory: z.boolean().default(true),
  sessionMemory: z.boolean().default(true),
  update: z.boolean().default(true),
  notice: z.boolean().default(true),
  browserSite: z.boolean().default(true),
  terminal: z.boolean().default(true),
})
export type NotificationPrefs = z.infer<typeof notificationPrefsSchema>

export const DEFAULT_NOTIFICATION_PREFS: NotificationPrefs = { decision: true, cliRequest: true, turnCompleted: true, usageLimit: true, credentialExpiry: true, scheduleFailed: true, pullRequest: true, storage: true, serverMemory: true, sessionMemory: true, update: true, notice: true, browserSite: true, terminal: true }

/** What a CLI is waiting for, used in toast labels. */
export type CliRequestKind = 'permission' | 'question' | 'elicitation' | 'plan' | 'mcpInstall' | 'skillInstall' | 'browserOffer' | 'browserSignin' | 'gitAccess'

/**
 * A toast. Text is composed client-side in the user's language: the server sends only facts.
 */
export type InAppNotification =
  | {
      kind: 'pullRequest'
      conversationId: string
      projectId: string
      repo: string
      number: number
      events: PullRequestEvent[]
      issue: PullRequestWatchIssue | null
    }
  | {
      /** Administrators: the database outgrew its alert size, or the data disk its margin. */
      kind: 'storage'
      reason: 'database' | 'disk'
      bytes: number
    }
  | {
      /** Administrators: the server filled its JavaScript heap and was restarted. */
      kind: 'serverMemory'
      limitMb: number
    }
  | {
      /** The kernel ended a process of the session for memory, or is about to (`near`). */
      kind: 'sessionMemory'
      conversationId: string
      projectId: string | null
      conversationTitle: string
      reason: SessionMemoryReason
      /** The limit concerned; null when the machine itself ran out. */
      limitMb: number | null
    }
  | {
      /** Administrators: a newer Sillage release is out. */
      kind: 'update'
      version: string
    }
  | {
      /**
       * A task's or an autonomous session's own message: `notify_user` from a scheduled task, an
       * automation or board maintenance, or a check script's notify exit, which runs no session.
       */
      kind: 'notice'
      title: string
      /** Empty when a check script printed only a title. */
      body: string
      /** The session that wrote it; null for a check script. */
      conversationId: string | null
      /** The task behind it; null for board maintenance. */
      taskId: string | null
      /** Null for a personal task. */
      projectId: string | null
      /** Empty for a personal task. */
      projectName: string
      /** What sent it, as decisions name their sources: the task's name, “Issue #42”. */
      sourceLabel: string
      sourceKind: DecisionSourceKind
    }
  | {
      /** A panel terminal rang its bell (a build that ends with `\a`, a program asking for you) while nobody watched it. */
      kind: 'terminal'
      projectId: string
      projectName: string
      terminalId: string
      terminalTitle: string
    }
  | {
      kind: 'credentialExpiry'
      agent: 'claude'
      loginExpiresAt: string
    }
  | {
      /**
       * A site followed in a browser profile signed the profile out, or a bot check stopped the
       * visit; or the profile's browser itself does not open (`unopened`, card #253).
       */
      kind: 'browserSite'
      profileId: string
      profileName: string
      /** Null when no site is at fault. */
      domain: string | null
      state: 'signed_out' | 'challenge' | 'unopened'
      /** With `unopened`. */
      reason?: BrowserLaunchCode
    }
  | {
      kind: 'decision'
      decisionId: string
      question: string
      sourceLabel: string
      /** Optional for clients newer than the server during deployment. */
      sourceKind?: DecisionSourceKind
      projectName: string
    }
  | {
      kind: 'cliRequest'
      request: CliRequestKind
      conversationId: string
      projectId: string | null
      conversationTitle: string
      /** Requested action in one line: tool and command, or the question asked. */
      detail: string | null
    }
  | {
      kind: 'usageLimit'
      conversationId: string
      projectId: string | null
      conversationTitle: string
      /** When the CLI says the limit lifts; null when it did not say. */
      resetsAt: number | null
      /** When Sillage will resume the session by itself; null when it will not. */
      resumeAt: number | null
      /** Why it will not, when `resumeAt` is null. */
      reason: UsageLimitResumeReason | null
    }
  | {
      /** A scheduled task or automation started failing: it failed to launch, its check failed, or its run failed or ran out of time. */
      kind: 'scheduleFailed'
      taskId: string
      /** Null for a personal task. */
      projectId: string | null
      taskName: string
      /** What the run history records, in English as stored. */
      error: string | null
      /**
       * Set when the automation's circuit breaker paused it rather than a run failing: the launches
       * per hour it went over. The interface words it; `error` is then null.
       */
      pausedAfter?: number
    }

/**
 * The notification history: what Sillage told each account, kept 90 days whatever the account's
 * notification settings, which decide what interrupts and never what is kept.
 */

/** What a kept notification is about. The source groups repeats, resolves the notification once settled, and decides where it shows. */
export const notificationSourceTypeSchema = z.enum(['conversation', 'decision', 'schedule', 'board', 'system'])
export type NotificationSourceType = z.infer<typeof notificationSourceTypeSchema>

export interface NotificationSource {
  type: NotificationSourceType
  /** Conversation, decision or scheduled task ID; a project for `board` (its maintenance); for `system`, a stable name such as `storage-disk`. */
  id: string
}

/**
 * Kinds that ask the user something: a session waiting on a request, a decision. They are answered
 * in Activity, which lists what asks as rows, so the Notifications list keeps only messages, which
 * wait on nobody. Only a question carries reply buttons: a kind that needs them belongs here.
 */
export const QUESTION_NOTIFICATION_KINDS: readonly NotificationKind[] = ['cliRequest', 'decision']

/** The Notifications space: its list, and each message in full under it. */
export const NOTIFICATIONS_PATH = '/notifications'

/** Where a kept notification shows in full: the page its push, its toast and its row lead to. */
export function notificationPath(id: string): string {
  return `${NOTIFICATIONS_PATH}/${encodeURIComponent(id)}`
}

/** Unread messages read at once: what the rail counts, past which it says “20+”. */
export const NOTIFICATION_INBOX_SIZE = 20

export const NOTIFICATION_RETENTION_DAYS = 90

/**
 * Rich content limits. An attachment is a shortcut to a file a run produced (a report, a build, a
 * fetched image), copied when sent so it outlives the run's worktree, and not a file store:
 * marldev's disk is tight, and every recipient keeps a copy.
 */
export const NOTIFICATION_MAX_ATTACHMENTS = 5
export const NOTIFICATION_MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024
export const NOTIFICATION_MAX_MARKDOWN_CHARS = 10_000
/** What an agent writes in `notify_user`: a title line, the plain sentence toasts and pushes show, a few buttons. */
export const NOTIFICATION_MAX_TITLE_CHARS = 80
export const NOTIFICATION_MAX_BODY_CHARS = 300
export const NOTIFICATION_MAX_LINKS = 3
export const NOTIFICATION_MAX_RUN_BUTTONS = 2
export const NOTIFICATION_MAX_BUTTON_CHARS = 40

/** Labels of the buttons Sillage puts on its own notifications, composed in the reader's language. */
export const notificationActionLabelSchema = z.enum(['update', 'retry', 'reconnect'])
export type NotificationActionLabel = z.infer<typeof notificationActionLabelSchema>

/**
 * What a notification button runs on the server. A closed list: a button names an operation and
 * never carries code or an address to call, and the server re-checks the clicker's rights.
 */
export type NotificationOperation =
  | { type: 'schedule.rerun'; taskId: string }
  /** One of the project's actions (⚡) the user already approved, in the tree of the session that offered it. */
  | { type: 'action.run'; actionId: string; conversationId: string | null }

/**
 * A button's text: Sillage's own label by name, composed in the reader's language, or the text an
 * agent wrote for its link or action.
 */
type ButtonText = { label: NotificationActionLabel; text?: never } | { text: string; label?: never }

export type NotificationAction =
  /** Opens a page, in Sillage (a path) or outside (an https URL): nothing runs on the server. */
  | ({ id: string; kind: 'open'; to: string } & ButtonText)
  /** Answers the source that waits, the notification's decision: the option is its label. */
  | { id: string; kind: 'reply'; option: string }
  /** Runs an operation once. A heavy one (an update) opens its own page and confirmation instead. */
  | ({ id: string; kind: 'run'; operation: NotificationOperation } & ButtonText)

/** What a button did. Kept on the notification, whose buttons then give way to it. */
export interface NotificationActionResult {
  actionId: string
  /** `already`: someone settled the source first, here or elsewhere. */
  outcome: 'done' | 'already'
  at: number
}

/** The record a toast belongs to, so its buttons can act on it and its first image can show. */
export interface NotificationRecordRef {
  id: string
  actions: NotificationAction[]
  attachments?: AttachmentDto[]
}

export interface NotificationDto {
  id: string
  kind: NotificationKind
  source: NotificationSource
  /** The `NotificationSenderDto` it belongs to. */
  sender: string
  projectId: string | null
  /**
   * Facts for text composed in the reader's language, as in toasts. Null when the producer wrote
   * the text itself; a client that does not know `data.kind` falls back to `title` and `body`.
   */
  data: InAppNotification | null
  title: string
  body: string
  /** Path opened on click, relative to the origin. */
  url: string
  /** First occurrence. */
  createdAt: number
  /** Latest occurrence: a repeat of the same news updates the row it merged into. */
  updatedAt: number
  /**
   * Occurrences merged into this row while it stayed unread: the same news under its tag (a task
   * failing again), or the same message sent again (a check that repeats itself). 1 for one.
   */
  repeatCount: number
  readAt: number | null
  /** The source was settled (decision answered, session running again, disk freed). */
  resolvedAt: number | null
  /** Buttons, shown until one acts or the source settles. */
  actions: NotificationAction[]
  actionResult: NotificationActionResult | null
  /** The producer's rich text, in Markdown; `body` stays the plain line pushes and toasts show. */
  markdown: string | null
  /** Files sent with it, served by `/api/attachments/:id` to the recipient only. */
  attachments: AttachmentDto[]
}

export interface NotificationPageDto {
  notifications: NotificationDto[]
  /** Pass back as `cursor` for the next page; null on the last one. */
  nextCursor: string | null
}

/** Unread messages the rail counts: unresolved, not questions, from sources the account did not silence. */
export interface NotificationInboxDto {
  notifications: NotificationDto[]
}

/**
 * What the list keeps of the messages: `unread` neither read, settled nor silenced, as the rail
 * counts them; `messages` what a task or a session wrote; `alerts` what Sillage noticed by itself.
 */
export const notificationListFilterSchema = z.enum(['unread', 'messages', 'alerts'])
export type NotificationListFilter = z.infer<typeof notificationListFilterSchema>

/** What Sillage says for itself (an update, a disk, a sign-in to renew) comes from one sender. */
export const SILLAGE_SENDER = 'sillage'

/**
 * Who sends the account's messages, with what is left of each: the lines of the Notifications
 * column. A sender gathers what the reader takes for one: a task, a session, a browser profile
 * whatever the site, the terminals of a project, Sillage itself.
 */
export interface NotificationSenderDto {
  /** Opaque to clients, `SILLAGE_SENDER` aside: names the sender in the list's address, a deletion or a reading. */
  key: string
  /** Its latest message, which says how to name it and where it stands. */
  latest: Pick<NotificationDto, 'kind' | 'source' | 'projectId' | 'data' | 'title'>
  total: number
  /** Zero once silenced, as in the rail's count. */
  unread: number
  /** Read or settled: what « delete the read ones » takes. */
  read: number
  muted: boolean
}

export interface NotificationSendersDto {
  senders: NotificationSenderDto[]
}

/** One notification for its page: with how many messages its source sent that are still listed, itself included. */
export interface NotificationDetailDto extends NotificationDto {
  sameSource: number
}

/**
 * A source the account silenced. Its notifications are still kept in the history, but bring no
 * toast, push, sound or Activity row. Personal, never a setting of the task: someone else's mute
 * changes nothing for its owner. Tasks and automations for now.
 */
export interface NotificationMuteDto {
  source: NotificationSource
  createdAt: number
}

export interface NotificationMutesDto {
  mutes: NotificationMuteDto[]
}

export const muteNotificationsBodySchema = z.object({
  source: z.object({ type: z.literal('schedule'), id: z.string().min(1).max(100) }),
  muted: z.boolean(),
})
export type MuteNotificationsBody = z.infer<typeof muteNotificationsBodySchema>

const notificationSenderSchema = z.string().min(1).max(220)

export const markNotificationsReadBodySchema = z.union([
  z.object({ ids: z.array(z.string()).min(1).max(200) }),
  z.object({ all: z.literal(true) }),
  z.object({ sender: notificationSenderSchema }),
])
export type MarkNotificationsReadBody = z.infer<typeof markNotificationsReadBodySchema>

/**
 * Messages an account deletes from its own list, their files with them: some by ID, everything a
 * source or a sender sent (a task gone wrong), or everything read or settled, what the list shows
 * without the unread mark, of one sender when it is named. Questions are never deleted this way:
 * Activity settles them.
 */
export const deleteNotificationsBodySchema = z.union([
  z.object({ ids: z.array(z.string().min(1).max(100)).min(1).max(200) }),
  z.object({ source: z.object({ type: notificationSourceTypeSchema, id: z.string().min(1).max(200) }) }),
  // Before the sender alone, which would otherwise take the read ones of a sender for all of its own.
  z.object({ read: z.literal(true), sender: notificationSenderSchema.optional() }),
  z.object({ sender: notificationSenderSchema }),
])
export type DeleteNotificationsBody = z.infer<typeof deleteNotificationsBodySchema>

export interface DeleteNotificationsResult {
  deleted: number
}

/** Subscription push service inferred from its address, indicating the device type. */
export type PushServiceKind = 'apple' | 'google' | 'mozilla' | 'microsoft' | 'other'

export interface PushDeviceDto {
  endpoint: string
  service: PushServiceKind
  userAgent: string | null
  createdAt: number
}

/** Delay allowing time to close the app before the notification is sent. */
export const MAX_PUSH_TEST_DELAY_SECONDS = 60
export const pushTestBodySchema = z.object({
  delaySeconds: z.number().int().min(0).max(MAX_PUSH_TEST_DELAY_SECONDS),
})

export interface PushDeliveryDto {
  endpoint: string
  service: PushServiceKind
  /** `sent`: accepted by the push service; subsequent delivery is outside Sillage's control. */
  outcome: 'sent' | 'failed' | 'removed'
  /** HTTP status and rejection reason as returned by the service. */
  status: number | null
  reason: string | null
}

export interface PushTestDto {
  id: string
  sendAt: number
  /** Null until sending has occurred. */
  deliveries: PushDeliveryDto[] | null
}
