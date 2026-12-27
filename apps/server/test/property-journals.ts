import fc from 'fast-check'
import { AUTO_REVIEW_ALLOWED_NOTICE, AUTO_REVIEW_DENIED_NOTICE, sillageEventSchema, type SillageEvent } from '@sillage/protocol'

/**
 * Journals for the replay properties. Identifiers come from small pools so that the cases the
 * replay code has to get right actually occur: a message completed in several parts, a tool call
 * id reused by a later call, a list republished, a request resolved twice.
 *
 * Two shapes. `anyJournal` orders events freely: the fold accepts any order, and a property that
 * holds there holds everywhere. `cliJournal` keeps to what the runners write (a call starts before
 * its output, a message's text precedes its completion, an interrupted turn leaves its calls open)
 * and tells a divergence the CLIs can produce from one only a random order can.
 */

const usage = { costUsd: 0.01, inputTokens: 3, outputTokens: 2, cacheCreationTokens: 0, cacheReadTokens: 1 }
const parsed = (event: unknown): SillageEvent => sillageEventSchema.parse(event)

const messageId = fc.constantFrom('m1', 'm2', 'm3')
const userId = fc.constantFrom('u1', 'u2', 'u3')
const toolId = fc.constantFrom('t1', 't2', 't3')
const taskId = fc.constantFrom('k1', 'k2')
const requestId = fc.constantFrom('r1', 'r2')
const queueId = fc.constantFrom('q1', 'q2')
const checkpointKey = fc.constantFrom('cp1', 'cp2')
const reviewId = fc.constantFrom('v1', 'v2')
/** The CLI's own thread: a fork or a lost thread started anew changes it within one conversation. */
const agentSession = fc.constantFrom('s', 's', 's2')
const runId = fc.constantFrom(undefined, 'run-a', 'run-b')
/** Mostly the main thread; `t1` doubles as a sub-agent's spawning call. */
const thread = fc.constantFrom(null, null, null, 't1')
const word = fc.constantFrom('a', 'bc', 'def ', '', 'é', '\n')

const turnStarted = fc.constant(parsed({ type: 'turn.started' }))
const turnCompleted = fc.constantFrom('end_turn', 'interrupted').map((stopReason) => parsed({ type: 'turn.completed', stopReason, ...usage }))
const sessionEnded = fc.constant(parsed({ type: 'session.ended', reason: 'interrupted' }))
const userMessage = fc.tuple(userId, word).map(([id, text]) => parsed({ type: 'message.completed', messageId: id, role: 'user', blocks: [{ type: 'text', text: `ask ${text}` }], parentToolCallId: null }))
const messageDelta = fc.tuple(messageId, word, thread).map(([id, text, parentToolCallId]) => parsed({ type: 'message.delta', messageId: id, text, parentToolCallId }))
const thinkingDelta = fc.tuple(messageId, word, thread).map(([id, text, parentToolCallId]) => parsed({ type: 'thinking.delta', messageId: id, text, parentToolCallId }))
const assistantMessage = fc.tuple(messageId, word, fc.constantFrom('text', 'thinking'), thread).map(([id, text, type, parentToolCallId]) =>
  parsed({ type: 'message.completed', messageId: id, role: 'assistant', blocks: [{ type, text: `said ${text}` }], parentToolCallId }))
const thinkingProgress = fc.integer({ min: 1, max: 9000 }).map((estimatedTokens) => parsed({ type: 'thinking.progress', estimatedTokens }))
const toolStarted = fc.tuple(toolId, thread).map(([id, parentToolCallId]) => parsed({ type: 'tool.started', toolCallId: id, name: 'Bash', input: { command: `run ${id}` }, parentToolCallId }))
const toolOutput = fc.tuple(toolId, word).map(([id, chunk]) => parsed({ type: 'tool.output_delta', toolCallId: id, chunk }))
const toolInput = toolId.map((id) => parsed({ type: 'tool.input_updated', toolCallId: id, input: { command: `rerun ${id}` } }))
const toolCompleted = fc.tuple(toolId, word, fc.boolean()).map(([id, output, isError]) => parsed({ type: 'tool.completed', toolCallId: id, output: `out ${output}`, isError, durationMs: 5 }))
const diffUpdated = word.map((patch) => parsed({ type: 'diff.updated', patch: `diff ${patch}`, files: [{ path: 'a.ts', added: patch.length, removed: 0 }] }))
const planUpdated = fc.constantFrom('pending', 'in_progress', 'completed').map((status) => parsed({ type: 'plan.updated', items: [{ text: 'step', status }] }))
const commandsUpdated = fc.subarray(['a', 'b', 'c']).map((names) => parsed({ type: 'commands.updated', commands: names.map((name) => ({ name, description: '', argumentHint: '', aliases: [] })) }))
const skillsUpdated = fc.subarray(['s', 't']).map((names) => parsed({ type: 'skills.updated', skills: names.map((name) => ({ name, description: '' })) }))
const agentOptionsUpdated = fc.constantFrom('ask', 'code').map((current) => parsed({ type: 'agent_options.updated', options: [{ id: 'mode', role: 'mode', source: 'config', name: 'Mode', description: null, type: 'select', current, choices: [] }] }))
const mcpUpdated = fc.constantFrom('pending', 'connected', 'failed').map((state) => parsed({ type: 'mcp.updated', servers: [{ name: 'docs', state, tools: [], error: null, external: false }] }))
const permissionRequested = requestId.map((id) => parsed({ type: 'permission.requested', requestId: id, toolName: 'Bash', input: { command: 'ls' }, suggestions: [] }))
const permissionResolved = fc.tuple(requestId, fc.constantFrom('allowed', 'denied', 'expired')).map(([id, decision]) => parsed({ type: 'permission.resolved', requestId: id, decision, scope: 'once', decidedBy: null }))
const questionRequested = fc.tuple(requestId, fc.boolean()).map(([id, blocking]) => parsed({ type: 'question.requested', requestId: id, questions: [], blocking }))
const questionResolved = requestId.map((id) => parsed({ type: 'question.resolved', requestId: id, status: 'answered', answers: {}, decidedBy: null }))
const messageQueued = fc.tuple(queueId, word, fc.constantFrom(undefined, 'held', 'uncertain')).map(([id, text, recovery]) =>
  parsed({ type: 'message.queued', queueId: id, text, attachmentCount: 0, ...(recovery ? { recovery, recoveryToken: '00000000-0000-4000-8000-000000000000' } : {}) }))
const messageDequeued = fc.tuple(queueId, fc.constantFrom('sent', 'cancelled', 'expired')).map(([id, reason]) => parsed({ type: 'message.dequeued', queueId: id, reason }))
const taskStarted = fc.tuple(taskId, fc.constantFrom(null, 't1', 't2'), runId).map(([id, toolCallId, run]) => parsed({ type: 'task.started', taskId: id, toolCallId, kind: 'agent', description: `task ${id}`, ...(run ? { runId: run } : {}) }))
const taskProgress = taskId.map((id) => parsed({ type: 'task.progress', taskId: id, activity: 'working', toolUses: 1, totalTokens: 10, durationMs: 100 }))
const taskCompleted = fc.tuple(taskId, fc.constantFrom('completed', 'failed', 'stopped'), fc.boolean(), runId).map(([id, status, ambient, run]) => parsed({ type: 'task.completed', taskId: id, status, summary: 'done', ambient, ...(run ? { runId: run } : {}) }))
const backgroundUpdated = fc.subarray(['k1', 'k2', 't1']).map((ids) => parsed({ type: 'background.updated', tasks: ids.map((id) => ({ id, kind: 'agent', description: id })) }))
const fileEdited = fc.tuple(toolId, fc.constantFrom('a.ts', 'b.ts'), fc.constantFrom('created', 'modified', 'deleted')).map(([id, path, action]) => parsed({ type: 'file.edited', toolCallId: id, path, action }))
const checkpointStarted = fc.tuple(checkpointKey, fc.constantFrom(undefined, undefined, 'u1', 'u2', 'u3')).map(([key, opener]) => parsed({ type: 'checkpoint.started', key, ...(opener ? { messageId: opener } : {}) }))
const checkpointCompleted = fc.tuple(checkpointKey, fc.constantFrom('ready', 'failed')).map(([key, status]) => parsed({ type: 'checkpoint.completed', key, status }))
const checkpointRestored = fc.tuple(checkpointKey, fc.boolean()).map(([key, undone]) => parsed({ type: 'checkpoint.restored', key, written: 1, deleted: 0, undone }))
const failure = fc.boolean().map((recoverable) => parsed({ type: 'error', code: 'runner_failed', message: 'failed', recoverable }))
const notice = fc.constantFrom(undefined, 'n1').map((id) => parsed({ type: 'agent.notice', ...(id ? { id } : {}), code: 'note', message: 'noted', level: 'info' }))
const usageUpdated = fc.constant(parsed({ type: 'usage.updated', costUsd: 0, inputTokens: 0, outputTokens: 0, context: { usedTokens: 10, maxTokens: 100, ratio: 0.1 } }))
const compactionStarted = fc.constant(parsed({ type: 'context.compaction_started' }))
const compacted = fc.constant(parsed({ type: 'context.compacted', trigger: 'auto', preTokens: 100, postTokens: 10 }))
const suggestion = word.map((text) => parsed({ type: 'suggestion.updated', text }))
const injected = fc.constantFrom('loop one', 'loop two').map((text) => parsed({ type: 'prompt.injected', text }))
const sessionStarted = fc.tuple(fc.constantFrom('model-a', 'model-b'), agentSession).map(([model, agentSessionId]) => parsed({ type: 'session.started', agent: 'claude', agentSessionId, model, cwd: '/tmp', tools: [] }))
/** An action Codex's automatic review denied, as the runner journals it: the notice is named after the review. */
const reviewDenial = (id: string, threadId: string) => parsed({ type: 'agent.notice', id: `auto-review-${id}`, code: AUTO_REVIEW_DENIED_NOTICE, message: 'denied', level: 'warning',
  details: { reviewId: id, threadId, action: { type: 'command', command: 'rm -rf build' } } })
/** The user allowing it once, as the session manager journals it: no id of its own, only the review's. */
const reviewAllowance = (id: string) => parsed({ type: 'agent.notice', code: AUTO_REVIEW_ALLOWED_NOTICE, message: 'allowed', level: 'info', details: { reviewId: id } })
const reviewDenied = fc.tuple(reviewId, agentSession).map(([id, threadId]) => reviewDenial(id, threadId))
const reviewAllowed = reviewId.map(reviewAllowance)

/** Any event, in any order. */
export const anyEvent: fc.Arbitrary<SillageEvent> = fc.oneof(
  { weight: 3, arbitrary: turnStarted }, { weight: 3, arbitrary: turnCompleted }, { weight: 1, arbitrary: sessionEnded },
  { weight: 2, arbitrary: userMessage }, { weight: 6, arbitrary: messageDelta }, { weight: 3, arbitrary: thinkingDelta },
  { weight: 3, arbitrary: assistantMessage }, { weight: 1, arbitrary: thinkingProgress },
  { weight: 4, arbitrary: toolStarted }, { weight: 5, arbitrary: toolOutput }, { weight: 1, arbitrary: toolInput }, { weight: 4, arbitrary: toolCompleted },
  { weight: 4, arbitrary: diffUpdated }, { weight: 2, arbitrary: planUpdated },
  { weight: 1, arbitrary: commandsUpdated }, { weight: 1, arbitrary: skillsUpdated }, { weight: 1, arbitrary: agentOptionsUpdated }, { weight: 1, arbitrary: mcpUpdated },
  { weight: 1, arbitrary: permissionRequested }, { weight: 1, arbitrary: permissionResolved },
  { weight: 1, arbitrary: questionRequested }, { weight: 1, arbitrary: questionResolved },
  { weight: 1, arbitrary: messageQueued }, { weight: 1, arbitrary: messageDequeued },
  { weight: 1, arbitrary: taskStarted }, { weight: 1, arbitrary: taskProgress }, { weight: 1, arbitrary: taskCompleted }, { weight: 1, arbitrary: backgroundUpdated },
  { weight: 1, arbitrary: fileEdited }, { weight: 1, arbitrary: checkpointStarted }, { weight: 1, arbitrary: checkpointCompleted }, { weight: 1, arbitrary: checkpointRestored },
  { weight: 1, arbitrary: failure }, { weight: 1, arbitrary: notice }, { weight: 1, arbitrary: reviewDenied }, { weight: 1, arbitrary: reviewAllowed }, { weight: 1, arbitrary: usageUpdated },
  { weight: 1, arbitrary: compactionStarted }, { weight: 1, arbitrary: compacted }, { weight: 1, arbitrary: suggestion }, { weight: 1, arbitrary: injected }, { weight: 1, arbitrary: sessionStarted },
)

export const anyJournal = (maxLength = 60): fc.Arbitrary<SillageEvent[]> => fc.array(anyEvent, { minLength: 1, maxLength })

/** What a turn can contain, as the runners write it. */
type Step =
  /** Streamed text, then its message unless the turn was cut first. `parts` > 1 is one message completed in several pieces under one id, as Claude does for two reasoning blocks. */
  | { kind: 'message'; thinking: string[]; text: string[]; parts: number; completed: boolean; thread: string | null }
  /**
   * A call with streamed output; `completed: false` is a call the turn's end interrupts. `reuse`
   * takes the previous call's id once that call has returned (Antigravity does). An id reused over
   * a call that never returned is left out: replay then drops the first call's partial output
   * (`superseded.ts` knows a call by its id alone), a known gap the properties do not cover.
   */
  | { kind: 'tool'; output: string[]; completed: boolean; reuse: boolean; thread: string | null; edits: boolean }
  | { kind: 'diffs'; patches: string[] }
  /** A permission or a question; unanswered, the end of the turn expires it. */
  | { kind: 'prompt'; question: boolean; blocking: boolean; answered: boolean }
  /** A sub-agent: its spawning call, its task, its own output, and a report that may come after the turn. `twice` is a report the CLI announces again once resumed, as Claude does for agents a restart cut. */
  | { kind: 'agent'; text: string[]; background: boolean; reported: 'in-turn' | 'later' | 'never' | 'twice'; run: boolean }
  /**
   * An action the automatic review denied, allowed by the user right away, in a later turn, or
   * never. The server refuses an allowance once the session runs another thread, so none is
   * journaled then.
   */
  | { kind: 'review'; allowed: 'now' | 'later' | 'never' }
  /** A message queued during the turn, leaving at its end unless cancelled or still waiting. */
  | { kind: 'queued'; fate: 'sent' | 'cancelled' | 'waiting' }
  | { kind: 'event'; event: SillageEvent }

const step: fc.Arbitrary<Step> = fc.oneof(
  { weight: 5, arbitrary: fc.record({ kind: fc.constant('message' as const), thinking: fc.array(word, { maxLength: 3 }), text: fc.array(word, { maxLength: 4 }), parts: fc.integer({ min: 1, max: 2 }), completed: fc.boolean(), thread }) },
  { weight: 5, arbitrary: fc.record({ kind: fc.constant('tool' as const), output: fc.array(word, { maxLength: 4 }), completed: fc.boolean(), reuse: fc.boolean(), thread, edits: fc.boolean() }) },
  { weight: 2, arbitrary: fc.record({ kind: fc.constant('diffs' as const), patches: fc.array(word, { minLength: 1, maxLength: 4 }) }) },
  { weight: 1, arbitrary: fc.record({ kind: fc.constant('prompt' as const), question: fc.boolean(), blocking: fc.boolean(), answered: fc.boolean() }) },
  { weight: 2, arbitrary: fc.record({ kind: fc.constant('agent' as const), text: fc.array(word, { maxLength: 3 }), background: fc.boolean(), reported: fc.constantFrom('in-turn' as const, 'later' as const, 'never' as const, 'twice' as const), run: fc.boolean() }) },
  { weight: 1, arbitrary: fc.record({ kind: fc.constant('review' as const), allowed: fc.constantFrom('now' as const, 'later' as const, 'never' as const) }) },
  { weight: 1, arbitrary: fc.record({ kind: fc.constant('queued' as const), fate: fc.constantFrom('sent' as const, 'cancelled' as const, 'waiting' as const) }) },
  { weight: 3, arbitrary: fc.oneof(planUpdated, commandsUpdated, skillsUpdated, mcpUpdated, usageUpdated, notice, thinkingProgress, suggestion, injected, sessionStarted,
    fc.constant(parsed({ type: 'error', code: 'send_failed', message: 'failed', recoverable: true }))).map((event) => ({ kind: 'event' as const, event })) },
)

interface Turn {
  /** A turn the manager opened for a message; false is output of a resumed session, which has no `turn.started`. */
  announced: boolean
  /** The message of the previous announced turn, delivered again after a failure: nothing new is journaled for it. */
  resent: boolean
  /** The runner's own `turn.started`, after the manager's. */
  echoed: boolean
  /**
   * The before snapshot's marker, in the three layouts journals hold. `named` carries its message's
   * ID. `unnamed` follows the message without naming it, as it did until then. `first` is the
   * oldest: the marker, then the message, and the turn opened by the runner.
   */
  checkpoint: 'none' | 'named' | 'unnamed' | 'first'
  /** What a cold start journals between the message and the marker. */
  start: SillageEvent[]
  steps: Step[]
  end: 'completed' | 'interrupted' | 'died' | 'open'
}

const turn: fc.Arbitrary<Turn> = fc.record({
  announced: fc.boolean(),
  // Rare, as it is in journals, and because it journals no message: drawn half the time it
  // halved the user messages of a thread, which then seldom ran past one page of the projection.
  resent: fc.oneof({ weight: 5, arbitrary: fc.constant(false) }, { weight: 1, arbitrary: fc.constant(true) }),
  echoed: fc.boolean(),
  checkpoint: fc.constantFrom('none' as const, 'named' as const, 'named' as const, 'unnamed' as const, 'first' as const),
  start: fc.array(fc.oneof(notice, sessionStarted, skillsUpdated, mcpUpdated), { maxLength: 3 }),
  steps: fc.array(step, { maxLength: 6 }),
  end: fc.constantFrom('completed' as const, 'completed' as const, 'interrupted' as const, 'died' as const, 'open' as const),
})

/** Turns as runners journal them, only the last of which may be left open, and the message each checkpoint was taken for. */
export const cliThread = (maxTurns = 6): fc.Arbitrary<{ events: SillageEvent[]; openers: Map<string, string> }> => fc.array(turn, { minLength: 1, maxLength: maxTurns }).map((turns) => {
  const events: SillageEvent[] = []
  const openers = new Map<string, string>()
  type Agent = { task: string; runId?: string }
  const push = (event: unknown) => { events.push(parsed(event)) }
  /** The last message sent, and whether a checkpoint was taken for it. */
  let sent: { id: string; captured: boolean } | null = null
  let messages = 0
  let tools = 0
  let prompts = 0
  let agents = 0
  let queue = 0
  /** Whether the call holding the latest id returned: only then does a later call take its id. */
  let returned = false
  /** Sub-agents whose report comes after their turn. */
  let late: Agent[] = []
  /** Sub-agents reported in their turn and announced again in the next. */
  let again: Agent[] = []
  /** The CLI thread the session runs, as the latest `session.started` names it. */
  let session = 's'
  let reviews = 0
  /** Denials the user allows in a later turn, with the thread they were made in. */
  let allowLater: { id: string; threadId: string }[] = []
  /** Journals a generated event, following the thread it may start. */
  const record = (event: SillageEvent) => {
    events.push(event)
    if (event.type === 'session.started') session = event.agentSessionId
  }
  let waiting: string[] = []
  turns.forEach((entry, index) => {
    // A conversation opens with a request: edits before any user message have nothing to be grouped under.
    const announced = entry.announced || index === 0
    for (const id of waiting) push({ type: 'message.dequeued', queueId: id, reason: 'sent' })
    waiting = []
    const key = `checkpoint-${index}`
    /** Whether this turn's marker is journaled; decided below, with its layout. */
    let captured = false
    if (announced) {
      const resent = entry.resent && sent !== null
      const id = resent ? sent!.id : `user-${index}`
      const message = { type: 'message.completed', messageId: id, role: 'user', blocks: [{ type: 'text', text: `request ${index}` }], parentToolCallId: null }
      // Only a marker that names its message can follow one delivered again: nothing but the name
      // says which message that is. And without a name, a marker written first cannot be told from
      // one following a message that got no checkpoint and no answer: the oldest layout is kept
      // for turns whose previous message has its own.
      const layout = resent && entry.checkpoint !== 'none' ? 'named'
        : entry.checkpoint === 'first' && sent !== null && !sent.captured ? 'unnamed'
          : entry.checkpoint
      captured = layout !== 'none'
      if (captured) openers.set(key, id)
      if (layout === 'first') {
        push({ type: 'checkpoint.started', key })
        push(message)
        push({ type: 'turn.started' })
      } else {
        if (!resent) push(message)
        push({ type: 'turn.started' })
        entry.start.forEach(record)
        if (layout !== 'none') push({ type: 'checkpoint.started', key, ...(layout === 'named' ? { messageId: id } : {}) })
        if (entry.echoed) push({ type: 'turn.started' })
      }
      sent = { id, captured: captured || (resent && sent!.captured) }
    }
    for (const { task, runId } of late) push({ type: 'task.completed', taskId: task, status: 'completed', summary: 'reported late', runId })
    late = []
    for (const { task, runId } of again) push({ type: 'task.completed', taskId: task, status: 'stopped', summary: 'did not finish before the previous session ended', runId })
    again = []
    // The server refuses an allowance once the thread changed: nothing is journaled then.
    for (const denial of allowLater) if (denial.threadId === session) events.push(reviewAllowance(denial.id))
    allowLater = []
    const pending: { id: string; question: boolean }[] = []
    for (const part of entry.steps) {
      if (part.kind === 'event') record(part.event)
      else if (part.kind === 'review') {
        const id = `review-${reviews += 1}`
        events.push(reviewDenial(id, session))
        if (part.allowed === 'now') events.push(reviewAllowance(id))
        else if (part.allowed === 'later') allowLater.push({ id, threadId: session })
      } else if (part.kind === 'diffs') for (const patch of part.patches) push({ type: 'diff.updated', patch: `diff ${patch}`, files: [{ path: 'a.ts', added: 1, removed: 0 }] })
      else if (part.kind === 'message') {
        const id = `msg-${messages += 1}`
        for (let piece = 0; piece < part.parts; piece += 1) {
          const last = piece === part.parts - 1
          for (const text of part.thinking) push({ type: 'thinking.delta', messageId: id, text, parentToolCallId: part.thread })
          if (part.thinking.length && (part.completed || !last)) push({ type: 'message.completed', messageId: id, role: 'assistant', blocks: [{ type: 'thinking', text: part.thinking.join('') }], parentToolCallId: part.thread })
          for (const text of part.text) push({ type: 'message.delta', messageId: id, text, parentToolCallId: part.thread })
          if (part.completed || !last) push({ type: 'message.completed', messageId: id, role: 'assistant', blocks: [{ type: 'text', text: part.text.join('') }], parentToolCallId: part.thread })
        }
      } else if (part.kind === 'tool') {
        const id = `call-${part.reuse && returned ? tools : tools += 1}`
        returned = part.completed
        push({ type: 'tool.started', toolCallId: id, name: 'Bash', input: { command: id }, parentToolCallId: part.thread })
        for (const chunk of part.output) push({ type: 'tool.output_delta', toolCallId: id, chunk })
        if (part.edits) push({ type: 'file.edited', toolCallId: id, path: 'a.ts', action: 'modified' })
        if (part.completed) push({ type: 'tool.completed', toolCallId: id, output: part.output.join(''), isError: false, durationMs: 5 })
      } else if (part.kind === 'prompt') {
        const id = `ask-${prompts += 1}`
        if (part.question) push({ type: 'question.requested', requestId: id, questions: [], blocking: part.blocking })
        else push({ type: 'permission.requested', requestId: id, toolName: 'Bash', input: { command: 'ls' }, suggestions: [] })
        if (!part.answered) pending.push({ id, question: part.question })
        else if (part.question) push({ type: 'question.resolved', requestId: id, status: 'answered', answers: {}, decidedBy: 'owner' })
        else push({ type: 'permission.resolved', requestId: id, decision: 'allowed', scope: 'once', decidedBy: 'owner' })
      } else if (part.kind === 'agent') {
        const call = `agent-${agents += 1}`
        const task = `task-${agents}`
        // A run id, as CLIs that resume their agents send: each run reports under its own id.
        const runId = part.run ? `run-${agents}` : undefined
        push({ type: 'tool.started', toolCallId: call, name: 'Agent', input: { description: call }, parentToolCallId: null })
        push({ type: 'task.started', taskId: task, toolCallId: call, kind: 'agent', description: call, runId })
        for (const text of part.text) push({ type: 'message.delta', messageId: `${call}-says`, text, parentToolCallId: call })
        push({ type: 'task.progress', taskId: task, activity: 'working', toolUses: 1, totalTokens: 10, durationMs: 100 })
        if (part.background) push({ type: 'background.updated', tasks: [{ id: task, kind: 'agent', description: call }] })
        // A backgrounded agent's call returns at once; a tracked one returns with its result.
        const inTurn = part.reported === 'in-turn' || part.reported === 'twice'
        if (part.background || inTurn) push({ type: 'tool.completed', toolCallId: call, output: 'launched', isError: false, durationMs: 5 })
        if (inTurn) {
          push({ type: 'task.completed', taskId: task, status: 'completed', summary: 'done', runId })
          if (part.background) push({ type: 'background.updated', tasks: [] })
          if (part.reported === 'twice') again.push({ task, runId })
        } else if (part.reported === 'later') late.push({ task, runId })
      } else {
        const id = `queued-${queue += 1}`
        push({ type: 'message.queued', queueId: id, text: 'later', attachmentCount: 0 })
        if (part.fate === 'cancelled') push({ type: 'message.dequeued', queueId: id, reason: 'cancelled' })
        else if (part.fate === 'sent') waiting.push(id)
      }
    }
    const last = index === turns.length - 1
    const cut = entry.end !== 'completed' && !(entry.end === 'open' && !last)
    // Prompts nobody answered are expired by the runner as the turn closes, or by recovery after a death.
    if (!(entry.end === 'open' && last)) {
      for (const open of pending) {
        if (open.question) push({ type: 'question.resolved', requestId: open.id, status: 'expired', answers: {}, decidedBy: null })
        else push({ type: 'permission.resolved', requestId: open.id, decision: 'expired', scope: 'once', decidedBy: null })
      }
    }
    if (entry.end === 'completed' || (entry.end === 'open' && !last)) push({ type: 'turn.completed', stopReason: 'end_turn', ...usage })
    else if (entry.end === 'interrupted') push({ type: 'turn.completed', stopReason: 'interrupted', ...usage })
    else if (entry.end === 'died') { push({ type: 'error', code: 'runner_failed', message: 'died', recoverable: true }); push({ type: 'session.ended', reason: 'interrupted' }); late = [] }
    if (captured && !(cut && entry.end === 'open')) push({ type: 'checkpoint.completed', key, status: 'ready' })
  })
  return { events, openers }
})

export const cliJournal = (maxTurns = 6): fc.Arbitrary<SillageEvent[]> => cliThread(maxTurns).map((thread) => thread.events)
