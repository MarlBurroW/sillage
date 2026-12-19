import type { InAppNotification, InterfaceLandmark, NotificationKind, NotificationRecordRef } from '@sillage/protocol'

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
  /** This account's settings changed outside its tabs: every tab rereads them. */
  settingsChanged?(userId: string): void
  /** Highlights a part of the interface in this account's tabs showing the conversation; returns how many. */
  highlight?(userId: string, conversationId: string, landmark: InterfaceLandmark, caption: string): number
}

/**
 * The notifications' view of open tabs, built with them and filled by the WebSocket hub once it
 * registers. Routing then never waits for the hub: until it fills the port, and in tests without
 * one, nobody is present, so notifications are kept and pushed to every device and no toast shows,
 * as the dispatcher did when it had no presence yet.
 */
export class PresencePort implements Presence {
  private tabs: Presence | null = null

  /** The hub's answers from now on. One hub per daemon; a second registration replaces the first. */
  fill(tabs: Presence): void {
    this.tabs = tabs
  }

  visibleEndpoints(userId: string): Set<string> {
    return this.tabs?.visibleEndpoints(userId) ?? new Set()
  }

  watchesVisibly(conversationId: string, userId: string): boolean {
    return this.tabs?.watchesVisibly(conversationId, userId) ?? false
  }

  toast(userId: string, notification: InAppNotification, record?: NotificationRecordRef): void {
    this.tabs?.toast(userId, notification, record)
  }

  decisionsChanged(userId: string): void {
    this.tabs?.decisionsChanged(userId)
  }

  notificationsChanged(userId: string): void {
    this.tabs?.notificationsChanged?.(userId)
  }

  chime(userId: string, kind: NotificationKind, conversationId: string | null): void {
    this.tabs?.chime?.(userId, kind, conversationId)
  }

  settingsChanged(userId: string): void {
    this.tabs?.settingsChanged?.(userId)
  }

  highlight(userId: string, conversationId: string, landmark: InterfaceLandmark, caption: string): number {
    return this.tabs?.highlight?.(userId, conversationId, landmark, caption) ?? 0
  }
}
