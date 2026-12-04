import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { test, type TestContext } from 'node:test'
import { descendants, parseLsof, parseNetstat, parsePidPairs, treesListeningPorts } from '../src/platform/listening-ports.js'

test('descendants follow the whole tree and nothing beside it', () => {
  const pairs = parsePidPairs('  1     0\n 10     1\n 11    10\n 12    11\n 20     1\n 12    12\n')
  assert.deepEqual([...descendants(10, pairs)].sort(), [10, 11, 12])
})

test('lsof field output yields each socket with its process', () => {
  const output = 'p101\nf20\nn*:5173\nf21\nn[::1]:5174\np202\nf7\nn127.0.0.1:8766\n'
  assert.deepEqual(parseLsof(output), [
    { pid: 101, port: 5173 },
    { pid: 101, port: 5174 },
    { pid: 202, port: 8766 },
  ])
})

test('netstat keeps listening sockets of both IP versions, whatever the state is called', () => {
  const output = [
    'Connexions actives',
    '  Proto  Adresse locale         Adresse distante       État           PID',
    '  TCP    0.0.0.0:5173           0.0.0.0:0              LISTENING      4242',
    '  TCP    [::]:8766              [::]:0                 ÉCOUTE         4243',
    '  TCP    [::1]:5174             [::]:0                 LISTENING      4244',
    '  TCP    127.0.0.1:50000        127.0.0.1:5173         ESTABLISHED    4242',
    '  UDP    0.0.0.0:5353           *:*                                   4242',
  ].join('\r\n')
  assert.deepEqual(parseNetstat(output), [
    { pid: 4242, port: 5173 },
    { pid: 4243, port: 8766 },
    { pid: 4244, port: 5174 },
  ])
})

/** A grandchild listening on a free port, like a dev server behind `sh -c` and npm. */
async function serverUnderShell(t: TestContext): Promise<{ pid: number; port: number }> {
  const script = "require('node:http').createServer().listen(0, '127.0.0.1', function () { console.log(this.address().port) })"
  // `& wait` keeps the shell as parent, where a lone command could replace it (bash execs it).
  const shell = spawn('sh', ['-c', `${JSON.stringify(process.execPath)} -e ${JSON.stringify(script)} & wait`], {
    stdio: ['ignore', 'pipe', 'ignore'],
    detached: true,
  })
  // The whole group: killing the shell alone would leave the server holding the pipe, and the test open.
  t.after(() => process.kill(-shell.pid!, 'SIGKILL'))
  const port = await new Promise<number>((resolve) => shell.stdout.once('data', (data: Buffer) => resolve(Number(String(data).trim()))))
  return { pid: shell.pid!, port }
}

test('servers started under shells are found from each shell, in one listing', { skip: process.platform === 'win32' }, async (t) => {
  const [first, second] = await Promise.all([serverUnderShell(t), serverUnderShell(t)])
  const ports = await treesListeningPorts([first.pid, second.pid])
  assert.deepEqual(ports.get(first.pid), [first.port])
  assert.deepEqual(ports.get(second.pid), [second.port])
})

const hasLsof = (() => {
  try {
    execFileSync('lsof', ['-v'], { stdio: 'ignore' })
    return true
  } catch {
    return false
  }
})()

// The macOS path (ps, then lsof on the tree only) runs the same on Linux, where CI can check it.
test('the ps and lsof listing finds them too', { skip: process.platform !== 'linux' || !hasLsof }, async (t) => {
  const server = await serverUnderShell(t)
  assert.deepEqual((await treesListeningPorts([server.pid], 'darwin')).get(server.pid), [server.port])
})
