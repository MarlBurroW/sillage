import { ADVISOR_TOOL, type AdvisorOutcome, type ContentBlock } from '@sillage/protocol'
import { advisorCallId, advisorResult } from './advisor.js'

/**
 * What the live runner (`ClaudeStreamTranslator.translate`, SDK messages) and the transcript import
 * (`transcriptTranslator`, saved JSONL entries) read the same way. Both see the same API content
 * blocks, but each kept its own reading and they drifted: an `idle` compaction was journaled as
 * such live and as `unknown` once imported. The state around them differs (durations measured
 * live, timestamps from the file; edits checked on disk, or read from the saved result) and stays
 * with each caller.
 */

type Block = Record<string, unknown>

/** One block of an assistant message. */
export type AssistantPart =
  | { kind: 'content'; block: ContentBlock }
  | { kind: 'tool'; toolCallId: string; name: string; input: unknown }
  /** Run by the API, not the CLI: no permission and no `tool_result` comes for it. */
  | { kind: 'advisor_call'; toolCallId: string; name: typeof ADVISOR_TOOL; input: unknown }
  | { kind: 'advice'; toolCallId: string; outcome: AdvisorOutcome }

/** Field 8 (block kind) of the signature envelope, a protobuf string of nine bytes: `narration`. */
const NARRATION_FIELD = Buffer.from('\x42\x09narration', 'latin1')
/** Base64 of `narration` where the envelope puts it, to find candidate rows in SQL without decoding. */
export const NARRATION_BASE64 = 'bmFycmF0aW9u'

/**
 * Whether a `thinking` block holds a progress update rather than reasoning. Since Fable 5 and
 * Opus 5.5, what the model writes to the user between tool calls comes back as a thinking block of
 * its own once longer than a sentence or two. Only the signature tells them apart; the CLI reads
 * it for its live messages (`narration_block_indexes`), but not in the transcripts it saves.
 * An unreadable signature means ordinary reasoning, as the CLI decides too. Probed on 2.1.337.
 */
export function isNarration(block: Block): boolean {
  return block.type === 'thinking' && typeof block.signature === 'string'
    && Buffer.from(block.signature.slice(0, 96), 'base64').includes(NARRATION_FIELD)
}

/**
 * Null for blocks the journal does not show (redacted thinking, images the model wrote…).
 * `narration`: the CLI itself marked this block as a progress update.
 */
export function assistantPart(block: Block, narration = false): AssistantPart | null {
  const advisorCall = advisorCallId(block)
  if (advisorCall) return { kind: 'advisor_call', toolCallId: advisorCall, name: ADVISOR_TOOL, input: block.input ?? {} }
  const advice = advisorResult(block)
  if (advice) return { kind: 'advice', ...advice }
  if (block.type === 'text' && typeof block.text === 'string') return { kind: 'content', block: { type: 'text', text: block.text } }
  // Written for the user: journaled as text, so the thread, search and exports all show it.
  if (block.type === 'thinking' && typeof block.thinking === 'string' && block.thinking.trim() && (narration || isNarration(block))) {
    return { kind: 'content', block: { type: 'text', text: block.thinking.trim(), summarized: true } }
  }
  if (block.type === 'thinking' && typeof block.thinking === 'string') return { kind: 'content', block: { type: 'thinking', text: block.thinking } }
  if (block.type === 'tool_use' && typeof block.id === 'string') return { kind: 'tool', toolCallId: block.id, name: typeof block.name === 'string' ? block.name : '', input: block.input }
  return null
}

/** A `tool_result` block of a user message; null for any other block. */
export function toolResult(block: Block): { toolCallId: string; output: unknown; isError: boolean } | null {
  if (block.type !== 'tool_result' || typeof block.tool_use_id !== 'string') return null
  return { toolCallId: block.tool_use_id, output: block.content ?? null, isError: block.is_error === true }
}

/** What started a compaction; `idle` is the resume of a session whose cache expired (2.1.335). */
export function compactTrigger(value: unknown): 'manual' | 'auto' | 'idle' | 'unknown' {
  return value === 'manual' || value === 'auto' || value === 'idle' ? value : 'unknown'
}
