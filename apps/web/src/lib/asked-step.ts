import type { ChatItem, ToolItem } from './chat-fold'

/** The tool a question or a plan comes from, where the CLI journals the call as well. */
const ASKS: Partial<Record<ChatItem['kind'], string>> = { question: 'AskUserQuestion', plan: 'ExitPlanMode' }

/** A question or a plan once settled, with the time its call took: the line it leaves says both. */
export type Settled<T extends ChatItem> = T & { tookMs?: number }

/**
 * The thread without the calls that only ask. While somebody is asked, the request stands in the place
 * of its call, says all it would, and what was the same thing twice is one block. Once a permission is
 * given its call is back, with what it did. That of a question or of a plan did nothing else: its
 * request keeps the place, and takes its duration.
 *
 * Nothing in the journal links a request to its call: it is the running call of that name with the same
 * arguments, else the only one of that name. In doubt both stay.
 */
export function withoutAskedSteps(items: ChatItem[]): ChatItem[] {
  let asked: Set<ToolItem> | null = null
  for (const [index, item] of items.entries()) {
    const name = item.kind === 'permission' ? item.toolName : ASKS[item.kind]
    if (!name || !('status' in item) || item.status !== 'pending') continue
    const running = items.filter((entry): entry is ToolItem => entry.kind === 'tool' && entry.status === 'running' && entry.name === name && !asked?.has(entry))
    const step = (item.kind === 'permission' ? sameCall(running, item.input, items, index) : undefined) ?? (running.length === 1 ? running[0] : undefined)
    if (step) (asked ??= new Set()).add(step)
  }
  let timed: Map<ChatItem, ChatItem> | null = null
  // From the end: of two calls sent together, the nearest one above belongs to the last question.
  for (let index = items.length - 1; index >= 0; index--) {
    const item = items[index]!
    const name = ASKS[item.kind]
    if (!name || !('status' in item) || item.status === 'pending') continue
    const step = items.findLast((entry, at): entry is ToolItem => at < index && entry.kind === 'tool' && entry.name === name && !asked?.has(entry))
    if (!step) continue
    ;(asked ??= new Set()).add(step)
    if (step.durationMs !== null) (timed ??= new Map()).set(item, settled(item, step.durationMs))
  }
  return asked ? items.filter((item) => !asked.has(item as ToolItem)).map((item) => timed?.get(item) ?? item) : items
}

const known = new WeakMap<ChatItem, Settled<ChatItem>>()

/** The same object from one beat of the thread to the next: a line that says the same thing is not drawn again. */
function settled(item: ChatItem, tookMs: number): Settled<ChatItem> {
  const before = known.get(item)
  if (before?.tookMs === tookMs) return before
  const now = { ...item, tookMs }
  known.set(item, now)
  return now
}

/** The nearest one above the request, when several calls are the same to the letter. */
function sameCall(running: ToolItem[], input: unknown, items: ChatItem[], index: number): ToolItem | undefined {
  if (input === null || input === undefined || running.length === 0) return undefined
  const wanted = JSON.stringify(input)
  const same = running.filter((tool) => JSON.stringify(tool.input) === wanted)
  return same.findLast((tool) => items.indexOf(tool) < index) ?? same[0]
}
