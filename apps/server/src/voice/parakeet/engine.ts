import { fork, type ChildProcess } from 'node:child_process'
import { once } from 'node:events'
import { availableParallelism } from 'node:os'
import { fileURLToPath } from 'node:url'
import { detach } from '../../detach.js'

/** Loading it again takes about a second: long enough for a conversation's silences, no more. */
const IDLE_MS = 10 * 60_000
const ANSWER_MS = 120_000
/** Four threads halve the delay of one; more would only take them from the agents. */
const THREADS = Math.max(1, Math.min(4, Math.floor(availableParallelism() / 2)))

// `.mjs` beside this module in `src`, under `voice/` beside the bundled `main.js` in `dist`.
export const RECOGNIZER = fileURLToPath(new URL(import.meta.url.endsWith('.ts') ? './recognizer.mjs' : './voice/recognizer.mjs', import.meta.url))

interface Waiting {
  child: ChildProcess
  resolve: (text: string) => void
  reject: (error: Error) => void
  timer: NodeJS.Timeout
}

/** The recognizer's process: started by the first sound, stopped once nobody has spoken for a while. */
export class ParakeetEngine {
  private child: ChildProcess | null = null
  private readonly waiting = new Map<number, Waiting>()
  private last = 0
  private idle: NodeJS.Timeout | undefined

  constructor(private readonly root: string, private readonly script = RECOGNIZER, private readonly idleMs = IDLE_MS) {}

  get running(): boolean {
    return this.child !== null
  }

  hear(samples: Float32Array, rate: number): Promise<string> {
    clearTimeout(this.idle)
    // One being stopped takes nothing more: its last words are for whoever spoke before.
    if (this.child?.killed) this.child = null
    const child = this.child ??= this.start()
    const id = ++this.last
    return new Promise<string>((resolve, reject) => {
      // Stuck in native code, it answers nothing any more: only another process will.
      const timer = setTimeout(() => child.kill('SIGKILL'), ANSWER_MS)
      this.waiting.set(id, { child, resolve, reject, timer })
      child.send({ id, samples, rate }, (err) => { if (err) this.answer(id, ({ reject }) => reject(err)) })
    })
  }

  /** Resolves once the process is gone: Windows does not delete files still in use. */
  async stop(): Promise<void> {
    clearTimeout(this.idle)
    const { child } = this
    if (!child || child.exitCode !== null || child.signalCode !== null) return
    const gone = once(child, 'exit')
    child.kill('SIGKILL')
    await gone
  }

  private start(): ChildProcess {
    // The server's own flags and secrets are none of its business.
    const { NODE_OPTIONS: _options, ...env } = process.env
    const child = fork(this.script, [this.root, String(THREADS)], { execArgv: [], env, serialization: 'advanced', stdio: ['ignore', 'ignore', 'pipe', 'ipc'] })
    let complaint = ''
    child.stderr!.on('data', (chunk: Buffer) => { complaint = (complaint + chunk.toString()).slice(-2_000) })
    child.on('message', (message: { id: number; text?: string; error?: string }) => {
      this.answer(message.id, ({ resolve, reject }) => {
        if (message.text === undefined) reject(new Error(message.error))
        else resolve(message.text)
      })
    })
    const gone = (reason: string) => {
      if (this.child === child) this.child = null
      for (const [id, waiting] of [...this.waiting]) if (waiting.child === child) this.answer(id, ({ reject }) => reject(new Error(reason)))
    }
    child.on('error', (err) => gone(err.message))
    // « close », not « exit »: what it had to say has then been read.
    child.on('close', (code, signal) => gone(/^\w*Error: .*$/m.exec(complaint)?.[0] ?? (complaint.trim().split('\n').at(-1) || `stopped (${signal ?? code})`)))
    return child
  }

  private answer(id: number, give: (waiting: Waiting) => void): void {
    const waiting = this.waiting.get(id)
    if (!waiting) return
    this.waiting.delete(id)
    clearTimeout(waiting.timer)
    if (this.waiting.size === 0 && this.child) {
      this.idle = setTimeout(() => detach(this.stop(), 'parakeet rest'), this.idleMs)
      this.idle.unref()
    }
    give(waiting)
  }
}
