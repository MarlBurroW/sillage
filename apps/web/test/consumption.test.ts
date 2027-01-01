import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { ConsumptionReport } from '@sillage/protocol'
import { breakdownRows, chartOf, formatBucket, formatConsumption, niceCeiling, periodStart, shareRows, totalTokens } from '../src/lib/consumption'

test('periods start at local midnight and include today', () => {
  const now = new Date(2026, 10, 26, 15, 30)
  assert.equal(periodStart('7d', now), new Date(2026, 10, 20).getTime())
  assert.equal(periodStart('30d', now), new Date(2026, 9, 28).getTime())
  // Twelve months means twelve whole calendar months, the current one included.
  assert.equal(periodStart('12m', now), new Date(2025, 11, 1).getTime())
  assert.equal(periodStart('all', now), null)
})

test('periods cross year boundaries', () => {
  const now = new Date(2026, 0, 3, 8)
  assert.equal(periodStart('7d', now), new Date(2025, 11, 28).getTime())
  assert.equal(periodStart('12m', now), new Date(2025, 1, 1).getTime())
})

test('total tokens include cache reads and writes', () => {
  assert.equal(totalTokens({ inputTokens: 1, outputTokens: 2, cacheReadTokens: 30, cacheWriteTokens: 400, costUsd: 9 }), 433)
})

test('buckets read as days or months in the reader language', () => {
  assert.equal(formatBucket('2026-11-03', 'en'), 'Nov 3')
  assert.equal(formatBucket('2026-11', 'en'), 'Nov 26')
  assert.equal(formatBucket('2026-11', 'en', true), 'November 2026')
  assert.equal(formatBucket('2026-11-03', 'fr', true), 'mar. 3 novembre')
})

const amount = (costUsd: number, inputTokens = 0) => ({ inputTokens, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, costUsd })

test('the chart stacks its series in one order, agents added by people together, under a round ceiling', () => {
  const series = [
    { date: '2026-11-03', agents: [{ agent: 'mine', ...amount(1) }, { agent: 'claude', ...amount(4.2) }, { agent: 'theirs', ...amount(2) }] },
    { date: '2026-11-04', agents: [] },
  ] as unknown as ConsumptionReport['series']
  const { buckets, totals, ceiling } = chartOf(series, 'cost')
  assert.deepEqual(buckets.map((bucket) => bucket.parts), [[{ series: 'claude', value: 4.2 }, { series: 'other', value: 3 }], []])
  assert.deepEqual(totals.map((part) => part.series), ['claude', 'other'])
  assert.equal(ceiling, 8)
  assert.equal(chartOf([], 'tokens').ceiling, 0)
  assert.deepEqual([0, 0.7, 1.2, 9.4, 1201].map(niceCeiling), [0, 0.8, 1.5, 10, 1500])
})

test('shares are of the whole and bars of the largest; what reports nothing stays last, whichever way it is sorted', () => {
  const report = {
    agents: [{ agent: 'claude', ...amount(1, 10) }, { agent: 'codex', ...amount(3, 5) }], unreported: ['antigravity'],
  } as unknown as ConsumptionReport
  const rows = breakdownRows(report, 'agents')
  assert.deepEqual(shareRows(rows, 'cost', 'part', false).map(({ key, share, bar }) => [key, share, bar]), [['codex', 0.75, 1], ['claude', 0.25, 1 / 3], ['antigravity', 0, 0]])
  assert.deepEqual(shareRows(rows, 'cost', 'inputTokens', true).map(({ key }) => key), ['codex', 'claude', 'antigravity'])
  assert.deepEqual(shareRows([], 'cost', 'part', false), [])
})

test('a project or a session that is gone has its figures, and leads nowhere', () => {
  const report = {
    projects: [{ projectId: 'p1', name: 'Nimbus', ...amount(1) }, { projectId: 'p2', name: null, ...amount(1) }, { projectId: null, name: null, ...amount(1) }],
    conversations: [{ conversationId: 'c1', projectId: 'p1', agent: 'claude', title: null, ...amount(1) }],
  } as unknown as ConsumptionReport
  assert.deepEqual(breakdownRows(report, 'projects').map(({ to }) => to), ['/p/p1', null, null])
  assert.equal(breakdownRows(report, 'conversations')[0]!.to, null)
})

test('the credit measure ignores dollar prices and distinguishes a free call from missing data', () => {
  const agents = [{ agent: 'claude', ...amount(900) }, { agent: 'copilot', ...amount(0), aiCredits: 1.275 }] as const
  const chart = chartOf([{ date: '2026-12-03', agents: [...agents] }], 'credits')
  assert.deepEqual(chart.totals, [{ series: 'copilot', value: 1.275 }])
  const rows = breakdownRows({ agents } as unknown as ConsumptionReport, 'agents')
  const ordered = shareRows(rows, 'credits', 'costUsd', false)
  assert.deepEqual(ordered.map(({ key, bar }) => [key, bar]), [['copilot', 1], ['claude', 0]])
  assert.equal(formatConsumption(1.275, 'credits', 'fr'), '1,275')
  assert.equal(formatConsumption(0.000002, 'credits', 'en'), '<0.001')
  assert.equal(formatConsumption(0, 'credits', 'en'), '0')
})
