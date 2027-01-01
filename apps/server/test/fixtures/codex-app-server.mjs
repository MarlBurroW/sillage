#!/usr/bin/env node
// Deterministic protocol server without models, networking or real accounts.
import { appendFileSync, writeFileSync } from 'node:fs'
import { createInterface } from 'node:readline'

let initialized = false
let turn = null
let lastTurnId = null
let nextTurn = 1
let goal
const goalOf = (threadId, objective, status) =>
  ({ threadId, objective, status, tokenBudget: 50000, tokensUsed: 1200, timeUsedSeconds: 30, createdAt: 1, updatedAt: 2 })
const send = (message) => process.stdout.write(`${JSON.stringify(message)}\n`)
const notify = (method, params) => {
  if (params.threadId === 'root' && method === 'thread/goal/updated') goal = params.goal
  if (params.threadId === 'root' && method === 'thread/goal/cleared') goal = null
  if (method === 'turn/completed' && params.threadId === 'root') { lastTurnId = params.turn.id; turn = null }
  send({ method, params })
}
// For the runner contract, per turn: `answered` plays once one of the scenario's requests is
// answered, `onInterrupt` before the interrupted turn's completion, `interrupt` overrides
// FIXTURE_INTERRUPT, `later: {delay, notifications}` plays after the response, and `exit` ends
// the process mid-turn with that code once the response is sent.
let answered = null
let interruptMode = null
let onInterrupt = []
const emit = (scenario) => {
  for (const entry of scenario.notifications ?? []) notify(entry.method, entry.params)
  if (scenario.answered) answered = { ids: new Set((scenario.requests ?? []).map((entry) => entry.id)), notifications: scenario.answered }
  for (const entry of scenario.requests ?? []) send(entry)
  for (const line of scenario.lines ?? []) process.stdout.write(`${line}\n`)
}

// `FIXTURE_PID_FILE` receives this process's ID; `FIXTURE_IGNORE_SIGTERM` stands for an
// app-server that hangs on its way out, which only SIGKILL ends.
if (process.env.FIXTURE_PID_FILE) writeFileSync(process.env.FIXTURE_PID_FILE, String(process.pid))
if (process.env.FIXTURE_IGNORE_SIGTERM) process.on('SIGTERM', () => {})

createInterface({ input: process.stdin }).on('line', (line) => {
  const message = JSON.parse(line)
  appendFileSync('rpc.jsonl', `${line}\n`)
  const { method, id, params } = message
  if (!method) {
    if (answered?.ids.has(id)) {
      const { notifications } = answered
      answered = null
      emit({ notifications })
    }
    return
  }
  if (method === 'initialize') {
    send({ id, result: { userAgent: 'fixture' } })
    return
  }
  if (method === 'initialized') { initialized = true; return }
  if (!initialized) { send({ id, error: { code: -32002, message: 'Not initialized' } }); return }
  switch (method) {
    case 'thread/start':
    case 'thread/resume':
      if (process.env.FIXTURE_CONFIG_ERROR) {
        send({ id, error: { code: -32600, message: process.env.FIXTURE_CONFIG_ERROR } })
        break
      }
      send({ id, result: {
        thread: { id: 'root' }, model: 'fixture', cwd: process.cwd(),
        // A resumed thread keeps the reviewer it last ran with (`FIXTURE_THREAD_REVIEWER`); a new
        // one gets the requested reviewer, else config.toml's (`FIXTURE_CLI_REVIEWER`), else
        // `auto_review`, as 0.180.0 picks for workspace-write with on-request approvals.
        approvalsReviewer: params.approvalsReviewer
          ?? (method === 'thread/resume' ? process.env.FIXTURE_THREAD_REVIEWER : undefined)
          ?? process.env.FIXTURE_CLI_REVIEWER ?? 'auto_review',
        // What 0.156.0+ restores from the thread's last turn on resume.
        ...(method === 'thread/resume' && process.env.FIXTURE_RESTORED_MODE ? { collaborationMode: {
          mode: process.env.FIXTURE_RESTORED_MODE, settings: { model: 'fixture', reasoning_effort: null, developer_instructions: '# Restored mode' },
        } } : {}),
      } })
      break
    // `FIXTURE_CLI_NETWORK` stands for `[sandbox_workspace_write] network_access` in config.toml,
    // `FIXTURE_CLI_TIER` for its `service_tier`;
    // without it the table is null, as on a fresh install (probed on codex-cli 0.172.0).
    case 'config/read': send({ id, result: { config: { sandbox_workspace_write: process.env.FIXTURE_CLI_NETWORK ? {
      writable_roots: [], network_access: process.env.FIXTURE_CLI_NETWORK === 'true', exclude_tmpdir_env_var: false, exclude_slash_tmp: false,
    } : null, service_tier: process.env.FIXTURE_CLI_TIER ?? null,
      approvals_reviewer: process.env.FIXTURE_CLI_REVIEWER ?? null }, origins: {}, layers: null } }); break
    // `FIXTURE_ALLOWED_REVIEWER` is the only reviewer a managed requirement allows.
    case 'configRequirements/read': send({ id, result: { supportsIndependentSpeedModes: true, requirements: process.env.FIXTURE_ALLOWED_REVIEWER
      ? { allowedApprovalsReviewers: [process.env.FIXTURE_ALLOWED_REVIEWER] } : null } }); break
    // Quota resets: two credits, the second expiring first. Nothing here reaches a real account.
    case 'account/rateLimits/read': send({ id, result: {
      rateLimits: { limitId: 'codex', limitName: null, primary: { usedPercent: 100, windowDurationMins: 10080, resetsAt: 1796000000 }, secondary: null, credits: null, planType: 'pro' },
      rateLimitsByLimitId: null,
      rateLimitResetCredits: { availableCount: 2, credits: [
        { id: 'late', resetType: 'codexRateLimits', status: 'available', grantedAt: 1, expiresAt: 1797114566, title: 'Full reset', description: 'Granted later.' },
        { id: 'soon', resetType: 'codexRateLimits', status: 'available', grantedAt: 1, expiresAt: 1796164434, title: 'Full reset', description: 'Thanks for using Codex!' },
      ] },
    } }); break
    case 'account/rateLimitResetCredit/consume': send({ id, result: { outcome: process.env.FIXTURE_RESET_OUTCOME ?? 'reset' } }); break
    // Thread goal: `FIXTURE_GOAL` is the objective a resumed thread already carries.
    case 'thread/goal/get':
      if (goal === undefined) goal = process.env.FIXTURE_GOAL ? goalOf(params.threadId, process.env.FIXTURE_GOAL, 'active') : null
      send({ id, result: { goal } })
      break
    case 'thread/goal/set':
      goal = { ...(goal ?? { ...goalOf(params.threadId, params.objective, params.status), tokensUsed: 0 }),
        status: params.status, tokenBudget: 'tokenBudget' in params ? params.tokenBudget : goal?.tokenBudget ?? null }
      notify('thread/goal/updated', { threadId: params.threadId, goal })
      send({ id, result: { goal } })
      break
    case 'thread/goal/clear':
      goal = null
      send({ id, result: { cleared: true } })
      notify('thread/goal/cleared', { threadId: params.threadId })
      break
    // Shape probed on 0.172.0: the response carries the root turn, the CLI announces another turn
    // id rooted on it, and completes under the root id.
    case 'review/start': {
      const root = { id: 'review-turn', rootTurnId: 'review-turn', status: 'inProgress', items: [], error: null }
      send({ id, result: { turn: root, reviewThreadId: params.threadId } })
      notify('turn/started', { threadId: 'root', turn: { ...root, id: 'review-inner' } })
      const review = { type: 'exitedReviewMode', id: 'exit', review: '- [P1] Preserve addition in `add`' }
      notify('item/completed', { threadId: 'root', turnId: 'review-turn', item: review })
      notify('item/completed', { threadId: 'root', turnId: 'review-turn', item: { type: 'agentMessage', id: 'answer', text: review.review, phase: 'final_answer', memoryCitation: null, moderation: null, delivery: null, questions: null } })
      notify('turn/completed', { threadId: 'root', turn: { ...root, status: 'completed' } })
      break
    }
    case 'skills/list': send({ id, result: { data: [] } }); break
    case 'mcpServerStatus/list': send({ id, result: { data: [], nextCursor: null } }); break
    case 'turn/start': {
      const text = params.input.find((input) => input.type === 'text')?.text ?? ''
      const opening = text.startsWith('fixture:') ? JSON.parse(text.slice(8)) : {}
      if (!turn) {
        turn = { id: `turn-${nextTurn++}`, status: 'inProgress', items: [], error: null }
        if (!opening.silentStart) notify('turn/started', { threadId: 'root', turn })
      }
      // `$TURN` stands for the turn's id, which scenarios cannot know in advance.
      const scenario = text.startsWith('fixture:') ? JSON.parse(text.slice(8).replaceAll('$TURN', turn.id)) : {}
      const response = { id, result: { turn } }
      interruptMode = scenario.interrupt ?? null
      onInterrupt = scenario.onInterrupt ?? []
      emit(scenario)
      // CLIs may complete turns BEFORE acknowledging turn/start.
      send(response)
      if (scenario.later) setTimeout(() => emit(scenario.later), scenario.later.delay ?? 0)
      if (scenario.exit !== undefined) process.stdout.write('', () => process.exit(scenario.exit))
      break
    }
    case 'turn/steer': {
      if (!turn || params.expectedTurnId !== turn.id) {
        send({ id, error: { code: -32600, message: 'expected turn mismatch' } })
        break
      }
      const text = params.input.find((input) => input.type === 'text')?.text ?? ''
      const turnId = turn.id
      // `fixture-late:` reproduces worst-case notifications read before acknowledgments,
      // as when sharing the same stdout chunk.
      if (text.startsWith('fixture-late:')) emit(JSON.parse(text.slice(13)))
      // Order observed on 0.163.0: steer acknowledgments precede interrupted deltas' end.
      send({ id, result: { turnId } })
      if (text.startsWith('fixture:')) emit(JSON.parse(text.slice(8)))
      break
    }
    case 'turn/interrupt': {
      // `silent`: a wedged app-server that never answers; `ack`: answers but never closes the turn.
      const mode = interruptMode ?? process.env.FIXTURE_INTERRUPT
      if (mode === 'silent') break
      // A scenario's `ack` also forgets the turn, as a CLI past it would start a new one next.
      if (mode === 'ack') { if (interruptMode) turn = null; send({ id, result: {} }); break }
      if (turn) emit({ notifications: onInterrupt })
      if (turn) notify('turn/completed', { threadId: 'root', turn: { ...turn, status: 'interrupted' } })
      send({ id, result: {} })
      break
    }
    // Side questions, as probed on 0.177.3: the latest turn, then a sample of it.
    case 'thread/turns/list': {
      const latest = turn ? { id: turn.id, status: 'inProgress' } : lastTurnId ? { id: lastTurnId, status: 'completed' } : null
      if (!latest) send({ id, error: { code: -32600, message: 'thread root is not materialized yet' } })
      else send({ id, result: { data: [{ ...latest, items: [], itemsView: 'notLoaded', error: null }], nextCursor: null, backwardsCursor: null } })
      break
    }
    case 'thread/sample': {
      const latest = turn?.id ?? lastTurnId
      if (params.expectedTurnId !== latest || (turn && !params.allowInProgressTurn)) {
        send({ id, error: { code: -32600, message: 'sample source turn must be the latest finished turn' } })
        break
      }
      notify('thread/sample/textDelta', { requestId: id, delta: 'provisional' })
      send({ id, result: { sourceTurnId: latest, responseId: 'r1', text: `answer to ${params.prompt.split('\n').at(-2)}`, inputTokens: 100, cachedInputTokens: 40, outputTokens: 9 } })
      break
    }
    case 'fixture/emit': emit(params); send({ id, result: {} }); break
    case 'fixture/error': send({ id, error: { code: -32602, message: 'Invalid fixture input', data: { retry: false } } }); break
    default: send({ id, result: {} })
  }
})
