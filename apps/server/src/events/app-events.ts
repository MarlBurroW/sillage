import { EventEmitter } from 'node:events'
import type { AgentConfig, ConversationMetrics, ConversationStatus, ListKind, SessionDoing } from '@sillage/protocol'

/**
 * Who rereads after a list change. `shared` reaches every open tab, whoever it belongs to: each
 * tab then drops the subscriptions and folder watches its account lost (a deleted session, a
 * project made private), so a change that can revoke access must be shared. `personal` reaches
 * one account's tabs, for what concerns nobody else: bookmarks, pins, personal discussions.
 *
 * `kinds` names what changed (see protocol `LIST_KINDS`); absent, the tabs reread every list, as
 * for a change too broad to name (a project deleted with everything in it).
 */
export type ListsChange =
  | { reach: 'shared'; kinds?: readonly ListKind[] }
  | { reach: 'personal'; userId: string; kinds?: readonly ListKind[] }

/** `status` payload, sent unchanged as the same-named WebSocket message: the hub only rebroadcasts. */
export interface StatusBroadcast {
  conversationId: string
  status: ConversationStatus
  warm: boolean
  background: number
  loops: number
  /** See protocol `status`: active configuration or `null` for cold sessions. */
  appliedConfig: AgentConfig | null
  lastNotableSeq: number
  metrics: ConversationMetrics
}

/** `doing` payload, sent unchanged as the same-named WebSocket message. */
export interface DoingBroadcast {
  conversationId: string
  doing: SessionDoing | null
}

interface AppEventMap {
  listsChanged: ListsChange
  read: { conversationId: string; userId: string }
  status: StatusBroadcast
  doing: DoingBroadcast
  /** A CLI or an agent retitled a session. */
  title: { conversationId: string; title: string }
  /** A session's working directory changed (it moved project): watches on the old one are stale. */
  workspace: { conversationId: string }
}

export type AppEventName = keyof AppEventMap

/** What a domain function that changes a list takes: it announces the change, and nothing else. */
export type ListEvents = Pick<AppEvents, 'listsChanged'>

/**
 * What the daemon announces to whoever presents it: today the WebSocket hub, and the notifications
 * for statuses. Built once by the composition root and handed to what changes the state, through
 * constructors and parameters, so a domain function announces its own change whichever door it
 * came through (the interface, the v1 API, an agent's MCP tool) instead of a table of routes doing
 * it for the interface alone.
 *
 * Delivery is synchronous, in the emitter's call, as the untyped bus it replaces was: a listener
 * reads the state the change just wrote.
 */
export class AppEvents {
  private readonly emitter = new EventEmitter()

  listsChanged(change: ListsChange): void {
    this.emitter.emit('listsChanged', change)
  }

  read(conversationId: string, userId: string): void {
    this.emitter.emit('read', { conversationId, userId })
  }

  status(update: StatusBroadcast): void {
    this.emitter.emit('status', update)
  }

  doing(update: DoingBroadcast): void {
    this.emitter.emit('doing', update)
  }

  title(conversationId: string, title: string): void {
    this.emitter.emit('title', { conversationId, title })
  }

  workspace(conversationId: string): void {
    this.emitter.emit('workspace', { conversationId })
  }

  /** Returns the unsubscription. */
  on<K extends AppEventName>(name: K, listener: (payload: AppEventMap[K]) => void): () => void {
    this.emitter.on(name, listener)
    return () => this.emitter.off(name, listener)
  }
}

/**
 * A change to a conversation as the lists show it, reaching whoever can read it: a personal
 * discussion its account only, a project conversation whoever reads the project.
 */
export function conversationChange(
  conversation: { projectId: string | null; userId: string },
  kinds: readonly ListKind[] = ['conversations'],
): ListsChange {
  return conversation.projectId === null ? { reach: 'personal', userId: conversation.userId, kinds } : { reach: 'shared', kinds }
}
