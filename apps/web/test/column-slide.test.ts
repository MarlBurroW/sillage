import assert from 'node:assert/strict'
import { test } from 'node:test'
import './helpers/storage'
import { glidesInLine, glidesWhole, type Piece } from '../src/lib/column-slide'

const piece = (of: string, before: [number, number], after: [number, number], tops: [number, number] = [0, 0]): Piece<string> => ({
  of, before: { left: before[0], right: before[1], top: tops[0] }, after: { left: after[0], right: after[1], top: tops[1] },
})

test('in a bar, each piece goes by the distance it has to go', () => {
  // The column is put away: the page starts 264 px further left and is as much wider.
  const glides = glidesInLine([
    piece('title', [377, 520], [144, 287]),
    piece('key', [1468, 1504], [1468, 1504]),
    piece('action, its words back', [1300, 1336], [1180, 1336]),
    piece('tabs, up from their own line', [333, 700], [300, 667], [60, 10]),
    piece('nothing in it', [377, 377], [144, 144]),
  ])
  assert.deepEqual([...glides], [['title', 233]])
})

test('the thread goes by half of the column, and what is as wide as the page stands in its place at once', () => {
  const glides = glidesWhole([piece('thread', [563, 1265], [430, 1132]), piece('board', [317, 1512], [52, 1512])], 52)
  assert.deepEqual([...glides], [['thread', 133]])
})

test('nothing of the content starts beyond the left edge of the page, which would cut it', () => {
  const glides = glidesWhole([piece('lane', [68, 300], [333, 565]), piece('next lane', [316, 548], [581, 813])], 317)
  assert.deepEqual([...glides], [['lane', -16], ['next lane', -16]])
})
