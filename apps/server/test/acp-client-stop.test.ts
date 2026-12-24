import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { AcpClient, type AcpClientOptions } from '../src/agents/acp/client.js'
import { RunnerExitTimeout } from '../src/agents/session-close.js'
import { captureProcessLogs } from './log-support.js'
import { goneWithin, killAfter, running } from './process-support.js'

/** The group stop of an agent Sillage does not know (`AcpClientOptions.group`), against real processes. */

const posix = { skip: process.platform === 'win32' ? 'Windows has no process groups' : false }

/** Left alone, a process of these tests ends by itself. */
const LINGER = `setTimeout(() => process.exit(), 30_000)`
const IGNORE_SIGTERM = `process.on('SIGTERM', () => {})`

/**
 * An agent running `script`, once it has announced itself with its children's PIDs. `start(code,
 * options)` gives it a child of its own, which counts as started once it has run its code.
 */
async function agent(t: TestContext, script: string, options: Partial<AcpClientOptions> = {}): Promise<{ client: AcpClient; children: number[] }> {
  const source = `
    const { spawn } = require('node:child_process')
    const { once } = require('node:events')
    const start = async (code, options) => {
      const child = spawn(process.execPath, ['-e', code + ';process.stdout.write("up")'], { stdio: ['ignore', 'pipe', 'ignore'], ...options })
      await once(child.stdout, 'data')
      child.stdout.destroy()
      child.unref()
      return child.pid
    }
    const ready = (...children) => process.stdout.write(JSON.stringify({ method: 'ready', params: children }) + '\\n')
    ;(async () => { ${script} })()
  `
  let client!: AcpClient
  const children = await new Promise<number[]>((resolve, reject) => {
    client = new AcpClient({
      label: 'test', binary: process.execPath, args: ['-e', source], group: true,
      onNotification: (_method, pids) => resolve(pids as number[]),
      onExit: (code, stderr) => reject(new Error(`Fixture exited with code ${code}: ${stderr}`)),
      ...options,
    })
  })
  killAfter(t, client.pid!, ...children)
  return { client, children }
}

/** Waits until nobody has this PID, or this group when negative, once killed: a zombie still holds both. */
async function forgotten(pid: number): Promise<void> {
  try {
    for (;;) {
      process.kill(pid, 0)
      await delay(10)
    }
  } catch {
    // Free for someone else.
  }
}

test('a stop ends the whole group, and only then resolves', posix, async (t) => {
  // An agent that ignores everything, and a launcher that leaves at SIGTERM while its child ignores it.
  const [stubborn, launcher] = await Promise.all([
    agent(t, `${IGNORE_SIGTERM}; ${LINGER}; ready(await start(${JSON.stringify(`${IGNORE_SIGTERM};${LINGER}`)}))`),
    agent(t, `${LINGER}; ready(await start(${JSON.stringify(`${IGNORE_SIGTERM};${LINGER}`)}))`),
  ])
  const started = performance.now()
  const stopped = Promise.all([stubborn, launcher].map(async ({ client, children }) => {
    await client.closeAndWait()
    // No grace here: what the stop resolved on is that nothing is left.
    assert.deepEqual([client.pid!, ...children].filter(running), [])
    return performance.now() - started
  }))
  assert.equal(await goneWithin(launcher.client.pid!, 4_000), true, 'SIGTERM came before SIGKILL')
  assert.equal(running(launcher.children[0]!), true)
  for (const took of await stopped) assert.ok(took >= 4_900, `SIGKILL came after ${took} ms`)
})

test('an agent that leaves at the end of its input keeps the servers it left running', posix, async (t) => {
  const { client, children } = await agent(t, `
    process.stdin.resume()
    process.stdin.on('end', () => process.exit())
    ready(await start(${JSON.stringify(LINGER)}), await start(${JSON.stringify(LINGER)}, { detached: true }))
  `)
  await client.closeAndWait()
  assert.equal(running(client.pid!), false)
  assert.deepEqual(children.filter(running), children, 'in its group or in one of their own')
})

test('an agent whose input broke is ended with its group', posix, async (t) => {
  let died!: () => void
  const death = new Promise<void>((resolve) => { died = resolve })
  const { client, children } = await agent(t, `
    ${LINGER}
    const child = await start(${JSON.stringify(LINGER)})
    require('node:fs').closeSync(0)
    ready(child)
  `, { onExit: () => died() })
  await assert.rejects(client.request('session/new', {}), /EPIPE/u)
  await death
  assert.equal(running(children[0]!), true, 'it had the time to leave by itself')
  await client.closeAndWait()
  assert.deepEqual([client.pid!, ...children].filter(running), [])
})

test('an agent that breaks its input as it leaves is reported by its exit', posix, async (t) => {
  let left!: (last: [code: number | null, stderr: string]) => void
  const exit = new Promise((resolve) => { left = resolve })
  const { client } = await agent(t, `
    require('node:fs').closeSync(0)
    setTimeout(() => process.stderr.write('no licence', () => process.exit(7)), 100)
    ready()
  `, { redact: (text) => text, onExit: (...last) => left(last) })
  await assert.rejects(client.request('session/new', {}), { message: 'test stopped (code 7): no licence' })
  assert.deepEqual(await exit, [7, 'no licence\n'])
})

test('a group whose end is not confirmed rejects the stop, which can be asked for again', posix, async (t) => {
  const logs = captureProcessLogs(t)
  const { client, children } = await agent(t, `${LINGER}; ready(await start(${JSON.stringify(`${IGNORE_SIGTERM};${LINGER}`)}))`)
  const kill = process.kill.bind(process)
  // The agent leaves at SIGTERM; its child is out of reach of SIGKILL, as one stuck in the kernel is.
  const signals: unknown[] = []
  const stuck = t.mock.method(process, 'kill', (pid: number, signal?: string | number) => {
    if (signal !== 0) signals.push([pid, signal])
    return signal === 'SIGKILL' ? true : kill(pid, signal)
  })
  await assert.rejects(client.closeAndWait(), RunnerExitTimeout)
  assert.deepEqual(signals, [[-client.pid!, 'SIGTERM'], [-client.pid!, 'SIGKILL']])
  assert.deepEqual([running(client.pid!), running(children[0]!)], [false, true])
  assert.ok(logs.some((line) => line.task === 'stopping an ACP agent'), 'a stop nobody waits for is reported too')

  stuck.mock.restore()
  await client.closeAndWait()
  assert.equal(running(children[0]!), false, 'the agent’s own exit did not pass for the end of its group')

  // Confirmed: the PID is free for someone else, and no signal may follow.
  const after = t.mock.method(process, 'kill', () => true)
  await client.closeAndWait()
  assert.equal(after.mock.callCount(), 0)
  after.mock.restore()
})

test('a group that ended since its stop gave up is not signalled again', posix, async (t) => {
  captureProcessLogs(t)
  const { client } = await agent(t, `${IGNORE_SIGTERM}; ${LINGER}; ready()`)
  const kill = process.kill.bind(process)
  const stuck = t.mock.method(process, 'kill', (pid: number, signal?: string | number) => signal === 'SIGKILL' ? true : kill(pid, signal))
  await assert.rejects(client.closeAndWait(), RunnerExitTimeout)
  stuck.mock.restore()

  kill(client.pid!, 'SIGKILL')
  await forgotten(-client.pid!)
  const signals: unknown[] = []
  t.mock.method(process, 'kill', (pid: number, signal?: string | number) => {
    if (signal !== 0) signals.push([pid, signal])
    return kill(pid, signal)
  })
  await client.closeAndWait()
  assert.deepEqual(signals, [], 'its PID may belong to someone else')
})

test('on Windows the tree is ended by taskkill, once the agent had time to leave', posix, async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'sillage-acp-taskkill-'))
  const { platform, env: { PATH } } = process
  t.after(async () => {
    Object.defineProperty(process, 'platform', { value: platform })
    process.env.PATH = PATH
    await rm(dir, { recursive: true, force: true })
  })
  // The stand-in writes down its arguments and ends the process they name.
  await writeFile(join(dir, 'taskkill'), `#!/bin/sh\necho "$@" > '${dir}/called'\nkill -9 "$2"\n`, { mode: 0o755 })
  process.env.PATH = `${dir}${delimiter}${PATH}`
  Object.defineProperty(process, 'platform', { value: 'win32' })

  const { client } = await agent(t, `
    process.on('SIGTERM', () => require('node:fs').writeFileSync(${JSON.stringify(join(dir, 'signalled'))}, ''))
    ${LINGER}
    ready()
  `)
  assert.throws(() => process.kill(-client.pid!, 0), { code: 'ESRCH' }, 'detached, it would get a console of its own')
  const started = performance.now()
  await client.closeAndWait()
  assert.ok(performance.now() - started >= 4_900)
  assert.equal(existsSync(join(dir, 'signalled')), false)
  assert.equal(await readFile(join(dir, 'called'), 'utf8'), `/pid ${client.pid} /T /F\n`)

  // One taskkill could not end, and which left by itself before the stop was asked for again.
  await writeFile(join(dir, 'taskkill'), `#!/bin/sh\necho "$@" >> '${dir}/calls'\n`, { mode: 0o755 })
  captureProcessLogs(t)
  const { client: stuck } = await agent(t, `${LINGER}; ready()`)
  await assert.rejects(stuck.closeAndWait(), RunnerExitTimeout)
  process.kill(stuck.pid!, 'SIGKILL')
  await forgotten(stuck.pid!)
  await stuck.closeAndWait()
  assert.equal(await readFile(join(dir, 'calls'), 'utf8'), `/pid ${stuck.pid} /T /F\n`)
})
