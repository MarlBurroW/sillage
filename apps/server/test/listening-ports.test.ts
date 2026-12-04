import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { test } from 'node:test'
import { descendants, parseLsof, parseNetstat, parsePidPairs, treeListeningPorts } from '../src/platform/listening-ports.js'

test('descendants follow the whole tree and nothing beside it', () => {
  const pairs = parsePidPairs('  1     0\n 10     1\n 11    10\n 12    11\n 20     1\n 12    12\n')
  assert.deepEqual([...descendants(10, pairs)].sort(), [10, 11, 12])
})

test('lsof field output yields each socket with its process', () => {
  const output = 'p101\nn*:5173\nn[::1]:5174\np202\nn127.0.0.1:8766\n'
  assert.deepEqual(parseLsof(output), [
    { pid: 101, port: 5173 },
    { pid: 101, port: 5174 },
    { pid: 202, port: 8766 },
  ])
})

test('netstat keeps listening sockets, whatever the state is called', () => {
  const output = [
    'Connexions actives',
    '  Proto  Adresse locale         Adresse distante       État           PID',
    '  TCP    0.0.0.0:5173           0.0.0.0:0              LISTENING      4242',
    '  TCP    [::]:8766              [::]:0                 ÉCOUTE         4243',
    '  TCP    127.0.0.1:50000        127.0.0.1:5173         ESTABLISHED    4242',
  ].join('\r\n')
  assert.deepEqual(parseNetstat(output), [
    { pid: 4242, port: 5173 },
    { pid: 4243, port: 8766 },
  ])
})

test('a server started under a shell is found from the shell', { skip: process.platform === 'win32' }, async (t) => {
  // A grandchild, like a dev server behind `sh -c` and npm.
  const script = "require('node:http').createServer().listen(0, '127.0.0.1', function () { console.log(this.address().port) })"
  const shell = spawn('sh', ['-c', `${JSON.stringify(process.execPath)} -e ${JSON.stringify(script)}`], { stdio: ['ignore', 'pipe', 'ignore'] })
  t.after(() => shell.kill('SIGKILL'))
  const port = await new Promise<number>((resolve) => shell.stdout.once('data', (data: Buffer) => resolve(Number(String(data).trim()))))
  assert.deepEqual(await treeListeningPorts(shell.pid!), [port])
})
