import assert from 'node:assert/strict'
import { ChildProcess } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { RunnerExitTimeout } from '../src/agents/session-close.js'
import { AcpClient } from '../src/agents/acp/client.js'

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
