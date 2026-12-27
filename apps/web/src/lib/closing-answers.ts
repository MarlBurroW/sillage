import type { ChatRow } from './tool-rows'

/**
 * The answers a turn ended on, by message id: what the agent wrote on its way to them is not what
 * one comes back for. `last` is the one of the turn that has just ended, null while one is running,
 * whose answer is still being written.
 */
export function closingAnswers(rows: ChatRow[], running: boolean): { last: string | null; earlier: Set<string> } {
  const earlier = new Set<string>()
  let last: string | null = null
  for (const row of rows) {
    if (row.kind !== 'item' || row.item.kind !== 'message') continue
    if (row.item.role === 'user') {
      if (last) earlier.add(last)
      last = null
    } else if (row.item.streamingText || row.item.blocks.some((block) => block.type === 'text' && block.text.trim())) last = row.item.id
  }
  return { last: running ? null : last, earlier }
}
