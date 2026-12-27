import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { CardDto } from '@sillage/protocol'
import { collisionDetection, columnOf, layoutOf, matchesCard, matchesTags, tabColumn, tabId, targetColumn } from '../src/components/board/board-layout'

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
