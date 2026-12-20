import { randomUUID } from 'node:crypto'
import { and, count, desc, eq, inArray, isNotNull, isNull, lt, notExists, notInArray, or, sql, type SQL } from 'drizzle-orm'
import { attachments, notificationMutes, notificationRecords, type Db } from '@sillage/db'
import {
  NOTIFICATION_INBOX_SIZE,
  NOTIFICATION_RETENTION_DAYS,
  QUESTION_NOTIFICATION_KINDS,
  type InAppNotification,
  type NotificationAction,
  type NotificationActionResult,
  type NotificationDto,
  type NotificationKind,
  type NotificationPageDto,
  type NotificationSource,
  type NotificationMuteDto,
  type AttachmentDto,
  type DeleteNotificationsBody,
} from '@sillage/protocol'
import { toAttachmentDto } from '../attachments/store.js'

type NotificationRow = typeof notificationRecords.$inferSelect

export interface NotificationRecordInput {
  kind: NotificationKind
  source: NotificationSource
  projectId: string | null
  tag: string
  title: string
  body: string
  url: string
  data: InAppNotification | null
  actions: NotificationAction[]
  markdown: string | null
  /** The files it carries, as they will be kept: a message sent again is the same only with the same files. */
  files: { filename: string; size: number }[]
}

/**
 * How a record was kept: a new row; merged by tag, the same news whose latest content replaces the
 * row's, files included; or merged as the same message sent again, whose row keeps its content and
 * files. `tag` is the row's own, which the push reuses so a device replaces what it shows.
 */
export interface RecordedNotification {
  id: string
  merged: false | 'tag' | 'content'
  tag: string
}

const PAGE_SIZE = 50
const DAY_MS = 86_400_000

/**
 * Keeps one notification. A repeat of the same news (another request in the same session, a disk
 * still full) updates the latest row with its tag while that row is unread and unresolved, rather
 * than stacking copies. So does the same message sent again under another tag, a check that
 * repeats itself run after run: same source, kind, text and files. Either way the row counts the
 * occurrence; once read or resolved, the next one starts a new row, so the list keeps each episode.
 */
export function recordNotification(db: Db, userId: string, input: NotificationRecordInput, now = Date.now()): RecordedNotification {
  const values = {
    kind: input.kind,
    sourceType: input.source.type,
    sourceId: input.source.id,
    projectId: input.projectId,
    title: input.title,
    body: input.body,
    url: input.url,
    data: input.data ? JSON.stringify(input.data) : null,
    actions: JSON.stringify(input.actions),
    markdown: input.markdown,
    updatedAt: now,
  }
  const unread = and(eq(notificationRecords.userId, userId), isNull(notificationRecords.readAt), isNull(notificationRecords.resolvedAt))
  const repeat = sql`${notificationRecords.repeatCount} + 1`
  const open = db
    .select({ id: notificationRecords.id, tag: notificationRecords.tag })
    .from(notificationRecords)
    .where(and(unread, eq(notificationRecords.tag, input.tag)))
    .orderBy(desc(notificationRecords.updatedAt))
    .limit(1)
    .get()
  if (open) {
    db.update(notificationRecords).set({ ...values, repeatCount: repeat }).where(eq(notificationRecords.id, open.id)).run()
    return { id: open.id, merged: 'tag', tag: open.tag }
  }
  const same = db
    .select({ id: notificationRecords.id, tag: notificationRecords.tag })
    .from(notificationRecords)
    .where(and(
      unread,
      eq(notificationRecords.sourceType, input.source.type),
      eq(notificationRecords.sourceId, input.source.id),
      eq(notificationRecords.kind, input.kind),
      eq(notificationRecords.title, input.title),
      eq(notificationRecords.body, input.body),
      // A PR's fallback text is always its number. The actual news lives in the localized payload.
      input.kind === 'pullRequest' && values.data ? eq(notificationRecords.data, values.data) : undefined,
      input.markdown === null ? isNull(notificationRecords.markdown) : eq(notificationRecords.markdown, input.markdown),
    ))
    .orderBy(desc(notificationRecords.updatedAt))
    .limit(1)
    .get()
  if (same && sameFiles(db, same.id, input.files)) {
    // The text and files are already there: only what points elsewhere (the run, its session) follows the latest.
    db.update(notificationRecords)
      .set({ url: input.url, data: values.data, actions: values.actions, updatedAt: now, repeatCount: repeat })
      .where(eq(notificationRecords.id, same.id))
      .run()
    return { id: same.id, merged: 'content', tag: same.tag }
  }
  const id = randomUUID()
  db.insert(notificationRecords).values({ id, userId, tag: input.tag, createdAt: now, ...values }).run()
  return { id, merged: false, tag: input.tag }
}

/** Same names and sizes: a report regenerated with other figures is another message, not a repeat. */
function sameFiles(db: Db, notificationId: string, files: { filename: string; size: number }[]): boolean {
  const kept = db.select({ filename: attachments.filename, size: attachments.sizeBytes }).from(attachments).where(eq(attachments.notificationId, notificationId)).all()
  const key = (list: { filename: string; size: number }[]) => JSON.stringify(list.map((file) => [file.filename, file.size]).sort())
  return key(kept) === key(files)
}

/** Marks a source's open notifications settled, optionally only one kind. Returns the accounts whose history changed. */
export function resolveNotifications(db: Db, source: NotificationSource, kind?: NotificationKind, now = Date.now()): string[] {
  const where = and(
    eq(notificationRecords.sourceType, source.type),
    eq(notificationRecords.sourceId, source.id),
    isNull(notificationRecords.resolvedAt),
    kind ? eq(notificationRecords.kind, kind) : undefined,
  )
  const users = db.selectDistinct({ userId: notificationRecords.userId }).from(notificationRecords).where(where).all()
  if (users.length === 0) return []
  db.update(notificationRecords).set({ resolvedAt: now }).where(where).run()
  return users.map((row) => row.userId)
}

/**
 * The account's messages, latest occurrence first. Questions stay out: Activity lists what asks,
 * and a session's thread or the decisions page keeps what was answered. The cursor is opaque to
 * clients.
 */
export function listNotifications(db: Db, userId: string, cursor: string | null, limit = PAGE_SIZE): NotificationPageDto {
  const after = parseCursor(cursor)
  const rows = db
    .select()
    .from(notificationRecords)
    .where(and(
      eq(notificationRecords.userId, userId),
      notInArray(notificationRecords.kind, [...QUESTION_NOTIFICATION_KINDS]),
      after
        ? or(
            lt(notificationRecords.updatedAt, after.updatedAt),
            and(eq(notificationRecords.updatedAt, after.updatedAt), lt(notificationRecords.id, after.id)),
          )
        : undefined,
    ))
    .orderBy(desc(notificationRecords.updatedAt), desc(notificationRecords.id))
    .limit(limit + 1)
    .all()
  const page = rows.slice(0, limit)
  const last = page.at(-1)
  return {
    notifications: toDtos(db, page),
    nextCursor: rows.length > limit && last ? `${last.updatedAt}:${last.id}` : null,
  }
}

/** Messages still to read, which the rail's Notifications entry counts: unread, unresolved, not questions, and not from a source the account silenced. */
export function notificationInbox(db: Db, userId: string): NotificationDto[] {
  const rows = db
    .select()
    .from(notificationRecords)
    .where(and(
      eq(notificationRecords.userId, userId),
      isNull(notificationRecords.readAt),
      isNull(notificationRecords.resolvedAt),
      notInArray(notificationRecords.kind, [...QUESTION_NOTIFICATION_KINDS]),
      notExists(
        db.select({ userId: notificationMutes.userId }).from(notificationMutes).where(and(
          eq(notificationMutes.userId, notificationRecords.userId),
          eq(notificationMutes.sourceType, notificationRecords.sourceType),
          eq(notificationMutes.sourceId, notificationRecords.sourceId),
        )),
      ),
    ))
    .orderBy(desc(notificationRecords.updatedAt))
    .limit(NOTIFICATION_INBOX_SIZE)
    .all()
  return toDtos(db, rows)
}

/** One of the account's notifications, or null for another account's or a purged one. */
export function getNotification(db: Db, userId: string, id: string): NotificationDto | null {
  const row = db.select().from(notificationRecords).where(and(eq(notificationRecords.id, id), eq(notificationRecords.userId, userId))).get()
  return row ? toDtos(db, [row])[0]! : null
}

/** Keeps what a button did, which retires the buttons, and marks the notification read: acting on it is reading it. */
export function recordActionResult(db: Db, userId: string, id: string, result: NotificationActionResult): void {
  db.update(notificationRecords)
    .set({ actionResult: JSON.stringify(result) })
    .where(and(eq(notificationRecords.id, id), eq(notificationRecords.userId, userId)))
    .run()
  markNotificationsRead(db, userId, [id], result.at)
}

/** Marks the account's own notifications read; another account's IDs are ignored. Returns whether anything changed. */
export function markNotificationsRead(db: Db, userId: string, ids: string[] | 'all', now = Date.now()): boolean {
  const scope: SQL | undefined = ids === 'all' ? undefined : inArray(notificationRecords.id, ids)
  const result = db
    .update(notificationRecords)
    .set({ readAt: now })
    .where(and(eq(notificationRecords.userId, userId), isNull(notificationRecords.readAt), scope))
    .run()
  return result.changes > 0
}

/** Whether the account silenced this source. */
export function isMuted(db: Db, userId: string, source: NotificationSource): boolean {
  return db
    .select({ userId: notificationMutes.userId })
    .from(notificationMutes)
    .where(and(eq(notificationMutes.userId, userId), eq(notificationMutes.sourceType, source.type), eq(notificationMutes.sourceId, source.id)))
    .get() !== undefined
}

export function listMutes(db: Db, userId: string): NotificationMuteDto[] {
  return db
    .select()
    .from(notificationMutes)
    .where(eq(notificationMutes.userId, userId))
    .all()
    .map((row) => ({ source: { type: row.sourceType, id: row.sourceId }, createdAt: row.createdAt }))
}

/** Silences or restores a source for one account. Returns whether anything changed. */
export function setMute(db: Db, userId: string, source: NotificationSource, muted: boolean, now = Date.now()): boolean {
  if (!muted) {
    return db
      .delete(notificationMutes)
      .where(and(eq(notificationMutes.userId, userId), eq(notificationMutes.sourceType, source.type), eq(notificationMutes.sourceId, source.id)))
      .run().changes > 0
  }
  return db
    .insert(notificationMutes)
    .values({ userId, sourceType: source.type, sourceId: source.id, createdAt: now })
    .onConflictDoNothing()
    .run().changes > 0
}

/**
 * Messages of the account a deletion covers, questions never among them. Returned before the rows go,
 * so their files can be removed first: once a row is gone its files no longer name it.
 */
export function notificationsToDelete(db: Db, userId: string, target: DeleteNotificationsBody): string[] {
  const scope = 'ids' in target
    ? inArray(notificationRecords.id, target.ids)
    : 'source' in target
      ? and(eq(notificationRecords.sourceType, target.source.type), eq(notificationRecords.sourceId, target.source.id))
      // Read or settled: what the list shows without the unread mark.
      : or(isNotNull(notificationRecords.readAt), isNotNull(notificationRecords.resolvedAt))
  return db
    .select({ id: notificationRecords.id })
    .from(notificationRecords)
    .where(and(eq(notificationRecords.userId, userId), notInArray(notificationRecords.kind, [...QUESTION_NOTIFICATION_KINDS]), scope))
    .all()
    .map((row) => row.id)
}

export function deleteNotificationRows(db: Db, userId: string, ids: string[]): number {
  if (ids.length === 0) return 0
  let deleted = 0
  // Bounded batches: a source gone wrong can have sent thousands.
  for (let start = 0; start < ids.length; start += 500) {
    deleted += db
      .delete(notificationRecords)
      .where(and(eq(notificationRecords.userId, userId), inArray(notificationRecords.id, ids.slice(start, start + 500))))
      .run().changes
  }
  return deleted
}

/** The account's listed messages from a source: what deleting them all would remove. */
export function countFromSource(db: Db, userId: string, source: NotificationSource): number {
  return db
    .select({ n: count() })
    .from(notificationRecords)
    .where(and(
      eq(notificationRecords.userId, userId),
      eq(notificationRecords.sourceType, source.type),
      eq(notificationRecords.sourceId, source.id),
      notInArray(notificationRecords.kind, [...QUESTION_NOTIFICATION_KINDS]),
    ))
    .get()?.n ?? 0
}

/** A deleted source has nothing left to silence. */
export function removeMutes(db: Db, source: NotificationSource): void {
  db.delete(notificationMutes).where(and(eq(notificationMutes.sourceType, source.type), eq(notificationMutes.sourceId, source.id))).run()
}

/** Drops records whose latest occurrence is older than the retention period. */
export function purgeNotifications(db: Db, now = Date.now()): number {
  return db
    .delete(notificationRecords)
    .where(lt(notificationRecords.updatedAt, now - NOTIFICATION_RETENTION_DAYS * DAY_MS))
    .run().changes
}

function parseCursor(cursor: string | null): { updatedAt: number; id: string } | null {
  if (!cursor) return null
  const at = cursor.indexOf(':')
  const updatedAt = Number(cursor.slice(0, at))
  return at > 0 && Number.isFinite(updatedAt) ? { updatedAt, id: cursor.slice(at + 1) } : null
}

/** Rows with their files, read in one query for the whole page. */
function toDtos(db: Db, rows: NotificationRow[]): NotificationDto[] {
  const files = new Map<string, AttachmentDto[]>()
  if (rows.length > 0) {
    const found = db.select().from(attachments).where(inArray(attachments.notificationId, rows.map((row) => row.id))).all()
    for (const file of found) files.set(file.notificationId!, [...(files.get(file.notificationId!) ?? []), toAttachmentDto(file)])
  }
  return rows.map((row) => toDto(row, files.get(row.id) ?? []))
}

function toDto(row: NotificationRow, files: AttachmentDto[]): NotificationDto {
  return {
    id: row.id,
    kind: row.kind,
    source: { type: row.sourceType, id: row.sourceId },
    projectId: row.projectId,
    data: parseJson<InAppNotification>(row.data),
    title: row.title,
    body: row.body,
    url: row.url,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    repeatCount: row.repeatCount,
    readAt: row.readAt,
    resolvedAt: row.resolvedAt,
    actions: parseJson<NotificationAction[]>(row.actions) ?? [],
    actionResult: parseJson<NotificationActionResult>(row.actionResult),
    markdown: row.markdown,
    attachments: files,
  }
}

function parseJson<T>(value: string | null): T | null {
  if (!value) return null
  try {
    return JSON.parse(value) as T
  } catch {
    return null
  }
}
