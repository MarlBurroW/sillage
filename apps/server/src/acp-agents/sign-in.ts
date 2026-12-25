import { spawn, type IPty } from 'node-pty'
import type { AcpAgentKey, AcpCheckDto, AcpSignInDto, AcpSignInInputBody } from '@sillage/protocol'
import { AcpRpcError, exitReason } from '../agents/acp/client.js'
import { fields, text } from '../agents/acp/content.js'
import { AcpProtocolError, AgentStart } from '../agents/acp/generic/handshake.js'
import { launchEnv, resolveCommand } from '../agents/acp/generic/launch-env.js'
import { redactor } from '../agents/acp/generic/redact.js'
import { launchOf, type Launch } from '../agents/launch.js'
import { detach } from '../detach.js'
import { badRequest } from '../errors.js'
import { subsystemLogger } from '../logging/logger.js'
import { exitsWithin, groupEmptiesWithin, killTree, STOP_GRACE_MS } from '../platform/process-tree.js'
import { answerPty } from '../terminals/pty-answers.js'
import { holdPtyUntilDrained } from '../terminals/pty-drain.js'
import { screenText } from '../terminals/screen-text.js'
import { TerminalScreen, type ScreenRow } from '../terminals/screen.js'
import { callbackTarget, LOOPBACK, relayCallback, returnsToLoopback } from './callback-relay.js'
import type { AcpResolvedLaunch, AcpSignInForm } from './service.js'

/** The addresses and codes of the providers are out of date by then. */
const LIFETIME_MS = 15 * 60_000

/** What an `agent` method wrote, of which the address and the code are read. */
const OUTPUT_CHARS = 16_384

/** Rows searched for them, scrolled away or not: a QR code can push the address out of view. */
const READ_ROWS = 200

/** What a person sees of a program that signs in. */
type SignInView = Pick<AcpSignInDto, 'screen' | 'url' | 'code'>

interface SignInProgram {
  /** Resolves when it left saying that it signed in, and rejects with the reason, for an administrator, when it did not. */
  ended: Promise<void>
  view(): SignInView
  /** Those of a terminal; an `agent` method reads nothing. */
  type?(data: string): void
  resize?(columns: number, rows: number): void
}

/** Starts the program in the empty folder `cwd`. Once `signal` aborts, `ended` settles when it has left. */
type OpenProgram = (cwd: string, signal: AbortSignal) => SignInProgram

interface Attempt extends Pick<AcpSignInDto, 'methodId' | 'phase' | 'proven' | 'error' | 'startedAt' | 'expiresAt'> {
  program: SignInProgram | null
  /** Its last screen says why it failed. */
  screen: AcpSignInDto['screen']
  stop: AbortController
  /** Its program has left; never rejects. */
  left: Promise<void>
  /** Ends the program, then, once the attempt is over, forgets it. */
  timer?: NodeJS.Timeout
}

export interface SignInPlan {
  methodId: string
  /** Revision of the definition that refused to open a session until now: opening one will prove the sign-in. Null when none did. */
  refused: number | null
  /** Null when what was typed was all it took. */
  program: OpenProgram | null
  /** A check that starts once the sign-in is over. */
  check: () => Promise<AcpCheckDto>
}

/**
 * The sign-ins going on, one per agent (docs/ACP-AGENTS.md). In memory, since a terminal may show a key,
 * and on their own: whoever leaves for the browser of a phone finds theirs again. Only the check that
 * follows says whether one worked.
 */
export class AcpSignIns {
  private readonly attempts = new Map<AcpAgentKey, Attempt>()

  constructor(
    private readonly inOwnFolder: (run: (cwd: string) => Promise<void>) => Promise<void>,
    private readonly lifetimeMs = LIFETIME_MS,
  ) {}

  /** Its check included, which starts the agent. */
  isOpen(key: AcpAgentKey): boolean {
    const phase = this.attempts.get(key)?.phase
    return phase === 'running' || phase === 'checking'
  }

  get(key: AcpAgentKey): AcpSignInDto | null {
    const attempt = this.attempts.get(key)
    if (!attempt) return null
    const { methodId, phase, proven, error, startedAt, expiresAt } = attempt
    // An address and a code lead nowhere once nobody waits for them.
    const view = attempt.program?.view() ?? { screen: attempt.screen, url: null, code: null }
    return { methodId, phase, proven, ...view, callback: view.url !== null && returnsToLoopback(view.url), error, startedAt, expiresAt }
  }

  /** Takes the place of the former attempt, which has to be over. */
  start(key: AcpAgentKey, plan: SignInPlan): AcpSignInDto {
    clearTimeout(this.attempts.get(key)?.timer)
    const startedAt = Date.now()
    const attempt: Attempt = {
      methodId: plan.methodId, phase: plan.program ? 'running' : 'checking', proven: false, error: null, startedAt, expiresAt: startedAt + this.lifetimeMs,
      program: null, screen: null, stop: new AbortController(), left: Promise.resolve(),
    }
    this.attempts.set(key, attempt)
    const run = plan.program ? this.run(attempt, plan.program) : Promise.resolve()
    attempt.left = run.catch(() => {})
    detach(this.conclude(key, attempt, plan, run), 'sign-in of an added agent')
    return this.get(key)!
  }

  private async run(attempt: Attempt, open: OpenProgram): Promise<void> {
    const { signal } = attempt.stop
    attempt.timer = setTimeout(() => attempt.stop.abort(new Error('Nobody finished the sign-in in time.')), this.lifetimeMs)
    try {
      await this.inOwnFolder(async (cwd) => {
        signal.throwIfAborted()
        const program = attempt.program = open(cwd, signal)
        try {
          await program.ended
          signal.throwIfAborted()
        } finally {
          attempt.screen = program.view().screen
          attempt.program = null
        }
      })
    } catch (error) {
      // What the program says of its own end is not why it ended.
      throw signal.aborted ? signal.reason : error
    } finally {
      clearTimeout(attempt.timer)
    }
  }

  private async conclude(key: AcpAgentKey, attempt: Attempt, { refused, check }: SignInPlan, run: Promise<void>): Promise<void> {
    try {
      await run
      attempt.phase = 'checking'
      const answer = await check()
      if (answer.outcome !== 'ready') throw new Error(refusalOf(answer))
      Object.assign(attempt, { phase: 'done', proven: answer.handshake.revision === refused })
    } catch (error) {
      Object.assign(attempt, { phase: 'failed', error: (error as Error).message })
    }
    // Kept for whoever comes back to it, but not for good: the last screen may show what was typed.
    if (this.attempts.get(key) === attempt) attempt.timer = setTimeout(() => this.attempts.delete(key), this.lifetimeMs)
  }

  input(key: AcpAgentKey, input: AcpSignInInputBody): void {
    const program = this.attempts.get(key)?.program
    if ('data' in input) program?.type?.(input.data)
    else program?.resize?.(input.columns, input.rows)
  }

  /** Hands the address a browser ended on to the program that waits for it on this machine. */
  async callback(key: AcpAgentKey, pasted: string): Promise<void> {
    const relayed = async () => {
      const url = this.attempts.get(key)?.program?.view().url
      const target = url ? callbackTarget(url, pasted) : null
      return target !== null && relayCallback(target)
    }
    // It throws on what is no address, and when nobody listens any more.
    if (!await relayed().catch(() => false)) throw badRequest('sign_in_callback_invalid', 'This address does not belong to this sign-in. Paste the whole address your browser ended on.')
  }

  /** Forgets the attempt, once its program has left; only the one that began at `startedAt`, if given. */
  async cancel(key: AcpAgentKey, startedAt?: number): Promise<void> {
    const attempt = this.attempts.get(key)
    if (!attempt || (startedAt !== undefined && attempt.startedAt !== startedAt)) return
    attempt.stop.abort()
    await attempt.left
    clearTimeout(attempt.timer)
    if (this.attempts.get(key) === attempt) this.attempts.delete(key)
  }

  async close(): Promise<void> {
    await Promise.all([...this.attempts.keys()].map((key) => this.cancel(key)))
  }
}

/** Why the agent still opens no session. */
function refusalOf(answer: AcpCheckDto): string {
  if (answer.outcome === 'failed') return answer.failure.message
  return answer.outcome === 'protocol' ? new AcpProtocolError(answer.offered).message : 'The agent still asks for a sign-in.'
}

// What a person needs of the words of a program

/** Without the marks that end a sentence. */
const ADDRESS = /https?:\/\/[^\s\p{Cc}"'<>`]*[^\s\p{Cc}"'<>`)\]}.,;:!?]/giu
/** What the address of a sign-in holds, the surest first. */
const SIGN_IN_ADDRESS = [/[?&](?:state|user_code|redirect_uri)=/i, /auth|log-?in|sign-?in|device|activat|verif/i, /^/]

/**
 * The address to open: of those that look most like a sign-in, the last, since a program shows its
 * documentation too, and starts again. Where it listens for the browser comes after everything else.
 */
export function addressIn(words: string): string | null {
  const addresses = (words.match(ADDRESS) ?? []).filter((address) => URL.canParse(address)).map((address) => new URL(address))
  const away = addresses.filter(({ hostname }) => !LOOPBACK.has(hostname))
  const candidates = (away.length > 0 ? away : addresses).map(({ href }) => href)
  return SIGN_IN_ADDRESS.map((looks) => candidates.findLast((address) => looks.test(address))).find(Boolean) ?? null
}

/** `WDJB-MJHT` anywhere, not years nor an end of a longer ID; anything else that looks like a code only after that word. */
const CODE = /(?<![\w-])(?=[\d-]*[A-Z])([A-Z\d]{4}-[A-Z\d]{4,5})(?![\w-])|\b[Cc](?:ode|ODE)\b\W{1,8}(?:is\W{1,4})?(?=[A-Z-]*\d)([A-Z\d-]{6,9})(?![\w-])/g

/** The code to type on that page. One that is part of the address needs no typing. */
export function codeIn(words: string): string | null {
  const last = [...words.replace(ADDRESS, ' ').matchAll(CODE)].at(-1)
  return last?.[1] ?? last?.[2] ?? null
}

/** The rows of each line. */
function linesOf(rows: ScreenRow[]): ScreenRow[][] {
  const lines: ScreenRow[][] = []
  for (const [index, row] of rows.entries()) {
    if (rows[index - 1]?.continues) lines.at(-1)!.push(row)
    else lines.push([row])
  }
  return lines
}

const textOf = (line: ScreenRow[]) => line.map(({ text }) => text).join('')

/** What the rows say, line by line, each followed by the targets of its hyperlinks. */
const wordsOf = (rows: ScreenRow[]) => linesOf(rows).flatMap((line) => [textOf(line), ...line.flatMap(({ links }) => links)]).join('\n')

/**
 * The rows from the one at `first` on, without the secrets in them: neither one that spans two, nor the end of one that
 * begins above. Only a line that held one is cut again.
 */
function redactRows(rows: ScreenRow[], first: number, columns: number, redact: (text: string) => string): string[] {
  let end = 0
  return linesOf(rows).flatMap((line) => {
    end += line.length
    if (end <= first) return []
    const words = textOf(line)
    const shown = redact(words)
    const drawn = shown === words ? line.map(({ text }) => text) : shown.match(new RegExp(`.{1,${columns}}`, 'gu')) ?? ['']
    return drawn.slice(Math.max(0, line.length - end + first))
  })
}

// The programs

/**
 * What a terminal sign-in runs: the agent's own command line followed by the arguments of the method, or
 * the whole command an older form gives in its place. Windows runs no JavaScript file by itself.
 */
export function signInCommand({ command, args }: Pick<AcpResolvedLaunch, 'command' | 'args'>, form: Omit<AcpSignInForm, 'methodId'> | null, env: NodeJS.ProcessEnv): Launch {
  if (form?.command && /\.[cm]?js$/i.test(form.command)) return { command: process.execPath, args: [form.command, ...form.args] }
  const launch = launchOf(resolveCommand(form?.command ?? command, env))
  return { command: launch.command, args: [...launch.args, ...form?.command ? [] : args, ...form?.args ?? []] }
}

/** Signs in with a program of the agent, in a terminal that only this attempt reads. */
export function signInTerminal(launch: AcpResolvedLaunch, form: AcpSignInForm | null, { columns = 80, rows = 24 }: { columns?: number; rows?: number }): OpenProgram {
  return (cwd, signal) => {
    const { env, hidden } = launchEnv(launch)
    Object.assign(env, form?.env)
    const { command, args } = signInCommand(launch, form, env)
    const redact = redactor(hidden)
    const pty = spawn(command, args, { name: 'xterm-256color', cols: columns, rows, cwd, env })
    let open = true
    const exited = new Promise<{ exitCode: number; signal?: number }>((resolve) => {
      pty.onExit((exit) => {
        open = false
        resolve(exit)
      })
    })

    const screen = new TerminalScreen(columns, rows, { onAnswer: (data) => { if (open) answerPty(pty, data) } })
    // One piece at a time: a program that never stops writing waits for the emulator, and fills no memory.
    let parsing = false
    holdPtyUntilDrained(pty, () => parsing)
    pty.onData((data) => {
      parsing = true
      pty.pause()
      screen.write(data, () => {
        parsing = false
        pty.resume()
      })
    })

    const look = (): SignInView => {
      const drawn = screen.lastRows(READ_ROWS)
      const words = redact(wordsOf(drawn))
      return { screen: { rows: redactRows(drawn, drawn.length - screen.rows, screen.cols, redact), columns: screen.cols }, url: addressIn(words), code: codeIn(words) }
    }
    let last: SignInView | null = null
    const end = async () => {
      const stopped = new Promise<null>((resolve) => { signal.addEventListener('abort', () => resolve(null), { once: true }) })
      const exit = await Promise.race([exited, stopped])
      open = false
      if (exit) await screen.drain()
      last = look()
      screen.dispose()
      if (!exit) return endTerminal(pty, exited)
      // One that a signal ended has 0 for a code.
      if (exit.signal) throw new Error(`The sign-in command was stopped by signal ${exit.signal}.`)
      if (exit.exitCode !== 0) throw new Error(`The sign-in command stopped with code ${exit.exitCode}.`)
    }
    return {
      ended: end(),
      view: () => last ?? look(),
      type: (data) => { if (open) pty.write(data) },
      resize(columns, rows) {
        if (!open) return
        pty.resize(columns, rows)
        screen.resize(columns, rows)
      },
    }
  }
}

/** Ends a program with all that it started, first as closing its terminal does. */
async function endTerminal(pty: IPty, exited: Promise<unknown>): Promise<void> {
  if (process.platform === 'win32') {
    pty.kill()
    await exitsWithin(exited.then(() => {}), STOP_GRACE_MS)
    return
  }
  killTree(pty.pid, 'SIGHUP')
  if (await groupEmptiesWithin(pty.pid, STOP_GRACE_MS)) return
  killTree(pty.pid, 'SIGKILL')
  await groupEmptiesWithin(pty.pid, STOP_GRACE_MS)
}

/** Signs in through the agent itself, which gives the address to open beside its frames, on its stderr or in a question. */
export function signInRequest(launch: AcpResolvedLaunch, methodId: string): OpenProgram {
  return (cwd, signal) => {
    const start = new AgentStart()
    let output = ''
    const keep = (words: string) => { output = (output + words).slice(-OUTPUT_CHARS) }
    let asked: { url: string; code: string | null } | null = null
    const authenticate = async () => {
      signal.addEventListener('abort', () => start.client?.close(), { once: true })
      try {
        const client = start.launch(launch, cwd, {
          onStderr: keep,
          onStrayLine: (line) => keep(`${line}\n`),
          onRequest: async (method, params) => {
            if (method !== 'elicitation/create') throw new AcpRpcError(`Method not found: ${method}`, -32601)
            const { mode, url, message } = fields(params)
            const address = mode === 'url' ? addressIn(start.redact(text(url) ?? '')) : null
            // Nobody is there to fill a form.
            if (!address) return { action: 'cancel' }
            asked = { url: address, code: codeIn(start.redact(text(message) ?? '')) }
            return { action: 'accept' }
          },
        })
        await start.initialize()
        // It answers once the person is done: the end of the attempt is its only limit.
        await client.request('authenticate', { methodId }, null)
      } catch (error) {
        const { message, stderr } = await start.failure(error, 'acp_start_failed')
        throw new Error(start.died ? `${message}\n${exitReason(stderr)}`.trimEnd() : message)
      } finally {
        // It may still be writing what the check is about to read.
        await start.client?.closeAndWait().catch((err: unknown) => subsystemLogger('acp-sign-in').warn({ err }, 'an agent that signed in did not stop'))
      }
    }
    return {
      ended: authenticate(),
      view() {
        const words = screenText(output)
        return { screen: null, url: asked?.url ?? addressIn(words), code: asked?.code ?? codeIn(words) }
      },
    }
  }
}
