import { basename } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import type { InitializeResponse } from '@agentclientprotocol/sdk'
import { isSensitiveName, type AcpAgentAbilities, type AcpAuthMethod, type AcpCheckStage, type AcpFailure, type AcpHandshake } from '@sillage/protocol'
import type { AcpCheck, AcpCheckResult, AcpResolvedLaunch, AcpSignInForm } from '../../../acp-agents/service.js'
import { subsystemLogger } from '../../../logging/logger.js'
import { CLIENT_INFO } from '../../codex/client-info.js'
import { AcpClient, AcpRpcError, outputRead, type AcpClientOptions } from '../client.js'
import { toSlashCommands } from '../commands.js'
import { fields, list, text } from '../content.js'
import { AcpLaunchError, launchEnv, resolveCommand } from './launch-env.js'
import { readOptions } from './options.js'
import { agentErrorText, redactor, redactWords, type HiddenValues } from './redact.js'

/** Given to `initialize`, then to the opening of a session. The slowest agent probed took 6 s, and a first start downloads. */
export const ANSWER_TIMEOUT_MS = 60_000
/** All that a start asks, tries without some MCP servers and options included: below the 5 minutes a message is given (`DELIVERY_DEADLINES`). */
const START_TIMEOUT_MS = 230_000
/** Commands came at most 120 ms after the session, and some agents have none. */
const COMMANDS_WAIT_MS = 3_000
const DELETE_TIMEOUT_MS = 5_000
/** As much stderr as `AcpClient` keeps. */
const STDERR_CHARS = 4_000

/**
 * What Sillage announces to an added agent, whatever it starts it for. The rest is left out rather
 * than sent as `false`, which deepagents reads as support.
 */
export const ACP_CLIENT_CAPABILITIES = {
  elicitation: { form: {}, url: {} },
  auth: { terminal: true },
  session: { configOptions: { boolean: {} } },
  _meta: { 'terminal-auth': true },
}

/** What an agent announced. ACP says it with `true` or with an object, empty as a rule. */
export function abilitiesOf(init: InitializeResponse): AcpAgentAbilities {
  const agent = fields(init.agentCapabilities)
  const session = fields(agent.sessionCapabilities)
  const prompt = fields(agent.promptCapabilities)
  const mcp = fields(agent.mcpCapabilities)
  return {
    load: Boolean(agent.loadSession),
    resume: Boolean(session.resume),
    list: Boolean(session.list),
    deleteSession: Boolean(session.delete),
    systemPrompt: Boolean(session.systemPrompt),
    image: Boolean(prompt.image),
    embeddedContext: Boolean(prompt.embeddedContext),
    additionalDirectories: Boolean(session.additionalDirectories),
    mcpHttp: Boolean(mcp.http),
    mcpSse: Boolean(mcp.sse),
    steering: fields(fields(init._meta).steering).supported === true,
  }
}

export function identityOf(init: InitializeResponse): AcpHandshake['agent'] {
  const { name, title, version } = fields(init.agentInfo)
  return text(name) === null ? null : { name: text(name)!, title: text(title), version: text(version) ?? '' }
}

/** The ways to sign in, and how the `terminal` ones are run, which stays on the server. */
export function signInMethods(init: InitializeResponse): { methods: AcpAuthMethod[]; forms: AcpSignInForm[] } {
  const methods: AcpAuthMethod[] = []
  const forms: AcpSignInForm[] = []
  for (const method of list(init.authMethods)) {
    const id = text(method.id)
    if (id === null) continue
    // The older form is a whole command. Agents that send both forms (kimi, pi-acp) mean the same by them.
    const older = fields(fields(method._meta)['terminal-auth'])
    const command = method.type === 'terminal' ? null : text(older.command)
    const terminal = method.type === 'terminal' || command !== null
    if (terminal) {
      const { args, env } = command === null ? method : older
      forms.push({
        methodId: id,
        command,
        args: (Array.isArray(args) ? args : []).filter((arg) => typeof arg === 'string'),
        env: Object.fromEntries(Object.entries(fields(env)).filter((entry): entry is [string, string] => typeof entry[1] === 'string')),
      })
    }
    const link = text(method.link)
    methods.push({
      id,
      name: text(method.name) ?? id,
      description: text(method.description),
      kind: terminal ? 'terminal' : method.type === 'env_var' ? 'env' : 'agent',
      variables: list(method.vars).flatMap(({ name, label, secret, optional }) => typeof name !== 'string' ? [] : [{
        name,
        label: text(label),
        // Secret unless the agent says otherwise, and even then when Sillage refuses that name in clear.
        secret: secret !== false || isSensitiveName(name),
        optional: optional === true,
      }]),
      link: link?.startsWith('https://') ? link : null,
    })
  }
  return { methods, forms }
}

/**
 * How agents say that nobody signed in when they do not say it by the code: "authentication
 * required" is ACP's own message, then come goose before `goose configure`, glm-acp-agent and gemini.
 * Last, a key that the model's provider refuses, for qwen: the SDKs of OpenAI and Anthropic start
 * their errors with the HTTP status. Further in, a 401 may be anyone's, an MCP server's for one.
 */
const SIGN_IN_WORDS = /\bauthentication required\b|\bnot (?:logged|signed) in\b|\bconfiguration value not found: GOOSE_PROVIDER\b|\bno api key found\b|\bapi key is (?:missing|not (?:set|configured))\b|^(?:internal error: )?401 (?:status code\b|.*(?:auth|invalid|incorrect|expired))/i

/** Whether the agent answered that it needs a sign-in. */
export function isSignInAnswer(error: unknown): boolean {
  if (!(error instanceof AcpRpcError)) return false
  return (error.codeSent && error.code === -32000) || SIGN_IN_WORDS.test(agentErrorText(error, (words) => words))
}

/** The agent speaks another version of ACP than ours. */
export class AcpProtocolError extends Error {
  constructor(readonly offered: number | null) {
    super(`The agent answered version ${offered ?? 'unknown'} of the protocol; Sillage speaks version 1.`)
    this.name = 'AcpProtocolError'
  }
}

/** What everyone may know of why an agent did not start, or did not open a session. */
export function startErrorCode(error: unknown) {
  if (error instanceof AcpLaunchError) return error.code
  if (error instanceof AcpProtocolError) return 'acp_protocol_unsupported'
  return isSignInAnswer(error) ? 'acp_sign_in_required' : 'acp_start_failed'
}

/** What a check and a session do differently with the agent they start. */
interface AgentStartHooks extends Pick<AcpClientOptions, 'onNotification' | 'onRequest' | 'onExit' | 'onStrayLine'> {
  /** What the session adds to the environment (`launchEnv`). */
  session?: (env: NodeJS.ProcessEnv) => Record<string, string>
  /** Values to hide that are not in the environment. */
  hidden?: HiddenValues
  onStderr?: (text: string) => void
}

/** One start of an agent: launches it, asks it who it is, and tells an administrator why it failed. */
export class AgentStart {
  stage: AcpCheckStage = 'command'
  client: AcpClient | null = null
  /** Set when the agent left by itself. */
  died: Error | null = null
  redact: (text: string) => string = (words) => words
  private stderr = ''
  private readonly deadline = performance.now() + START_TIMEOUT_MS

  launch(launch: AcpResolvedLaunch, cwd: string, { session, hidden, onStderr, onExit, ...hooks }: AgentStartHooks): AcpClient {
    const { env, hidden: credentials } = launchEnv(launch, { session })
    this.redact = redactor(new Map([...(hidden ?? []), ...credentials]))
    const binary = resolveCommand(launch.command, env)
    const label = basename(binary)
    return this.client = new AcpClient({
      ...hooks, label, binary, args: launch.args, cwd, env, redact: this.redact, group: true,
      onStderr: (lines) => {
        this.stderr = (this.stderr + lines).slice(-STDERR_CHARS)
        onStderr?.(lines)
      },
      onExit: (code, tail) => {
        this.died = new Error(`${label} stopped (code ${code ?? 'unknown'}).`)
        onExit?.(code, tail)
      },
    })
  }

  async initialize(): Promise<InitializeResponse> {
    this.stage = 'initialize'
    const init = await this.answered('initialize', (timeoutMs) => this.client!.initialize(CLIENT_INFO, ACP_CLIENT_CAPABILITIES, { exact: true, timeoutMs }))
    const offered: unknown = fields(init).protocolVersion
    if (offered !== 1) throw new AcpProtocolError(typeof offered === 'number' ? offered : null)
    this.stage = 'session'
    return init
  }

  call(method: string, params: Record<string, unknown>): Promise<unknown> {
    return this.answered(method, (timeoutMs) => this.client!.request(method, params, timeoutMs))
  }

  private async answered<Answer>(method: string, call: (timeoutMs: number) => Promise<Answer>): Promise<Answer> {
    const timeoutMs = Math.max(1, Math.min(ANSWER_TIMEOUT_MS, this.deadline - performance.now()))
    try {
      return await call(timeoutMs)
    } catch (error) {
      throw error instanceof AcpRpcError || this.died ? error : new Error(`The agent did not answer ${method} within ${Math.ceil(timeoutMs / 1000)} s.`)
    }
  }

  /** Stops the agent. */
  async failure<Code extends string>(error: unknown, code: Code): Promise<AcpFailure & { code: Code }> {
    const stage = this.stage === 'initialize' && this.died ? 'start' : this.stage
    // An agent often writes the cause before it answers, on another pipe, which may be read after the
    // answer. Closing then hands over a last line that has no end.
    await outputRead()
    this.client?.close()
    return {
      at: Date.now(),
      code,
      stage,
      message: error instanceof AcpRpcError ? agentErrorText(error, this.redact) : this.redact((error as Error).message),
      stderr: this.stderr.trimEnd(),
    }
  }
}

/**
 * Starts the agent, opens a session in the empty folder `launch.cwd` with no option and no MCP
 * server, and stops it. It never sends a prompt, so it costs nothing: "ready" means that a session opens.
 */
export const checkAgent: AcpCheck = async (launch, signal) => {
  signal.throwIfAborted()
  const started = performance.now()
  const elapsed = () => Math.round(performance.now() - started)
  const start = new AgentStart()
  let announced: AcpCheckResult['announced'] = null
  let sessionId: unknown
  const commands = new Map<unknown, unknown>()
  const waiting = new AbortController()
  const abort = () => { start.client?.close(); waiting.abort() }
  signal.addEventListener('abort', abort, { once: true })

  try {
    const client = start.launch(launch, launch.cwd, {
      onExit: () => waiting.abort(),
      // By session, and from the start: some agents list their commands before they give the session's ID.
      onNotification: (method, params) => {
        const { sessionId: listing, update } = fields(params)
        const { sessionUpdate, availableCommands } = fields(update)
        if (method !== 'session/update' || sessionUpdate !== 'available_commands_update') return
        commands.set(listing, availableCommands)
        if (listing === sessionId) waiting.abort()
      },
      onRequest: async (method) => {
        // It was announced, so an agent may ask while it opens the session. Nobody is there to answer.
        if (method === 'elicitation/create') return { action: 'cancel' }
        throw new AcpRpcError(`Method not found: ${method}`, -32601)
      },
    })

    const init = await start.initialize()
    const capabilities = abilitiesOf(init)
    const { methods, forms } = signInMethods(init)
    const said = redactWords({ agent: identityOf(init), capabilities, authMethods: methods }, start.redact)
    announced = { ...said, signInForms: forms }
    const handshake = (answer: Pick<AcpHandshake, 'outcome'> & Partial<AcpHandshake>): AcpHandshake => ({
      revision: launch.revision, at: Date.now(), options: [], commands: [], ...said, ...redactWords(answer, start.redact),
    })
    let session: Record<string, unknown>
    try {
      session = fields(await start.call('session/new', { cwd: launch.cwd, mcpServers: [] }))
    } catch (error) {
      if (!isSignInAnswer(error)) throw error
      return { check: { outcome: 'sign_in', ms: elapsed(), handshake: handshake({ outcome: 'sign_in' }) }, announced }
    }
    sessionId = session.sessionId
    if (typeof sessionId !== 'string') throw new Error('The agent opened a session without giving its ID.')
    const ms = elapsed()

    if (!commands.has(sessionId)) await delay(COMMANDS_WAIT_MS, undefined, { signal: waiting.signal }).catch(() => {})
    if (start.died) throw start.died
    // Leaves the agent's own list of sessions as it was. Whether that works decides nothing.
    if (capabilities.deleteSession) await client.request('session/delete', { sessionId }, DELETE_TIMEOUT_MS).catch(() => {})
    signal.throwIfAborted()
    return {
      check: { outcome: 'ready', ms, handshake: handshake({ outcome: 'ready', options: readOptions(session), commands: toSlashCommands(commands.get(sessionId)) }) },
      announced,
    }
  } catch (error) {
    if (error instanceof AcpProtocolError) return { check: { outcome: 'protocol', ms: elapsed(), offered: error.offered }, announced }
    const failure = await start.failure(error, error instanceof AcpLaunchError ? error.code : 'acp_start_failed')
    signal.throwIfAborted()
    return { check: { outcome: 'failed', ms: elapsed(), failure }, announced }
  } finally {
    signal.removeEventListener('abort', abort)
    await start.client?.closeAndWait().catch((err: unknown) => subsystemLogger('acp-check').warn({ err }, 'a checked agent did not stop'))
  }
}
