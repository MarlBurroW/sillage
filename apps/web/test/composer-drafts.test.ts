import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AttachmentDto } from '@sillage/protocol'
import { hasDraft, moveDraft, newDraftKey, readDraft, saveDraft } from '../src/lib/composer-drafts'

const file = (id: string) => ({ id, filename: `${id}.png` }) as AttachmentDto
const label = (start: number, end: number) => ({ start, end, entity: { kind: 'card', number: 7 } }) as never

test('a draft moved to another page is whole there, and gone from the first', () => {
  saveDraft('home', { text: 'See #7', attachments: [file('a')], mentions: ['src/a.ts'], skills: ['review'], entities: [label(4, 6)] })
  assert.equal(moveDraft('home', newDraftKey('p1')), true)
  assert.equal(hasDraft('home'), false)
  const moved = readDraft(newDraftKey('p1'))
  assert.equal(moved.text, 'See #7')
  assert.deepEqual([moved.attachments.length, moved.mentions, moved.skills], [1, ['src/a.ts'], ['review']])
  assert.deepEqual(moved.entities, [label(4, 6)])
})

test('what was already written there stays before it, and the labels stay under their words', () => {
  const to = newDraftKey(null)
  saveDraft(to, { text: 'First', attachments: [], mentions: [], skills: ['review'] })
  saveDraft('home', { text: '#7', attachments: [], mentions: [], skills: ['review'], entities: [label(0, 2)] })
  moveDraft('home', to)
  const { text, skills, entities } = readDraft(to)
  assert.equal(text, 'First\n\n#7')
  assert.deepEqual(skills, ['review'])
  assert.equal(text.slice(entities![0]!.start, entities![0]!.end), '#7')
})

test('nothing to move leaves the other page as it is', () => {
  saveDraft('kept', { text: 'Mine', attachments: [], mentions: [], skills: [] })
  assert.equal(moveDraft('empty', 'kept'), false)
  assert.equal(readDraft('kept').text, 'Mine')
})
