import { isAbsolute } from 'node:path'
import { pathToFileURL } from 'node:url'
import type { ItemGuardianApprovalReviewCompletedNotification, ThreadApproveGuardianDeniedActionParams } from '@sillage/codex-bindings/v2'

type JsonValue = ThreadApproveGuardianDeniedActionParams['event']

/**
 * What a `codex_auto_review_denied` notice keeps of the review, so the user can still allow the
 * action later, after a restart included: `thread/approveGuardianDeniedAction` needs it back.
 */
export interface AutoReviewDenial {
  threadId: string
  turnId: string
  reviewId: string
  targetItemId: string | null
  decisionSource: string
  riskLevel: string | null
  userAuthorization: string | null
  rationale: string | null
  startedAtMs: number
  action: ItemGuardianApprovalReviewCompletedNotification['action']
}

export function denialOf(p: ItemGuardianApprovalReviewCompletedNotification): AutoReviewDenial {
  return {
    threadId: p.threadId,
    turnId: p.turnId,
    reviewId: p.reviewId,
    targetItemId: p.targetItemId,
    decisionSource: p.decisionSource,
    riskLevel: p.review.riskLevel,
    userAuthorization: p.review.userAuthorization,
    rationale: p.review.rationale,
    startedAtMs: p.startedAtMs,
    action: p.action,
  }
}

/** Reads the denial back from a journaled notice's details; null for notices written before it was kept. */
export function readDenial(details: unknown): AutoReviewDenial | null {
  if (!details || typeof details !== 'object') return null
  const d = details as Partial<AutoReviewDenial>
  if (typeof d.threadId !== 'string' || typeof d.reviewId !== 'string' || typeof d.turnId !== 'string') return null
  if (!d.action || typeof d.action !== 'object' || typeof d.startedAtMs !== 'number') return null
  return d as AutoReviewDenial
}

/**
 * The request takes the core protocol's `GuardianAssessmentEvent`, serialized in snake_case,
 * while notifications carry the camelCase v2 shape: probed on codex-cli 0.178.0, the v2 payload is
 * refused (« unknown variant `unifiedExec`, expected `shell` or `unified_exec` »). Keys and the
 * enum values inside the action (`type`, `source`, `protocol`) are converted; paths and commands
 * are left alone. `id` and `status` are required, the rest is accepted as sent. Codex does not
 * check the event against a review it remembers: it only words the approval it adds to history.
 */
export function guardianAssessmentEvent(denial: AutoReviewDenial): JsonValue {
  return {
    id: denial.reviewId,
    target_item_id: denial.targetItemId,
    turn_id: denial.turnId,
    status: 'denied',
    risk_level: denial.riskLevel,
    user_authorization: denial.userAuthorization,
    rationale: denial.rationale,
    decision_source: denial.decisionSource,
    started_at_ms: denial.startedAtMs,
    action: coreAction(denial.action),
  }
}

/**
 * Two variants differ beyond the casing, both probed on 0.178.0 with every action type: stdin's
 * `cwd` is a `file://` URI in core (a plain path fails « invalid URI: relative URL without a
 * base »), and file permissions are either the legacy `read`/`write` roots or the canonical
 * `entries`, never both, which v2 sends side by side.
 */
function coreAction(action: AutoReviewDenial['action']): JsonValue {
  const converted = snakeCase(action as unknown as JsonValue) as Record<string, JsonValue>
  if (action.type === 'writeStdin' && isAbsolute(action.cwd)) converted.cwd = pathToFileURL(action.cwd).href
  if (action.type === 'requestPermissions' && action.permissions.fileSystem) {
    const { read, write, entries, glob_scan_max_depth: depth } = (converted.permissions as Record<string, Record<string, JsonValue>>).file_system!
    ;(converted.permissions as Record<string, JsonValue>).file_system = Array.isArray(entries) && entries.length > 0
      ? { entries, ...(depth === undefined ? {} : { glob_scan_max_depth: depth }) }
      : { read: read ?? null, write: write ?? null }
  }
  return converted
}

const ENUM_KEYS = new Set(['type', 'source', 'protocol'])

function snakeCase(value: JsonValue): JsonValue {
  if (Array.isArray(value)) return value.map(snakeCase)
  if (value === null || typeof value !== 'object') return value
  return Object.fromEntries(Object.entries(value).map(([key, entry]) => [
    snake(key),
    ENUM_KEYS.has(key) && typeof entry === 'string' ? snake(entry) : snakeCase(entry as JsonValue),
  ]))
}

function snake(name: string): string {
  return name.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`)
}
