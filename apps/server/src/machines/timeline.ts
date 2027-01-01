import { MACHINE_ATTACHMENT_PREFIX, machineFilename, machineMentions, machineTurnItemSchema, type AgentKind, type MachinePage, type MachineParent, type MachineTurnItem, type MachineAction, type MachineReply, type MachineThread } from '@sillage/protocol'
import type { ChatItem, TaskState, ThreadPage } from '@sillage/protocol/chat-state'
import { unauthorized } from '../errors.js'
import { MEDIA_MARKER } from '../events/journal-media.js'
import { isSensitiveKey, isSensitiveValue, REDACTED, redactUrl } from '../http/redact.js'
import type { Runtime } from './operations.js'
import { MAX_PEER_REPLY_BYTES } from './transport.js'

type Read = Extract<MachineAction, { action: 'timeline' }>
type Loaded = Extract<ThreadPage, { building: false }>
type Head = Pick<MachineThread, 'session' | 'writable' | 'revision' | 'pending'> & Pick<MachineReply<'timeline'>, 'continuation'> & { lastSeq: number; hasContext: boolean; fileOwner?: string }

const size = (value: unknown) => Buffer.byteLength(JSON.stringify(value ?? null))
const shorten = (text: string, limit = 64_000) => text.length > limit ? text.slice(0, limit - 1) + '…' : text

// Tool descriptions need the command itself. Credential fields, inline blobs and
// references to the host's storage have no use in the remote reader.
function detail(value: unknown, limit: number, running = false) {
  const json = JSON.stringify(value ?? null, (key, entry: unknown) => {
    if (key && key !== 'command' && key !== 'args' && isSensitiveKey(key)) return REDACTED
    if (typeof entry !== 'string') return entry
    if (entry.includes(MEDIA_MARKER) || isSensitiveValue(entry) || /^(?:data:(?:image|audio|video|application)\/|\/api\/)/i.test(entry)) return REDACTED
    return /^https?:\/\//i.test(entry) ? redactUrl(entry) : entry
  })
  const bytes = Buffer.byteLength(json)
  const clean: unknown = JSON.parse(json)
  // A bounded live command must advance with each chunk. The host still keeps
  // its normal final output, so this is not a storage retention event.
  if (running && bytes > limit && typeof clean === 'string') {
    const tail = clean.slice(2 - limit / 4).replace(/^[\uDC00-\uDFFF]/, '')
    return { value: '…\n' + tail, bytes: undefined }
  }
  return bytes > limit
    ? { value: shorten(typeof clean === 'string' ? clean : json, limit / 4), bytes }
    : { value: clean, bytes: undefined }
}

/** Only a body attached to the visible occurrence of the call may be expanded.
 * The row's actual reference determines the field and the block, not the peer. */
export function toolBody(log: Runtime['log'], { id, projectId, ref }: Extract<MachineAction, { action: 'toolBody' }>) {
  const item = log.thread.linkedTool(id, ref.position, ref.parent)
  const stored = ref.field === 'input' ? item?.inputRef : item?.outputRef
  if (!item || !stored || stored.seq !== ref.seq || stored.field !== ref.field) throw unauthorized()
  const body = log.eventBody(id, stored.seq, stored.field, stored.block, { maxBytes: 512 * 1024 })
  const shown = detail(body ? body.value : item[ref.field], 256 * 1024)
  return { id, projectId, ref, value: shown.value, truncated: !body || shown.bytes !== undefined }
}

function attachmentBlock(runtime: Runtime, owner: string, sessionId: string, url: string) {
  const id = /^\/api\/attachments\/([a-f0-9-]{36})$/i.exec(url)?.[1]
  const row = id && runtime.attachments.get(id)
  if (!row || row.userId !== owner || row.conversationId !== sessionId || !machineFilename.safeParse(row.filename).success) return
  return { type: 'file' as const, name: row.filename, mimeType: row.mimeType, sizeBytes: row.sizeBytes, url: MACHINE_ATTACHMENT_PREFIX + row.id }
}

const note = (text: string | null | undefined, limit: number) =>
  text ? (isSensitiveValue(text) || text.includes(MEDIA_MARKER) ? REDACTED : shorten(text, limit)) : null

export function visibleItem(item: ChatItem, writable: boolean, attachment?: (url: string) => ReturnType<typeof attachmentBlock>,
  parent?: MachineParent, task?: TaskState): MachineTurnItem | null {
  // Child pages use relative roots. Do not copy prompts, queue entries or
  // interactive requests from the main conversation into a child panel.
  if (parent) {
    if (!writable || (item.kind !== 'tool' && item.kind !== 'message') || item.parentToolCallId !== parent.id) return null
    item = { ...item, parentToolCallId: null }
  }
  let view: unknown = item
  if (item.kind === 'message') {
    if (item.parentToolCallId !== null) return null
    const blocks = []
    let left = 96_000
    for (const block of item.blocks) {
      if (attachment && (block.type === 'file' || block.type === 'image')) {
        const file = attachment(block.url)
        if (file) blocks.push(file)
        if (blocks.length === 512) break
        continue
      }
      if (block.type !== 'text' && !(writable && block.type === 'thinking')) continue
      const text = shorten(block.text, left)
      if (text && block.type === 'text') {
        const picked = attachment && item.role === 'user' ? machineMentions.safeParse(block.mentions) : null
        const mentions = picked?.success ? picked.data.filter(path => text.includes('@' + path)) : []
        blocks.push({ type: 'text', text, ...(mentions.length ? { mentions } : {}), ...(block.summarized ? { summarized: true } : {}) })
      } else if (text) blocks.push({ ...block, text })
      left -= text.length
      if (!left || blocks.length === 512) break
    }
    const streamingText = shorten(item.streamingText, 96_000)
    if (!writable && !blocks.length && !streamingText) return null
    view = { ...item, blocks, streamingText,
      streamingThinking: writable ? shorten(item.streamingThinking) : '',
      thinkingPending: writable ? item.thinkingPending : undefined,
      thinkingEndedAt: writable ? item.thinkingEndedAt : undefined }
  } else if (!writable) return null
  else if (item.kind === 'tool') {
    if (item.parentToolCallId !== null) return null
    const output = detail(item.output, 48_000, item.status === 'running')
    view = { ...item, input: detail(item.input, 24_000).value, output: output.value, outputBytes: null,
      inputRef: item.inputRef && { ...item.inputRef, position: item.position, parent },
      outputRef: item.outputRef && { ...item.outputRef, position: item.position, parent },
      task: task && task.toolCallId === item.id ? {
        id: task.id, toolCallId: item.id, done: task.done, durationMs: task.durationMs, outcome: task.outcome,
        totalTokens: task.totalTokens, toolUses: task.toolUses,
        activity: note(task.activity, 2048), summary: note(task.summary, 4096),
      } : undefined,
      outputLightened: item.outputLightened ?? (item.outputRef ? undefined : item.outputBytes ?? output.bytes) }
  } else if (item.kind === 'elicitation') {
    if (item.mode !== 'form') return null
    view = { ...item, content: {}, url: null }
  } else if (item.kind === 'permission') {
    const input = detail(item.input, 96_000)
    // Never ask for consent to a truncated or masked operation.
    if (input.bytes || JSON.stringify(input.value) !== JSON.stringify(item.input ?? null)) return null
  }
  const parsed = machineTurnItemSchema.safeParse(view)
  if (!parsed.success || size(parsed.data) > 512_000) return null
  return parsed.data
}

export function turnBoundary(log: Runtime['log'], id: string, through?: number) {
  return log.latest(id, ['turn.started', 'turn.completed', 'session.ended'], 1,
    { before: through === undefined ? undefined : through + 1 })[0]?.seq ?? 0
}

// Bind a targeted stop to the run the user actually saw. A CLI may revive
// the same task after its spawning call has returned.
export function agentStop(runtime: Runtime, session: { id: string; agent: AgentKind }, page: Loaded,
  parent: MachineParent, caller: ChatItem, task?: TaskState): MachinePage['stopAgent'] {
  if (caller.kind !== 'tool' || caller.status !== 'done' || !task || task.done || task.toolCallId !== parent.id ||
      !page.state.background.some(job => job.id === task.id) ||
      !runtime.registry.adapter(session.agent).capabilities(page.state.cliVersion ?? null).stopBackgroundTask) return
  const runId = task.runId ?? null
  if (runId !== null && (!runId || runId.length > 2048)) return
  return { parent, taskId: task.id, runId, turn: page.state.turnBoundary ?? turnBoundary(runtime.log, session.id, page.cursor) }
}

function project(runtime: Runtime, head: Head, page: Loaded, delta: boolean, parent?: MachineParent): MachinePage {
  const { writable, session, fileOwner } = head
  const file = !parent && fileOwner ? (url: string) => attachmentBlock(runtime, fileOwner, session.id, url) : undefined
  const { state, cursor } = page
  const items: MachineTurnItem[] = []
  const removed: number[] = []
  const queued: MachinePage['queued'] = []
  let hostOnly = !parent && writable && runtime.log.thread.pendingRequests(session.id).some(item => !visibleItem(item, true))
  let budget = MAX_PEER_REPLY_BYTES - 32_000
  if (writable && !parent) {
    for (const entry of state.queued) {
      const bytes = size(entry)
      if (queued.length >= 512 || entry.text.length > 128_000 || bytes > budget / 3) { hostOnly = true; break }
      queued.push(entry)
      budget -= bytes + 1
    }
  }
  const caller = parent && runtime.log.thread.spawningTool(session.id, parent)
  const progress = writable ? runtime.log.thread.spawnProgress(session.id, caller ? [caller, ...state.items] : state.items) : null
  let spawn: MachinePage['spawn']
  if (caller) {
    // When following a nested agent its parent's page is not being read.
    // Send the current status without echoing a long prompt or tool result.
    const input = Object.fromEntries(Object.entries((caller.input ?? {}) as Record<string, unknown>)
      .filter(([key, value]) => ['subagent_type', 'description', 'model', 'effort'].includes(key) && typeof value === 'string'))
    const summary = visibleItem({ ...caller, input, output: null, inputRef: undefined, outputRef: undefined,
      parentToolCallId: null }, true, undefined, undefined, progress?.get(caller.position!))
    if (summary?.kind !== 'tool') throw unauthorized()
    spawn = summary
    budget -= size(spawn)
  }
  let before = page.hasMore ? page.before : null
  for (const item of [...state.items].reverse()) {
    const row = visibleItem(item, writable, file, parent, progress?.get(item.position!))
    if (!row) {
      if (delta && item.position !== undefined) removed.push(item.position)
      continue
    }
    const bytes = size(row)
    if (items.length >= 512 || bytes > budget) {
      before = items.at(-1)?.position ?? before
      if (delta || ('status' in row && row.status === 'pending')) hostOnly = true
      break
    }
    items.push(row)
    budget -= bytes + 1
  }
  const capabilities = writable && !parent ? runtime.registry.adapter(session.agent).capabilities(state.cliVersion ?? null) : null
  return {
    stopAgent: parent && caller ? agentStop(runtime, session, page, parent, caller, progress?.get(parent.position)) : undefined,
    items: items.reverse(), removed, queued, cursor, before, delta, hostOnly, spawn, subagents: writable ? 1 : undefined,
    turnRunning: state.turnRunning, turnStartedAt: state.turnStartedAt ?? null,
    turn: capabilities ? state.turnBoundary ?? turnBoundary(runtime.log, session.id, cursor) : 0,
    modelFallback: capabilities ? state.modelFallback ?? null : undefined,
    continuations: capabilities ? 1 : undefined,
    canSteer: capabilities?.steer ?? false,
    shortcuts: capabilities ? {
      commands: state.commands.length > 0, skillsAsCommands: !!capabilities.skillsAsCommands, compact: !!capabilities.compact,
      sideQuestion: head.hasContext && capabilities.sideQuestion,
    } : undefined,
    compacting: state.compacting, context: capabilities ? state.context : null,
    thinkingTokens: capabilities ? state.thinkingTokens : null,
  }
}

function waitFor(subscribe: (callback: () => void) => () => void, ms: number, signal?: AbortSignal) {
  if (signal?.aborted) return
  return new Promise<void>(resolve => {
    const unsubscribe = subscribe(finish)
    const timeout = setTimeout(finish, ms)
    signal?.addEventListener('abort', finish)
    function finish() {
      signal?.removeEventListener('abort', finish)
      clearTimeout(timeout)
      unsubscribe()
      resolve()
    }
  })
}

/** Re-read ownership, scope and the grant after every wait. No transaction or
 * connection to the runner is held during long polling. */
export async function timeline(runtime: Runtime, action: Read, current: () => Head, signal?: AbortSignal) {
  const { parent } = action
  const allowed = () => {
    const value = current()
    if (parent && !value.writable) throw unauthorized()
    return value
  }
  let head = allowed()
  if (action.wait && action.before === undefined && action.after === head.lastSeq) {
    await waitFor(callback => runtime.log.subscribe(action.id, callback), 3500, signal)
    head = allowed()
  }
  const after = action.before === undefined ? action.after : undefined
  const through = head.lastSeq
  const read = () => runtime.log.thread.page(action.id, action.before, after, { through, textOnly: !head.writable, parent })
  let page = read()
  if (page.building && !page.unavailable && !signal?.aborted) {
    await waitFor(callback => runtime.log.thread.onReady(action.id, callback), 700, signal)
    head = allowed()
    page = read()
  }
  const { session, revision, writable, pending } = head
  return { session, continuation: head.continuation, revision: parent ? undefined : revision, writable, pending: !parent && pending, parent,
    page: page.building ? null : project(runtime, head, page, after !== undefined && !page.reset, parent),
    unavailable: page.building && page.unavailable ? true : undefined }
}
