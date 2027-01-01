import { spawn } from 'node:child_process'
import type { TestContext } from 'node:test'

/** A grandchild listening on a free port, like a dev server behind `sh -c` and npm. */
export async function serverUnderShell(t: TestContext, origin: Record<string, string> = {}): Promise<{ pid: number; port: number }> {
  const script = "require('node:http').createServer().listen(0, '127.0.0.1', function () { console.log(this.address().port) })"
  // `& wait` keeps the shell as parent, where a lone command could replace it (bash execs it).
  const shell = spawn('sh', ['-c', `${JSON.stringify(process.execPath)} -e ${JSON.stringify(script)} & wait`], {
    stdio: ['ignore', 'pipe', 'ignore'],
    env: { PATH: process.env.PATH, ...origin },
    detached: true,
  })
  // The whole group: killing the shell alone would leave the server holding the pipe, and the test open.
  t.after(() => process.kill(-shell.pid!, 'SIGKILL'))
  const port = await new Promise<number>((resolve) => shell.stdout.once('data', (data: Buffer) => resolve(Number(String(data).trim()))))
  return { pid: shell.pid!, port }
}
