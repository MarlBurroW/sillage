import { randomUUID } from 'node:crypto'
import { mkdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { and, eq, inArray } from 'drizzle-orm'
import { acpAgents, conversations, mcpServers, type Db } from '@sillage/db'
import {
  acpLaunchSchema,
  acpSecretName,
  agentSlug,
  isSensitiveVariable,
  referencedSecrets,
  type AcpAgentDto,
  type AcpAgentKey,
  type AcpAgentState,
  type AcpAuthMethod,
  type AcpCheckDto,
  type AcpFailure,
  type AcpHandshake,
  type AcpLaunch,
  type AcpRemovedAgentDto,
  type AcpSignInDto,
  type AgentAvailabilityDto,
  type AgentAvailabilityListDto,
  type AgentKind,
  type StartAcpSignInBody,
  type UpdateAcpAgentBody,
} from '@sillage/protocol'
import { AcpAdapter, type AcpStartReport } from '../agents/acp/generic/adapter.js'
import { AcpProtocolError } from '../agents/acp/generic/handshake.js'
import { GenericAcpBinary } from '../agents/acp/generic/binary.js'
import { withheldEnv } from '../agents/acp/generic/launch-env.js'
import type { AddedAgents, AgentAdapter } from '../agents/registry.js'
import { RunnerExitTimeout } from '../agents/session-close.js'
import { AgentStartError } from '../agents/start-error.js'
import { detach } from '../detach.js'
import { badRequest, conflict } from '../errors.js'
import { subsystemLogger } from '../logging/logger.js'
import type { SecretStore } from '../secrets/store.js'
import { secretUses } from '../secrets/uses.js'
import type { SessionManager } from '../sessions/session-manager.js'
import { agentNotFound } from './known.js'
import { assertLaunch } from './launch-rules.js'
import { AcpSignIns, signInRequest, signInTerminal } from './sign-in.js'
import { AcpAgentStore, type AcpAgent } from './store.js'
import { AcpTombstone } from './tombstone.js'

/**
 * What one start of an agent takes, whatever defined it: a command of the machine or an
 * installation, stored or still in a form. `launch-env.ts` builds the environment from it, for each
 * start, since the server's own variables and the session's go in it too.
 */
export interface AcpResolvedLaunch {
  /** Name to look up on the PATH of the environment built, or absolute path. */
  command: string
  args: string[]
  /** What the registry sets. Third-party text: a reference in it is not resolved. */
  registryEnv: Record<string, string>
  /** What the administrator set, references included. */
  env: Record<string, string>
  passEnv: string[]
  githubToken: boolean
  /** Values of the secrets `env` refers to, by name. A name missing here refuses the start. */
  secrets: Record<string, string>
}

export interface AcpCheckLaunch extends AcpResolvedLaunch {
  /** Definition (`acp_agents.revision`) its handshake carries; 0 for one that is not stored. */
  revision: number
  /** Existing empty folder the session opens in. */
  cwd: string
}

/** How a `terminal` sign-in is run. It never leaves the server. */
export interface AcpSignInForm {
  methodId: string
  /** Replaces the agent's own command and arguments (`_meta['terminal-auth']`); null adds `args` after them. */
  command: string | null
  args: string[]
  env: Record<string, string>
}

export interface AcpCheckResult {
  check: AcpCheckDto
  /** What the agent said of itself, even when it opened no session after that. Null when it said nothing. */
  announced: Pick<AcpHandshake, 'agent' | 'capabilities' | 'authMethods'> & {
    /** One per `terminal` method. */
    signInForms: AcpSignInForm[]
  } | null
}

/** Starts the agent without a prompt, says what it answered, and stops it. Rejects only when `signal` aborts. */
export type AcpCheck = (launch: AcpCheckLaunch, signal: AbortSignal) => Promise<AcpCheckResult>

/** Where a session's start leaves the stored outcome; any other failure is one of the machine. */
const OUTCOME_OF: Partial<Record<string, AcpHandshake['outcome']>> = {
  acp_sign_in_required: 'sign_in',
  acp_protocol_unsupported: 'protocol',
}

const STATE_OF: Record<AcpHandshake['outcome'], AcpAgentState> = {
  ready: 'ready',
  sign_in: 'sign_in_required',
  protocol: 'check_failed',
  failed: 'check_failed',
}

/** A definition that never answered. */
const NO_ANSWER: Pick<AcpHandshake, 'agent' | 'capabilities' | 'authMethods' | 'options' | 'commands'> = {
  agent: null, capabilities: null, authMethods: [], options: [], commands: [],
}

/** Values typed with a definition, and the stored names they may overwrite. */
type TypedSecrets = Pick<UpdateAcpAgentBody, 'secrets' | 'replaceSecrets'>

const NO_SECRETS: TypedSecrets = { secrets: {}, replaceSecrets: [] }

/** What an agent answered last, as its row keeps it. */
type Answer = Pick<AcpAgent, 'handshake' | 'signInForms' | 'openingRefused' | 'failure'>

const NEVER_ANSWERED: Answer = { handshake: null, signInForms: [], openingRefused: false, failure: null }

const invalid = (detail: string) => badRequest('validation_failed', detail, { detail })

export interface AcpAgentsDeps {
  db: Db
  /** `paths.acpAgents`: one folder per agent, and those the checks open their sessions in. */
  root: string
  secrets: SecretStore
  check: AcpCheck
  /** Asked for when needed: the session manager is built on the registry, which asks this service. */
  sessions: () => Pick<SessionManager, 'releaseAgent' | 'prepareCliUpdate'>
}

interface RunningCheck {
  revision: number
  stop: AbortController
  result: Promise<AcpCheckDto>
  /** The agent has left; never rejects. */
  ended: Promise<void>
}

/**
 * The agents an administrator added (docs/ACP-AGENTS.md): the only writer of `acp_agents`, and what
 * the registry asks for their adapters. What the whole instance reads of an agent comes from a
 * check, made in an empty folder; a session only says who answered and whether it opened.
 */
export class AcpAgents implements AddedAgents {
  private readonly store: AcpAgentStore
  private readonly adapters = new Map<AcpAgentKey, AgentAdapter>()
  private readonly checks = new Map<AcpAgentKey, RunningCheck>()
  /** Checks of definitions still in a form, until their agent has left; they never reject. */
  private readonly tests = new Set<Promise<void>>()
  /** Removed agents whose folders are being deleted. */
  private readonly clearing = new Set<AcpAgentKey>()
  private readonly signIns = new AcpSignIns((run) => this.inOwnFolder(run))
  private readonly closing = new AbortController()

  constructor(private readonly deps: AcpAgentsDeps) {
    this.store = new AcpAgentStore(deps.db)
    for (const agent of this.store.all()) this.follow(agent)
    deps.secrets.onChange((name) => this.secretChanged(name))
  }

  enabled(): AgentAdapter[] {
    return this.list().filter((agent) => agent.enabled).map((agent) => this.adapter(agent.key))
  }

  adapter(key: AcpAgentKey): AgentAdapter {
    return this.adapters.get(key) ?? new AcpTombstone(key, key, () => agentNotFound(key))
  }

  /** Every write goes through here: the adapter always says what the row says. */
  private follow(agent: AcpAgent): AcpAgent {
    const { key, name, revision } = agent
    const refusal = agent.removedAt !== null ? 'agent_removed' : agent.enabled ? null : 'agent_disabled'
    this.adapters.set(key, refusal
      ? new AcpTombstone(key, name, () => new AgentStartError(refusal, name))
      : new AcpAdapter(key, name, this.binary(agent), agent.handshake, {
        resolveLaunch: () => this.resolveLaunch(agent),
        recordStart: (report) => this.recordStart(key, revision, report),
      }))
    return agent
  }

  /** By name, those turned off included. */
  list(): AcpAgent[] {
    return this.store.all().filter((agent) => agent.removedAt === null)
  }

  removed(): AcpRemovedAgentDto[] {
    return this.store.all().flatMap(({ key, name, source, removedAt }) =>
      removedAt === null ? [] : [{ key, name, source, removedAt, ...this.store.uses(key) }])
  }

  /** What every member reads of the agents, those turned off included: no command, no path, no error of the machine. */
  described(): Map<AgentKind, NonNullable<AgentAvailabilityDto['custom']>> {
    return new Map(this.list().map((agent) => {
      const { key, name, vendor, description, mark, source, handshake } = agent
      const announced = handshake?.capabilities
      return [key, {
        label: name, vendor, description, mark, source, state: this.state(agent),
        abilities: announced ? { image: announced.image, embeddedContext: announced.embeddedContext, additionalDirectories: announced.additionalDirectories } : null,
      }]
    }))
  }

  /** Removed agents whose name and mark some conversations still show. */
  retired(): NonNullable<AgentAvailabilityListDto['retired']> {
    const removed = this.store.all().filter((agent) => agent.removedAt !== null)
    if (removed.length === 0) return []
    const named = new Set(this.deps.db.selectDistinct({ agent: conversations.agent }).from(conversations)
      .where(inArray(conversations.agent, removed.map(({ key }) => key))).all().map(({ agent }) => agent))
    return removed.filter(({ key }) => named.has(key)).map(({ key, name, vendor, mark }) => ({ agent: key, label: name, vendor, mark }))
  }

  /** The whole of an agent, for administrators: its command, its paths and why it failed. */
  toDto(agent: AcpAgent): AcpAgentDto {
    const { key, name, source, enabled, install, handshake, failure, vendor, description, website, mark, createdAt, updatedAt } = agent
    // One this version cannot read is given empty, to be filled again: `failure` says so.
    const launch = agent.launch ?? acpLaunchSchema.parse({ command: '' })
    const stored = this.valuesOf(launch)
    return {
      key, name, source, enabled,
      state: this.state(agent),
      launch,
      withheldEnv: withheldEnv(launch.passEnv),
      resolvedPath: this.binary(agent).resolve(),
      missingSecrets: secretsOf(launch).filter((secret) => !Object.hasOwn(stored, secret)),
      install, installState: { status: 'idle' }, update: null,
      handshake, failure, vendor, description, website, mark,
      runningTurns: this.runningTurns(key),
      createdAt, updatedAt,
    }
  }

  state(agent: AcpAgent): AcpAgentState {
    if (!agent.enabled) return 'disabled'
    if (agent.unreadable) return 'check_failed'
    if (!this.binary(agent).resolve()) return agent.source === 'registry' ? 'not_installed' : 'not_found'
    return agent.handshake?.revision === agent.revision ? STATE_OF[agent.handshake.outcome] : 'unchecked'
  }

  // The administrator's changes

  /** Refuses the name of a removed agent, which can be restored, unless `asNew` asks for another key. */
  create(name: string, launch: AcpLaunch, asNew = false, typed = NO_SECRETS): AcpAgent {
    assertLaunch(launch, 'command')
    const slug = agentSlug(name)
    const former = this.store.get(`acp-${slug}`)
    if (former && former.removedAt !== null && !asNew) {
      throw conflict('agent_restorable', '{agent} was removed from this server. Restore it instead of adding it again, so that its conversations open too.', { agent: former.name, key: former.key, ...this.store.uses(former.key) })
    }
    this.storeSecrets(typed)
    const now = Date.now()
    const agent = this.follow(this.store.insert({
      key: this.store.freeKey(slug), name, source: 'command', launch: JSON.stringify(launch), createdAt: now, updatedAt: now,
    }))
    this.checkSoon(agent.key)
    return agent
  }

  /** The key never changes, whatever the name becomes. */
  update(key: AcpAgentKey, { name, enabled, launch, ...typed }: Omit<UpdateAcpAgentBody, keyof TypedSecrets> & Partial<TypedSecrets>): AcpAgent {
    const { launch: stored, source } = this.live(key)
    const relaunched = launch !== undefined && !isDeepStrictEqual(launch, stored)
    // Sent back unchanged, a definition passes: a file it names may have gone since.
    if (relaunched) assertLaunch(launch, source)
    this.storeSecrets({ ...NO_SECRETS, ...typed })
    // Read again: a secret it refers to has raised its revision.
    const former = this.live(key)
    const agent = this.follow(this.store.update(key, {
      name, enabled, ...(relaunched ? { launch: JSON.stringify(launch), revision: former.revision + 1, failure: null } : {}), updatedAt: Date.now(),
    }))
    const turnedOff = former.enabled && !agent.enabled
    if (turnedOff) {
      this.checks.get(key)?.stop.abort(new AgentStartError('agent_disabled', agent.name))
      detach(this.signIns.cancel(key), 'end of the sign-in of an added agent')
    }
    if (relaunched || turnedOff) this.release(key)
    if (agent.handshake?.revision !== agent.revision) this.checkSoon(key)
    return agent
  }

  /** Gives a removed agent its key back, hence its conversations, tokens and schedules. */
  restore(key: AcpAgentKey, name: string, launch: AcpLaunch, typed = NO_SECRETS): AcpAgent {
    assertLaunch(launch, 'command')
    const former = this.store.get(key)
    if (!former || former.removedAt === null) throw agentNotFound(key)
    // The rest of the removal would take the folder this agent is about to be checked in.
    if (this.clearing.has(key)) throw this.busy(former)
    this.storeSecrets(typed)
    const agent = this.follow(this.store.update(key, {
      name, source: 'command', enabled: true, launch: JSON.stringify(launch), revision: former.revision + 1, updatedAt: Date.now(), removedAt: null,
    }))
    this.checkSoon(key)
    return agent
  }

  /** Leaves a tombstone: what the agent was, and nothing of what started it. */
  async remove(key: AcpAgentKey): Promise<void> {
    const agent = this.live(key)
    if (this.checks.has(key) || this.signIns.isOpen(key)) throw this.busy(agent)
    // Null while something uses it. Its idle processes have left once this resolves.
    const release = await this.deps.sessions().prepareCliUpdate(key).catch((err: unknown) => {
      if (err instanceof RunnerExitTimeout) return null
      throw err
    })
    if (!release) throw this.busy(agent)
    try {
      // A secret may have changed meanwhile, or someone begun to sign in.
      if (this.checks.has(key) || this.signIns.isOpen(key)) throw this.busy(agent)
      this.clearing.add(key)
      const secrets = this.ownSecrets(key)
      const now = Date.now()
      this.follow(this.store.update(key, {
        launch: '{}', install: null, handshake: null, failure: null, revision: this.live(key).revision + 1, updatedAt: now, removedAt: now,
      }))
      for (const name of secrets) this.deps.secrets.delete(name)
      await this.signIns.cancel(key)
      await deleteFolder(join(this.deps.root, key))
      await deleteFolder(this.checkFolder(key))
    } finally {
      this.clearing.delete(key)
      release()
    }
  }

  private live(key: AcpAgentKey): AcpAgent {
    const agent = this.store.get(key)
    if (!agent) throw agentNotFound(key)
    if (agent.removedAt !== null) throw new AgentStartError('agent_removed', agent.name)
    return agent
  }

  private runningTurns(key: AcpAgentKey): number {
    return this.deps.db.select({ id: conversations.id }).from(conversations)
      .where(and(eq(conversations.agent, key), inArray(conversations.status, ['running', 'awaiting_input']))).all().length
  }

  private busy({ key, name }: AcpAgent) {
    return conflict('agent_busy', '{agent} is in use (running turns: {turns}). Wait for it to finish, then try again.', { agent: name, turns: this.runningTurns(key) })
  }

  /** Last of what can refuse a change, so that a refused one stores nothing. */
  private storeSecrets({ secrets, replaceSecrets }: TypedSecrets): void {
    const taken = Object.keys(secrets).filter((name) => this.deps.secrets.has(name) && !replaceSecrets.includes(name))
    if (taken.length > 0) {
      const uses = secretUses(this.deps.db)
      throw conflict('agent_secret_exists', 'A secret already has this name: {names}. Replace it, or choose another name.', {
        names: taken.join(', '), usedBy: [...new Set(taken.flatMap((name) => uses.get(name) ?? []))].join(', '),
      })
    }
    for (const [name, value] of Object.entries(secrets)) this.deps.secrets.put(name, value)
  }

  /** Secrets named after this agent (`ACP_GOOSE_…`) that nothing else refers to. */
  private ownSecrets(key: AcpAgentKey): string[] {
    const prefix = `${key.toUpperCase().replaceAll('-', '_')}_`
    const { db } = this.deps
    // From the stored text, which names them whether or not this version can read the rest.
    const agents = db.select({ key: acpAgents.key, launch: acpAgents.launch }).from(acpAgents).all()
    const servers = db.select({ transport: mcpServers.transport }).from(mcpServers).all()
    const elsewhere = new Set([
      ...agents.filter((other) => other.key !== key).map((other) => other.launch), ...servers.map((server) => server.transport),
    ].flatMap(referencedSecrets))
    return agents.filter((agent) => agent.key === key).flatMap((agent) => referencedSecrets(agent.launch))
      .filter((name) => name.startsWith(prefix) && !elsewhere.has(name))
  }

  /** What is launched changed with the value: as after an edit. */
  private secretChanged(name: string): void {
    for (const { key, launch, revision } of this.list()) {
      if (!launch || !secretsOf(launch).includes(name)) continue
      this.follow(this.store.update(key, { revision: revision + 1, failure: null }))
      this.release(key)
      this.checkSoon(key)
    }
  }

  /** Idle processes stop now, the others with their turn. */
  private release(key: AcpAgentKey): void {
    detach(this.deps.sessions().releaseAgent(key), 'release of the sessions of an added agent')
  }

  // Starts and checks

  /** What an installation holds, or the command as it was given; empty when nothing is installed. */
  private programOf({ source, launch, install }: AcpAgent): string {
    if (source === 'registry') return install ? join(this.deps.root, install.current.directory, install.current.command) : ''
    return launch?.command ?? ''
  }

  private binary(agent: AcpAgent): GenericAcpBinary {
    return new GenericAcpBinary(agent.key, agent.name, this.programOf(agent), this.deps.root, {
      env: { ...agent.install?.current.env, ...agent.launch?.env },
      version: agent.handshake?.agent?.version ?? null,
      run: agent.install?.current.run ?? 'direct',
    })
  }

  /** `alone` takes the place of every argument, those of the registry included. */
  private resolveLaunch(agent: AcpAgent, alone?: string[]): AcpResolvedLaunch {
    const { name, launch } = agent
    if (!launch) throw new AgentStartError('acp_start_failed', name)
    const program = this.programOf(agent)
    if (!program) throw new AgentStartError('agent_not_installed', name)
    const installed = agent.install?.current
    const [command, ...before] = installed?.run === 'node' ? [process.execPath, program] as const : [program] as const
    const { args, env, passEnv, githubToken } = launch
    return { command, args: [...before, ...alone ?? [...installed?.args ?? [], ...args]], registryEnv: installed?.env ?? {}, env, passEnv, githubToken, secrets: this.valuesOf(launch) }
  }

  private valuesOf(launch: AcpLaunch): Record<string, string> {
    return Object.fromEntries(secretsOf(launch).flatMap((name) => {
      try {
        const value = this.deps.secrets.resolve(name)
        return value === undefined ? [] : [[name, value]]
      } catch {
        // Written with another key: like one that is gone, it has to be given again.
        return []
      }
    }))
  }

  private checkFolder(key: AcpAgentKey): string {
    return join(this.deps.root, '.check', key)
  }

  /** An empty folder for one run, which leaves nothing there. */
  private async inOwnFolder(run: (cwd: string) => Promise<void>): Promise<void> {
    const cwd = join(this.deps.root, '.check', randomUUID())
    try {
      await emptied(cwd)
      await run(cwd)
    } finally {
      await deleteFolder(cwd)
    }
  }

  /**
   * Starts the agent in its empty folder and stores what it answered. One check runs per agent, and
   * later callers join it. An edit stops the one of the former definition: whoever waited for it gets
   * the answer of the new one. Turning the agent off stops it too, which is what they are told.
   */
  async check(key: AcpAgentKey): Promise<AcpCheckDto> {
    const agent = this.live(key)
    if (!agent.enabled) throw new AgentStartError('agent_disabled', agent.name)
    const running = this.checks.get(key)
    if (running?.revision === agent.revision && !running.stop.signal.aborted) return running.result
    const launch = this.resolveLaunch(agent)
    running?.stop.abort()

    const stop = new AbortController()
    const run = (running?.ended ?? Promise.resolve())
      .then(() => this.runCheck(agent, launch, AbortSignal.any([stop.signal, this.closing.signal])))
      .finally(() => { if (this.checks.get(key) === check) this.checks.delete(key) })
    const check: RunningCheck = {
      revision: agent.revision,
      stop,
      result: run.catch((err: unknown) => {
        const next = this.checks.get(key)
        if (next) return next.result
        throw err
      }),
      ended: run.then(() => {}, () => {}),
    }
    this.checks.set(key, check)
    return check.result
  }

  /** A folder that cannot be emptied is a failure of the machine, like those of the agent. */
  private checkIn(cwd: string, launch: AcpResolvedLaunch, revision: number, signal: AbortSignal): Promise<AcpCheckResult> {
    return emptied(cwd).then(
      () => this.deps.check({ ...launch, revision, cwd }, signal),
      (err: Error): AcpCheckResult => ({
        check: { outcome: 'failed', ms: 0, failure: { at: Date.now(), code: 'acp_start_failed', stage: 'command', message: err.message, stderr: '' } }, announced: null,
      }),
    )
  }

  /** The check of a definition still in a form, in a folder of its own. Nothing is stored, the secrets typed included. */
  async test(launch: AcpLaunch, typed: Record<string, string>): Promise<AcpCheckDto> {
    assertLaunch(launch, 'command')
    const { command, args, env, passEnv, githubToken } = launch
    const cwd = join(this.deps.root, '.check', randomUUID())
    const run = this.checkIn(cwd, { command, args, registryEnv: {}, env, passEnv, githubToken, secrets: { ...this.valuesOf(launch), ...typed } }, 0, this.closing.signal)
      .finally(() => deleteFolder(cwd))
    const ended = run.then(() => {}, () => {}).then(() => { this.tests.delete(ended) })
    this.tests.add(ended)
    return (await run).check
  }

  private async runCheck({ key, revision }: AcpAgent, launch: AcpResolvedLaunch, signal: AbortSignal): Promise<AcpCheckDto> {
    signal.throwIfAborted()
    const { check, announced } = await this.checkIn(this.checkFolder(key), launch, revision, signal)
    // The agent may have answered before it was stopped: that is not what its callers wait for any more.
    signal.throwIfAborted()
    const former = this.answerOf(key, revision) ?? NEVER_ANSWERED
    const { signInForms, ...said } = announced ?? { signInForms: former.signInForms }
    if ('handshake' in check) {
      // An agent that asks for a sign-in opened no session, so it gave no lists: the last ones stay.
      const { options, commands } = check.outcome === 'ready' ? check.handshake : former.handshake ?? NO_ANSWER
      this.record(key, revision, { handshake: { ...check.handshake, options, commands }, signInForms, openingRefused: check.outcome === 'sign_in', failure: null })
    } else {
      const at = Date.now()
      const failure: AcpFailure = check.outcome === 'failed'
        ? check.failure
        : { at, code: 'acp_protocol_unsupported', stage: 'initialize', message: new AcpProtocolError(check.offered).message, stderr: '' }
      this.record(key, revision, { ...former, handshake: { ...NO_ANSWER, ...former.handshake, ...said, revision, at, outcome: check.outcome }, signInForms, failure })
    }
    return check
  }

  /** The check nobody waits for, after what may have changed its answer. */
  private checkSoon(key: AcpAgentKey): void {
    detach(this.check(key).catch((err: unknown) => {
      // Turned off, removed, not installed: its state says so. Nor is the end of the server a failure.
      if (!(err instanceof AgentStartError) && !this.closing.signal.aborted) throw err
    }), 'check of an added agent')
  }

  /**
   * A session started with the definition `revision`. Its commands, options and values belong to a
   * project and to a person, so its report has none: a check rereads the lists when a session that
   * opened shows they may have changed. After one that did not open, a check would erase why.
   */
  private recordStart(key: AcpAgentKey, revision: number, { answer, failure }: AcpStartReport): void {
    const former = this.answerOf(key, revision)
    if (!former) return
    const known = former.handshake
    // Picked by name: a report with more in it would write that too.
    const { agent, capabilities } = answer ?? known ?? NO_ANSWER
    const outcome = failure ? OUTCOME_OF[failure.code] ?? 'failed' : 'ready'
    if (known?.outcome === outcome && isDeepStrictEqual([agent, capabilities, failure], [known.agent, known.capabilities, former.failure])) return
    // A message refused comes without an answer of its own: the session had opened.
    const openingRefused = outcome === 'ready' ? false : outcome === 'sign_in' && answer !== null || former.openingRefused
    this.record(key, revision, { ...former, handshake: { revision, at: Date.now(), ...NO_ANSWER, ...known, agent, capabilities, outcome }, openingRefused, failure })
    if (failure === null && (known?.outcome !== 'ready' || agent?.version !== known.agent?.version)) this.checkSoon(key)
  }

  /** What this very definition answered last; null once it is no longer the agent's. */
  private answerOf(key: AcpAgentKey, revision: number): Answer | null {
    const agent = this.store.get(key)
    if (agent?.revision !== revision) return null
    const { handshake, signInForms, openingRefused, failure } = agent
    return handshake?.revision === revision ? { handshake, signInForms, openingRefused, failure } : NEVER_ANSWERED
  }

  private record(key: AcpAgentKey, revision: number, { handshake, signInForms, openingRefused, failure }: Answer): void {
    // Edited or removed since: this is the answer of a definition that no longer exists.
    if (this.store.get(key)?.revision !== revision) return
    this.follow(this.store.update(key, {
      handshake: JSON.stringify({ ...handshake, signInForms, openingRefused }), failure: failure && JSON.stringify(failure),
    }))
  }

  // Sign-in

  /** The attempts, of an agent that is still there. */
  signInsOf(key: AcpAgentKey): AcpSignIns {
    this.live(key)
    return this.signIns
  }

  /** `methodId` is one the agent lists, or empty for the command the administrator gave (`signInArgs`). */
  startSignIn(key: AcpAgentKey, { methodId, values = {}, replaceSecrets = [], columns, rows }: StartAcpSignInBody): AcpSignInDto {
    const agent = this.live(key)
    const { name, enabled, handshake, signInForms } = agent
    if (!enabled) throw new AgentStartError('agent_disabled', name)
    this.closing.signal.throwIfAborted()
    if (this.signIns.isOpen(key)) throw conflict('agent_sign_in_running', 'A sign-in is already running for this agent. Finish it or cancel it first.')
    const signInArgs = agent.launch?.signInArgs
    const method = handshake?.authMethods.find(({ id }) => id === methodId)
    if (!method && (methodId !== '' || !signInArgs)) throw invalid('methodId: This agent does not offer it.')
    const former = this.answerOf(key, agent.revision) ?? NEVER_ANSWERED
    // A session that already opened proves nothing of what follows.
    const refused = (revision: number) => former.openingRefused ? revision : null

    if (method?.kind === 'env') {
      const typed = this.withVariables(agent, method, values)
      const { revision } = this.update(key, { ...typed, replaceSecrets: [...typed.replaceSecrets, ...replaceSecrets] })
      // The same program, which offers the same: a wrong key that stops it at once leaves the way to type another.
      if (former.handshake) this.record(key, revision, { ...former, handshake: { ...former.handshake, revision } })
      return this.signIns.start(key, { methodId, refused: refused(revision), program: null, check: () => this.check(key) })
    }
    const launch = this.resolveLaunch(agent, method ? undefined : signInArgs!)
    const form = signInForms.find((form) => form.methodId === methodId) ?? null
    return this.signIns.start(key, {
      methodId, refused: refused(agent.revision),
      program: method?.kind === 'agent' ? signInRequest(launch, methodId) : signInTerminal(launch, form, { columns, rows }),
      check: async () => {
        // An idle session read its credentials when it started, and a check already running may have.
        this.release(key)
        await this.checks.get(key)?.ended
        return this.check(key)
      },
    })
  }

  /** What was typed for the variables of a method: a secret under a name of this agent's own, the rest in clear. */
  private withVariables({ key, name, launch }: AcpAgent, { variables }: AcpAuthMethod, values: Record<string, string>): TypedSecrets & Pick<UpdateAcpAgentBody, 'launch'> {
    if (!launch) throw new AgentStartError('acp_start_failed', name)
    const typed = new Map(Object.entries(values).filter(([, value]) => value !== ''))
    const env = { ...launch.env }
    const secrets: Record<string, string> = {}
    for (const { name, secret, optional } of variables) {
      const value = typed.get(name)
      if (value === undefined) {
        if (!optional) throw invalid(`values.${name}: Required`)
      } else if (secret || isSensitiveVariable(name, value)) {
        const own = acpSecretName(key, name)
        secrets[own] = value
        env[name] = `{{secret.${own}}}`
      } else env[name] = value
    }
    // Typed again, it replaces the former one, unless something else came to use it.
    return { launch: acpLaunchSchema.parse({ ...launch, env }), secrets, replaceSecrets: this.ownSecrets(key) }
  }

  /** Ends the checks and the sign-ins: an agent started by one would outlive the server. */
  async close(): Promise<void> {
    this.closing.abort()
    await Promise.all([...[...this.checks.values()].map((check) => check.ended), ...this.tests, this.signIns.close()])
  }
}

/** A file the agent left there would change what it offers. */
async function emptied(folder: string): Promise<void> {
  await rm(folder, { recursive: true, force: true })
  await mkdir(folder, { recursive: true, mode: 0o700 })
}

/** Windows keeps a folder something has open: what it was for is over all the same. */
async function deleteFolder(folder: string): Promise<void> {
  await rm(folder, { recursive: true, force: true }).catch((err: unknown) => {
    subsystemLogger('acp-agents').warn({ err, folder }, 'folder of an added agent not deleted')
  })
}

/** Names of the secrets a definition refers to. */
function secretsOf(launch: AcpLaunch): string[] {
  return [...new Set(Object.values(launch.env).flatMap(referencedSecrets))]
}
