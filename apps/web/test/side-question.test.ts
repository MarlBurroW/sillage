import assert from 'node:assert/strict'
import { test } from 'node:test'
import { sideQuestionBodySchema, SIDE_QUESTION_LIMITS } from '@sillage/protocol'
import { sideQuestionHistory } from '../src/lib/side-question'

test('a follow-up keeps the latest answered exchanges even after the history fills', () => {
  const exchanges = Array.from({ length: 28 }, (_, i) => ({ question: String(i), answer: i === 26 ? null : 'OK' }))
  const history = sideQuestionHistory(exchanges)
  sideQuestionBodySchema.parse({ question: 'And why?', history })
  assert.equal(history.length, SIDE_QUESTION_LIMITS.exchanges)
  assert.equal(history[0]?.question, '7')
  assert.deepEqual(history.slice(-2).map(row => row.question), ['25', '27'])
})

test('long answers still fit in a follow-up, including both ends and whole emoji', () => {
  const answer = 'Start' + 'x'.repeat(9993) + '🌊' + 'x'.repeat(100) + '🌊' + 'y'.repeat(9996) + 'End'
  const exchanges = [{ question: 'What?', answer }]
  const history = sideQuestionHistory(exchanges)
  sideQuestionBodySchema.parse({ question: 'And why?', history })
  assert.match(history[0]!.answer, /^Startx+…y+End$/)
  assert.equal(exchanges[0]!.answer, answer)
})
