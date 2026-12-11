import assert from 'node:assert/strict'
import { mock, test } from 'node:test'

const reported: unknown[] = []
Object.assign(globalThis, { window: globalThis, reportError: (error: unknown) => reported.push(error) })
const { atNextBeat, holdThreads, leaveBeat } = await import('../src/lib/thread-beat')

mock.timers.enable({ apis: ['setTimeout'] })
const beat = () => mock.timers.tick(60)

test('threads show together what they received, once each', () => {
  const shown: string[] = []
  const first = () => shown.push('first')
  const second = () => shown.push('second')
  atNextBeat(first)
  atNextBeat(second)
  atNextBeat(first)
  assert.deepEqual(shown, [])
  beat()
  assert.deepEqual(shown, ['first', 'second'])
  beat()
  assert.equal(shown.length, 2, 'nothing more was received')
})

test('one that left, or cannot be drawn, does not hold up the others', () => {
  const shown: string[] = []
  const gone = () => shown.push('gone')
  atNextBeat(gone)
  atNextBeat(() => { throw new Error('broken') })
  atNextBeat(() => shown.push('drawn'))
  leaveBeat(gone)
  beat()
  assert.deepEqual(shown, ['drawn'])
  assert.equal(reported.length, 1)
})

test('held, they wait for everyone who holds them to let go', () => {
  const shown: string[] = []
  atNextBeat(() => shown.push('before'))
  const [one, other] = [holdThreads(), holdThreads()]
  atNextBeat(() => shown.push('meanwhile'))
  beat()
  one()
  one()
  beat()
  assert.deepEqual(shown, [], 'letting go twice counts once')
  other()
  beat()
  assert.deepEqual(shown, ['before', 'meanwhile'])
})
