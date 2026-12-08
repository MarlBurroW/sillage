/**
 * Shows one agent only its own tabs of a shared browser (card #215). A browser profile is a single
 * Chromium holding the user's sign-ins, used by several sessions at once and by the person signing
 * in. Playwright MCP, connecting over CDP, adopts every existing page and makes the first one its
 * current tab (`_initializeBrowserContext`, probed on @playwright/mcp 0.0.86): without this filter a
 * second agent would drive the first one's tab.
 *
 * Sits between the agent's CDP client and the browser, on browser-level messages only (those
 * without a `sessionId`); a page's own session traffic belongs to whoever attached it. A target is
 * the agent's when it created it (`Target.createTarget`) or when one of its targets opened it (a
 * popup), or when it is `given` to it: a tab a person prepared for its session from the
 * conversation's panel, or one of its own kept across a reconnection. Other targets never reach it:
 * their auto-attach is undone on the agent's behalf (resumed first if Chromium held it for the
 * debugger, or that tab would stay frozen for everyone), they are dropped from target lists and
 * events, and commands naming them fail as if they did not exist.
 */

type Message = { id?: number; method?: string; params?: Record<string, unknown>; result?: Record<string, unknown>; error?: unknown; sessionId?: string }
type TargetInfo = { targetId: string; type: string; openerId?: string }

/** Ids of the filter's own commands, far above any client's counter, so their replies are recognised. */
const OWN_ID_BASE = 1_000_000_000

/** Client commands that name a target, refused for targets that are not the agent's. */
const TARGETED_COMMANDS = new Set(['Target.attachToTarget', 'Target.activateTarget', 'Target.closeTarget', 'Target.getTargetInfo', 'Target.detachFromTarget', 'Browser.getWindowForTarget'])

/** Page-like targets an agent can own; anything else at browser level (service workers) it is not handed. */
const PAGE_TYPES = new Set(['page', 'tab'])

export interface FilterOutput {
  /** Messages for the agent, in order. */
  toClient: string[]
  /** Messages for the browser, in order. */
  toBrowser: string[]
}

export class AgentTabFilter {
  /** Targets this agent created or opened from one of its own. */
  readonly owned = new Set<string>()
  /** Targets seen and hidden: commands naming them fail. */
  private readonly hidden = new Set<string>()
  /** Auto-attach sessions undone on the agent's behalf: whatever still arrives on them is dropped. */
  private readonly dropped = new Set<string>()
  /** Client command ids awaiting a reply the filter must read. */
  private readonly pending = new Map<number, string>()
  /** `Target.createTarget` calls in flight: until their reply names the new target, unknown pages wait. */
  private creating = 0
  private held: Message[] = []
  private nextOwnId = OWN_ID_BASE

  /**
   * `given`: whether a tab is the agent's though it did not open it (its conversation's, card #234).
   * `claimed`: told of each tab the agent gets by creating it or by a popup of one of its own.
   */
  constructor(
    private readonly given: (targetId: string) => boolean = () => false,
    private readonly claimed: (targetId: string) => void = () => {},
  ) {}

  fromClient(text: string): FilterOutput {
    const out: FilterOutput = { toClient: [], toBrowser: [] }
    const message = parse(text)
    if (!message || message.sessionId || message.id === undefined || !message.method) {
      out.toBrowser.push(text)
      return out
    }
    const targetId = typeof message.params?.targetId === 'string' ? message.params.targetId : null
    if (targetId && TARGETED_COMMANDS.has(message.method) && !this.owned.has(targetId) && this.hidden.has(targetId)) {
      out.toClient.push(JSON.stringify({ id: message.id, error: { code: -32602, message: 'No target with given id found' } }))
      return out
    }
    if (message.method === 'Target.createTarget') this.creating++
    if (message.method === 'Target.createTarget' || message.method === 'Target.getTargets') this.pending.set(message.id, message.method)
    out.toBrowser.push(text)
    return out
  }

  fromBrowser(text: string): FilterOutput {
    const out: FilterOutput = { toClient: [], toBrowser: [] }
    const message = parse(text)
    if (!message) {
      out.toClient.push(text)
      return out
    }
    if (message.id !== undefined && message.id >= OWN_ID_BASE) return out
    if (message.sessionId) {
      if (!this.dropped.has(message.sessionId)) out.toClient.push(text)
      return out
    }
    if (message.id !== undefined) {
      this.reply(message, text, out)
      return out
    }
    this.event(message, text, out)
    return out
  }

  private reply(message: Message, text: string, out: FilterOutput): void {
    const method = this.pending.get(message.id ?? -1)
    this.pending.delete(message.id ?? -1)
    if (method === 'Target.createTarget') {
      this.creating = Math.max(0, this.creating - 1)
      const targetId = message.result?.targetId
      if (typeof targetId === 'string') {
        this.owned.add(targetId)
        this.claimed(targetId)
      }
      // The new page's attach event usually comes first: release it before the reply.
      if (this.creating === 0) this.release(out)
      out.toClient.push(text)
      return
    }
    if (method === 'Target.getTargets' && Array.isArray(message.result?.targetInfos)) {
      const infos = (message.result.targetInfos as TargetInfo[]).filter((info) => !PAGE_TYPES.has(info.type) || this.claims(info))
      out.toClient.push(JSON.stringify({ ...message, result: { ...message.result, targetInfos: infos } }))
      return
    }
    out.toClient.push(text)
  }

  private event(message: Message, text: string, out: FilterOutput): void {
    const params = message.params ?? {}
    switch (message.method) {
      case 'Target.attachedToTarget':
      case 'Target.targetCreated':
      case 'Target.targetInfoChanged': {
        const info = params.targetInfo as TargetInfo | undefined
        if (!info) break
        if (this.claims(info)) {
          out.toClient.push(text)
          return
        }
        // A page nobody claims yet may be the one this agent is creating: wait for the reply.
        if (PAGE_TYPES.has(info.type) && this.creating > 0 && !this.hidden.has(info.targetId)) {
          this.held.push(message)
          return
        }
        this.hide(message, out)
        return
      }
      case 'Target.targetDestroyed':
      case 'Target.targetCrashed': {
        const targetId = params.targetId as string
        if (this.owned.has(targetId)) {
          if (message.method === 'Target.targetDestroyed') this.owned.delete(targetId)
          out.toClient.push(text)
        } else if (!this.hidden.has(targetId)) {
          // Neither: a target this agent was never told about (a worker of no page of its own).
          out.toClient.push(text)
        }
        if (message.method === 'Target.targetDestroyed') this.hidden.delete(targetId)
        return
      }
      case 'Target.detachedFromTarget': {
        const sessionId = params.sessionId as string | undefined
        // Kept afterwards: a late message on a session undone must not slip through either.
        if (sessionId && this.dropped.has(sessionId)) return
        const targetId = params.targetId as string | undefined
        if (targetId && this.hidden.has(targetId)) return
        break
      }
    }
    out.toClient.push(text)
  }

  /** The agent's own target, one given to it, or a popup one of its targets opened: all become its own. */
  private claims(info: TargetInfo): boolean {
    if (this.owned.has(info.targetId)) return true
    if (PAGE_TYPES.has(info.type) && this.given(info.targetId)) {
      this.owned.add(info.targetId)
      return true
    }
    if (info.openerId && this.owned.has(info.openerId)) {
      this.owned.add(info.targetId)
      this.claimed(info.targetId)
      return true
    }
    return !PAGE_TYPES.has(info.type) && !this.hidden.has(info.targetId) && info.type === 'browser'
  }

  /** Keeps a target from the agent; an auto-attach made for it is resumed and undone. */
  private hide(message: Message, out: FilterOutput): void {
    const params = message.params ?? {}
    const info = params.targetInfo as TargetInfo
    this.hidden.add(info.targetId)
    if (message.method !== 'Target.attachedToTarget') return
    const sessionId = params.sessionId as string
    this.dropped.add(sessionId)
    if (params.waitingForDebugger) out.toBrowser.push(JSON.stringify({ id: this.nextOwnId++, method: 'Runtime.runIfWaitingForDebugger', sessionId }))
    out.toBrowser.push(JSON.stringify({ id: this.nextOwnId++, method: 'Target.detachFromTarget', params: { sessionId } }))
  }

  private release(out: FilterOutput): void {
    const held = this.held
    this.held = []
    for (const message of held) {
      const info = message.params?.targetInfo as TargetInfo
      if (this.claims(info)) out.toClient.push(JSON.stringify(message))
      else this.hide(message, out)
    }
  }
}

function parse(text: string): Message | null {
  try {
    const value = JSON.parse(text) as unknown
    return value && typeof value === 'object' ? value as Message : null
  } catch {
    return null
  }
}
