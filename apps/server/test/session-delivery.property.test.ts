import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { fileURLToPath } from 'node:url'
import { asc, eq } from 'drizzle-orm'
import fc from 'fast-check'
import { conversations, messageDeliveries, openDatabase, projects, runMigrations, users } from '@sillage/db'
import { defaultConfigFor, type ConversationStatus, type SillageEvent } from '@sillage/protocol'
import type { ChatState } from '@sillage/protocol/chat-state'
import { journalDeath } from '../src/agents/session-close.js'
import { TurnLifecycle } from '../src/agents/turn-lifecycle.js'
import type { AgentRunner, RunnerContext } from '../src/agents/types.js'
import { loadConfig } from '../src/config.js'
import { EventLog } from '../src/events/event-log.js'
import type { DeliveryDeadlines } from '../src/sessions/deadline.js'
import type { SessionManager } from '../src/sessions/session-manager.js'
import { foldJournal, runs } from './property-support.js'
import { captureProcessLogs } from './log-support.js'
import { fakeAdapter, fakeRunner, makeSessionManager } from './session-support.js'

/**
 * Delivery rules on a real SessionManager, searched over what a user, a CLI and the daemon can do
 * in any order. The CLI is a fake that keeps the habits of the real runners; the model is a ledger
 * of what the user was told and what the CLI was given:
 * - an accepted message is never lost without a trace: it ends delivered, cancelled or expired,
 *   or stays in the thread waiting for a decision;
 * - the CLI is never given a message twice unless the user confirmed the second delivery;
 * - queued messages leave in the order they were accepted, a refused steer included;
 * - nothing waits for a delivery that will not come;
 * - the thread shows a turn in progress exactly while one is: a stop, a death or a restart closes
 *   it, an answer to an earlier turn or a stopped CLI unwinding does not close the next one, and a
 *   sub-agent still working does not reopen it;
 * - the queue the thread shows is the queue the database holds, with the confirmation token the
 *   server expects;
 * - the snapshot taken before a turn is taken for the message then handed over, so the thread can
 *   attach the checkpoint to it (`turn-checkpoints.test.ts` follows it into a real repository);
 * - the daemon reports no failure of its own detached work.
 *
 * A held answer may never come: the deadline of a hand-over or a steer then passes on a simulated
 * clock, and the answer may still arrive afterwards.
 *
 * Not modelled: attachments, several conversations sharing the session limit, project moves and
 * configuration restarts. A CLI that marks its conversation idle before confirming a Stop (Claude)
 * is followed only as far as the restart that comes next: see `stopThenRestart`.
 */

type StartPlan = 'ok' | 'fail' | 'hold'
/** `refuse`: the CLI never had the message. `lost`: it has it, and the acknowledgement never came. */
type SendPlan = 'ok' | 'refuse' | 'lost' | 'hold'
type SteerPlan = 'accept' | 'decline' | 'refuse' | 'lost' | 'hold'
type Outcome = 'ok' | 'refuse' | 'lost'

type Command =
  | { do: 'send'; mention: boolean }
  /** The client retries a request it already made, with the same message ID. */
  | { do: 'resend'; pick: number }
  | { do: 'steer' }
  | { do: 'steerQueued'; pick: number }
  | { do: 'resume'; pick: number }
  | { do: 'cancel'; pick: number }
  | { do: 'interrupt' }
  | { do: 'terminate' }
  /** How the CLI answers from now on. */
  | { do: 'plan'; start: StartPlan; send: SendPlan; steer: SteerPlan }
  /** The oldest held start, send or steer gets its answer. */
  | { do: 'release'; kind: 'start' | 'send' | 'steer'; outcome: Outcome }
  /** The CLI ends its turn; `late` is the answer to an earlier turn arriving now. */
  | { do: 'cliEnds'; late: boolean }
  | { do: 'cliWorks'; what: 'text' | 'thinking' | 'subagent' }
  /** `silent`: the process is gone and nothing reported it, as when the daemon has not noticed yet. */
  | { do: 'cliDies'; silent: boolean }
  /** The grace period after a Stop runs out. */
  | { do: 'watchdog' }
  /** The oldest pending deadline of this kind passes: the CLI never answered in time. */
  | { do: 'deadline'; kind: 'hand-over' | 'steer' }
  /** A stopped CLI finishes unwinding, as Claude's stream does: `session.ended`, then idle. */
  | { do: 'unwind' }
  /** `clean`: the daemon shuts down first. Otherwise it is killed. */
  | { do: 'restart'; clean: boolean }
  /**
   * A Stop the CLI acknowledges by marking its conversation idle before its turn's end is
   * journaled, as Claude does, and a restart before that end comes. One command: what the manager
   * would send in between depends on Claude's own turn bookkeeping, which this fake does not have.
   */
  | { do: 'stopThenRestart'; clean: boolean }

const pick = fc.nat({ max: 5 })
// Weighted towards what makes a sequence go somewhere: held answers and their releases, lost
// acknowledgements, restarts and the decisions that follow them.
const command: fc.Arbitrary<Command> = fc.oneof(
  { weight: 8, arbitrary: fc.constant({ do: 'send' as const, mention: false }) },
  { weight: 1, arbitrary: fc.constant({ do: 'send' as const, mention: true }) },
  { weight: 1, arbitrary: fc.record({ do: fc.constant('resend' as const), pick }) },
  { weight: 2, arbitrary: fc.constant({ do: 'steer' as const }) },
  { weight: 2, arbitrary: fc.record({ do: fc.constant('steerQueued' as const), pick }) },
  { weight: 6, arbitrary: fc.record({ do: fc.constant('resume' as const), pick }) },
  { weight: 1, arbitrary: fc.record({ do: fc.constant('cancel' as const), pick }) },
  { weight: 3, arbitrary: fc.constant({ do: 'interrupt' as const }) },
  { weight: 1, arbitrary: fc.constant({ do: 'terminate' as const }) },
  { weight: 5, arbitrary: fc.record({
    do: fc.constant('plan' as const),
    start: fc.constantFrom<StartPlan>('ok', 'ok', 'ok', 'fail', 'hold', 'hold'),
    send: fc.constantFrom<SendPlan>('ok', 'ok', 'refuse', 'lost', 'lost', 'hold', 'hold'),
    steer: fc.constantFrom<SteerPlan>('accept', 'accept', 'decline', 'decline', 'refuse', 'lost', 'hold'),
  }) },
  { weight: 6, arbitrary: fc.record({
    do: fc.constant('release' as const),
    kind: fc.constantFrom('start' as const, 'send' as const, 'send' as const, 'steer' as const),
    outcome: fc.constantFrom<Outcome>('ok', 'ok', 'ok', 'refuse', 'lost'),
  }) },
  { weight: 6, arbitrary: fc.record({ do: fc.constant('cliEnds' as const), late: fc.constantFrom(false, false, true) }) },
  { weight: 2, arbitrary: fc.record({ do: fc.constant('cliWorks' as const), what: fc.constantFrom('text' as const, 'thinking' as const, 'subagent' as const) }) },
  { weight: 2, arbitrary: fc.record({ do: fc.constant('cliDies' as const), silent: fc.boolean() }) },
  { weight: 2, arbitrary: fc.constant({ do: 'watchdog' as const }) },
  { weight: 2, arbitrary: fc.record({ do: fc.constant('deadline' as const), kind: fc.constantFrom('hand-over' as const, 'steer' as const) }) },
  { weight: 2, arbitrary: fc.constant({ do: 'unwind' as const }) },
  { weight: 3, arbitrary: fc.record({ do: fc.constant('restart' as const), clean: fc.boolean() }) },
  { weight: 1, arbitrary: fc.record({ do: fc.constant('stopThenRestart' as const), clean: fc.boolean() }) },
)
// Long sequences: the states worth reaching are several steps deep.
const commands = fc.array(command, { minLength: 1, maxLength: 60, size: 'max' })

/** One CLI process, as the fake runner and the test both see it. */
interface Cli {
  ctx: RunnerContext
  turn: TurnLifecycle
  /** Its `start` returned. */
  started: boolean
  /** The daemon still counts on this process: false once it died aloud, was stopped, or its daemon went away. */
  alive: boolean
  /** The process is gone and nothing said so. */
  vanished: boolean
  /** The CLI itself works on a turn, whatever the runner's bookkeeping says. */
  working: boolean
  /** Stopped by the daemon and not unwound yet. */
  unwinding: boolean
  /** The turn a Stop asked to end, until the CLI confirms or the grace period runs out. */
  watched: number | null
  /** Turns already ended, for answers arriving late. */
  ended: number[]
}

interface Held {
  kind: 'start' | 'send' | 'steer'
  cli: Cli
  settle(outcome: Outcome): void
}

/** A deadline armed by the manager on the simulated clock. */
interface Timer {
  kind: 'hand-over' | 'steer'
  armed: boolean
  expire(): void
}

/** One daemon process: a restart replaces it, and nothing of the old one acts afterwards. */
interface Daemon {
  sessions: SessionManager
  log: EventLog
  clis: Cli[]
  held: Held[]
  timers: Timer[]
  /** The message the last before snapshot was asked for. */
  snapshotFor: string | null
}

/** What the user knows of one message, and what the CLI was given. */
interface Message {
  text: string
  clientMessageId: string
  mentions: string[]
  /** The request succeeded: the user counts on this message. */
  accepted: boolean
  /** Times the CLI was given it. */
  receipts: number
  /** Times the user confirmed a delivery that may be a second one. */
  confirmations: number
  cancelled: boolean
  /** A Stop or a termination came after it was sent. */
  stopped: boolean
}

type Phase = 'cold' | 'starting' | 'delivering' | 'moving' | 'running' | 'awaiting' | 'idle'

/** Everything detached by the manager has run once the microtasks of a few macrotasks are drained: the fake CLI does no I/O. */
async function settle(): Promise<void> {
  for (let round = 0; round < 3; round++) await new Promise((resolve) => setImmediate(resolve))
}

function describe(step: Command): string {
  const { do: name, ...rest } = step
  const detail = Object.entries(rest).map(([key, value]) => `${key}=${String(value)}`).join(' ')
  return detail ? `${name} ${detail}` : name
}

/** What a run left behind once everything in flight was let through. */
interface Rest {
  thread: ChatState
  status: ConversationStatus
  events: SillageEvent[]
  /** Delivery state of each message, by its text (`m1`, `m2`…, in the order they were sent). */
  messages: Record<string, string>
  /** Texts the CLI was given, in order. */
  given: string[]
}

/** A database, a workspace and `drive`, which plays one sequence on a fresh conversation and checks the rules after every step. */
function harness(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'sillage-delivery-property-'))
  const { db, sqlite } = openDatabase(':memory:')
  runMigrations(db, fileURLToPath(new URL('../../../packages/db/migrations', import.meta.url)))
  db.insert(users).values({ id: 'user', username: 'user', displayName: 'User', passwordHash: '', createdAt: 1 }).run()
  // A project without turn checkpoints: nothing to snapshot, and none of the personal memory a
  // personal workspace rereads from disk after each turn.
  db.insert(projects).values({ id: 'project', name: 'Test', workspacePath: root, ownerId: 'user', visibility: 'private', turnCheckpoints: false, createdAt: 1 }).run()
  const config = loadConfig()
  config.paths = { ...config.paths, data: root, agents: join(root, 'agents'), memory: join(root, 'memory') }
  // The manager warns about the failures the fake CLI is asked to produce: hundreds of expected
  // lines. An error is another matter: detached work that threw, which no sequence should cause.
  const logged = captureProcessLogs(t, 'warn')
  const complaints = () => logged.filter((line) => line.level === 'error' || line.level === 'fatal').map((line) => `${line.msg}${line.err ? `: ${(line.err as { message?: string }).message}` : ''}`)
  t.after(() => {
    sqlite.close()
    rmSync(root, { recursive: true, force: true })
  })
  let conversationCount = 0
  /** Situations the search went through, counted over all runs: a generator that stops reaching one proves nothing about it. */
  const reached = new Map<string, number>()
  const mark = (situation: string) => { reached.set(situation, (reached.get(situation) ?? 0) + 1) }

  async function drive(commands: Command[], inspect?: (rest: Rest) => void): Promise<void> {
    const id = `s${conversationCount += 1}`
    db.insert(conversations).values({ id, userId: 'user', projectId: 'project', title: id, status: 'idle', agent: 'codex', config: JSON.stringify(defaultConfigFor('codex')), createdAt: 1, updatedAt: 1 }).run()
    logged.length = 0
    const trace: string[] = []
    const problems: string[] = []
    const ledger = new Map<string, Message>()
    const given: string[] = []
    let plan: { start: StartPlan; send: SendPlan; steer: SteerPlan } = { start: 'ok', send: 'ok', steer: 'accept' }
    /** The Stop in progress is acknowledged as Claude does; see `stopThenRestart`. */
    let idleFirst = false
    let messageCount = 0
    let eventCount = 0

    const fail = (what: string): never => assert.fail(`${what}\n  ${trace.join('\n  ')}`)
    const rows = () => db.select().from(messageDeliveries).where(eq(messageDeliveries.conversationId, id)).orderBy(asc(messageDeliveries.position)).all()
    const textOf = (row: { payload: string | null; clientMessageId: string }) =>
      [...ledger.values()].find((message) => message.clientMessageId === row.clientMessageId)?.text ?? row.clientMessageId

    /** The CLI was given a message: the two rules only this moment can check. */
    const receive = (daemon: Daemon, text: string, by: 'send' | 'steer') => {
      const message = ledger.get(text)
      if (!message) { problems.push(`the CLI was given "${text}", which nobody sent`); return }
      message.receipts += 1
      given.push(text)
      trace.push(`  (CLI given ${text} by ${by})`)
      mark(by === 'send' ? 'the CLI takes a message' : 'the CLI takes a steer')
      if (message.receipts > 1) mark('a confirmed message is delivered a second time')
      if (message.receipts > 1 + message.confirmations) {
        problems.push(`${text} was given to the CLI ${message.receipts} times with ${message.confirmations} confirmation(s)`)
      }
      if (by !== 'send') return
      const stored = rows()
      const mine = stored.find((row) => row.clientMessageId === message.clientMessageId)
      if (!mine) { problems.push(`${text} reached the CLI without a delivery row`); return }
      if (daemon.snapshotFor !== mine.queueId) {
        const other = stored.find((row) => row.queueId === daemon.snapshotFor)
        problems.push(`${text} reached the CLI after a snapshot taken for ${other ? textOf(other) : daemon.snapshotFor ?? 'no message'}`)
      }
      // This delivery began when its turn was announced. A message resumed since then did not wait
      // before it; one queued earlier and still waiting was overtaken.
      const journal = daemon.log.read(id, 0, 100_000)
      const began = journal.findLast((entry) => entry.event.type === 'turn.started')?.seq ?? 0
      for (const older of stored) {
        if (older.position >= mine.position || older.state !== 'queued' || older.payload === null) continue
        const queuedAt = journal.findLast((entry) => entry.event.type === 'message.queued' && entry.event.queueId === older.queueId)?.seq ?? 0
        if (queuedAt >= began) mark('a message resumed during a delivery waits its turn')
        if (queuedAt < began) problems.push(`${text} reached the CLI before ${textOf(older)}, accepted earlier and still queued`)
      }
    }

    const gate = <P extends string>(daemon: Daemon, cli: Cli, kind: Held['kind'], planned: P | 'hold'): Promise<P | Outcome> =>
      planned === 'hold'
        ? new Promise((resolve) => { daemon.held.push({ kind, cli, settle: resolve }) })
        : Promise.resolve(planned)

    const fakeCli = (daemon: Daemon, ctx: RunnerContext): AgentRunner => {
      const cli: Cli = {
        ctx, turn: new TurnLifecycle(ctx, { hasBlocking: false, expireAll() {} }),
        started: false, alive: true, vanished: false, working: false, unwinding: false, watched: null, ended: [],
      }
      daemon.clis.push(cli)
      return fakeRunner(ctx, {
        async start() {
          if (await gate(daemon, cli, 'start', plan.start) !== 'ok' || !cli.alive || cli.vanished) throw new Error('The fake CLI failed to start.')
          cli.started = true
        },
        async send(text) {
          const outcome = await gate(daemon, cli, 'send', plan.send)
          if (outcome === 'refuse' || !cli.alive || cli.vanished) throw new Error('The fake CLI refused the message.')
          receive(daemon, text, 'send')
          if (outcome === 'lost') throw new Error('The fake CLI took the message and its acknowledgement was lost.')
          cli.turn.begin()
          cli.working = true
        },
        async steer(text) {
          // Real runners decline at once, before any request: there is no turn to steer.
          if (cli.vanished) throw new Error('The fake CLI is gone.')
          if (!cli.alive || !cli.turn.open || plan.steer === 'decline') return false
          const outcome = await gate(daemon, cli, 'steer', plan.steer)
          if (outcome === 'refuse' || !cli.alive || cli.vanished) throw new Error('The fake CLI rejected the steer.')
          receive(daemon, text, 'steer')
          if (outcome === 'lost') throw new Error('The fake CLI took the steer and its acknowledgement was lost.')
          ctx.emit({ type: 'message.completed', messageId: `steered-${text}`, role: 'user', blocks: [{ type: 'text', text }], parentToolCallId: null })
          return true
        },
        async interrupt() {
          // As the Claude SDK answers once its process is gone.
          if (cli.vanished) throw new Error('Query closed before response received')
          if (!cli.turn.open) { cli.turn.settleWithoutTurn(); return }
          cli.watched = cli.turn.token
          if (idleFirst) { mark('a Stop marks the conversation idle before its turn ends'); ctx.setStatus('idle') }
        },
        // As ACP and Codex runners do: nothing is journaled about the turn in progress.
        async stop() {
          if (cli.alive && cli.started && !cli.vanished) cli.unwinding = true
          cli.alive = false
          cli.working = false
          cli.turn.dispose()
        },
      })
    }

    const boot = (): Daemon => {
      const log = new EventLog(db)
      // Nothing reads the stored projection here; its timer would outlive the run.
      log.thread.stop()
      const daemon: Daemon = { log, clis: [], held: [], timers: [], snapshotFor: null, sessions: undefined as unknown as SessionManager }
      daemon.sessions = makeSessionManager({ db, log, config, adapters: [fakeAdapter('codex', config.paths.agents, (ctx) => fakeCli(daemon, ctx))] })
      // Deadlines pass when a step says so, never on their own.
      const deadlines = (daemon.sessions as unknown as { deadlines: DeliveryDeadlines }).deadlines
      deadlines.schedule = (ms, expire) => {
        const timer: Timer = { kind: ms === deadlines.steerMs ? 'steer' : 'hand-over', armed: true, expire }
        daemon.timers.push(timer)
        return () => { timer.armed = false }
      }
      const manager = daemon.sessions as unknown as { openCheckpoint(conversation: unknown, messageId: string): Promise<void> }
      const open = manager.openCheckpoint.bind(manager)
      manager.openCheckpoint = (conversation, messageId) => { daemon.snapshotFor = messageId; return open(conversation, messageId) }
      daemon.sessions.recoverInterrupted()
      return daemon
    }

    let daemon = boot()
    const phase = (): Phase => (daemon.sessions as unknown as { phase(conversationId: string): Phase }).phase(id)
    const live = (): Cli | undefined => daemon.clis.filter((cli) => cli.alive).at(-1)
    const messageOf = (row: { clientMessageId: string }) => [...ledger.values()].find((message) => message.clientMessageId === row.clientMessageId)

    const remember = (mentions: string[]): Message => {
      const text = `m${messageCount += 1}`
      const message: Message = { text, clientMessageId: `client-${id}-${text}`, mentions, accepted: false, receipts: 0, confirmations: 0, cancelled: false, stopped: false }
      ledger.set(text, message)
      return message
    }

    /** Runs a request the user may see refused: the refusal is an answer, not a failure of the test. */
    const request = async <T>(label: string, call: () => Promise<T> | T): Promise<T | undefined> => {
      try {
        const result = await call()
        trace.push(`${label} → ${String(result ?? 'ok')}`)
        return result
      } catch (err) {
        trace.push(`${label} → refused: ${err instanceof Error ? err.message : String(err)}`)
        return undefined
      }
    }

    const apply = async (step: Command): Promise<void> => {
      const { sessions } = daemon
      switch (step.do) {
        case 'send': {
          // A path outside the workspace: refused at once when the message leaves now, and only
          // when its turn comes if it was queued.
          const message = remember(step.mention ? ['../outside'] : [])
          const sent = await request(`send ${message.text}${step.mention ? ' (bad mention)' : ''}`, async () => { await sessions.sendMessage(id, message.clientMessageId, message.text, [], message.mentions); return 'accepted' })
          if (sent) message.accepted = true
          return
        }
        case 'resend': {
          const known = [...ledger.values()]
          const message = known[step.pick % Math.max(known.length, 1)]
          if (!message) return
          const sent = await request(`resend ${message.text}`, async () => { await sessions.sendMessage(id, message.clientMessageId, message.text, [], message.mentions); return 'accepted' })
          if (sent) message.accepted = true
          return
        }
        // A steer answers when the CLI does, which a held one does only at a later step: not awaited.
        case 'steer': {
          const message = remember([])
          trace.push(`steer ${message.text} asked`)
          void request(`steer ${message.text}`, () => sessions.steer(id, message.clientMessageId, message.text)).then((steered) => {
            if (steered) message.accepted = true
          })
          return
        }
        case 'steerQueued': {
          const queued = rows().filter((row) => row.state === 'queued')
          const row = queued[step.pick % Math.max(queued.length, 1)]
          if (!row) return
          trace.push(`steer queued ${textOf(row)} asked`)
          mark('the user steers a queued message')
          void request(`steer queued ${textOf(row)}`, () => sessions.steerQueued(id, row.queueId))
          return
        }
        case 'resume': {
          const waiting = rows().filter((row) => row.state === 'held' || row.state === 'uncertain')
          const row = waiting[step.pick % Math.max(waiting.length, 1)]
          if (!row) return
          // The token the user holds is the one the thread shows.
          const token = foldJournal(daemon.log, id).queued.find((entry) => entry.queueId === row.queueId)?.recoveryToken
          if (!token) { problems.push(`${textOf(row)} waits for a decision the thread does not offer`); return }
          try {
            const resumed = sessions.resumeQueued(id, row.queueId, token)
            trace.push(`resume ${textOf(row)} (${row.state}) → ${String(resumed)}`)
            const message = messageOf(row)
            if (resumed && message) message.confirmations += 1
            mark(`the user resumes a message ${row.state === 'held' ? 'held' : 'of uncertain delivery'}`)
          } catch (err) {
            problems.push(`${textOf(row)} cannot be resumed with the token the thread shows: ${err instanceof Error ? err.message : String(err)}`)
          }
          return
        }
        case 'cancel': {
          const visible = rows().filter((row) => row.visible)
          const row = visible[step.pick % Math.max(visible.length, 1)]
          if (!row) return
          const cancelled = sessions.cancelQueued(id, row.queueId)
          trace.push(`cancel ${textOf(row)} (${row.state}) → ${String(cancelled)}`)
          const message = messageOf(row)
          if (cancelled && message) message.cancelled = true
          if (cancelled) mark('the user cancels a waiting message')
          return
        }
        case 'interrupt':
        case 'terminate': {
          for (const message of ledger.values()) message.stopped = true
          if (phase() === 'delivering') mark(`${step.do} during a delivery`)
          if (live()?.working) mark(`${step.do} during a turn`)
          await (step.do === 'interrupt' ? sessions.interrupt(id) : sessions.terminate(id))
          trace.push(step.do)
          return
        }
        case 'plan': {
          plan = { start: step.start, send: step.send, steer: step.steer }
          trace.push(describe(step))
          return
        }
        case 'release': {
          const index = daemon.held.findIndex((held) => held.kind === step.kind)
          if (index < 0) return
          const [held] = daemon.held.splice(index, 1)
          trace.push(describe(step))
          if (!held!.cli.alive) mark(`a ${step.kind} answers after its CLI was let go`)
          held!.settle(step.outcome)
          return
        }
        case 'cliEnds': {
          const cli = live()
          if (!cli || cli.vanished) return
          if (step.late) {
            trace.push('the CLI answers an earlier turn')
            if (cli.working) mark('an answer to an earlier turn arrives during the next one')
            cli.turn.end({ stopReason: 'interrupted' }, cli.ended.at(-1) ?? 0)
            return
          }
          const token = cli.turn.token
          if (token === null) return
          trace.push('the CLI ends its turn')
          cli.ended.push(token)
          cli.working = false
          cli.turn.end({ stopReason: cli.watched === token ? 'interrupted' : 'completed' }, token)
          cli.watched = null
          return
        }
        case 'cliWorks': {
          const cli = live()
          if (!cli?.started || cli.vanished) return
          eventCount += 1
          if (step.what === 'subagent') {
            // A background sub-agent outlives the turn that launched it.
            trace.push('a sub-agent works')
            if (!cli.working) mark('a sub-agent works after its turn ended')
            cli.ctx.emit({ type: 'message.delta', messageId: `sub-${eventCount}`, text: 'x', parentToolCallId: 'agent-1' })
            cli.ctx.emit({ type: 'tool.started', toolCallId: `sub-tool-${eventCount}`, name: 'Bash', input: { command: 'ls' }, parentToolCallId: 'agent-1' })
            cli.ctx.emit({ type: 'tool.completed', toolCallId: `sub-tool-${eventCount}`, output: 'ok', isError: false, durationMs: 1 })
          } else if (cli.turn.open) {
            trace.push(`the CLI streams ${step.what}`)
            if (step.what === 'text') cli.ctx.emit({ type: 'message.delta', messageId: `answer-${eventCount}`, text: 'x', parentToolCallId: null })
            else cli.ctx.emit({ type: 'thinking.progress', estimatedTokens: 10 })
          }
          return
        }
        case 'cliDies': {
          const cli = live()
          if (!cli || cli.vanished) return
          cli.working = false
          if (step.silent) {
            trace.push('the CLI vanishes without a word')
            mark('a CLI vanishes without a word')
            cli.vanished = true
          } else {
            trace.push('the CLI dies')
            cli.alive = false
          }
          if (cli.started && !step.silent) {
            // As `processDied` does in the real runners.
            cli.turn.abandon()
            cli.ctx.setStatus('error')
            journalDeath(cli.ctx, { type: 'error', code: 'runner_failed', message: 'The fake CLI died.', recoverable: true })
          }
          // Requests in flight are rejected with the process.
          const pending = daemon.held.filter((held) => held.cli === cli)
          daemon.held = daemon.held.filter((held) => held.cli !== cli)
          for (const held of pending) held.settle('refuse')
          return
        }
        case 'watchdog': {
          const cli = live()
          if (!cli || cli.vanished || cli.watched === null) return
          const token = cli.watched
          cli.watched = null
          if (cli.turn.token !== token) return
          trace.push('the grace period after Stop runs out')
          mark('the grace period after a Stop runs out')
          cli.ended.push(token)
          cli.working = false
          cli.turn.end({ stopReason: 'interrupted' }, token)
          return
        }
        case 'deadline': {
          const timer = daemon.timers.find((candidate) => candidate.armed && candidate.kind === step.kind)
          if (!timer) return
          timer.armed = false
          trace.push(describe(step))
          const answers: Held['kind'][] = step.kind === 'steer' ? ['steer'] : ['start', 'send']
          const waiting = daemon.held.some((held) => answers.includes(held.kind))
          mark(`a ${step.kind} passes its deadline${waiting ? ' while the CLI holds its answer' : ''}`)
          timer.expire()
          return
        }
        case 'unwind': {
          const cli = daemon.clis.find((candidate) => candidate.unwinding)
          if (!cli) return
          trace.push('a stopped CLI finishes unwinding')
          mark(live()?.working ? 'a stopped CLI unwinds while its successor works' : 'a stopped CLI unwinds')
          cli.unwinding = false
          cli.turn.abandon()
          cli.ctx.emit({ type: 'session.ended', reason: 'interrupted' })
          cli.ctx.setStatus('idle')
          return
        }
        case 'stopThenRestart':
        case 'restart': {
          if (step.do === 'stopThenRestart') {
            for (const message of ledger.values()) message.stopped = true
            idleFirst = true
            try { await sessions.interrupt(id) } finally { idleFirst = false }
            trace.push('interrupt, acknowledged before the turn ends')
          }
          trace.push(step.clean ? 'the daemon shuts down and starts again' : 'the daemon is killed and starts again')
          if (rows().some((row) => row.state === 'handing' || row.state === 'steering')) mark('a restart cuts a hand-over')
          if (rows().some((row) => row.state === 'queued' || row.state === 'preparing')) mark('a restart finds messages waiting')
          if (step.clean) {
            await daemon.sessions.stopAll()
            await settle()
          }
          // The old process is gone: its CLIs with it, whatever it still awaited, and its timers,
          // which would otherwise keep every killed daemon in memory for the idle timeout.
          for (const cli of daemon.clis) { cli.alive = false; cli.working = false; cli.unwinding = false }
          daemon.held = []
          daemon.timers = []
          const pool = (daemon.sessions as unknown as { pool: { runners: Map<string, { idleTimer: NodeJS.Timeout | null }> } }).pool
          for (const managed of pool.runners.values()) if (managed.idleTimer) clearTimeout(managed.idleTimer)
          daemon = boot()
          return
        }
      }
    }

    const check = (when: string): void => {
      if (problems.length) fail(`${when}: ${problems.join('; ')}`)
      if (complaints().length) fail(`${when}: the daemon reported an error of its own: ${complaints().join(' | ')}`)
      const stored = rows()
      const thread = foldJournal(daemon.log, id)
      const { status } = db.select({ status: conversations.status }).from(conversations).where(eq(conversations.id, id)).get()!
      const now = phase()
      const cli = live()

      const shownQueue = thread.queued.map((entry) => `${entry.queueId} ${entry.recovery ?? 'queued'} ${entry.recoveryToken ?? ''}`).sort()
      const storedQueue = stored.filter((row) => row.visible).map((row) => {
        const held = row.state === 'held' || row.state === 'uncertain'
        const token = held && row.payload ? (JSON.parse(row.payload) as { recoveryToken?: string }).recoveryToken : ''
        return `${row.queueId} ${held ? row.state : 'queued'} ${token ?? ''}`
      }).sort()
      if (JSON.stringify(shownQueue) !== JSON.stringify(storedQueue)) {
        fail(`${when}: the thread shows the queue [${shownQueue.join(', ')}] and the database holds [${storedQueue.join(', ')}]`)
      }

      const resting = now === 'idle' || now === 'cold'
      const working = cli?.working === true
      const busyStatus = status === 'running' || status === 'awaiting_input'
      if (resting && !working && thread.turnRunning) fail(`${when}: nothing runs (${now}, ${status}) and the thread still shows a turn in progress`)
      if (resting && !working && busyStatus) fail(`${when}: nothing runs (${now}) and the conversation is still marked ${status}`)
      if (working && !thread.turnRunning) fail(`${when}: the CLI works on a turn the thread shows as finished (${now}, ${status})`)
      if (resting) {
        const stuck = stored.filter((row) => row.payload !== null && ['queued', 'preparing', 'handing', 'steering'].includes(row.state))
        if (stuck.length) fail(`${when}: ${stuck.map((row) => `${textOf(row)} (${row.state})`).join(', ')} waits and nothing will send it (${now}, ${status})`)
      }
    }

    /** Lets everything in flight finish well: what is still open afterwards is stuck. */
    const quiesce = async (): Promise<void> => {
      plan = { start: 'ok', send: 'ok', steer: 'accept' }
      trace.push('— everything in flight is let through —')
      for (let round = 0; round < 200; round++) {
        await settle()
        const held = daemon.held.shift()
        if (held) { held.settle('ok'); continue }
        const cli = live()
        if (cli?.vanished && phase() !== 'idle') { await apply({ do: 'interrupt' }); continue }
        if (cli?.turn.open && !cli.vanished) { await apply({ do: 'cliEnds', late: false }); continue }
        if (phase() === 'idle' || phase() === 'cold') return
        fail(`the conversation never comes to rest: ${phase()} with nothing in flight`)
      }
      fail('the conversation never comes to rest')
    }

    const checkEnd = (): void => {
      check('at rest')
      const stored = rows()
      const journal = daemon.log.read(id, 0, 100_000).map((entry) => entry.event)
      for (const message of ledger.values()) {
        const row = stored.find((candidate) => candidate.clientMessageId === message.clientMessageId)
        if (!row) {
          if (message.accepted) fail(`${message.text} was accepted and nothing is left of it`)
          continue
        }
        mark(`a message ends ${row.state}`)
        if (row.state === 'done') {
          if (message.receipts === 0) fail(`${message.text} is recorded as delivered and the CLI never had it`)
        } else if (row.state === 'discarded') {
          const dequeued = journal.findLast((event) => event.type === 'message.dequeued' && event.queueId === row.queueId)
          const announced = journal.some((event) => event.type === 'message.completed' && event.role === 'user' && event.messageId === row.queueId)
          const reason = dequeued?.type === 'message.dequeued' ? dequeued.reason : null
          // Dropped by a Stop while its CLI started: the thread keeps the message and the stopped turn.
          const stoppedInFlight = message.stopped && announced
          mark(dequeued ? `a message is dequeued as ${String(reason)}` : 'a message is dropped by a Stop during its delivery')
          if (!dequeued && !stoppedInFlight) fail(`${message.text} was dropped and the thread says nothing of it`)
          if (reason === 'cancelled' && !message.cancelled && !message.stopped) fail(`${message.text} is shown as cancelled and nobody cancelled it`)
          if ((reason === 'sent' || reason === 'steered') && message.receipts === 0) fail(`${message.text} is shown as sent and the CLI never had it`)
        } else if (row.state === 'held') {
          // "Held" tells the user the CLI never had the message: resending it is offered as safe.
          if (message.receipts > message.confirmations) fail(`${message.text} is offered as never delivered and the CLI has it`)
        } else if (row.state !== 'uncertain') {
          fail(`${message.text} is still ${row.state} at rest`)
        }
      }
    }

    try {
      for (const [index, step] of commands.entries()) {
        await apply(step)
        await settle()
        check(`after step ${index + 1} (${describe(step)})`)
      }
      await quiesce()
      checkEnd()
      inspect?.({
        thread: foldJournal(daemon.log, id),
        status: db.select({ status: conversations.status }).from(conversations).where(eq(conversations.id, id)).get()!.status,
        events: daemon.log.read(id, 0, 100_000).map((entry) => entry.event),
        messages: Object.fromEntries(rows().map((row) => [textOf(row), row.state])),
        given,
      })
    } finally {
      // Runs share the database: stop what this one left running and drop its rows.
      for (const held of daemon.held.splice(0)) held.settle('refuse')
      await daemon.sessions.stopAll().catch(() => undefined)
      await settle()
      db.delete(conversations).where(eq(conversations.id, id)).run()
    }
  }

  return { drive, reached }
}

test('property: no order of sends, steers, stops, CLI deaths and restarts loses a message, delivers it twice, breaks the queue order or leaves a turn open', async (t) => {
  const { drive, reached } = harness(t)
  await fc.assert(fc.asyncProperty(commands, (sequence) => drive(sequence)), runs(400))
  if (process.env.FC_STATS) console.log([...reached].sort().map(([situation, count]) => `${String(count).padStart(6)}  ${situation}`).join('\n'))
})

// Sequences reduced from the property above, one per defect it found. Each is replayed under the
// same rules, then looked at for what used to go wrong.
test('sequences the search found stay fixed', async (t) => {
  const { drive } = harness(t)
  const completion = (events: SillageEvent[]) => events.findLast((event) => event.type === 'turn.completed' || event.type === 'session.ended')

  // Codex and ACP runners journal nothing about the turn they are stopped in: a terminated
  // conversation (an overlong scheduled run, a benchmark) kept its activity indicator.
  await t.test('a terminated conversation no longer shows its turn in progress', () =>
    drive([{ do: 'send', mention: false }, { do: 'terminate' }], (rest) => {
      assert.equal(rest.thread.turnRunning, false)
      assert.equal(rest.status, 'interrupted')
      assert.deepEqual(completion(rest.events), { type: 'turn.completed', stopReason: 'interrupted', outcome: 'interrupted', costUsd: 0, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheCreationTokens: 0 })
    }))

  // The queued message that could not be prepared was held, and the flush stopped there: with no
  // turn run, no turn end came for the messages behind it, and the next one typed overtook them.
  await t.test('a queued message that cannot be sent does not strand the ones behind it', () =>
    drive([{ do: 'send', mention: false }, { do: 'send', mention: true }, { do: 'send', mention: false }], (rest) => {
      assert.deepEqual(rest.messages, { m1: 'done', m2: 'held', m3: 'done' })
      assert.deepEqual(rest.given, ['m1', 'm3'])
    }))

  // Stop during the hand-over marks the conversation idle before the CLI has a turn to stop. The
  // restart then recovered only the conversations still marked running, and the turn announced
  // with the message stayed open in the thread.
  await t.test('a daemon killed after a Stop during the hand-over leaves no turn in progress', () =>
    drive([{ do: 'plan', start: 'ok', send: 'hold', steer: 'accept' }, { do: 'send', mention: false }, { do: 'interrupt' }, { do: 'restart', clean: false }], (rest) => {
      assert.equal(rest.thread.turnRunning, false)
      assert.deepEqual(rest.messages, { m1: 'uncertain' })
    }))

  // Messages sent while a steer is in flight queue behind it. When the CLI was stopped before the
  // steer came back, nothing flushed them: the conversation was cold, not idle.
  await t.test('a message queued behind a steer leaves even if the CLI was stopped meanwhile', () =>
    drive([{ do: 'send', mention: false }, { do: 'plan', start: 'ok', send: 'ok', steer: 'hold' }, { do: 'steer' }, { do: 'terminate' }, { do: 'send', mention: false }], (rest) => {
      assert.deepEqual(rest.messages, { m1: 'done', m2: 'uncertain', m3: 'done' })
      assert.deepEqual(rest.given, ['m1', 'm3'])
    }))
})

// A CLI that never answers (card:250), one sequence per step it can hang on. The search reaches
// them too, a steer rarely: here each deadline passes, then the answer comes anyway.
test('a CLI that never answers is let go at its deadline, and its late answer changes nothing', async (t) => {
  const { drive } = harness(t)
  const timeouts = (events: SillageEvent[]) => events.filter((event) => event.type === 'error' && event.code === 'delivery_timeout').length

  await t.test('a start that never ends', () =>
    drive([
      { do: 'plan', start: 'hold', send: 'ok', steer: 'accept' }, { do: 'send', mention: false }, { do: 'send', mention: false },
      { do: 'deadline', kind: 'hand-over' }, { do: 'release', kind: 'start', outcome: 'ok' },
    ], (rest) => {
      assert.deepEqual(rest.messages, { m1: 'held', m2: 'done' })
      assert.deepEqual(rest.given, ['m2'])
      assert.equal(timeouts(rest.events), 1)
    }))

  await t.test('a hand-over never acknowledged', () =>
    drive([
      { do: 'plan', start: 'ok', send: 'hold', steer: 'accept' }, { do: 'send', mention: false },
      { do: 'deadline', kind: 'hand-over' }, { do: 'release', kind: 'send', outcome: 'ok' },
    ], (rest) => {
      assert.deepEqual(rest.messages, { m1: 'uncertain' })
      assert.deepEqual(rest.given, [])
      assert.equal(rest.thread.turnRunning, false)
    }))

  await t.test('a steer never acknowledged', () =>
    drive([
      { do: 'send', mention: false }, { do: 'plan', start: 'ok', send: 'ok', steer: 'hold' }, { do: 'steer' }, { do: 'send', mention: false },
      { do: 'deadline', kind: 'steer' }, { do: 'release', kind: 'steer', outcome: 'ok' },
    ], (rest) => {
      // The CLI did take the steer in the end: the message stays uncertain rather than delivered,
      // and the one queued behind it left at the end of the turn.
      assert.deepEqual(rest.messages, { m1: 'done', m2: 'uncertain', m3: 'done' })
      assert.deepEqual(rest.given, ['m1', 'm2', 'm3'])
      assert.equal(timeouts(rest.events), 0, 'a steer does not end the turn')
    }))
})
