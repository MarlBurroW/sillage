import type { JournalEntry, SessionDoing, SillageEvent } from '@sillage/protocol'
import type { AppEvents } from '../events/app-events.js'
import type { EventLog } from '../events/event-log.js'

/**
 * What each running session is at, for the lists that show sessions without their journal: the tool
 * under way, or what it asked. Kept in memory from the live journal, never written: it is worth
 * nothing once the moment has passed.
 */

/** A burst of short reads says one thing: the last. Also the most a list is redrawn for one session. */
const SETTLE_MS = 400
/** What names a call in the lists. The rest of an input can weigh megabytes and is on its card. */
const NAMING = new Set([
  'command', 'description', 'file_path', 'path', 'notebook_path', 'file', 'pattern', 'query', 'url', 'uri', 'title', 'subject',
  'skill', 'name', 'element', 'taskId', 'task_id', 'id', 'number', 'card_number', 'issue_number',
])
const NAMING_CHARS = 160

const cut = (value: string) => (value.length > NAMING_CHARS ? `${value.slice(0, NAMING_CHARS)}…` : value)

function named(input: unknown): Record<string, string | number> {
  if (typeof input !== 'object' || input === null) return {}
  const kept: Record<string, string | number> = {}
  for (const [key, value] of Object.entries(input)) {
    if (!NAMING.has(key)) continue
    if (typeof value === 'number') kept[key] = value
    // The first line of a command says which one it is.
    else if (typeof value === 'string' && value.trim()) kept[key] = cut(key === 'command' ? value.trim().split('\n', 1)[0]! : value)
  }
  return kept
}

type Tool = Extract<SessionDoing, { kind: 'tool' }>
type Asked = Extract<SessionDoing, { kind: 'asks' }>

interface Session {
  /** Calls of the main agent under way, in the order they started. */
  tools: Map<string, Tool>
  asked: Map<string, Asked>
  timer: NodeJS.Timeout | null
}

export class SessionDoings {
  private readonly sessions = new Map<string, Session>()

  constructor(log: Pick<EventLog, 'subscribeAll'>, private readonly events: Pick<AppEvents, 'doing'>) {
    log.subscribeAll((entry) => this.observe(entry))
  }

  private observe({ conversationId, event, ts }: JournalEntry): void {
    const session = this.sessions.get(conversationId)
    if (event.type === 'turn.completed' || event.type === 'session.ended') {
      if (!session) return
      this.sessions.delete(conversationId)
      if (session.timer) clearTimeout(session.timer)
      this.events.doing({ conversationId, doing: null })
      return
    }
    const open = session ?? { tools: new Map(), asked: new Map(), timer: null }
    if (!apply(open, event, ts)) return
    this.sessions.set(conversationId, open)
    open.timer ??= setTimeout(() => {
      open.timer = null
      this.events.doing({ conversationId, doing: current(open) })
    }, SETTLE_MS).unref()
  }
}

/** What it waits for comes before what it does: that one needs somebody. */
function current(session: Session): SessionDoing | null {
  return [...session.asked.values()][0] ?? [...session.tools.values()].at(-1) ?? null
}

/** Whether the event changes anything here. */
function apply({ tools, asked }: Session, event: SillageEvent, since: number): boolean {
  switch (event.type) {
    case 'tool.started': {
      // A sub-agent's own calls are not what the session is at: the call that launched it is.
      if (event.parentToolCallId !== null) return false
      const { name, title, presentation, input } = event
      tools.set(event.toolCallId, { kind: 'tool', name, input: named(input), since, ...(title ? { title: cut(title) } : {}), ...(presentation ? { presentation } : {}) })
      return true
    }
    case 'tool.input_updated': {
      const tool = tools.get(event.toolCallId)
      if (!tool) return false
      tools.set(event.toolCallId, {
        ...tool, input: named(event.input), name: event.name ?? tool.name,
        ...(event.title ? { title: cut(event.title) } : {}), ...(event.presentation ? { presentation: event.presentation } : {}),
      })
      return true
    }
    case 'tool.completed':
      return tools.delete(event.toolCallId)
    case 'permission.requested':
      asked.set(event.requestId, { kind: 'asks', what: 'permission', toolName: event.toolName, since })
      return true
    case 'question.requested':
      asked.set(event.requestId, { kind: 'asks', what: 'question', since })
      return true
    case 'plan.review_requested':
      asked.set(event.requestId, { kind: 'asks', what: 'plan', since })
      return true
    case 'elicitation.requested':
      asked.set(event.requestId, { kind: 'asks', what: 'form', since })
      return true
    case 'permission.resolved':
    case 'question.resolved':
    case 'plan.review_resolved':
    case 'elicitation.resolved':
      return asked.delete(event.requestId)
    default:
      return false
  }
}
