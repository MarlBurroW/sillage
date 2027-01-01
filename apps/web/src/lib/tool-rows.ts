import { isSpawnTool } from '@sillage/protocol'
import { hasVisibleContent, threadOf, type ChatItem, type ToolItem } from './chat-fold'
import { isSillageTool } from './sillage-tools'

/** Les suites restent distinctes des autres événements ; leur repli relève de la lecture du fil. */

export type ChatRow =
  | { kind: 'item'; key: string; item: ChatItem }
  | { kind: 'tool'; key: string; tool: ToolItem }
  | { kind: 'tool-group'; key: string; tools: ToolItem[]; complete: boolean }

/**
 * Split a thread into displayable rows. `thread` identifies its author: `null` for the main agent,
 * spawning call ID for a subagent (see `threadOf`). With `thinkingShown` false, messages holding
 * only reasoning drop out, so the calls around them join one sequence. `welcome` marks the welcome
 * conversation, whose feature proposals close their turn like its cards.
 */
export function buildRows(items: ChatItem[], thread: string | null = null, turnRunning = false, thinkingShown = true, welcome = false): ChatRow[] {
  const rows: ChatRow[] = []
  let run: ToolItem[] = []

  // La même clé existe dès le premier appel : terminer la série ne remonte pas ses enfants.
  const flush = (boundary = false) => {
    const first = run[0]
    if (!first) return
    rows.push({ kind: 'tool-group', key: `tools-${first.id}`, tools: run,
      complete: boundary && run.every((tool) => tool.status !== 'running') })
    run = []
  }

  for (const item of items) {
    if (item.kind === 'tool') {
      if (item.parentToolCallId !== thread) continue

      // Subagent launches retain a row: the only sign that a whole part of the work happened
      // elsewhere, indistinguishable from a `Read` if buried in a five-tool group. Likewise,
      // scheduled tasks containing a check script and proposed actions retain their row because
      // it carries requested approval that collapsing would hide.
      if (isSpawnTool(item.name) || proposesCheck(item) || isSillageTool(item.name, 'register_action')) {
        flush()
        rows.push({ kind: 'tool', key: item.id, tool: item })
      } else {
        run.push(item)
      }
      continue
    }

    if (threadOf(item) !== thread) continue

    // An invisible item must not interrupt a tool sequence.
    if (!hasVisibleContent(item, thinkingShown)) continue

    const textResumed = item.kind === 'message' && (item.streamingText.trim().length > 0 || item.blocks.some((block) => block.type === 'text' && block.text.trim().length > 0))
    flush(textResumed)
    // A restarted CLI can reuse an earlier request ID. Keep component state
    // while resolving that request, never when mounting a new one with its ID.
    const prompt = item.kind === 'question' || item.kind === 'permission' || item.kind === 'plan' || item.kind === 'elicitation'
    const key = prompt && item.position !== undefined ? `${item.kind}:${item.position}:${item.id}` : item.id
    rows.push({ kind: 'item', key, item })
  }
  flush(!turnRunning)

  // Une pensée ou une notice peut séparer les appels du texte qui clôt leur série.
  let textAfter = !turnRunning
  for (let index = rows.length - 1; index >= 0; index -= 1) {
    const row = rows[index]!
    if (row.kind === 'item' && row.item.kind === 'message' && (row.item.streamingText.trim() || row.item.blocks.some((block) => block.type === 'text' && block.text.trim()))) textAfter = true
    if (row.kind === 'tool-group' && textAfter && row.tools.every((tool) => tool.status !== 'running')) row.complete = true
  }
  return cardsEndTheirTurn(rows, welcome)
}

/**
 * A welcome card closes the turn that showed it: what the agent wrote after it goes above, so the
 * card is the last thing before the person's answer. Models write after a tool call however they
 * are told not to. Answered cards stay there too, so answering moves nothing. A feature proposal
 * does the same in the welcome conversation, where the agent then points to the card "below";
 * elsewhere it keeps its place in time.
 */
function cardsEndTheirTurn(rows: ChatRow[], welcome: boolean): ChatRow[] {
  const isCard = (row: ChatRow) => row.kind === 'item' && (row.item.kind === 'welcome_card' || (welcome && row.item.kind === 'feature_proposal'))
  if (!rows.some(isCard)) return rows
  const ordered: ChatRow[] = []
  let held: ChatRow[] = []
  for (const row of rows) {
    if (isCard(row)) {
      held.push(row)
      continue
    }
    if (row.kind === 'item' && row.item.kind === 'message' && row.item.role === 'user') {
      ordered.push(...held)
      held = []
    }
    ordered.push(row)
  }
  return [...ordered, ...held]
}

/** A schedule_task or update_schedule call that brings a check script, which then awaits approval. */
export function proposesCheck(tool: ToolItem): boolean {
  if (!isSillageTool(tool.name, 'schedule_task') && !isSillageTool(tool.name, 'update_schedule')) return false
  const input = tool.input as { check_script?: unknown } | null
  return typeof input?.check_script === 'string' && input.check_script.trim() !== ''
}
