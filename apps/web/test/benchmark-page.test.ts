import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { BenchmarkDto, BenchmarkRunDto } from '@sillage/protocol'
import './helpers/storage'

// The status socket, reached through the hooks beside this logic, registers page listeners when it loads.
Object.assign(globalThis, {
  window: Object.assign(new EventTarget(), { setTimeout, clearTimeout, setInterval, clearInterval }),
  document: Object.assign(new EventTarget(), { visibilityState: 'hidden' }),
})
const { aheadOf, benchmarkLeader, comparedVariants, gapText, pickedVariants, runStanding, startsApart, togglePicked, writePicked } = await import('../src/lib/benchmark-page')
const { RESPONSE, evenColumns, shownOutput, sortedFiles } = await import('../src/lib/benchmark-outputs')
const { shareRuns } = await import('../src/lib/use-benchmark-share')
const { progressText } = await import('../src/lib/benchmarks')
const { translate } = await import('../src/lib/i18n')
const { formatListRates } = await import('../src/lib/benchmark-lineup')
const { steadyRate } = await import('../src/lib/resources')

const run = (variantId: string, over: Partial<BenchmarkRunDto> = {}) => ({
  id: `${variantId}-${over.repetition ?? 1}`, variantId, repetition: 1, status: 'succeeded', startedAt: 1, finishedAt: 2, metrics: null, check: null, files: [], rating: null, followUps: [], ...over,
}) as unknown as BenchmarkRunDto
const benchmark = (runs: BenchmarkRunDto[]) => ({ id: 'b', name: 'Race', variants: [{ id: 'a' }, { id: 'b' }, { id: 'c' }], comparisons: [], runs }) as unknown as BenchmarkDto
const file = (path: string, kind = 'text') => ({ path, kind }) as BenchmarkRunDto['files'][number]

test('the address names who is compared, the reference first; nobody is a choice too', () => {
  const ids = ['a', 'b', 'c', 'd', 'e']
  assert.equal(pickedVariants(null, ids), null)
  assert.deepEqual(pickedVariants('c,a,c,gone', ids), ['c', 'a'])
  assert.equal(pickedVariants('gone', ids), null)
  assert.deepEqual(pickedVariants('none', ids), [])
  for (const picked of [null, [], ['c', 'a']]) assert.deepEqual(pickedVariants(writePicked(picked), ids), picked)
  assert.deepEqual(comparedVariants(null, ids), ['a', 'b', 'c', 'd'])
  assert.deepEqual(comparedVariants([], ids), [])
  assert.deepEqual(togglePicked(['a', 'b', 'c'], 'a'), ['b', 'c'])
  assert.deepEqual(togglePicked(['b', 'c'], 'a'), ['b', 'c', 'a'])
})

test('a gap to the reference: a share within a factor of two, a factor beyond, points for scales', () => {
  assert.equal(gapText('durationMs', 120, 100, 'en'), '+20 %')
  assert.equal(gapText('durationMs', 80, 100, 'en'), '−20 %')
  assert.equal(gapText('costUsd', 230, 100, 'en'), '×2.3')
  assert.equal(gapText('costUsd', 25, 100, 'en'), '×0.25')
  assert.equal(gapText('costUsd', 100, 100, 'en'), '=')
  assert.equal(gapText('toolErrors', 3, 0, 'en'), null)
  assert.equal(gapText('toolErrors', 0, 0, 'en'), '=')
  assert.equal(gapText('rating', 3.5, 5, 'fr'), '−1,5')
  assert.equal(gapText('passRate', 1, 0.5, 'en'), '+50 pts')
  assert.equal(gapText('durationMs', null, 100, 'en'), null)
})

test('one is ahead only when nobody ties with it', () => {
  assert.equal(aheadOf(new Map([['a', 2], ['b', 1]])), 'a')
  assert.equal(aheadOf(new Map([['a', 2], ['b', 2]])), null)
  assert.equal(aheadOf(new Map()), null)
  assert.equal(benchmarkLeader(benchmark([])), null)
  assert.equal(benchmarkLeader(benchmark([run('a', { rating: 5 }), run('b', { rating: 3 }), run('c', { rating: 4 })])), 'a')
})

test('where a run stands: what its check found, or that it waits for somebody', () => {
  const check = (passed: boolean, timedOut = false) => ({ passed, timedOut }) as BenchmarkRunDto['check']
  assert.equal(runStanding({ status: 'running', check: null }, true), 'waiting')
  assert.equal(runStanding({ status: 'running', check: null }, false), 'running')
  assert.equal(runStanding({ status: 'succeeded', check: check(true) }, false), 'succeeded')
  assert.equal(runStanding({ status: 'succeeded', check: check(false) }, false), 'check_failed')
  assert.equal(runStanding({ status: 'succeeded', check: check(false, true) }, false), 'check_slow')
  assert.equal(runStanding({ status: 'timed_out', check: check(false) }, false), 'timed_out')
})

test('starts are told when more than a day separates them', () => {
  const day = 24 * 60 * 60 * 1000
  assert.equal(startsApart(benchmark([run('a', { startedAt: 1 }), run('b', { startedAt: day })]), ['a', 'b']), null)
  assert.deepEqual(startsApart(benchmark([run('a', { startedAt: 5 }), run('a', { startedAt: 1 }), run('b', { startedAt: 2 * day })]), ['a', 'b']), new Map([['a', 1], ['b', 2 * day]]))
})

test('a card opens on what the agent made, never on what every project carries', () => {
  const files = sortedFiles(run('a', { files: [file('src/app.ts'), file('package.json'), file('about.html', 'page'), file('index.html', 'page'), file('deep/index.html', 'page'), file('shot.png', 'image')] }))
  assert.deepEqual(files.map(({ path }) => path), ['index.html', 'about.html', 'deep/index.html', 'shot.png', 'package.json', 'src/app.ts'])
  assert.equal(shownOutput(files, undefined, false), 'index.html')
  assert.equal(shownOutput(files, 'shot.png', false), 'shot.png')
  assert.equal(shownOutput(files, 'gone.html', false), 'index.html')
  assert.equal(shownOutput(files, undefined, true), RESPONSE)
  assert.equal(shownOutput([file('package.json'), file('README.md')], undefined, false), RESPONSE)
})

test('cards even out: four make two lines of two, not three and an orphan', () => {
  assert.equal(evenColumns(4, 1200, 360, 16), 2)
  assert.equal(evenColumns(4, 1600, 360, 16), 4)
  assert.equal(evenColumns(3, 1200, 360, 16), 3)
  assert.equal(evenColumns(2, 300, 360, 16), 1)
  assert.equal(evenColumns(0, 1200, 360, 16), 1)
})

test('runs are shared in the order of the variants, then of their numbers', () => {
  const listed = shareRuns(benchmark([run('b', { repetition: 2 }), run('c'), run('b')]), [{ runId: 'b-1', mode: 'page' }] as unknown as Parameters<typeof shareRuns>[1])
  assert.deepEqual(listed.map(({ run, verdict }) => [run.id, verdict?.mode]), [['b-1', 'page'], ['b-2', undefined], ['c-1', undefined]])
})

test('progress agrees with its figure', () => {
  assert.equal(progressText(translate, 1, 3), translate('benchmark.progress.one', { done: 1, total: 3 }))
  assert.equal(progressText(translate, 2, 3), translate('benchmark.progress', { done: 2, total: 3 }))
})

test('a pair of list prices names its currency as the rest of the page does', () => {
  const plain = (text: string) => text.replace(/\s/g, ' ')
  assert.deepEqual([{ input: 4, output: 20 }, { input: 0.25, output: 2 }, { input: 1.255, output: 1234.5 }].map((price) => plain(formatListRates(price, 'fr'))), ['4 / 20 $US', '0,25 / 2 $US', '1,26 / 1 234,5 $US'])
  assert.equal(formatListRates({ input: 2.5, output: 10 }, 'en'), '$2.5 / $10')
})

test('a rate keeps one unit from nothing to a megabyte', () => {
  const text = (bytes: number) => steadyRate(bytes).replace(/\s/g, ' ')
  assert.deepEqual([0, 20, 512, 1023, 8192, 3 * 1024 ** 2].map(text), ['0 kB/s', '0 kB/s', '0.5 kB/s', '1 kB/s', '8 kB/s', '3.0 MB/s'])
})
