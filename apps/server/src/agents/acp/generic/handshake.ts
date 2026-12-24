import { basename } from 'node:path'
import { setImmediate as loopTurn, setTimeout as delay } from 'node:timers/promises'
import type { InitializeResponse } from '@agentclientprotocol/sdk'
import { isSensitiveName, type AcpAgentAbilities, type AcpAuthMethod, type AcpCheckStage, type AcpHandshake } from '@sillage/protocol'
import type { AcpCheck, AcpSignInForm } from '../../../acp-agents/service.js'
import { subsystemLogger } from '../../../logging/logger.js'
import { CLIENT_INFO } from '../../codex/client-info.js'
import { AcpClient, AcpRpcError } from '../client.js'
import { toSlashCommands } from '../commands.js'
import { fields, list, text } from '../content.js'
import { AcpLaunchError, launchEnv, resolveCommand } from './launch-env.js'
import { readOptions } from './options.js'
import { agentErrorText, redactor, redactWords } from './redact.js'

/** Given to `initialize`, then to the opening of a session. The slowest agent probed took 6 s, and a first start downloads. */
const ANSWER_TIMEOUT_MS = 60_000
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
 */
const SIGN_IN_WORDS = /\bauthentication required\b|\bnot (?:logged|signed) in\b|\bconfiguration value not found: GOOSE_PROVIDER\b|\bno api key found\b|\bapi key is (?:missing|not (?:set|configured))\b/i

/** Whether the agent answered that it needs a sign-in. */
export function isSignInAnswer(error: unknown): boolean {
  if (!(error instanceof AcpRpcError)) return false
  return (error.codeSent && error.code === -32000) || SIGN_IN_WORDS.test(agentErrorText(error, (words) => words))
}

/**
 * Starts the agent, opens a session in the empty folder `launch.cwd` with no option and no MCP
 * server, and stops it. It never sends a prompt, so it costs nothing: "ready" means that a session opens.
 */
export const checkAgent: AcpCheck = async (launch, signal) => {
  signal.throwIfAborted()
  const started = performance.now()
  const elapsed = () => Math.round(performance.now() - started)
  let stage: AcpCheckStage = 'command'
  let redact = (words: string) => words
  let stderr = ''
  let client: AcpClient | null = null
  let died: Error | null = null
  let sessionId: unknown
  const commands = new Map<unknown, unknown>()
  const waiting = new AbortController()
  const abort = () => { client?.close(); waiting.abort() }
  signal.addEventListener('abort', abort, { once: true })
  const answered = <T>(method: string, call: Promise<T>) => call.catch((error: unknown) => {
    throw error instanceof AcpRpcError || died ? error : new Error(`The agent did not answer ${method} within ${ANSWER_TIMEOUT_MS / 1000} s.`)
  })

  try {
    const { env, hidden } = launchEnv(launch)
    redact = redactor(hidden)
    const binary = resolveCommand(launch.command, env)
    client = new AcpClient({
      label: basename(binary), binary, args: launch.args, cwd: launch.cwd, env, redact, group: true,
      onStderr: (lines) => { stderr = (stderr + lines).slice(-STDERR_CHARS) },
      onExit: (code) => {
        died = new Error(`${basename(binary)} stopped (code ${code ?? 'unknown'}).`)
        waiting.abort()
      },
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

    stage = 'initialize'
    const init = await answered('initialize', client.initialize(CLIENT_INFO, ACP_CLIENT_CAPABILITIES, { exact: true, timeoutMs: ANSWER_TIMEOUT_MS }))
    const offered: unknown = fields(init).protocolVersion
    if (offered !== 1) return { check: { outcome: 'protocol', ms: elapsed(), offered: typeof offered === 'number' ? offered : null }, signInForms: [] }

    stage = 'session'
    const capabilities = abilitiesOf(init)
    const { methods, forms } = signInMethods(init)
    const handshake = (answer: Pick<AcpHandshake, 'outcome'> & Partial<AcpHandshake>): AcpHandshake => redactWords({
      revision: launch.revision, at: Date.now(), agent: identityOf(init), capabilities, authMethods: methods, options: [], commands: [], ...answer,
    }, redact)
    let session: Record<string, unknown>
    try {
      session = fields(await answered('session/new', client.request('session/new', { cwd: launch.cwd, mcpServers: [] }, ANSWER_TIMEOUT_MS)))
    } catch (error) {
      if (!isSignInAnswer(error)) throw error
      return { check: { outcome: 'sign_in', ms: elapsed(), handshake: handshake({ outcome: 'sign_in' }) }, signInForms: forms }
    }
    sessionId = session.sessionId
    if (typeof sessionId !== 'string') throw new Error('The agent opened a session without giving its ID.')
    const ms = elapsed()

    if (!commands.has(sessionId)) await delay(COMMANDS_WAIT_MS, undefined, { signal: waiting.signal }).catch(() => {})
    if (died) throw died
    // Leaves the agent's own list of sessions as it was. Whether that works decides nothing.
    if (capabilities.deleteSession) await client.request('session/delete', { sessionId }, DELETE_TIMEOUT_MS).catch(() => {})
    signal.throwIfAborted()
    return {
      check: { outcome: 'ready', ms, handshake: handshake({ outcome: 'ready', options: readOptions(session), commands: toSlashCommands(commands.get(sessionId)) }) },
      signInForms: forms,
    }
  } catch (error) {
    if (stage === 'initialize' && died) stage = 'start'
    // An agent often writes the cause before it answers, on another pipe: both are read in one turn of
    // the loop, in either order. Closing then hands over a last line that has no end.
    await loopTurn()
    client?.close()
    signal.throwIfAborted()
    return {
      check: {
        outcome: 'failed',
        ms: elapsed(),
        failure: {
          at: Date.now(),
          code: error instanceof AcpLaunchError ? error.code : 'acp_start_failed',
          stage,
          message: error instanceof AcpRpcError ? agentErrorText(error, redact) : redact((error as Error).message),
          stderr: stderr.trimEnd(),
        },
      },
      signInForms: [],
    }
  } finally {
    signal.removeEventListener('abort', abort)
    await client?.closeAndWait().catch((err: unknown) => subsystemLogger('acp-check').warn({ err }, 'a checked agent did not stop'))
  }
}
