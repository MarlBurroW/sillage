import './helpers/storage'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { QuotaSubject } from '@sillage/protocol'
import { hasFigure, indicatorPieces, type IndicatorData } from '../src/components/wall/indicator-pieces'
import { translate } from '../src/lib/i18n'
import { resolveLine } from '../src/lib/status-bar'
import { DEFAULT_WALL_INDICATORS, WALL_INDICATORS } from '../src/lib/wall-indicators'

const now = Date.now()
const context = { compact: false, t: translate, locale: 'fr' as const, now }
const subject = (patch: Partial<QuotaSubject>): QuotaSubject => ({
  agent: 'claude', account: null, label: null, usage: null, source: null, updatedAt: null, readAt: null, readCost: 'free', failedAt: null, ...patch,
})
const data = (quotas: QuotaSubject[]): IndicatorData => ({ quotas, today: null, resources: null })
const [quota] = resolveLine(null, WALL_INDICATORS, DEFAULT_WALL_INDICATORS)

test('the band starts with quotas and today, the machine switched off', () => {
  const items = resolveLine(null, WALL_INDICATORS, DEFAULT_WALL_INDICATORS)
  assert.deepEqual(items.map((item) => [item.key, item.on]), [['quota', true], ['today', true], ['memory', false], ['disk', false]])
})

test('one quota piece per subscription, on its busiest window; a login billed by the token has none', () => {
  const usage = (utilizations: number[]) => ({
    agent: 'claude' as const, plan: null, limitsAvailable: true, credits: null, fetchedAt: now,
    windows: utilizations.map((utilization, index) => ({ id: `w${index}`, label: `w${index}`, utilization, resetsAt: now + 60_000 })),
  })
  const pieces = indicatorPieces(quota!, data([
    subject({ usage: usage([0.2, 0.6]), source: 'read', updatedAt: now }),
    subject({ account: 'perso', label: 'Perso', usage: usage([0.8]), readCost: 'turn', source: 'session', updatedAt: now }),
    subject({ agent: 'codex', usage: { ...usage([]), limitsAvailable: false } }),
  ]), context)
  assert.deepEqual(pieces.map((piece) => piece.id), ['quota:claude:', 'quota:claude:perso'])
  assert.deepEqual(pieces.map((piece) => piece.name), ['Claude Code', 'Claude Code · Perso'])
  assert.ok(pieces[0]!.detail.startsWith(translate('statusBar.quota.detail', { window: 'w1', percent: 60 })))
})

test('a subscription without figures still shows, saying why', () => {
  const [turn, failed] = indicatorPieces(quota!, data([
    subject({ account: 'pro', label: 'Pro', readCost: 'turn' }),
    subject({ agent: 'codex', failedAt: now - 60_000 }),
  ]), context)
  assert.equal(turn!.value, '—')
  assert.equal(turn!.detail, translate('wall.quota.unknownTurn'))
  assert.equal(failed!.detail, translate('wall.quota.failed', { age: translate('usage.age.minutes', { minutes: 1 }) }))
})

test('a piece without its figure is known as such: a phone\'s band leaves it out', () => {
  const usage = { agent: 'claude' as const, plan: null, limitsAvailable: true, credits: null, fetchedAt: now, windows: [{ id: 'w', label: 'w', utilization: 0.4, resetsAt: now + 60_000 }] }
  const pieces = indicatorPieces(quota!, data([subject({ usage, source: 'read', updatedAt: now }), subject({ account: 'pro', label: 'Pro', readCost: 'turn' })]), context)
  assert.deepEqual(pieces.map(hasFigure), [true, false])
})
