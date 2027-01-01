import { useSyncExternalStore } from 'react'
import type { InAppNotification, NotificationRecordRef } from '@sillage/protocol'
import { remoteLocation, remoteSessionKey } from './remote-path'
import { conversationOfPath } from './last-context'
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
  remote?: { device: string; path: string }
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

/** A message written in this browser that did not leave, in a conversation no longer on screen. */
export interface UnsentNotice {
  kind: 'unsent'
  conversationId: string
  text: string
}

/** What a key pressed here came to, when nothing on the page can show it: one line, which leaves by itself. */
export interface SaidNotice {
  kind: 'said'
  /** Said again, it takes the place of the first. */
  about: string
  text: string
}

/** « Never ask » was just turned on from a request: it reaches every session, so it says so and can be undone. */
export interface NeverAskNotice {
  kind: 'neverAsk'
}

export interface MachineRequest {
  kind: 'machineRequest'
  readOnly: boolean
  conversationId: string
  title: string
  device: string
  project?: string
  path: string
}

type ToastNotice = MachineRequest | NeverAskNotice | InAppNotification | ActionRunNotice | CardLaunchNotice | AppUpdatedNotice | UnsentNotice | SaidNotice

interface Toast {
  id: string
  notification: ToastNotice
  /** The kept notification behind a server toast, whose buttons act on it. */
  record?: NotificationRecordRef
  at: number
  /** Leaves by itself: the others wait for the reader. */
  passing: boolean
}

let toasts: Toast[] = []
const listeners = new Set<() => void>()

function emit(): void {
  for (const listener of listeners) listener()
}

/** One per conversation, whose thread shows the others. */
export const unsentKey = (conversationId: string) => `unsent:${conversationId}`

/**
 * Key identifying the announced item: keep only one toast per decision or conversation, and one
 * per kept message, which a repeat sent again updates instead of stacking.
 */
function keyOf(notification: ToastNotice, record?: NotificationRecordRef): string {
  if (notification.kind === 'machineRequest') return notification.conversationId
  if (notification.kind === 'actionRun') return `action:${notification.actionId}`
  if (notification.kind === 'cardLaunch') return `launch:${notification.id}`
  if (notification.kind === 'appUpdated') return `updated:${notification.range.to}`
  if (notification.kind === 'neverAsk') return 'never-ask'
  if (notification.kind === 'unsent') return unsentKey(notification.conversationId)
  if (notification.kind === 'said') return `said:${notification.about}`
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

/** A line that needs nothing from the reader is read, then goes: one left there covers the keys under it on every page. */
const SAID_MS = 4000

export function pushToast(notification: ToastNotice, options?: { ttlMs?: number; record?: NotificationRecordRef }): void {
  const ttlMs = options?.ttlMs ?? (notification.kind === 'said' ? SAID_MS : undefined)
  const id = keyOf(notification, options?.record)
  const toast: Toast = { id, notification, at: Date.now(), passing: Boolean(ttlMs), ...(options?.record ? { record: options.record } : {}) }
  toasts = [...toasts.filter((existing) => existing.id !== id), toast]
  emit()
  if (ttlMs) {
    // Only this toast: a newer one under the same key keeps its own lifetime.
    setTimeout(() => {
      if (!toasts.includes(toast)) return
      toasts = toasts.filter((existing) => existing !== toast)
      emit()
    }, ttlMs)
  }
}

export function dismissToast(id: string): void {
  toasts = toasts.filter((toast) => toast.id !== id)
  emit()
}

/** Signed out: what they say is not for the next account. */
export function forgetToasts(): void {
  toasts = []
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

export function dismissMachineToasts(keep: Set<string>): void {
  const next = toasts.filter(({ notification: n }) => n.kind !== 'machineRequest' || keep.has(n.conversationId))
  if (next.length !== toasts.length) {
    toasts = next
    emit()
  }
}

/** The session an address shows, one in the foreground of the wall included. */
export function sessionOnScreen(pathname: string, search: string): string | null {
  return remoteSessionKey(remoteLocation(pathname)) ?? conversationOfPath(pathname) ?? (pathname === '/wall' ? new URLSearchParams(search).get('tile') : null)
}

/** Whether the thread on screen already says what a toast does: a question asked there, a limit it met. */
export function saidBy(conversationId: string | null, notification: ToastNotice): boolean {
  switch (notification.kind) {
    case 'machineRequest':
    case 'cliRequest':
    case 'usageLimit':
    case 'sessionMemory':
    case 'unsent':
      return notification.conversationId === conversationId
    default:
      return false
  }
}

export function dismissSaidBy(conversationId: string): void {
  const next = toasts.filter((toast) => !saidBy(conversationId, toast.notification))
  if (next.length === toasts.length) return
  toasts = next
  emit()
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
