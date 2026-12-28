#!/usr/bin/env node
/**
 * A Codex CLI that plays scenes, as claude.mjs does for Claude: no model, no network, no account. Its
 * accounts are told by their home: the login of an added account says how much of its plan is left
 * (`scene` in `auth.json`, written by seed.mjs), and the home of the machine is a quiet one.
 */
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { setTimeout as delay } from 'node:timers/promises'

if (process.argv.includes('--version')) {
  console.log('codex-cli 0.180.0')
  process.exit(0)
}

const scene = (() => {
  try {
    return JSON.parse(readFileSync(join(process.env.CODEX_HOME ?? '', 'auth.json'), 'utf8')).scene
  } catch {
    return undefined
  }
})()
const inHours = (hours) => Math.round(Date.now() / 1000 + hours * 3600)
const LIMITS = {
  // Nearly out for the week, with a free reset in hand: the only account that shows « reset » actions.
  spent: { primary: { usedPercent: 81, windowDurationMins: 300, resetsAt: inHours(1.4) }, secondary: { usedPercent: 97, windowDurationMins: 10080, resetsAt: inHours(52) }, planType: 'plus' },
  host: { primary: { usedPercent: 18, windowDurationMins: 300, resetsAt: inHours(3.6) }, secondary: { usedPercent: 41, windowDurationMins: 10080, resetsAt: inHours(120) }, planType: 'pro' },
}
const limits = LIMITS[scene] ?? LIMITS.host

const efforts = ['low', 'medium', 'high', 'xhigh'].map((reasoningEffort) => ({ reasoningEffort, description: '' }))
const model = (id, displayName, description, over = {}) => ({
  id, model: id, upgrade: null, upgradeInfo: null, availabilityNux: null, displayName, description, modelSpecialty: null, hidden: false,
  supportedReasoningEfforts: efforts, defaultReasoningEffort: 'medium', inputModalities: ['text', 'image'], supportsPersonality: false,
  multiAgentVersion: null, additionalSpeedTiers: [], serviceTiers: [], defaultServiceTier: null, availableAccessPrograms: null, isDefault: false, ...over,
})
const MODELS = [
  model('gpt-6-codex', 'GPT-6 Codex', 'For long work in a repository', { isDefault: true }),
  model('gpt-6', 'GPT-6', 'For questions and writing'),
  model('gpt-6-mini', 'GPT-6 mini', 'Quick and light'),
]

const send = (message) => process.stdout.write(`${JSON.stringify(message)}\n`)
const notify = (method, params) => send({ method, params })
let stop = null

async function play(threadId, turn) {
  const params = { threadId, turnId: turn.id }
  const item = { type: 'agentMessage', id: randomUUID(), text: '', phase: 'final_answer', memoryCitation: null, moderation: null, delivery: null, questions: null }
  let stopped = false
  stop = () => { stopped = true }
  notify('turn/started', { threadId, turn })
  const run = { type: 'commandExecution', id: randomUUID(), command: 'pnpm test', cwd: process.cwd(), processId: null, source: 'agent', status: 'inProgress', commandActions: [], aggregatedOutput: null, exitCode: null, durationMs: null }
  notify('item/started', { ...params, item: run })
  await delay(500)
  notify('item/completed', { ...params, item: { ...run, status: 'completed', aggregatedOutput: ' Test Files  2 passed (2)\n      Tests  10 passed (10)\n', exitCode: 0, durationMs: 480 } })
  notify('item/started', { ...params, item })
  for (const word of 'Les dix tests passent. La file de publication se vide dans l’ordre, et une publication en échec ne bloque plus les suivantes.'.match(/\S+\s*/g)) {
    if (stopped) break
    await delay(35)
    item.text += word
    notify('item/agentMessage/delta', { ...params, itemId: item.id, delta: word })
  }
  if (!stopped) notify('item/completed', { ...params, item })
  notify('turn/completed', { threadId, turn: { ...turn, status: stopped ? 'interrupted' : 'completed' } })
  stop = null
}

const answers = {
  initialize: () => ({ userAgent: 'scenes' }),
  'account/read': () => ({ account: { type: 'chatgpt', email: scene === 'spent' ? 'studio@example.com' : 'alex@example.com', planType: limits.planType }, requiresOpenaiAuth: true }),
  'account/rateLimits/read': () => ({
    rateLimits: { limitId: 'codex', limitName: null, credits: null, ...limits },
    rateLimitsByLimitId: null,
    rateLimitResetCredits: scene === 'spent' ? { availableCount: 1, credits: [{ id: 'reset', resetType: 'codexRateLimits', status: 'available', grantedAt: 1, expiresAt: inHours(200), title: 'Full reset', description: 'Thanks for using Codex!' }] } : null,
  }),
  'model/list': () => ({ data: MODELS, nextCursor: null }),
  'collaborationMode/list': () => ({ data: [{ name: 'Default', mode: 'default', model: null, reasoning_effort: null }, { name: 'Plan', mode: 'plan', model: null, reasoning_effort: 'medium' }] }),
  'config/read': () => ({ config: { sandbox_workspace_write: null, service_tier: null, approvals_reviewer: null }, origins: {}, layers: null }),
  'configRequirements/read': () => ({ supportsIndependentSpeedModes: true, requirements: null }),
  'skills/list': () => ({ data: [] }),
  'mcpServerStatus/list': () => ({ data: [], nextCursor: null }),
  'thread/goal/get': () => ({ goal: null }),
  'turn/interrupt': () => { stop?.(); return {} },
}
const opened = (params) => ({ thread: { id: params.threadId ?? randomUUID() }, model: params.model ?? MODELS[0].id, cwd: process.cwd(), approvalsReviewer: params.approvalsReviewer ?? 'user' })

for await (const line of createInterface({ input: process.stdin })) {
  const { method, id, params = {} } = JSON.parse(line)
  // Notifications and the answers to what it asked: it asks nothing.
  if (!method || id === undefined) continue
  if (method === 'thread/start' || method === 'thread/resume' || method === 'thread/fork') {
    send({ id, result: opened(method === 'thread/fork' ? { ...params, threadId: undefined } : params) })
  } else if (method === 'turn/start') {
    const turn = { id: randomUUID(), status: 'inProgress', items: [], error: null }
    send({ id, result: { turn } })
    void play(params.threadId, turn)
  } else {
    send({ id, result: answers[method]?.() ?? {} })
  }
}
