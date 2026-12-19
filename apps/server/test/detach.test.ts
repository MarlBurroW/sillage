import assert from 'node:assert/strict'
import { test } from 'node:test'
import { detach, faultHandlers } from '../src/detach.js'
import { captureProcessLogs } from './log-support.js'

test('detach logs a rejection instead of leaving it unhandled', async (t) => {
  const logged = captureProcessLogs(t)
  let unhandled = false
  const onUnhandled = () => { unhandled = true }
  process.on('unhandledRejection', onUnhandled)
  t.after(() => process.off('unhandledRejection', onUnhandled))

  detach(Promise.reject(new Error('Conversation inconnue : gone')), 'message delivery')
  await new Promise((resolve) => setImmediate(resolve))

  assert.equal(unhandled, false)
  assert.equal(logged.length, 1)
  const [line] = logged
  assert.equal(line!.level, 'error')
  assert.equal(line!.msg, 'message delivery failed')
  assert.equal(line!.subsystem, 'daemon')
  assert.equal(line!.task, 'message delivery')
  assert.match((line!.err as { message: string }).message, /Conversation inconnue : gone/)
})

test('an unhandled rejection is logged and the process keeps running', (t) => {
  const logged = captureProcessLogs(t)
  const exits: number[] = []
  const handlers = faultHandlers({ onFatal: async () => {}, exit: (code) => exits.push(code) })

  handlers.onRejection(new Error('busy database'))
  handlers.onRejection(new Error('again'))

  assert.deepEqual(exits, [])
  assert.deepEqual(logged.map((line) => [line.level, line.msg]), [
    ['error', 'unhandled rejection, daemon kept running'],
    ['error', 'unhandled rejection, daemon kept running'],
  ])
})

test('an uncaught exception shuts down once, then exits with a failure code', async (t) => {
  const logged = captureProcessLogs(t)
  const exits: number[] = []
  let shutdowns = 0
  const handlers = faultHandlers({ onFatal: async () => { shutdowns++ }, exit: (code) => exits.push(code) })

  handlers.onException(new Error('EPIPE'))
  handlers.onException(new Error('second, during shutdown'))
  await new Promise((resolve) => setImmediate(resolve))

  assert.equal(shutdowns, 1)
  assert.deepEqual(exits, [1])
  assert.deepEqual(logged.map((line) => line.level), ['fatal', 'fatal'], 'the second exception is still logged')
})

test('a shutdown that throws or hangs still ends the process', async (t) => {
  captureProcessLogs(t)
  const failing: number[] = []
  faultHandlers({ onFatal: async () => { throw new Error('stopAll failed') }, exit: (code) => failing.push(code) })
    .onException(new Error('boom'))
  await new Promise((resolve) => setImmediate(resolve))
  assert.deepEqual(failing, [1])

  const hanging: number[] = []
  faultHandlers({ onFatal: () => new Promise(() => {}), deadlineMs: 10, exit: (code) => hanging.push(code) })
    .onException(new Error('boom'))
  await new Promise((resolve) => setTimeout(resolve, 50))
  assert.deepEqual(hanging, [1])
})
