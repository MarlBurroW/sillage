import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import type { FastifyBaseLogger } from 'fastify'
import { BackgroundJobs } from '../src/lifecycle/background-jobs.js'
import { PeriodicTask } from '../src/lifecycle/periodic-task.js'
import { LifecycleRegistry } from '../src/lifecycle/registry.js'

/** A logger keeping what it was told, by level. */
function recorder() {
  const lines: { level: string; fields: unknown; message?: string }[] = []
  const at = (level: string) => (fields: unknown, message?: string) => { lines.push({ level, fields, message }) }
  const log = { error: at('error'), warn: at('warn'), info: at('info'), debug: at('debug') } as unknown as FastifyBaseLogger
  return { log, lines }
}

async function until(check: () => boolean): Promise<void> {
  for (let i = 0; i < 200 && !check(); i++) await delay(5)
  assert.ok(check(), 'in time')
}

/** A pass that runs until `finish` is called, counting how many started and how many run at once. */
function controlledPass() {
  const state = { started: 0, running: 0, mostAtOnce: 0, signals: [] as AbortSignal[] }
  let finish = () => {}
  const run = async (signal: AbortSignal) => {
    state.started++
    state.running++
    state.mostAtOnce = Math.max(state.mostAtOnce, state.running)
    state.signals.push(signal)
    await new Promise<void>((resolve) => { finish = resolve })
    state.running--
  }
  return { state, run, finish: () => finish() }
}

test('the registry starts in order, stops in reverse, and entries stopping together do so at once', async () => {
  const { log } = recorder()
  const calls: string[] = []
  const entry = (name: string, stopMs = 0) => ({
    name,
    start: () => { calls.push(`start ${name}`) },
    stop: async () => {
      calls.push(`stop ${name}`)
      if (stopMs) await delay(stopMs)
      calls.push(`stopped ${name}`)
    },
  })
  const registry = new LifecycleRegistry(log)
    .add(entry('database'))
    .together([entry('sessions', 30), entry('browsers', 10)])
    .add({ name: 'logins', stop: () => { calls.push('stop logins') } })
  assert.deepEqual(registry.order(), [['database'], ['sessions', 'browsers'], ['logins']])

  registry.start()
  assert.deepEqual(calls.splice(0), ['start database', 'start sessions', 'start browsers'])
  assert.deepEqual(await registry.stop(), [])
  assert.deepEqual(calls, [
    'stop logins',
    // Both begin before either ends, in registration order; the next slot waits for both.
    'stop sessions', 'stop browsers', 'stopped browsers', 'stopped sessions',
    'stop database', 'stopped database',
  ])
})

test('a stop that throws is logged with its step and the rest still stop', async () => {
  const { log, lines } = recorder()
  const stopped: string[] = []
  const registry = new LifecycleRegistry(log)
    .add({ name: 'database', stop: () => { stopped.push('database') } })
    .add({ name: 'board', stop: () => { throw new Error('board broke') } })
    .add({ name: 'relay', stop: async () => { throw new Error('relay broke') } })
  const failed = ['earlier']
  assert.deepEqual(await registry.stop(failed), ['earlier', 'relay', 'board'])
  assert.deepEqual(stopped, ['database'])
  assert.deepEqual(lines.map((line) => [line.level, (line.fields as { step: string }).step, line.message]), [
    ['error', 'relay', 'shutdown step failed'],
    ['error', 'board', 'shutdown step failed'],
    ['info', 'database', 'shutdown step done'],
  ])
  assert.throws(() => registry.add({ name: 'board', stop: () => {} }), /registered twice: board/)
})

test('each step logs its end and duration, and the steps still stopping can be named', async () => {
  const { log, lines } = recorder()
  let release = () => {}
  const registry = new LifecycleRegistry(log)
    .add({ name: 'database', stop: () => {} })
    .together([
      { name: 'sessions', stop: () => new Promise<void>((resolve) => { release = resolve }) },
      { name: 'browsers', stop: () => delay(20) },
    ])
  assert.deepEqual(registry.unfinished(), [])
  const stopping = registry.stop()
  // What the shutdown deadline reports when a step never ends.
  await until(() => lines.length === 1)
  assert.deepEqual(registry.unfinished(), ['sessions'])
  release()
  assert.deepEqual(await stopping, [])
  assert.deepEqual(registry.unfinished(), [])
  const done = lines.map((line) => ({ level: line.level, message: line.message, ...(line.fields as { step: string; ms: number }) }))
  assert.deepEqual(done.map(({ level, message, step }) => [level, step, message]), [
    ['info', 'browsers', 'shutdown step done'],
    ['info', 'sessions', 'shutdown step done'],
    ['info', 'database', 'shutdown step done'],
  ])
  assert.ok(done.every(({ ms }) => Number.isInteger(ms) && ms >= 0))
  assert.ok(done[0]!.ms >= 15, `browsers took ${done[0]!.ms} ms`)
})

test('a periodic task never overlaps its passes, and kicks during one run once after it', async (t) => {
  const pass = controlledPass()
  const task = new PeriodicTask({ name: 'test pass', everyMs: 10, run: pass.run, logger: recorder().log })
  t.after(() => task.stop())
  task.start()
  assert.equal(pass.state.started, 0, 'the first pass comes one period after start')
  await until(() => pass.state.started === 1)
  // Timer ticks during the pass are skipped; three kicks ask for one more pass.
  await delay(40)
  task.kick()
  task.kick()
  task.kick()
  assert.equal(pass.state.started, 1)
  assert.equal(await Promise.race([task.tick().then(() => 'skipped'), delay(5).then(() => 'waited')]), 'skipped', 'a tick during a pass returns at once')
  pass.finish()
  await delay(1)
  assert.equal(pass.state.started, 2, 'one pass right after, for every kick')
  pass.finish()
  assert.equal(pass.state.mostAtOnce, 1)
})

test('a periodic task runs its first pass at start, or after the delay asked', async (t) => {
  const { log } = recorder()
  let now = 0
  const atStart = new PeriodicTask({ name: 'at start', everyMs: 1000, first: 'start', run: () => { now++ }, logger: log })
  t.after(() => atStart.stop())
  atStart.start()
  assert.equal(now, 1, 'inside start, before it returns')

  let later = 0
  const delayed = new PeriodicTask({ name: 'later', everyMs: 1000, first: 20, run: () => { later++ }, logger: log })
  t.after(() => delayed.stop())
  delayed.start()
  assert.equal(later, 0)
  await until(() => later === 1)
})

test('stop waits for the pass in progress, aborts its signal, and nothing runs after it', async () => {
  const pass = controlledPass()
  const task = new PeriodicTask({ name: 'test pass', everyMs: 5, first: 'start', run: pass.run, logger: recorder().log })
  task.start()
  assert.equal(pass.state.started, 1)
  let stopped = false
  const stopping = task.stop().then(() => { stopped = true })
  assert.equal(pass.state.signals[0]?.aborted, true, 'the pass can see the stop')
  await delay(20)
  assert.equal(stopped, false, 'still waiting for the pass')
  pass.finish()
  await stopping
  assert.equal(task.started, false)

  // Neither the timer, nor a kick, nor a direct tick runs a pass any more.
  task.kick()
  await task.tick()
  task.start()
  await delay(20)
  assert.equal(pass.state.started, 1)
})

test('stop gives up on a pass that hangs, after its bound, and says so', async () => {
  const { log, lines } = recorder()
  const task = new PeriodicTask({ name: 'hanging pass', everyMs: 1000, first: 'start', stopWaitMs: 30, run: () => new Promise(() => {}), logger: log })
  task.start()
  const began = Date.now()
  await task.stop()
  assert.ok(Date.now() - began >= 25)
  assert.deepEqual(lines.map((line) => [line.level, line.message, (line.fields as { task: string }).task]), [
    ['warn', 'periodic pass still running at shutdown, not waited for', 'hanging pass'],
  ])
})

test('a pass that rejects is logged as its loop used to, through the owner\'s logger, and the task goes on', async () => {
  const { log, lines } = recorder()
  let passes = 0
  const task = new PeriodicTask({ name: 'failing pass', everyMs: 10, first: 'start', run: async () => { passes++; throw new Error('boom') }, logger: log })
  task.start()
  await delay(35)
  await task.stop()
  assert.ok(passes >= 2, 'the next period runs again')
  const [first] = lines
  assert.equal(first?.level, 'error')
  assert.equal(first?.message, 'failing pass failed')
  assert.equal((first?.fields as { task: string; err: Error }).task, 'failing pass')
  assert.match((first?.fields as { err: Error }).err.message, /boom/)
  // A direct tick gives the failure to its caller.
  await assert.rejects(new PeriodicTask({ name: 'direct', everyMs: 1000, run: async () => { throw new Error('direct') }, logger: log }).tick(), /direct/)
})

test('background jobs are aborted at stop and their batch in progress is waited for', async () => {
  const { log } = recorder()
  const jobs = new BackgroundJobs(log)
  const batches: number[] = []
  let finished = false
  jobs.run(async (signal) => {
    for (let batch = 1; batch <= 100; batch++) {
      if (signal.aborted) break
      batches.push(batch)
      await delay(10)
    }
    finished = true
  })
  await delay(25)
  await jobs.stop()
  assert.equal(finished, true, 'stop returned once the job left its loop')
  assert.ok(batches.length >= 2 && batches.length <= 5, `${batches.length} batches`)
  // A stopped daemon starts none.
  let started = false
  jobs.run(async () => { started = true })
  assert.equal(started, false)
})
