import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createUploadLine } from '../src/lib/card-files'

const file = (name: string) => new File(['x'], name)

/** Sends that end when told to, and what is on its way at each moment. */
function sender() {
  const sent: string[] = []
  const open = new Map<string, { done: () => void; fail: (reason: string) => void }>()
  let most = 0
  return {
    sent, most: () => most,
    end: async (name: string, reason?: string) => {
      const one = open.get(name)
      if (!one) throw new Error(`${name} is not on its way`)
      open.delete(name)
      if (reason) one.fail(reason)
      else one.done()
      await new Promise((resolve) => setTimeout(resolve))
    },
    send: ({ name }: File) => {
      sent.push(name)
      return new Promise<void>((resolve, reject) => {
        open.set(name, { done: resolve, fail: (reason) => reject(new Error(reason)) })
        most = Math.max(most, open.size)
      })
    },
  }
}
const turn = () => new Promise((resolve) => setTimeout(resolve))

test('sends what is dropped during an upload, in its turn', async () => {
  const line = createUploadLine()
  const { send, sent, end, most } = sender()
  void line.add('card', [file('one.png'), file('two.png')], send)
  await turn()
  // This one was dropped while the first was on its way: it used to be forgotten without a word.
  const last = line.add('card', [file('three.png')], send)
  assert.deepEqual(line.of('card').waiting, 3)
  assert.deepEqual(sent, ['one.png'])
  for (const name of ['one.png', 'two.png', 'three.png']) await end(name)
  await last
  assert.deepEqual(sent, ['one.png', 'two.png', 'three.png'])
  assert.deepEqual(most(), 1)
  assert.deepEqual(line.of('card').waiting, 0)
})

test('says which one was refused and goes on with the others', async () => {
  const line = createUploadLine()
  const { send, sent, end } = sender()
  void line.add('card', [file('big.mov'), file('small.png')], send)
  await turn()
  await end('big.mov', 'trop lourd')
  const last = line.add('card', [file('after.png')], send)
  await end('small.png')
  await end('after.png')
  await last
  assert.deepEqual(sent, ['big.mov', 'small.png', 'after.png'])
  assert.deepEqual(line.of('card').errors, ['big.mov : trop lourd'])
  // A new go forgets what the one before it could not do.
  void line.add('card', [file('again.png')], send)
  assert.deepEqual(line.of('card').errors, [])
  await turn()
  await end('again.png')
})

test('keeps two cards apart, and one file at a time between them', async () => {
  const line = createUploadLine()
  const { send, sent, end, most } = sender()
  void line.add('one', [file('a.png')], send)
  const last = line.add('two', [file('b.png')], send)
  await turn()
  assert.deepEqual(line.of('one').waiting, 1)
  assert.deepEqual(line.of('two').waiting, 1)
  await end('a.png')
  assert.deepEqual(line.of('one').waiting, 0)
  await end('b.png')
  await last
  assert.deepEqual(sent, ['a.png', 'b.png'])
  assert.deepEqual(most(), 1)
})
