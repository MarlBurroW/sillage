import { useSyncExternalStore } from 'react'
import type { InAppNotification, NotificationRecordRef } from '@sillage/protocol'
import type { WhatsNewRange } from './whats-new'

/**
 * App toasts for decisions or CLIs awaiting input elsewhere. The server sends only to visible tabs;
 * retain until handled or dismissed because requests must not disappear like five-second
 * informational messages. The exception is this tab's own news that needs nothing from the reader,
 * such as an action that succeeded: it leaves by itself.
 */

/** How an action run launched from this tab ended. Local to the tab, unlike server notifications. */
export interface ActionRunNotice {
  kind: 'actionRun'
  actionId: string
  projectId: string
  label: string
  outcome: 'succeeded' | 'failed' | 'interrupted' | 'serviceFailed' | 'serviceStopped' | 'serviceStarted'
  /** Address of the started service, for `serviceStarted`. */
  href?: string | null
  exitCode: number | null
  /** Terminal holding the output; null for a systemd unit, whose journal opens instead. */
  terminalId: string | null
  durationMs: number
}

/** Sessions this tab just started from the board, which stays on screen: one link per card. */
export interface CardLaunchNotice {
  kind: 'cardLaunch'
  id: string
  projectId: string
  sessions: { conversationId: string; number: number; title: string }[]
}

/** This tab found Sillage updated to a patch release: its notes are one click away. */
export interface AppUpdatedNotice {
  kind: 'appUpdated'
  range: WhatsNewRange
}

type ToastNotice = InAppNotification | ActionRunNotice | CardLaunchNotice | AppUpdatedNotice

interface Toast {
  id: string
  notification: ToastNotice
  /** The kept notification behind a server toast, whose buttons act on it. */
  record?: NotificationRecordRef
  at: number
}

let toasts: Toast[] = []
const listeners = new Set<() => void>()

function emit(): void {
  for (const listener of listeners) listener()
}

/**
 * Key identifying the announced item: keep only one toast per decision or conversation, and one
 * per kept message, which a repeat sent again updates instead of stacking.
 */
function keyOf(notification: ToastNotice, record?: NotificationRecordRef): string {
  if (notification.kind === 'actionRun') return `action:${notification.actionId}`
  if (notification.kind === 'cardLaunch') return `launch:${notification.id}`
  if (notification.kind === 'appUpdated') return `updated:${notification.range.to}`
  if (notification.kind === 'decision') return `decision:${notification.decisionId}`
  if (notification.kind === 'usageLimit') return `limit:${notification.conversationId}`
  if (notification.kind === 'credentialExpiry') return `expiry:${notification.agent}`
  if (notification.kind === 'browserSite') return `site:${notification.profileId}:${notification.domain ?? ''}`
  if (notification.kind === 'terminal') return `terminal:${notification.terminalId}`
  if (notification.kind === 'pullRequest') return `pr:${record?.id ?? `${notification.repo}#${notification.number}`}`
  if (notification.kind === 'scheduleFailed') return `schedule:${notification.taskId}`
  if (notification.kind === 'storage') return `storage:${notification.reason}`
  if (notification.kind === 'serverMemory') return 'server-memory'
  if (notification.kind === 'sessionMemory') return `memory:${notification.conversationId}`
  if (notification.kind === 'update') return 'update'
  if (notification.kind === 'notice') return `notice:${record?.id ?? notification.taskId ?? notification.conversationId}`
  return `cli:${notification.conversationId}`
}

export function pushToast(notification: ToastNotice, options?: { ttlMs?: number; record?: NotificationRecordRef }): void {
  const id = keyOf(notification, options?.record)
  const toast: Toast = { id, notification, at: Date.now(), ...(options?.record ? { record: options.record } : {}) }
  toasts = [...toasts.filter((existing) => existing.id !== id), toast]
  emit()
  if (options?.ttlMs) {
    // Only this toast: a newer one under the same key keeps its own lifetime.
    setTimeout(() => {
      if (!toasts.includes(toast)) return
      toasts = toasts.filter((existing) => existing !== toast)
      emit()
    }, options.ttlMs)
  }
}

export function dismissToast(id: string): void {
  toasts = toasts.filter((toast) => toast.id !== id)
  emit()
}

/** A decision resolved elsewhere no longer needs a toast. */
export function dismissDecisionToasts(keep: Set<string>): void {
  const next = toasts.filter((toast) => toast.notification.kind !== 'decision' || keep.has(toast.notification.decisionId))
  if (next.length !== toasts.length) {
    toasts = next
    emit()
  }
}

export function useToasts(): Toast[] {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    () => toasts,
    () => toasts,
  )
}
