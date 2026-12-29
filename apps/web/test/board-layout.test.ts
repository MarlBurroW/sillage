import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { BoardOrder, CardDto } from '@sillage/protocol'
import { carryCard, changedColumns, collisionDetection, columnOf, layoutOf, matchesCard, matchesTags, moveOf, passes, putCard, standIn, standingOf, tabColumn, tabId, targetColumn } from '../src/components/board/board-layout'

const card = (number: number, over: Partial<CardDto> = {}) => ({
  id: `c${number}`, number, title: `Card ${number}`, description: '', column: 'todo', position: number, columnEnteredAt: number, tags: [], external: null, ...over,
} as unknown as CardDto)

test('a column follows the chosen order, the number settling ties', () => {
  const cards = [card(1, { position: 3, columnEnteredAt: 5 }), card(2, { position: 1, columnEnteredAt: 5 }), card(3, { position: 2, columnEnteredAt: 9 })]
  assert.deepEqual(layoutOf(cards, 'manual').get('todo'), ['c2', 'c3', 'c1'])
  assert.deepEqual(layoutOf(cards, 'recent').get('todo'), ['c3', 'c2', 'c1'])
  assert.deepEqual(layoutOf(cards, 'oldest').get('todo'), ['c1', 'c2', 'c3'])
  assert.deepEqual(layoutOf(cards, 'manual').get('done'), [], 'an empty column is still one to drop on')
})

test('a held card lands in the column of what it hovers: a tab, the column or one of its cards', () => {
  const layout = layoutOf([card(1), card(2, { column: 'done' })], 'manual')
  assert.equal(columnOf(layout, 'c2'), 'done')
  assert.equal(targetColumn(layout, 'c2'), 'done')
  assert.equal(targetColumn(layout, 'todo'), 'todo')
  assert.equal(targetColumn(layout, tabId('done')), 'done')
  assert.equal(targetColumn(layout, 'gone'), undefined)
  assert.equal(tabColumn('c2'), undefined)
})

test('from the tabs up only a tab takes the card, wherever the columns pass under them', () => {
  const rect = (left: number, top: number, width: number, height: number) => ({ left, top, width, height, right: left + width, bottom: top + height })
  const rects = new Map<string, ReturnType<typeof rect>>([[tabId('todo'), rect(0, 100, 200, 44)], [tabId('done'), rect(200, 100, 200, 44)], ['todo', rect(0, 0, 400, 800)]])
  const droppableContainers = [...rects].map(([id, box]) => ({ id, disabled: false, data: { current: {} }, node: { current: null }, rect: { current: box }, key: id }))
  const over = (x: number, y: number) => collisionDetection({
    active: { id: 'c1' }, collisionRect: rect(x - 10, y - 10, 20, 20), droppableRects: rects, droppableContainers, pointerCoordinates: { x, y },
  } as unknown as Parameters<typeof collisionDetection>[0]).map(({ id }) => id)
  assert.deepEqual(over(300, 120), [tabId('done')])
  assert.deepEqual(over(300, 60), [], 'above the tabs, on the title: let go there, the card goes back')
  assert.deepEqual(over(300, 400), ['todo'])
})

test('a search reads numbers with a hash, words without', () => {
  const found = card(18, { title: 'Offline cache', external: { number: 204 } as CardDto['external'] })
  assert.ok(matchesCard(found, '#1'))
  assert.ok(matchesCard(found, '#20'), 'the number of its issue')
  assert.ok(!matchesCard(found, '#8'))
  assert.ok(matchesCard(found, 'offline'))
})

test('no tag chosen keeps every card, several keep those with any of them', () => {
  const tagged = card(1, { tags: [{ id: 'a' }] as CardDto['tags'] })
  assert.ok(matchesTags(card(2), new Set()))
  assert.ok(matchesTags(tagged, new Set(['a', 'b'])))
  assert.ok(!matchesTags(tagged, new Set(['b'])))
})

test('a search also reads the names of the tags', () => {
  const tagged = card(3, { tags: [{ id: 't1', name: 'Radar', color: '#fff', description: '' }] as unknown as CardDto['tags'] })
  assert.equal(matchesCard(tagged, 'radar'), true)
  assert.equal(matchesCard(card(3), 'radar'), false)
})

test('a menu counts its choices among what the other filters keep', () => {
  const cards = [card(1, { topicId: 'a' }), card(2, { topicId: 'a', external: { number: 9, detached: false } as unknown as CardDto['external'] }), card(3, { topicId: null })]
  const filters = { search: '', source: 'local' as const, tags: new Set<string>(), topic: 'a' }
  assert.deepEqual(cards.filter((entry) => passes(entry, filters)).map((entry) => entry.number), [1])
  assert.deepEqual(cards.filter((entry) => passes(entry, filters, 'topic')).map((entry) => entry.number), [1, 3])
  assert.deepEqual(cards.filter((entry) => passes(entry, filters, 'source')).map((entry) => entry.number), [1, 2])
  assert.deepEqual(cards.filter((entry) => passes(entry, { ...filters, source: 'all', topic: 'none' })).map((entry) => entry.number), [3])
})

test('a card is put before another one, or at the end, wherever it comes from', () => {
  const layout = layoutOf([card(1), card(2), card(3), card(4, { column: 'review' })], 'manual')
  assert.deepEqual(putCard(layout, 'c3', 'todo', 'c1').get('todo'), ['c3', 'c1', 'c2'])
  assert.deepEqual(putCard(layout, 'c1', 'todo', null).get('todo'), ['c2', 'c3', 'c1'])
  const moved = putCard(layout, 'c2', 'review', 'c4')
  assert.deepEqual([moved.get('todo'), moved.get('review')], [['c1', 'c3'], ['c2', 'c4']])
  assert.deepEqual(layout.get('todo'), ['c1', 'c2', 'c3'], 'the layout one started from is kept for the way back')
})

test('the arrows carry a card along its lane and to the next one shown, never past an end', () => {
  const layout = layoutOf([card(1), card(2), card(3), card(4, { column: 'review' }), card(5, { column: 'review' })], 'manual')
  // « In progress » is not on the screen here: the card goes over it.
  const lanes = ['todo', 'review', 'done'] as const
  const to = (id: string, key: string, order: BoardOrder = 'manual') => carryCard(layout, id, key, { lanes, order })
  assert.deepEqual(to('c1', 'ArrowDown')?.get('todo'), ['c2', 'c1', 'c3'])
  assert.deepEqual(to('c2', 'ArrowDown')?.get('todo'), ['c1', 'c3', 'c2'])
  assert.deepEqual(to('c3', 'ArrowUp')?.get('todo'), ['c1', 'c3', 'c2'])
  assert.equal(to('c3', 'ArrowDown'), null)
  assert.equal(to('c1', 'ArrowUp'), null)
  assert.equal(to('c1', 'ArrowLeft'), null)
  assert.deepEqual(to('c2', 'ArrowRight')?.get('review'), ['c4', 'c2', 'c5'], 'at the height it had')
  assert.deepEqual(to('c3', 'ArrowRight')?.get('review'), ['c4', 'c5', 'c3'])
  assert.equal(to('c1', 'ArrowDown', 'oldest'), null, 'an order by arrival is not the reader’s to change')
  assert.deepEqual(to('c1', 'ArrowRight', 'oldest')?.get('review'), ['c4', 'c5', 'c1'])
  assert.deepEqual(to('c1', 'ArrowRight', 'recent')?.get('review'), ['c1', 'c4', 'c5'], 'the latest one there')
})

test('a card in the hands of the keyboard keeps its place in the order as it is now', () => {
  const lanes = ['todo', 'in_progress', 'review'] as const
  const taken = layoutOf([card(1), card(2), card(3), card(4)], 'manual')
  const at = standingOf(carryCard(taken, 'c1', 'ArrowDown', { lanes, order: 'manual' })!, 'c1')!
  assert.deepEqual(at, { column: 'todo', after: ['c3', 'c4'] })
  // Meanwhile an agent took #3 in hand and wrote #5.
  const now = layoutOf([card(1), card(2), card(3, { column: 'in_progress' }), card(4), card(5)], 'manual')
  const next = standIn(now, 'c1', at)
  assert.deepEqual([next.get('todo'), next.get('in_progress')], [['c2', 'c1', 'c4', 'c5'], ['c3']])
  assert.deepEqual(changedColumns(now, next), [{ column: 'todo', ids: ['c2', 'c1', 'c4', 'c5'] }], 'what the agent moved is not written again')
  assert.deepEqual(standIn(taken, 'c4', standingOf(taken, 'c4')!), taken, 'taken and put down at once, nothing changes')
  assert.equal(standingOf(taken, 'gone'), null)
  // Written on the cards the server holds: the page may not have heard of the agent at all.
  assert.deepEqual(moveOf('c1', at)([card(1), card(2), card(3, { column: 'in_progress' }), card(4), card(5)]), [{ column: 'todo', ids: ['c2', 'c1', 'c4', 'c5'] }])
  assert.deepEqual(moveOf('c1', { column: 'review', after: [] })([card(1), card(2)]), [{ column: 'todo', ids: ['c2'] }, { column: 'review', ids: ['c1'] }])
  assert.deepEqual(moveOf('gone', at)([card(1)]), [], 'deleted meanwhile, it is not brought back')
})

test('only the columns a move changed are written', () => {
  const layout = layoutOf([card(1), card(2), card(4, { column: 'review' })], 'manual')
  assert.deepEqual(changedColumns(layout, putCard(layout, 'c1', 'review', null)), [{ column: 'todo', ids: ['c2'] }, { column: 'review', ids: ['c4', 'c1'] }])
  assert.deepEqual(changedColumns(layout, putCard(layout, 'c2', 'todo', null)), [])
})
