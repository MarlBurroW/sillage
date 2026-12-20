import { readFileSync, statSync } from 'node:fs'
import { extname, isAbsolute, resolve } from 'node:path'
import { codexWebSearchInput, toolPresentation, type CanonicalToolName, type ToolPresentation, VIEWABLE_IMAGE_TYPES, type SillageEvent } from '@sillage/protocol'
import type { ThreadItem } from '@sillage/codex-bindings/v2'
import { toWorkspacePath } from '../paths.js'

type ToolStart = Extract<SillageEvent, { type: 'tool.started' }>

/** Compile-time exhaustive coverage with readable runtime fallback for newer CLIs. */
function futureItem(item: never): ThreadItem {
  return item
}

/**
 * Codex items carry no tool name: the adapter names each kind, checked against the protocol's
 * list. MCP and dynamic calls keep their own names, collaboration and unknown items a native
 * namespace.
 */
function tool(item: ThreadItem): { name: string; input: unknown; presentation?: ToolPresentation } | null {
  switch (item.type) {
    case 'commandExecution': return {
      name: 'Bash' satisfies CanonicalToolName,
      input: {
        command: item.command, cwd: item.cwd,
        // A user shell command must not register an agent's automatic PR watch.
        ...(item.source === 'userShell' ? { source: item.source } : {}),
        ...(item.commandActions?.length ? { commandActions: item.commandActions } : {}),
      },
    }
    case 'fileChange': return { name: 'Edit' satisfies CanonicalToolName, input: { changes: item.changes } }
    case 'mcpToolCall': return { name: `${item.server}/${item.tool}`, input: item.arguments, presentation: { label: toolPresentation(item.appContext?.actionName, [item.tool]).title, origin: 'mcp' } }
    case 'dynamicToolCall': return { name: [item.namespace, item.tool].filter(Boolean).join('/'), input: item.arguments, presentation: { origin: 'native' } }
    case 'collabAgentToolCall': return { name: `Collaboration/${item.tool}`, input: { prompt: item.prompt, agents: item.receiverThreadIds, model: item.model, reasoningEffort: item.reasoningEffort } }
    case 'webSearch': return {
      name: (item.action?.type === 'openPage' ? 'WebFetch' : 'WebSearch') satisfies CanonicalToolName,
      input: codexWebSearchInput(item.query, item.action),
    }
    case 'imageView': return { name: 'ViewImage' satisfies CanonicalToolName, input: { path: item.path } }
    case 'imageGeneration': return { name: 'ImageGeneration' satisfies CanonicalToolName, input: { prompt: item.revisedPrompt } }
    case 'sleep': return { name: 'Sleep' satisfies CanonicalToolName, input: { durationMs: item.durationMs } }
    case 'functionCallOutput': return { name: [item.namespace, item.name].filter(Boolean).join('/'), input: {} }
    case 'userMessage':
    case 'hookPrompt':
    case 'agentMessage':
    case 'plan':
    case 'reasoning':
    case 'subAgentActivity':
    case 'contextCompaction':
    case 'enteredReviewMode':
    case 'exitedReviewMode': return null
    default: {
      const unknown = futureItem(item)
      return { name: `Codex/${unknown.type}`, input: unknown }
    }
  }
}

/**
 * Beyond this limit retain the path only. Logs and SSE carry full base64, and Codex screenshots fit
 * comfortably below it.
 */
const MAX_INLINE_IMAGE_BYTES = 4 * 1024 * 1024

/**
 * Shared by viewed images and generated images delivered as local files. Deliberately synchronous to
 * preserve tool.completed item ordering; reading a few local megabytes has negligible latency.
 * Missing, oversized, or unknown images keep their path in the tool output instead.
 */
function readImage(cwd: string, path: string): { mediaType: string; data: string } | null {
  const absolute = isAbsolute(path) ? path : resolve(cwd, path)
  const mediaType = VIEWABLE_IMAGE_TYPES[extname(absolute).slice(1).toLowerCase()]
  if (!mediaType) return null
  try {
    if (statSync(absolute).size > MAX_INLINE_IMAGE_BYTES) return null
    return { mediaType, data: readFileSync(absolute).toString('base64') }
  } catch {
    return null
  }
}

function imageViewOutput(cwd: string, path: string): unknown {
  const image = readImage(cwd, path)
  return image ? [
    { type: 'image', source: { type: 'base64', media_type: image.mediaType, data: image.data } },
    { type: 'text', text: path },
  ] : { path }
}

export function startedItem(item: ThreadItem, parentToolCallId: string | null): SillageEvent[] {
  if (item.type === 'contextCompaction') return [{ type: 'context.compaction_started' }]
  // Codex streams no reasoning: its summary comes in one piece as the item completes (probed on
  // 0.172.0, `summary` auto or detailed). Opening the message now shows the reasoning while it
  // runs and dates its start, so the thread can tell how long it lasted.
  if (item.type === 'reasoning') return [{ type: 'thinking.delta', messageId: item.id, text: '', parentToolCallId }]
  const action = tool(item)
  return action ? [{ type: 'tool.started', toolCallId: item.id, ...action, parentToolCallId } satisfies ToolStart] : []
}

export function completedItem(
  item: ThreadItem, cwd: string, durationMs: number, parentToolCallId: string | null,
): SillageEvent[] {
  const action = tool(item)
  // Completion may refine arguments, human metadata, or even the initial tool kind.
  // Output-only items carry no arguments, so must not erase an earlier input.
  const update: SillageEvent[] = action && item.type !== 'functionCallOutput'
    ? [{ type: 'tool.input_updated', toolCallId: item.id, ...action }] : []
  return [...update, ...completedEvents(item, cwd, durationMs, parentToolCallId)]
}

function completedEvents(
  item: ThreadItem, cwd: string, durationMs: number, parentToolCallId: string | null,
): SillageEvent[] {
  const finish = (output: unknown, isError = false, duration = durationMs): SillageEvent => ({
    type: 'tool.completed', toolCallId: item.id, output, isError, durationMs: duration,
  })
  switch (item.type) {
    case 'agentMessage':
    case 'plan': return [{
      type: 'message.completed', messageId: item.id, role: 'assistant', parentToolCallId,
      blocks: item.type === 'agentMessage' && item.questions?.length ? [] : [{ type: 'text', text: item.text }],
    }]
    case 'reasoning': {
      const text = [...item.summary, ...item.content].join('\n\n')
      return [{ type: 'message.completed', messageId: item.id, role: 'assistant', parentToolCallId,
        blocks: text ? [{ type: 'thinking', text }] : [] }]
    }
    case 'commandExecution': return [finish(item.aggregatedOutput, item.status === 'failed' || item.status === 'declined', item.durationMs ?? durationMs)]
    case 'fileChange': return [
      finish(item.changes, item.status === 'failed' || item.status === 'declined'),
      ...(item.status === 'completed' ? item.changes.map((change): SillageEvent => ({
        type: 'file.edited', toolCallId: item.id, path: toWorkspacePath(cwd, change.path),
        action: change.kind.type === 'add' ? 'created' : change.kind.type === 'delete' ? 'deleted' : 'modified',
      })) : []),
    ]
    case 'mcpToolCall': return [finish(item.result ?? item.error,
      item.status === 'failed' || item.error != null, item.durationMs ?? durationMs)]
    case 'dynamicToolCall': return [finish(item.contentItems, item.status === 'failed' || item.success === false, item.durationMs ?? durationMs)]
    case 'collabAgentToolCall': return [finish(item.agentsStates, item.status === 'failed')]
    case 'webSearch': return [
      finish({ query: item.query, action: item.action, results: item.results }),
    ]
    case 'imageView': return [finish(imageViewOutput(cwd, item.path))]
    case 'imageGeneration': {
      const failed = item.failure != null || item.status === 'failed'
      const image = failed ? null : 'result' in item && item.result
        ? { mediaType: 'image/png', data: item.result }
        : item.savedPath ? readImage(cwd, item.savedPath) : null
      return [
        finish({ status: item.status, revisedPrompt: item.revisedPrompt, savedPath: item.savedPath, failure: item.failure }, failed),
        ...(image ? [{
          type: 'message.completed', messageId: `image-${item.id}`, role: 'assistant', parentToolCallId,
          blocks: [{ type: 'image', mimeType: image.mediaType, url: `data:${image.mediaType};base64,${image.data}` }],
        } satisfies SillageEvent] : []),
      ]
    }
    case 'sleep': return [finish({ durationMs: item.durationMs })]
    case 'functionCallOutput': return [finish(item.output)]
    case 'contextCompaction': return [{ type: 'context.compacted', trigger: 'unknown', preTokens: null, postTokens: null }]
    case 'hookPrompt': return [{ type: 'prompt.injected', text: item.fragments.map((fragment) => fragment.text).join('\n\n') }]
    case 'enteredReviewMode':
    case 'exitedReviewMode': return [{
      type: 'agent.notice', code: item.type, level: 'info',
      message: item.type === 'enteredReviewMode' ? 'Codex starts a review.' : 'Codex finished the review.', details: item.review,
    }]
    case 'userMessage': // Already journaled on send.
    case 'subAgentActivity': // Associated with its subagent by the runner.
      return []
    default: return [finish(futureItem(item))]
  }
}
