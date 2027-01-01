import { fork, type ChildProcess } from 'node:child_process'
import { GitRunError, runGit, type GitRunFailure, type GitRunOptions, type GitRunResult } from './git-runner.js'

export interface StatusRequest {
  id: number
  cwd: string
  args: readonly string[]
  options: GitRunOptions
}

export type StatusReply = { id: number } & (
  | { result: GitRunResult }
  | { reason: GitRunFailure; message: string }
)

// On Linux even an asynchronous execFile forks synchronously. Copying a large daemon's
// page tables hundreds of times during a wall refresh can stall every HTTP and socket
// reader. One small process pays that cost instead. Keep interactive git actions separate.
class StatusWorker {
  private readonly child: ChildProcess
  private readonly pending = new Map<number, (reply: StatusReply) => void>()
  private next = 0

  constructor() {
    const source = import.meta.url.endsWith('.ts')
    const script = new URL(source ? './status-worker.ts' : './platform/status-worker.js', import.meta.url)
    const child = this.child = fork(script, {
      execArgv: source ? ['--import', import.meta.resolve('tsx')] : [],
      serialization: 'advanced',
      stdio: ['ignore', 'ignore', 'inherit', 'ipc'],
    })
    child.unref()
    child.on('message', (reply: StatusReply) => this.pending.get(reply.id)?.(reply))
    const gone = () => {
      if (worker === this) worker = undefined
      for (const [id, answer] of this.pending) answer({ id, reason: 'unavailable', message: 'Git status worker stopped.' })
    }
    child.on('error', gone)
    child.on('disconnect', gone)
    child.on('exit', gone)
  }

  run(cwd: string, args: readonly string[], options: GitRunOptions): Promise<GitRunResult> {
    const id = ++this.next
    const request: StatusRequest = { id, cwd, args, options: { ...options, env: { PATH: process.env.PATH, ...options.env } } }
    return new Promise((resolve, reject) => {
      this.child.channel?.ref()
      const answer = (reply: StatusReply) => {
        if (!this.pending.delete(id)) return
        clearTimeout(timer)
        if (!this.pending.size) this.child.channel?.unref()
        if ('result' in reply) resolve(reply.result)
        else reject(new GitRunError(reply.reason, args, reply.message))
      }
      // Git has its own timeout. Also bound a worker that stops answering altogether.
      const timer = setTimeout(() => this.child.kill('SIGKILL'), options.timeout + 5_000)
      this.pending.set(id, answer)
      this.child.send(request, (error) => {
        if (error) answer({ id, reason: 'unavailable', message: error.message })
      })
    })
  }
}

let worker: StatusWorker | undefined
const queue: (() => void)[] = []
let free = 4

/** One limit across projects and tabs, including the first load before any cache is warm. */
export async function runStatusGit(cwd: string, args: readonly string[], options: GitRunOptions): Promise<GitRunResult> {
  if (free) free--
  else await new Promise<void>((resolve) => queue.push(resolve))
  try {
    if (process.platform !== 'linux') return await runGit(cwd, args, options)
    worker ??= new StatusWorker()
    return await worker.run(cwd, args, options)
  } finally {
    const next = queue.shift()
    if (next) next()
    else free++
  }
}
