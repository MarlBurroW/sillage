import assert from 'node:assert/strict'
import { test } from 'node:test'
import { conversationPath, newConversationPath, terminalPath } from '@sillage/protocol'

const PROJECT = '3f1c2a9e-8b7d-4c6e-9a1f-0d2e4b6c8a10'
const TOPIC = '5a7b9c1d-2e3f-4a5b-8c6d-7e8f9a0b1c2d'
const CARD = '9d8c7b6a-5f4e-4d3c-8b2a-1f0e9d8c7b6a'

test('existing sessions open under their project, personal ones among discussions', () => {
  assert.equal(conversationPath({ projectId: PROJECT, id: 'abc' }), `/p/${PROJECT}/c/abc`)
  assert.equal(conversationPath({ projectId: null, id: 'abc' }), '/discussions/abc')
})

test('new sessions open the draft of their project or a personal discussion', () => {
  assert.equal(newConversationPath(PROJECT), `/p/${PROJECT}/c/new`)
  assert.equal(newConversationPath(null), '/discussions/new')
  // The links built by hand before, byte for byte.
  assert.equal(newConversationPath(PROJECT, { topic: TOPIC }), `/p/${PROJECT}/c/new?topic=${TOPIC}`)
  assert.equal(newConversationPath(PROJECT, { card: CARD }), `/p/${PROJECT}/c/new?card=${CARD}`)
  assert.equal(terminalPath(PROJECT, 'term-1'), `/p/${PROJECT}/c/new?terminal=term-1`)
})

test('draft parameters keep one order and are encoded each on its own', () => {
  assert.equal(newConversationPath(PROJECT, { card: CARD, topic: TOPIC }), `/p/${PROJECT}/c/new?topic=${TOPIC}&card=${CARD}`)
  assert.equal(newConversationPath(PROJECT, { topic: undefined }), `/p/${PROJECT}/c/new`)
  assert.equal(newConversationPath(PROJECT, { topic: 'a b&c' }), `/p/${PROJECT}/c/new?topic=a%20b%26c`)
})
