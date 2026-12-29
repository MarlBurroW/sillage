import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { DecisionDto } from '@sillage/protocol'
import './helpers/storage'
import { installTab } from './helpers/tab'

// These modules reach the socket client, which listens to the tab as it loads.
installTab()
const { byDeadline, decisionHistory, openDecision, openedDecision } = await import('../src/lib/decisions')

const decision = (id: string, extra: Partial<DecisionDto>) => ({ id, status: 'pending', createdAt: 0, expiresAt: 0, answer: null, ...extra }) as DecisionDto
const ids = (list: readonly DecisionDto[]) => list.map(({ id }) => id)

test('what waits comes first, by deadline; what was settled follows, latest first', () => {
  const list = [
    decision('expired', { status: 'expired', createdAt: 40 }),
    decision('late', { expiresAt: 900 }),
    decision('answered', { status: 'answered', createdAt: 5, answer: { at: 50, option: 'yes', text: '' } as DecisionDto['answer'] }),
    decision('soon', { expiresAt: 100 }),
  ]
  assert.deepEqual(ids(decisionHistory(list)), ['soon', 'late', 'answered', 'expired'])
  assert.deepEqual(ids(list), ['expired', 'late', 'answered', 'soon'], 'the list of the cache keeps its order')
  assert.deepEqual(ids([...list].sort(byDeadline)).at(-1), 'late')
})

test('an answer pressed elsewhere comes with the question it answers, and with no other', () => {
  openDecision('a', 'yes')
  assert.deepEqual(openedDecision(), { option: 'yes', words: false })
  openDecision('b', null, true)
  assert.deepEqual(openedDecision(), { option: null, words: true })
  openDecision('c')
  assert.deepEqual(openedDecision(), { option: null, words: false })
  openDecision(null)
})
