import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { setTimeout as delay } from 'node:timers/promises'
import type { ContentBlock as AcpContent, PermissionOption, RequestPermissionRequest, RequestPermissionResponse } from '@agentclientprotocol/sdk'
import {
  ACP_MCP_NOTICE,
  ACP_OPTION_NOTICE,
  ACP_SESSION_NOTICE,
  ACP_TOOLS_NOTICE,
  BUILTIN_MCP_SERVER_NAME,
  isAcpConfig,
  parseSlashCommand,
  planStatusSchema,
  type AcpAgentAbilities,
  type AcpAgentConfig,
  type AcpNoticeDetails,
  type AgentConfig,
  type McpServer,
  type McpServerStatus,
  type SillageEvent,
  type SlashCommandDto,
} from '@sillage/protocol'
import { conflict } from '../../../errors.js'
import { subsystemLogger, type Logger } from '../../../logging/logger.js'
import { failedStatuses } from '../../mcp-registry.js'
import { describeOutgoingMessage } from '../../outgoing.js'
import { AgentStartError } from '../../start-error.js'
import type { AgentRunner, OutgoingAttachment, OutgoingMention, PartDigests, RunnerContext } from '../../types.js'
import { AcpRpcError } from '../client.js'
import { contentText, fields, list, text as textOf } from '../content.js'
import { toAcpMcpServer } from '../mcp.js'
import { AcpSessionRunner, acpStopReason, planItems } from '../session-runner.js'
import { TextLanes } from '../text-lanes.js'
import { AcpToolTracker } from '../tool-tracker.js'
import type { AcpAgentHost, AcpStartReport } from './adapter.js'
import { isUnknownSession } from './continuity.js'
import { abilitiesOf, AgentStart, ANSWER_TIMEOUT_MS, identityOf, isSignInAnswer, startErrorCode } from './handshake.js'
import { mergeChoices, SessionOptions, type AppliedOptions } from './options.js'
import { askedBlocks, dueContext, librarySkills, messageBlocks, repeatsMessage, systemContext, wordsOf, type LibrarySkill } from './prompt.js'
import { elicit, ownChoices } from './questions.js'
import { agentErrorText, mcpHiddenValues, redactWords } from './redact.js'
import { changesOf, describeTool, mcpCall, outputOf, permissionSubject } from './tools.js'

type Fields = Record<string, unknown>

/** What an agent says of its session while it opens it, as good once it is open. The rest is a banner, or the replay of `session/load`. */
const STATE_UPDATES: ReadonlySet<unknown> = new Set(['available_commands_update', 'usage_update', 'session_info_update'])
/** An agent's banner (pi-acp) follows the answer that opens its session, by a millisecond. */
const BANNER_MS = 200
/** Sillage looks for the announcement of its server twice a second: one made during a short turn may be on its way. */
const ANNOUNCEMENT_MS = 2_000
/** Without another word for this long, what the agent says after its turn is a message. */
const SILENCE_MS = 1_000
/** An unknown agent may give a step no status, or one the journal does not have. */
const PLAN_STATUS = planStatusSchema.catch('pending')
/** Commands that empty or summarize the context, in the agents probed. ACP itself says nothing of it to a client that did not announce `session.compaction`. */
const COMPACTING_COMMANDS: ReadonlySet<string> = new Set(['clear', 'compact', 'compress', 'compress-fast'])

/** Whether an error names this MCP server, as a whole word. */
function names(words: string, { name }: McpServer): boolean {
  return words.split(/[^\w-]+/).includes(name)
}

/** What a choice does. Of any other kind, nobody could tell whether it allows or refuses. */
const OPTION_KINDS: ReadonlySet<unknown> = new Set<PermissionOption['kind']>(['allow_once', 'allow_always', 'reject_once', 'reject_always'])

/** The choices of a permission that a card can show and send back. */
function readableOptions(options: unknown): PermissionOption[] {
  return (list(options) as unknown as PermissionOption[]).filter(({ optionId, name, kind }) => typeof optionId === 'string' && typeof name === 'string' && OPTION_KINDS.has(kind))
}

/**
 * An agent an administrator added, over plain ACP: nothing is known of it but what it announces
 * (docs/ACP-AGENTS.md, « Runner »). One process per conversation, one turn per `session/prompt`.
 */
export class GenericAcpRunner extends AcpSessionRunner<AcpAgentConfig> implements AgentRunner {
  readonly requiresConfirmedExit = true
  /** kimi lists the same commands several times. */
  protected override readonly repeatsCommands = true
  private readonly log: Logger
  private readonly tools = new AcpToolTracker(this.ctx, { titles: 'presentation', emptyOldTextCreates: true })
  /** Calls the thread shows closed. What the agent still says of one would open it again. */
  private readonly closed = new Set<string>()
  /** Text that comes after a turn, journaled once whole: a piece alone shows the thread at work, and no end of turn would follow. */
  private readonly afterTurn = new TextLanes((event) => { if (event.type === 'message.completed') this.ctx.emit(event) })
  private silence: NodeJS.Timeout | undefined
  private redact: (text: string) => string = (words) => words
  /** The session is open and its options are set. Until then its failures are those of a start, and its text is a banner. */
  private opened = false
  /** Options being set between two turns. What the agent says meanwhile echoes the change. */
  private changing: Promise<void> | null = null
  /** A message waits here for its options or its agent: a Stop has nothing to cancel, and drops it. */
  private waiting: { stopped: boolean } | null = null
  /**
   * Messages steered and not answered yet. An answer is heard a microtask after it is read: what the
   * agent says meanwhile waits as long, or what it says next, in the same read, would come first.
   */
  private steering = 0
  private early: unknown[] = []
  private abilities: AcpAgentAbilities | null = null
  private options = new SessionOptions({})
  private listedOptions = ''
  /** What only an opening gives the agent: another value takes another opening. */
  private openedWith = ''
  private skills = new Map<string, LibrarySkill>()
  private listedSkills = ''
  private mcp: McpServerStatus[] = []
  /** By its own word: ACP does not say which servers an agent started. */
  private toolsStarted = false
  private firstTurn = false
  private toolsNotice: NodeJS.Timeout | undefined
  /** What the native session was told in its messages. */
  private received: PartDigests = {}
  /** The first message and the last one, as `wordsOf` them: an agent may take either for a title. */
  private sent: string[] = []
  /** The context window as last reported, and the most it held since the agent was told all. */
  private context = { used: 0, most: 0 }
  private plan: unknown
  private readonly unknown = new Set<string>()

  constructor(ctx: RunnerContext, protected readonly label: string, private readonly host: AcpAgentHost) {
    super(ctx)
    this.log = subsystemLogger(this.config.agent, { conversationId: ctx.conversationId })
  }

  async start(): Promise<void> {
    const launch = this.host.resolveLaunch()
    const { servers, failures } = this.ctx.resolveMcpServers(this.config)
    const former = this.sessionId
    const start = new AgentStart()
    let answer: AcpStartReport['answer'] = null
    this.opened = false
    this.toolsStarted = false
    this.early = []
    this.context = { used: 0, most: 0 }
    try {
      const client = this.client = start.launch(launch, this.ctx.cwd, {
        session: (env) => this.ctx.sessionEnv?.(env) ?? {},
        hidden: mcpHiddenValues(servers),
        onNotification: (method, params) => {
          if (this.steering > 0) queueMicrotask(() => this.notification(method, params))
          else this.notification(method, params)
        },
        onRequest: async (method, params) => {
          if (this.steering > 0) await null
          return this.request(method, fields(params))
        },
        onStderr: (lines) => this.log.info({ stderr: lines.trimEnd() }, 'CLI stderr'),
        onExit: (code) => { if (this.client === client && this.opened) this.left(code) },
      })
      this.redact = start.redact
      const init = await start.initialize()
      const abilities = this.abilities = abilitiesOf(init)
      answer = { agent: redactWords(identityOf(init), this.redact), capabilities: abilities }

      const { session, refused, leftOut, carried } = await this.open(start, abilities, servers)
      this.options = new SessionOptions(session)
      this.hear()
      const requested = this.config
      const applied = await this.options.apply(requested, (method, params) => start.call(method, { sessionId: this.sessionId, ...params }), this.redact)
      await delay(BANNER_MS)
      if (start.died) throw start.died
      if (this.stopped) throw new Error('The session was stopped while its agent was starting.')

      this.opened = true
      this.ctx.setAgentSessionId(this.sessionId!)
      this.host.recordStart({ answer, failure: null })
      this.openedWith = this.openingOf(this.config)
      this.adopt(requested, applied)
      this.started(session)
      if (carried) {
        this.notice(ACP_SESSION_NOTICE, `${this.label} could not reopen its session: the conversation goes on in a new one, from a copy of its messages`, 'warning', { agent: this.label, formerSessionId: former! } satisfies AcpNoticeDetails[typeof ACP_SESSION_NOTICE])
      }
      this.mcp = [...failedStatuses(failures), ...servers.map(({ name }): McpServerStatus => {
        const error = refused.get(name) ?? leftOut.get(name) ?? null
        const state = error !== null ? 'failed' : this.toolsStarted && name === BUILTIN_MCP_SERVER_NAME ? 'connected' : 'configured'
        return { name, state, tools: [], error, external: false }
      })]
      this.publishMcp()
      if (leftOut.size > 0) {
        const left = [...leftOut.keys()]
        this.notice(ACP_MCP_NOTICE, `${this.label} did not accept these MCP servers, left out of this session: ${left.join(', ')}`, 'warning', { agent: this.label, servers: left } satisfies AcpNoticeDetails[typeof ACP_MCP_NOTICE])
      }
      this.publishSkills()
      this.hear()
    } catch (error) {
      this.opened = false
      this.sessionId = former
      throw await this.notStarted(start, answer, error)
    }
  }

  private started(session: Fields): void {
    const model = this.options.current.find(({ role }) => role === 'model')?.current
    this.ctx.emit({ type: 'session.started', agent: this.config.agent, agentSessionId: this.sessionId!, model: typeof model === 'string' ? model : this.config.model, cwd: this.ctx.cwd, tools: [] }, session)
  }

  private async notStarted(start: AgentStart, answer: AcpStartReport['answer'], error: unknown): Promise<AgentStartError> {
    const failure = await start.failure(error, startErrorCode(error))
    // Stopped by Sillage, it says nothing of the agent.
    if (!this.stopped) this.host.recordStart({ answer, failure })
    return new AgentStartError(failure.code, this.label)
  }

  /**
   * Journals an adopted session from what `session/load` replays: no prompt is sent. The agent gets
   * neither options nor MCP servers, which it may keep with the session: the first message brings them.
   */
  async importHistory(): Promise<void> {
    const launch = this.host.resolveLaunch()
    const start = new AgentStart()
    const replayed: Fields[] = []
    let answer: AcpStartReport['answer'] = null
    let session: Fields
    try {
      this.client = start.launch(launch, this.ctx.cwd, {
        onNotification: (method, params) => {
          const said = fields(params)
          if (method === 'session/update' && said.sessionId === this.sessionId) replayed.push(said)
        },
        onRequest: (method, params) => this.request(method, fields(params)),
        onStderr: (lines) => this.log.info({ stderr: lines.trimEnd() }, 'CLI stderr'),
      })
      this.redact = start.redact
      const init = await start.initialize()
      answer = { agent: redactWords(identityOf(init), this.redact), capabilities: abilitiesOf(init) }
      session = fields(await start.call('session/load', { sessionId: this.sessionId, cwd: this.ctx.cwd, mcpServers: [] }))
    } catch (error) {
      throw await this.notStarted(start, answer, error)
    }
    this.host.recordStart({ answer, failure: null })
    this.options = new SessionOptions(session)
    this.started(session)
    this.publishOptions(session)
    this.replay(replayed)
  }

  /** One turn per message of the person. */
  private replay(replayed: Fields[]): void {
    let pieces: Fields[] = []
    const ask = () => {
      const blocks = askedBlocks(pieces.map(({ content }) => fields(content)))
      pieces = []
      // Sillage's own words alone, which an agent may give as a message.
      if (blocks.length === 0) return
      this.replayedTurn()
      this.ctx.emit({ type: 'message.completed', messageId: randomUUID(), role: 'user', blocks, parentToolCallId: null })
      this.turn.begin({ status: false })
    }
    for (const params of replayed) {
      const update = fields(params.update)
      const kind = update.sessionUpdate
      if (kind === 'user_message_chunk') {
        if (pieces.length > 0 && pieces[0]!.messageId !== update.messageId) ask()
        pieces.push(update)
        continue
      }
      ask()
      // The answer told the options as they are now, after these.
      if (kind === 'config_option_update' || kind === 'current_mode_update') continue
      if (!STATE_UPDATES.has(kind)) this.turn.begin({ status: false })
      this.onSessionUpdate(update, params)
    }
    ask()
    this.replayedTurn()
  }

  private replayedTurn(): void {
    if (this.turn.open) this.endTurn('completed', null, this.turn.token!)
  }

  /**
   * Opens a session, or reopens the conversation's. Losing a tool is recoverable, losing the
   * conversation is not: when the agent fails with MCP servers, the first retry leaves out those its
   * error names, and the last one all of them. An agent that reopens no session, or says it does not
   * know this one, gets a new one with the conversation so far (`carried`). Any other failure may be
   * over by the next message, which asks for the same session again.
   */
  private async open(start: AgentStart, abilities: AcpAgentAbilities, servers: McpServer[]) {
    const directories = !abilities.additionalDirectories ? []
      : [...this.config.additionalDirectories, ...(this.ctx.workTrees?.() ?? []), ...(this.ctx.outputsDir ? [this.ctx.outputsDir] : [])].filter((dir) => existsSync(dir))
    let carried = false
    const startOver = () => {
      this.sessionId = null
      carried = this.ctx.carryConversation?.() ?? false
    }
    if (this.sessionId !== null && !abilities.resume && !abilities.load) startOver()

    /** Servers of a kind the agent does not take, then those it failed with, each with why. */
    const refused = new Map(servers.flatMap(({ name, transport: { type } }) =>
      type === 'stdio' || (type === 'http' ? abilities.mcpHttp : abilities.mcpSse) ? [] : [[name, `This agent does not support ${type.toUpperCase()} servers`] as const]))
    const leftOut = new Map<string, string>()
    /** Whether some were left out because an answer that says the session unknown named them. */
    let doubted = false
    for (;;) {
      const reopened = this.sessionId
      // Read again for a new session: it then has the conversation so far.
      const overview = abilities.systemPrompt ? this.ctx.projectOverview(this.config) : null
      const given = servers.filter(({ name }) => !refused.has(name) && !leftOut.has(name))
      try {
        const session = fields(await start.call(reopened === null ? 'session/new' : abilities.resume ? 'session/resume' : 'session/load', {
          ...(reopened === null ? {} : { sessionId: reopened }),
          cwd: this.ctx.cwd,
          ...(directories.length > 0 ? { additionalDirectories: [...new Set(directories)] } : {}),
          ...(overview === null ? {} : { systemPrompt: { mode: 'append', content: [{ type: 'text', text: systemContext(overview) }] } }),
          mcpServers: given.map(toAcpMcpServer),
        }))
        if (reopened === null) {
          if (typeof session.sessionId !== 'string') throw new Error('The agent opened a session without giving its ID.')
          this.sessionId = session.sessionId
        }
        this.firstTurn = reopened === null
        this.received = reopened === null ? {} : this.ctx.receivedParts?.() ?? {}
        return { session, refused, leftOut, carried }
      } catch (error) {
        if (start.died) throw error
        const words = error instanceof AcpRpcError ? agentErrorText(error, (said) => said) : (error as Error).message
        const unknown = reopened !== null && isUnknownSession(error)
        // glm-acp-agent repeats the words of a server that refused it, "Session not found" and
        // "Authentication required" included. They are the agent's own once they name none it was given.
        const named = given.filter((server) => names(words, server))
        if (named.length === 0) {
          if (isSignInAnswer(error)) throw error
          if (unknown) {
            // The same answer without them: it named them for another reason (gemini gives a path).
            if (doubted) leftOut.clear()
            startOver()
            continue
          }
        }
        if (given.length === 0) throw error
        doubted ||= unknown
        for (const { name } of named.length > 0 && leftOut.size === 0 ? named : given) leftOut.set(name, this.redact(words))
      }
    }
  }

  private openingOf(config: AcpAgentConfig): string {
    return JSON.stringify([this.ctx.resolveMcpServers(config).servers, this.abilities?.additionalDirectories ? config.additionalDirectories : []])
  }

  /** The agent left by itself while its session was open. */
  private left(code: number | null): void {
    clearTimeout(this.toolsNotice)
    this.closeRows()
    this.processDied(`${this.label} stopped unexpectedly (${code ?? 'unknown'}).`)
  }

  // What the agent says

  private notification(method: string, params: unknown): void {
    // Agents have notifications of their own (`qwen/notify/…`), which ask for nothing.
    if (method !== 'session/update') return
    const { sessionId, update: said } = fields(params)
    const update = fields(said)
    if (this.opened) {
      if (sessionId === this.sessionId) this.onSessionUpdate(update, params)
    } else if (this.sessionId === null || STATE_UPDATES.has(update.sessionUpdate)) this.early.push(params)
    else if (sessionId === this.sessionId) {
      this.options.update(update)
      this.unheard(update)
    }
  }

  /** Goes back to what came too early: before the ID of its session was known, or before the session was open. */
  private hear(): void {
    for (const params of this.early.splice(0)) this.notification('session/update', params)
  }

  /** What answers nobody: a banner, the echo of an option being set, the end of a call after that of its turn. */
  private unheard(update: Fields): void {
    this.log.debug({ update: update.sessionUpdate, text: this.redact(String(fields(update.content).text ?? '')).slice(0, 200) }, 'not shown in the conversation')
  }

  protected override onSessionUpdate(update: Fields, raw: unknown, thread: string | null = null): void {
    // The conversation already has the start of its message for a title.
    if (update.sessionUpdate === 'session_info_update' && repeatsMessage(String(update.title), this.sent)) return
    super.onSessionUpdate(update, raw, thread)
  }

  protected override onTextChunk(kind: 'text' | 'thinking', text: string, update: Fields, thread: string | null): void {
    // An agent that names its messages (kimi) starts another one after what was steered into its turn.
    const native = textOf(update.messageId)
    if (this.changing) this.unheard(update)
    else if (this.turn.open) this.text.append(kind, text, thread, native)
    else {
      this.afterTurn.append(kind, text, thread, native)
      clearTimeout(this.silence)
      this.silence = setTimeout(() => this.afterTurn.close(), SILENCE_MS).unref()
    }
  }

  protected override onRichChunk(content: Fields, update: Fields, thread: string | null): void {
    if (this.changing) { this.unheard(update); return }
    this.afterTurn.close()
    super.onRichChunk(content, update, thread)
  }

  protected onToolFrame(update: Fields, raw: unknown): void {
    const id = String(update.toolCallId)
    const changes = changesOf(update)
    const closing = changes.status === 'completed' || changes.status === 'failed'
    let track = this.tools.get(id)
    // Outside a turn, a call would show the thread at work for good.
    if (!track && (!this.turn.open || (update.sessionUpdate === 'tool_call_update' && (closing || this.closed.has(id))))) { this.unheard(update); return }
    const merged = this.tools.merged(id, changes)
    const servers = this.mcp.map(({ name }) => name)
    const call = describeTool(merged, servers, track?.call)
    if (track) this.tools.describe(id, call, raw)
    else {
      this.text.close()
      track = this.tools.open(id, { update: merged, call, parent: null }, {}, raw)
    }
    track.update = merged
    this.tools.diffs(id, changes.content)
    if (!closing) {
      const output = contentText(changes.content)
      // Until a call runs, kimi writes its arguments there. An output that looks like some shows whole at the end.
      if (!output.startsWith('{')) this.tools.stream(id, output)
      return
    }
    const isError = changes.status === 'failed'
    const mcp = isError ? null : mcpCall(merged, servers) ?? mcpCall({ name: call.name }, servers)
    if (mcp) this.connected(mcp.server, mcp.tool)
    this.tools.complete(id, { output: outputOf(merged), isError }, { update: merged, diffs: track.diffs })
    this.closed.add(id)
  }

  protected override onPlan(items: Extract<SillageEvent, { type: 'plan.updated' }>['items']): void {
    super.onPlan(items.map((item) => ({ ...item, status: PLAN_STATUS.parse(item.status) })))
  }

  protected override slashCommands(available: unknown): SlashCommandDto[] {
    return redactWords(super.slashCommands(available), this.redact)
  }

  protected override onContextWindow(used: unknown, size: unknown, raw: unknown): void {
    super.onContextWindow(used, size, raw)
    if (typeof used === 'number') this.context = { used, most: Math.max(used, this.context.most) }
  }

  protected onConfigOptionUpdate(update: Fields): void { this.followOptions(update) }
  protected onCurrentModeUpdate(update: Fields): void { this.followOptions(update) }

  /** The agent changed an option by itself, or tells one again. */
  private followOptions(update: Fields): void {
    const before = new Map(this.options.current.map(({ id, current }) => [id, current]))
    this.options.update(update)
    // What is in force is known once all are set.
    if (this.changing) return
    this.publishOptions(update)
    const config: AcpAgentConfig = { ...this.config, options: { ...this.config.options } }
    const changed = this.options.current.filter(({ id, current }) => before.has(id) && before.get(id) !== current)
    for (const { id, role, current } of changed) {
      if (role === 'other') config.options[id] = current
      else config[role] = String(current)
    }
    if (changed.length > 0) this.keep(this.config, config)
  }

  /**
   * The conversation keeps what became of the values of `former`. One chosen there meanwhile is the
   * person's, and waits for the restart that will apply it.
   */
  private keep(former: AcpAgentConfig, config: AcpAgentConfig): void {
    this.config = config
    const stored = this.ctx.storedConfig?.()
    this.ctx.updateConfig(stored && isAcpConfig(stored) ? mergeChoices(stored, former, config) : config)
  }

  protected override onUnknownUpdate(kind: string, update: Fields, raw: unknown): void {
    const plan = fields(update.plan)
    if (kind === 'plan_update' && plan.type === 'items') {
      this.plan = plan.planId
      this.onPlan(planItems(plan.entries))
      return
    }
    if (kind === 'plan_removed') {
      if (update.planId === this.plan) this.onPlan([])
      return
    }
    if (this.unknown.has(kind)) return
    this.unknown.add(kind)
    this.log.debug({ update: this.redact(JSON.stringify(raw)).slice(0, 500) }, 'unknown session update')
  }

  private publishOptions(raw?: unknown): void {
    const options = redactWords(this.options.current, this.redact)
    const listed = JSON.stringify(options)
    if (listed === this.listedOptions) return
    this.listedOptions = listed
    this.ctx.emit({ type: 'agent_options.updated', options }, raw)
  }

  private publishMcp(): void {
    this.ctx.emit({ type: 'mcp.updated', servers: structuredClone(this.mcp) })
  }

  private connected(name: string, tool?: string): void {
    const server = this.mcp.find((entry) => entry.name === name)
    // One left out may have been started by the opening that failed.
    if (!server || server.state === 'failed' || (server.state === 'connected' && (!tool || server.tools.includes(tool)))) return
    server.state = 'connected'
    if (tool && !server.tools.includes(tool)) server.tools.push(tool)
    this.publishMcp()
  }

  sillageToolsStarted(): void {
    this.toolsStarted = true
    this.connected(BUILTIN_MCP_SERVER_NAME)
  }

  // What the agent asks

  private request(method: string, params: Fields): Promise<unknown> {
    // Another session is nobody's here, and an answer to an opening could only come after it.
    const heard = this.opened && (params.sessionId === undefined || params.sessionId === this.sessionId)
    if (method === 'session/request_permission') {
      const options = readableOptions(params.options)
      return heard && options.length > 0 ? this.permission({ ...params as unknown as RequestPermissionRequest, options }) : Promise.resolve({ outcome: { outcome: 'cancelled' } })
    }
    if (method === 'elicitation/create') return heard ? elicit(this.interactions, params, { agent: this.label, unattended: this.ctx.scheduled === true }) : Promise.resolve({ action: 'cancel' })
    return Promise.reject(new AcpRpcError(`Method not found: ${method}`, -32601))
  }

  private permission({ toolCall, options }: RequestPermissionRequest): Promise<RequestPermissionResponse> {
    const card = permissionSubject(changesOf({ ...toolCall }), this.tools.get(toolCall.toolCallId), this.mcp.map(({ name }) => name), this.ctx.cwd)
    return new Promise((resolve) => {
      this.interactions.requestPermission({ ...card, exact: true, suggestions: ownChoices(options) }, (decision) =>
        resolve({ outcome: decision?.option === undefined ? { outcome: 'cancelled' } : { outcome: 'selected', optionId: decision.option } }))
    })
  }

  // What the conversation asks

  async send(message: string, attachments: OutgoingAttachment[], mentions: OutgoingMention[], skills: string[] = []): Promise<void> {
    if (this.turn.open) throw new Error(`${this.label} already has an active turn.`)
    this.afterTurn.close()
    const waiting = this.waiting = { stopped: false }
    try {
      while (this.changing) await this.changing
      if (!this.client || !this.opened) await this.restartClient()
    } catch (error) {
      // The Stop ended the turn, and explains it.
      if (!waiting.stopped) throw error
    } finally {
      this.waiting = null
    }
    if (waiting.stopped) {
      // Idle again once this delivery let go of the conversation: what was queued meanwhile goes then.
      setImmediate(() => { if (!this.turn.open) this.turn.settleWithoutTurn() })
      return
    }
    const client = this.client!
    const command = this.listedCommand(message)
    // It goes as typed: an agent reads a command only alone.
    const prompt = command !== null ? [{ type: 'text' as const, text: message }] : this.blocksOf(message, attachments, mentions, skills)
    const parts = command !== null || this.abilities!.systemPrompt ? undefined : this.ctx.overviewParts?.(this.config)
    const due = parts ? dueContext(parts, this.received) : null
    if (due) prompt.push(due.block)
    this.remember(prompt)
    const token = this.turn.begin()
    void client.request('session/prompt', { sessionId: this.sessionId, prompt }, null).then(
      (result) => {
        if (this.client !== client || !this.opened) return
        if (due) this.told(due.received)
        // The agent forgot what it was told: all of it goes with the next message.
        if (this.context.used < this.context.most / 2 || (command !== null && COMPACTING_COMMANDS.has(command))) {
          this.context.most = this.context.used
          this.told({})
        }
        if (this.firstTurn) this.toolsNotice = setTimeout(() => this.missingTools(), ANNOUNCEMENT_MS).unref()
        this.firstTurn = false
        this.endTurn(acpStopReason(fields(result).stopReason), result, token)
      },
      (error: unknown) => { if (this.client === client && this.opened) this.turnFailed(error, token) },
    )
  }

  /**
   * `_session/steering`, Copilot's own method, which kimi has too: the message joins the running
   * turn. `promptRequired` is the one answer that says it was not taken, and it then waits for the
   * next turn. Any other, or none in time, leaves that unknown: the message waits as uncertain, and
   * the person decides whether it goes again. A 4xx, since a client that repeats a 5xx would steer
   * it twice.
   */
  override async steer(message: string, attachments: OutgoingAttachment[], mentions: OutgoingMention[] = [], skills: string[] = []): Promise<boolean> {
    const client = this.client
    if (!client || !this.abilities?.steering || !this.turn.open || this.listedCommand(message) !== null) return false
    const prompt = this.blocksOf(message, attachments, mentions, skills)
    this.remember(prompt)
    this.steering += 1
    const unacknowledged = (reason: string) => {
      this.log.warn({ reason }, 'steered message not acknowledged')
      return conflict('steer_unacknowledged', `${this.label} did not say whether it took the message. It waits in the queue, to send again or remove.`, { agent: this.label })
    }
    return client.request('_session/steering', { sessionId: this.sessionId, prompt }).then((answer) => {
      const { outcome } = fields(answer)
      if (outcome === 'promptRequired') return false
      if (outcome !== 'injected') throw unacknowledged(this.redact(`outcome: ${String(outcome)}`))
      const { blocks } = describeOutgoingMessage(message, attachments, null, { mentions, skills })
      this.ctx.emit({ type: 'message.completed', messageId: randomUUID(), role: 'user', blocks, parentToolCallId: null })
      return true
    }, (error: Error) => { throw unacknowledged(agentErrorText(error, this.redact)) }).finally(() => { this.steering -= 1 })
  }

  /** The command a message is, among those the agent listed. */
  private listedCommand(message: string): string | null {
    const command = parseSlashCommand(message)
    return command !== null && this.commandNames.has(command.name) ? command.name : null
  }

  private blocksOf(message: string, attachments: OutgoingAttachment[], mentions: OutgoingMention[], skills: string[]): AcpContent[] {
    return messageBlocks(
      { text: message, attachments, mentions, skills: skills.flatMap((name) => this.skills.get(name) ?? []) },
      this.ctx.sessionReferenceContext?.(message, this.config) ?? null,
      this.abilities!,
    )
  }

  private remember(prompt: AcpContent[]): void {
    const words = wordsOf(prompt.map((block) => (block.type === 'text' ? block.text : block.type === 'image' ? '[image]' : '')).join(''))
    this.sent = [this.sent[0] ?? words, words]
  }

  private told(received: PartDigests): void {
    this.received = received
    this.ctx.setReceivedParts?.(received)
  }

  private missingTools(): void {
    if (!this.mcp.some(({ name, state }) => name === BUILTIN_MCP_SERVER_NAME && state === 'configured')) return
    this.notice(ACP_TOOLS_NOTICE, `${this.label} did not start Sillage's tools: it cannot use them here`, 'warning', { agent: this.label } satisfies AcpNoticeDetails[typeof ACP_TOOLS_NOTICE])
  }

  private turnFailed(error: unknown, token: number): void {
    const words = agentErrorText(error as Error, this.redact)
    if (isSignInAnswer(error)) {
      const { code, message } = new AgentStartError('acp_sign_in_required', this.label)
      this.host.recordStart({ answer: null, failure: { at: Date.now(), code, stage: 'session', message: words, stderr: '' } })
      this.ctx.emit({ type: 'error', code, message, recoverable: true })
      // It read its credentials when it started: the next message starts it again.
      this.retire()
    } else this.ctx.emit({ type: 'error', code: 'acp_turn_failed', message: `${this.label} could not answer: ${words}`, recoverable: true })
    this.endTurn('failed', null, token)
  }

  /** Tokens and cost stay out: agents do not count them alike. */
  private endTurn(stopReason: string, raw: unknown, token: number): void {
    this.turn.end({ stopReason, raw, close: () => this.closeRows() }, token)
  }

  /** Ends what the thread still shows as being written or run. */
  private closeRows(): void {
    this.text.close()
    this.afterTurn.close()
    for (const id of this.tools.keys()) {
      this.tools.abandon(id, 'Tool execution interrupted')
      this.closed.add(id)
    }
  }

  async interrupt(): Promise<void> {
    if (this.waiting) {
      if (this.waiting.stopped) return
      this.waiting.stopped = true
      this.endTurn(acpStopReason('cancelled'), null, this.turn.begin())
      return
    }
    this.cancelTurn((token) => {
      this.retire()
      this.endTurn(acpStopReason('cancelled'), null, token)
    })
  }

  /** Ends the process, which the next message replaces once it is gone (`restartClient`). */
  private retire(): void {
    this.opened = false
    this.client?.close()
  }

  /** Live for the options, which are the agent's to refuse; what only an opening gives takes a restart. */
  async applyConfig(config: AgentConfig): Promise<boolean> {
    while (this.changing) await this.changing
    if (!isAcpConfig(config) || !this.opened || this.turn.open || this.openingOf(config) !== this.openedWith) return false
    const client = this.client!
    const change = this.options.apply(config, (method, params) => client.request(method, { sessionId: this.sessionId, ...params }, ANSWER_TIMEOUT_MS), this.redact)
      .then((applied) => {
        this.adopt(config, applied)
        this.publishSkills()
        return true
      })
      // Everyone in the conversation reads why a setting took a restart, and this names the command.
      .catch((err: unknown) => {
        this.log.warn({ err }, 'options not set in the open session')
        return false
      })
    this.changing = change.then(() => { this.changing = null })
    return change
  }

  /** The conversation takes the values in force, and says which of its own the agent did not. */
  private adopt(requested: AcpAgentConfig, { config, kept }: AppliedOptions): void {
    this.config = config
    if (kept.length > 0) this.keep(requested, config)
    for (const { requested, kept: current, reason } of kept) {
      const details = { agent: this.label, requested: this.redact(requested), kept: this.redact(current), reason } satisfies AcpNoticeDetails[typeof ACP_OPTION_NOTICE]
      this.notice(ACP_OPTION_NOTICE, `${details.agent} kept ${details.kept}; it did not switch to ${details.requested}${reason ? `: ${reason}` : ''}`, 'warning', details)
    }
    this.publishOptions()
  }

  /** The agent has no channel to the library: a skill reaches it in the message that picks it, so nothing restarts. */
  async reloadSkillLibrary(): Promise<void> { this.publishSkills() }

  private publishSkills(): void {
    this.skills = librarySkills(this.ctx.skillRoots(this.config))
    const skills = [...this.skills.values()].map(({ name, description }) => ({ name, description }))
    const listed = JSON.stringify(skills)
    if (listed === this.listedSkills) return
    this.listedSkills = listed
    this.ctx.emit({ type: 'skills.updated', skills })
  }

  async stop(): Promise<void> {
    this.stopped = true
    clearTimeout(this.toolsNotice)
    this.closeRows()
    this.turn.dispose()
    this.interactions.expireAll()
    await this.closeClient()
  }
}
