import assert from 'node:assert/strict'
import { test } from 'node:test'
import { DEFAULT_OPENCODE_CONFIG } from '@sillage/protocol'
import type { AgentRunner } from '../src/agents/types.js'
import { OpencodeRunnerSwitch, type OpencodeRunnerFactory } from '../src/agents/opencode/runner-switch.js'
import type { OpencodeGeneration } from '../src/agents/opencode/version-guard.js'
import { context } from './opencode-support.js'
import { fixture2 } from './opencode2-support.js'

type Member = keyof AgentRunner
type Method = { [K in Member]-?: NonNullable<AgentRunner[K]> extends (...args: never[]) => unknown ? K : never }[Member]
type Property = Exclude<Member, Method>
type Fn<K extends Method> = Extract<NonNullable<AgentRunner[K]>, (...args: never[]) => unknown>
type Answer<K extends Method> = Awaited<ReturnType<Fn<K>>>

/**
 * One call per AgentRunner method: every argument the interface declares, optional ones included
 * (`Required` makes a tuple's optional positions mandatory, so `steer`'s options cannot be left
 * out), and what the active runner answers, never the switch's own fallback.
 *
 * Keyed by the interface: a method added to AgentRunner fails typecheck here until it has a line,
 * and the test below then fails until the switch relays it. `start` first, so a runner is active.
 */
const relays: { [K in Method]-?: { args: Required<Parameters<Fn<K>>>; answer: Answer<K> } } = {
  start: { args: [], answer: undefined },
  importHistory: { args: [], answer: undefined },
  send: {
    args: [
      'Hello',
      [{ id: 'att-1', filename: 'a.png', mimeType: 'image/png', sizeBytes: 3, path: '/attachments/a.png', inlineImage: true }],
      [{ relativePath: 'src/a.ts', path: '/work/src/a.ts', name: 'a.ts' }],
      ['review'],
    ],
    answer: undefined,
  },
  steer: {
    args: ['From an issue comment', [], [{ relativePath: 'b.ts', path: '/work/b.ts', name: 'b.ts' }], ['lint'], { untrusted: true }],
    answer: true,
  },
  applyConfig: { args: [{ ...DEFAULT_OPENCODE_CONFIG, model: 'fixture/other' }], answer: true },
  reloadSkillLibrary: { args: [], answer: undefined },
  reconnectMcpServer: { args: ['github'], answer: true },
  sillageToolsStarted: { args: [], answer: undefined },
  leaveModelFallback: { args: [], answer: undefined },
  suggestedTitle: { args: [], answer: 'Relayed title' },
  interrupt: { args: [], answer: undefined },
  resolvePermission: { args: ['perm-1', { decision: 'allowed', scope: 'session', decidedBy: 'user-1' }], answer: true },
  answerQuestion: { args: ['question-1', { status: 'answered', answers: { pick: ['b'] }, decidedBy: 'user-1' }], answer: true },
  resolveElicitation: { args: ['form-1', { action: 'accept', content: { name: 'Ada' }, decidedBy: 'user-1' }], answer: true },
  compact: { args: [], answer: true },
  reviewPlan: { args: ['plan-1', { decision: 'approved', followUpMode: 'auto', decidedBy: 'user-1' }], answer: true },
  stopBackgroundTask: { args: ['job-1'], answer: true },
  readBackgroundTaskOutput: { args: ['sh_1'], answer: { output: 'tail\n', totalBytes: 5, truncated: false } },
  askSideQuestion: {
    args: ['Why?', { history: [{ question: 'What?', answer: 'This.' }], signal: new AbortController().signal }],
    answer: 'Because.',
  },
  threadGoal: { args: [{ action: 'get' }], answer: { threadId: 't', status: 'paused', objective: 'Review', tokenBudget: null, tokensUsed: 0, timeUsedSeconds: 0, createdAt: 1, updatedAt: 1 } },
  allowDeniedAction: { args: [{ threadId: 'thr-1', action: 'rm -rf build' }], answer: true },
  stop: { args: [], answer: undefined },
}

/** The active runner's members other than methods, which the switch must report as its own. */
const properties: { [K in Property]-?: NonNullable<AgentRunner[K]> } = {
  conversationId: 'test',
  appliedConfig: { ...DEFAULT_OPENCODE_CONFIG, model: 'fixture/applied' },
  requiresConfirmedExit: true,
}

/** What an unstarted switch answers: the same as a runner without the feature, without throwing. */
const unstarted: { [K in Exclude<Method, 'start' | 'importHistory' | 'send'>]-?: Answer<K> } = {
  steer: false,
  applyConfig: false,
  reloadSkillLibrary: undefined,
  reconnectMcpServer: false,
  sillageToolsStarted: undefined,
  leaveModelFallback: undefined,
  suggestedTitle: null,
  interrupt: undefined,
  resolvePermission: false,
  answerQuestion: false,
  resolveElicitation: false,
  compact: false,
  reviewPlan: false,
  stopBackgroundTask: false,
  readBackgroundTaskOutput: null,
  askSideQuestion: null,
  threadGoal: null,
  allowDeniedAction: false,
  stop: undefined,
}

/** A runner that records every call and answers from `relays`. */
function recordingRunner() {
  const calls: { method: string; args: unknown[] }[] = []
  const runner: Record<string, unknown> = { ...properties }
  for (const [method, relay] of Object.entries(relays)) {
    runner[method] = (...args: unknown[]) => {
      calls.push({ method, args })
      return relay.answer
    }
  }
  return { runner: runner as unknown as AgentRunner, calls }
}

/** Calls a member by name on its object, and says so when the switch has no such member. */
function call(target: AgentRunner, method: string, args: readonly unknown[]): unknown {
  const member = (target as unknown as Record<string, unknown>)[method]
  assert.equal(typeof member, 'function', `the switch relays ${method}`)
  return Reflect.apply(member as (...args: unknown[]) => unknown, target, args)
}

test('the OpenCode switch relays every AgentRunner member to the active runner, every argument and the answer', async (t) => {
  // Only the 2.x fixture's `--version` runs: the factory below stands in for both runners.
  const transport = await fixture2(t)
  const inner = recordingRunner()
  const built: OpencodeGeneration[] = []
  const build: OpencodeRunnerFactory = (generation) => {
    built.push(generation)
    return inner.runner
  }
  const runner = new OpencodeRunnerSwitch(context({ binary: transport.binary }).ctx, () => ({}), build)

  for (const [method, relay] of Object.entries(relays)) {
    const before = inner.calls.length
    const answer = await call(runner, method, relay.args)
    assert.deepEqual(inner.calls.slice(before), [{ method, args: relay.args }], `${method} reaches the active runner with every argument`)
    assert.deepEqual(answer, relay.answer, `${method} answers what the active runner answered`)
  }
  for (const [property, value] of Object.entries(properties)) {
    assert.deepEqual(runner[property as Property], value, `${property} is the active runner's`)
  }
  // `start`, then `importHistory`, which adopts a native session in a fresh 2.x runner.
  assert.deepEqual(built, [2, 2])
})

test('an unstarted OpenCode switch answers as a runner without the feature, refuses a message, and starts the installed major', async () => {
  // An unreadable `--version` counts as 1.x (version-guard.ts).
  const built: OpencodeGeneration[] = []
  const inner = recordingRunner()
  const runner = new OpencodeRunnerSwitch(context({ binary: 'unused' }).ctx, () => ({}), (generation) => {
    built.push(generation)
    return inner.runner
  })

  for (const [method, answer] of Object.entries(unstarted)) {
    assert.deepEqual(await call(runner, method, relays[method as keyof typeof unstarted].args), answer, `${method} before start`)
  }
  assert.deepEqual(runner.appliedConfig, DEFAULT_OPENCODE_CONFIG, 'the requested configuration until a runner applies one')
  assert.equal(runner.requiresConfirmedExit, undefined)
  await assert.rejects(async () => runner.send(...relays.send.args), /pas démarrée/)
  await assert.rejects(runner.importHistory(), /requires OpenCode 2/)
  assert.deepEqual(built, [], 'importing on 1.x builds no runner')
  assert.deepEqual(inner.calls, [])

  await runner.start()
  assert.deepEqual(built, [1])
  assert.deepEqual(inner.calls, [{ method: 'start', args: [] }])
})
