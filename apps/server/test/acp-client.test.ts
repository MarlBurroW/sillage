import assert from 'node:assert/strict'
import { ChildProcess } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { RunnerExitTimeout } from '../src/agents/session-close.js'
import { AcpClient, AcpRpcError } from '../src/agents/acp/client.js'
import { captureProcessLogs } from './log-support.js'
import { killAfter } from './process-support.js'

test('ACP shutdown waits for the CLI to flush while its descendant still owns the output pipes', async () => {
  const cwd = await mkdtemp(join(tmpdir(), 'sillage-acp-shutdown-'))
  const keepAlive = join(cwd, 'keep-alive')
  await writeFile(keepAlive, '')
  const descendant = `
    const fs = require('node:fs')
    const timer = setInterval(() => {
      if (!fs.existsSync(${JSON.stringify(keepAlive)})) clearInterval(timer)
    }, 20)
    setTimeout(() => clearInterval(timer), 15_000).unref()
  `
  const agent = `
    const fs = require('node:fs')
    const { spawn } = require('node:child_process')
    const child = spawn(process.execPath, ['-e', ${JSON.stringify(descendant)}], { cwd: require('node:os').tmpdir(), stdio: ['ignore', 'inherit', 'inherit'] })
    child.unref()
    process.stdin.resume()
    process.stdin.on('end', () => setTimeout(() => fs.writeFileSync('flushed', ''), 25))
    process.stdout.write(JSON.stringify({ method: 'ready', params: child.pid }) + '\\n')
  `
  let client!: AcpClient
  const ready = new Promise<number>((resolve, reject) => {
    client = new AcpClient({
      label: 'test', binary: process.execPath, args: ['-e', agent], cwd,
      onNotification: (_method, pid) => resolve(Number(pid)),
      onExit: (code) => reject(new Error(`Fixture exited with code ${code}`)),
    })
  })
  let deadline: NodeJS.Timeout | undefined
  try {
    const descendantPid = await ready
    await Promise.race([
      client.closeAndWait(),
      new Promise<never>((_, reject) => {
        deadline = setTimeout(() => reject(new Error('ACP shutdown waited for inherited pipes')), 5_000)
      }),
    ])
    assert.ok(existsSync(join(cwd, 'flushed')), 'the CLI finished its native writes')
    assert.doesNotThrow(() => process.kill(descendantPid, 0), 'the descendant remains alive')
  } finally {
    clearTimeout(deadline)
    client.close()
    await rm(cwd, { recursive: true, force: true })
  }
})

test('a failed spawn never waits for a nonexistent PID to exit', async () => {
  const client = new AcpClient({ label: 'missing', binary: join(tmpdir(), 'nonexistent-acp-cli'), args: [] })
  await assert.rejects(client.initialize({ name: 'test', version: '1' }), /ENOENT/u)
  await client.closeAndWait()
})

test('an unconfirmed ACP exit rejects the handover and can be checked again', async (t) => {
  const agent = `process.stdout.write(JSON.stringify({ method: 'ready' }) + '\\n'); setInterval(() => {}, 10_000)`
  let client!: AcpClient
  await new Promise<void>((resolve, reject) => {
    client = new AcpClient({ label: 'test', binary: process.execPath, args: ['-e', agent],
      onNotification: () => resolve(), onExit: () => reject(new Error('Fixture failed to start')) })
  })
  // Simulate an OS accepting a signal without reporting process exit. The real test process
  // is stopped below, where a second check waits for that exit.
  const signals = t.mock.method(ChildProcess.prototype, 'kill', () => true)
  t.mock.timers.enable({ apis: ['setTimeout'] })
  try {
    const stopped = assert.rejects(client.closeAndWait(), RunnerExitTimeout)
    t.mock.timers.tick(7_000)
    await stopped
    assert.deepEqual(signals.mock.calls.map(call => call.arguments[0]), [undefined, 'SIGKILL'])
  } finally {
    t.mock.timers.reset()
    signals.mock.restore()
    const stopped = client.closeAndWait()
    process.kill(client.pid!, 'SIGKILL')
    await stopped
  }
})

test('a CLI dying before it answers rejects with the last lines of its stderr', async () => {
  const agent = `process.stderr.write('starting\\n\\nError: settings.json could not be parsed.\\n'); process.exit(1)`
  const client = new AcpClient({ label: 'test', binary: process.execPath, args: ['-e', agent] })
  await assert.rejects(client.initialize({ name: 'test', version: '1' }), (error: Error) => {
    assert.equal(error.message, 'test stopped (code 1): starting\nError: settings.json could not be parsed.')
    return true
  })
  await client.closeAndWait()
})

test('a sign-in client keeps its stderr out of the exit error', async () => {
  const agent = `process.stderr.write('Visit https://github.com/login/device and enter ABCD-1234\\n'); process.exit(1)`
  const client = new AcpClient({ label: 'login', binary: process.execPath, args: ['-e', agent], onStderr: () => {} })
  await assert.rejects(client.initialize({ name: 'test', version: '1' }), (error: Error) => {
    assert.equal(error.message, 'login stopped (code 1).')
    return true
  })
  await client.closeAndWait()
})

/** Notifications of an agent that writes these pieces of its output one after the other, then leaves. */
async function received(pieces: Buffer[]): Promise<unknown[]> {
  const agent = `
    const pieces = ${JSON.stringify(pieces.map((piece) => piece.toString('base64')))}
    const next = () => { if (pieces.length) process.stdout.write(Buffer.from(pieces.shift(), 'base64'), () => setTimeout(next, 30)) }
    next()
  `
  const notified: unknown[] = []
  await new Promise<void>((resolve) => new AcpClient({
    label: 'test', binary: process.execPath, args: ['-e', agent],
    onNotification: (_method, params) => notified.push(params), onExit: () => resolve(),
  }))
  return notified
}

test('a frame ends at its newline alone, whatever it holds and wherever it is cut', async (t) => {
  const logs = captureProcessLogs(t)
  const text = 'one\u2028two\u2029three\u0085 déjà vu 🙂'
  const frame = Buffer.from(`${JSON.stringify({ method: 'x', params: text })}\n`)
  assert.ok(frame.includes('\u2028'), 'the separators travel unescaped')
  const inside = (character: string) => frame.indexOf(character) + 1

  assert.deepEqual(await received([frame]), [text])
  assert.deepEqual(await received([frame.subarray(0, 9), frame.subarray(9, inside('é')), frame.subarray(inside('é'), inside('🙂')), frame.subarray(inside('🙂'))]), [text])
  assert.deepEqual(await received([Buffer.concat([frame, frame, frame.subarray(0, 20)]), frame.subarray(20)]), [text, text, text])
  assert.deepEqual(await received([Buffer.from('{"method":"x","params":1}\r\n\r\n{"method":"x","params":2}')]), [1, 2], 'Windows line ends, and a last frame without any')
  assert.deepEqual(logs, [])
})

const SECRET = 'sk-live-0123456789'
const redact = (text: string) => text.replaceAll(SECRET, '[redacted]')

test('a secret cut between two writes leaves neither in the log nor in the exit reason', async (t) => {
  const logs = captureProcessLogs(t)
  // The output line holds it across the 200th character, where the log cuts.
  const agent = `
    const pause = () => new Promise((resolve) => setTimeout(resolve, 50))
    ;(async () => {
      process.stdout.write('${'-'.repeat(190)}${SECRET.slice(0, 6)}')
      process.stderr.write('starting\\nkey ${SECRET.slice(0, 9)}')
      await pause()
      process.stdout.write('${SECRET.slice(6)} is a banner\\n')
      process.stderr.write('${SECRET.slice(9)} was refused\\ntry another than ${SECRET.slice(0, 9)}')
      await pause()
      process.stderr.write('${SECRET.slice(9)}', () => process.exit(1))
    })()
  `
  let tail = ''
  const client = new AcpClient({ label: 'test', binary: process.execPath, args: ['-e', agent], redact, onExit: (_code, stderr) => { tail = stderr } })
  await assert.rejects(client.initialize({ name: 'test', version: '1' }), {
    message: 'test stopped (code 1): starting\nkey [redacted] was refused\ntry another than [redacted]',
  })
  assert.equal(tail, 'starting\nkey [redacted] was refused\ntry another than [redacted]\n')
  assert.equal(logs.map((line) => line.stderr).filter(Boolean).join('\n'), tail.trimEnd())
  assert.deepEqual(logs.map((line) => line.line).filter(Boolean), [`${'-'.repeat(190)}[redacted]`])
  assert.doesNotMatch(JSON.stringify(logs), /sk-|0123456789/u)
})

test('the last line of a launcher that dies is kept while its child still holds stderr', async (t) => {
  const logs = captureProcessLogs(t)
  const agent = `
    const child = require('node:child_process').spawn(process.execPath, ['-e', 'setTimeout(() => {}, 30_000)'], { stdio: ['ignore', 'ignore', 'inherit'] })
    process.stderr.write('child ' + child.pid + '\\nfatal: ${SECRET} was refused', () => process.exit(1))
  `
  let tail = ''
  const client = new AcpClient({ label: 'test', binary: process.execPath, args: ['-e', agent], redact, onExit: (_code, stderr) => { tail = stderr } })
  await assert.rejects(client.initialize({ name: 'test', version: '1' }), /^Error: test stopped \(code 1\): child \d+\nfatal: \[redacted\] was refused$/u)
  killAfter(t, Number(/\d+/u.exec(tail)![0]))
  assert.match(tail, /^child \d+\nfatal: \[redacted\] was refused\n$/u)
  assert.equal(logs.map((line) => line.stderr).filter(Boolean).join('\n'), tail.trimEnd())
})

test('a sign-in client receives its stderr redacted, the line a stop cuts short included, and nothing after', async (t) => {
  const logs = captureProcessLogs(t)
  const agent = `
    process.stdin.on('end', () => process.stderr.write(' and the rest', () => process.exit())).resume()
    process.stderr.write('using ${SECRET}\\nunfinished', () => process.stdout.write('{"method":"ready"}\\n'))
  `
  let heard = ''
  let client!: AcpClient
  await new Promise<void>((resolve) => {
    client = new AcpClient({ label: 'login', binary: process.execPath, args: ['-e', agent], redact, onStderr: (text) => { heard += text }, onNotification: () => resolve() })
  })
  await client.closeAndWait()
  assert.equal(heard, 'using [redacted]\nunfinished\n')
  assert.deepEqual(logs, [])
})

/** Answers each request with an error, or `initialize` with the parameters it received. */
const answering = (error?: unknown) => `
  let text = ''
  process.stdin.on('data', (chunk) => {
    text += chunk
    if (!text.endsWith('\\n')) return
    const { id, params } = JSON.parse(text)
    text = ''
    process.stdout.write(JSON.stringify({ id, ${error === undefined ? 'result: params' : `error: ${JSON.stringify(error)}`} }) + '\\n')
  })
`

test('an RPC error says whether the agent sent its code', async (t) => {
  for (const [error, code, codeSent] of [
    [{ code: -32000, message: 'Sign in first' }, -32000, true],
    [{ message: 'Sign in first' }, -32000, false],
    [{ code: null, message: 'Sign in first' }, -32000, false],
  ] as const) {
    const client = new AcpClient({ label: 'test', binary: process.execPath, args: ['-e', answering(error)] })
    t.after(() => client.closeAndWait())
    await assert.rejects(client.request('session/new', {}), (raised: unknown) => {
      assert.ok(raised instanceof AcpRpcError)
      assert.deepEqual([raised.message, raised.code, raised.codeSent], ['Sign in first', code, codeSent])
      return true
    })
  }
})

test('the handshake announces neither files nor terminals, unless the caller gives the whole set', async (t) => {
  const client = new AcpClient({ label: 'test', binary: process.execPath, args: ['-e', answering()] })
  t.after(() => client.closeAndWait())
  const announced = async (capabilities?: Record<string, unknown>, options?: { exact: boolean }) =>
    (await client.initialize({ name: 'test', version: '1' }, capabilities, options) as unknown as { clientCapabilities: unknown }).clientCapabilities
  const none = { fs: { readTextFile: false, writeTextFile: false }, terminal: false }
  const forms = { elicitation: { form: {} } }
  assert.deepEqual(await announced(), none)
  assert.deepEqual(await announced(forms), { ...none, ...forms })
  assert.deepEqual(await announced(forms, { exact: true }), forms)
})

test('the handshake waits as long as its caller says', { timeout: 10_000 }, async (t) => {
  const client = new AcpClient({ label: 'test', binary: process.execPath, args: ['-e', 'process.stdin.resume()'] })
  t.after(() => client.closeAndWait())
  await assert.rejects(client.initialize({ name: 'test', version: '1' }, {}, { timeoutMs: 50 }), /initialize/u)
})
