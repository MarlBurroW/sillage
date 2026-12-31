import { eq } from 'drizzle-orm'
import { conversationBrowserProfiles, conversationHandoffs, conversations, projects, scheduledTasks, users, type ConversationRow, type Db } from '@sillage/db'
import {
  disabledSillageTools,
  featureOn,
  parseAgentConfig,
  proposableFeatures,
  requestableFeatures,
  tryParseAgentConfig,
  type AgentConfig,
  type ConversationStatus,
  type SillageEvent,
} from '@sillage/protocol'
import type { UserBrowserHub } from '../user-browser/hub.js'
import { userBrowserMcpServer, userBrowserNote, type UserBrowserTier } from '../user-browser/service.js'
import { browserMissingNote, browserToolsNote } from '../browser/profile-agents.js'
import { browserToolsAvailability } from '../browser/agent-access.js'
import type { BrowserManager } from '../browser/manager.js'
import { agentToolsFor, familyTableForMcp, sessionFamilies } from '../agents/agent-tools.js'
import { detach } from '../detach.js'
import { personalMemoryDir, readPersonalMemory } from '../memory/personal.js'
import { processOrigins } from '../services/origins.js'
import type { AgentRegistry } from '../agents/registry.js'
import { unattendedRetryEnv } from '../agents/claude/unattended-retries.js'
import { builtinMcpEnabled, builtinMcpServer, declaredMcpOnly } from '../agents/mcp-builtin.js'
import { sessionReferenceContext } from '../conversations/references.js'
import { carryConversation } from '../conversations/self-handoff.js'
import { LEGACY_OUTPUTS_DIR_ENV, OUTPUTS_DIR_ENV, conversationOutputsRoot, ensureConversationOutputsDir } from '../conversations/outputs.js'
import { publicUrlOf } from '../settings/app-settings.js'
import { liveSessionContext, projectOverview } from '../agents/overview.js'
import { instructionsAppendix, resolveInstructionsMode } from '../instructions/store.js'
import { ensureProjectMemory, memoryAppendixForCodex } from '../memory/store.js'
import { resolveMcpServers } from '../agents/mcp-registry.js'
import { relayedServer } from '../mcp-oauth/routes.js'
import type { McpOAuthService } from '../mcp-oauth/service.js'
import type { SecretStore } from '../secrets/store.js'
import type { GitCredentialStore } from '../git-credentials/store.js'
import { sessionGitEnv } from '../git-credential/session-env.js'
import { userAntigravityHome } from '../antigravity-accounts/homes.js'
import { logoutAntigravity } from '../antigravity-accounts/login.js'
import type { OverviewParts, PartDigests, RunnerContext } from '../agents/types.js'
import type { Config } from '../config.js'
import type { EventLog } from '../events/event-log.js'
import { SkillLibraryLayout } from '../skill-library/layout.js'
import { voiceNote } from '../voice/voice-note.js'
import { resolveConversationCwd } from '../workspace.js'
import { INSTANCE_PROFILE, instanceCapabilities } from '../instance/profile.js'
import { proposableFeaturesNote } from '../features/proposals.js'
import { welcomePlan } from '../welcome/plan.js'
import { BENCHMARK_RUN_NOTE } from '../benchmarks/run-note.js'
import { readUserSettings } from '../settings/user-settings.js'
import { WELCOME_TOOLS_OFF, welcomeToolDecision } from '../welcome/policy.js'
import { isReviewWriter, reviewToolDecision } from '../review-guides/policy.js'
import { linkedWorktreePaths } from '../worktrees/linked.js'
import type { TurnUsageRecorder } from '../consumption/recorder.js'
import type { SessionAccounts } from './session-accounts.js'
import { HistoryImport } from './history-import.js'
import { externalPermission } from './external-permissions.js'
import { subsystemLogger } from '../logging/logger.js'

/**
 * Ties a runner's context to that runner rather than to its conversation. A stopped runner keeps
 * unwinding for a moment (Claude's stream ends after `stop`, then journals `session.ended` and
 * sets `idle`); when a successor already serves the conversation, those late calls would close
 * its turn and mark it idle mid-work. Calls are dropped once another lease holds the
 * conversation. Without a successor they still land: they are what closes the stopped turn.
 */
export interface RunnerLease {
  readonly conversationId: string
}

/** What a runner's context reports back to the session manager, which owns the live state. */
export interface RunnerContextHooks {
  /** Set once the daemon is going away (`stopAll`). */
  closing(): boolean
  /** Lease of the runner currently serving the conversation, if any. */
  liveLease(conversationId: string): RunnerLease | undefined
  /** The message on its way to the CLI, journaled already. */
  delivering(conversationId: string): string | undefined
  /** Whether the message being handed over was spoken in voice mode. */
  spoken(conversationId: string): boolean
  setStatus(conversationId: string, status: ConversationStatus): void
  setActivity(conversationId: string, patch: { background?: number; loops?: number }): void
  notify(conversationId: string, event: SillageEvent): Promise<void>
  markEdited(conversationId: string, path: string): void
  closeCheckpoint(conversationId: string): void
  adoptSuggestedTitle(conversationId: string): Promise<void>
  stopAntigravityAccount(accountId: string, exceptId?: string): Promise<void>
}

/**
 * What a session's CLI may reach besides its own tools, each built before the session manager.
 * Every one is optional: tests leave out what they do not look at, and the CLI then goes without.
 */
export interface RunnerTools {
  /** Agent browsers (tool family `browser`). */
  browsers?: BrowserManager | null
  /** The user's own browsers through the Sillage extension. */
  userBrowsers?: UserBrowserHub | null
  /** OAuth sign-ins to MCP servers; without it such servers are excluded. */
  mcpOAuth?: McpOAuthService | null
  /** Forge tokens for the agent's git and gh commands; without it, only Sillage's clones reach them. */
  gitCredentials?: Pick<GitCredentialStore, 'resolve'> | null
}

/** Builds the `RunnerContext` each CLI runner starts with: environment, instructions, MCP servers, and the callbacks through which its events reach the journal and the conversation row. */
export class RunnerContextFactory {
  private readonly browsers: BrowserManager | null
  private readonly userBrowsers: UserBrowserHub | null
  private readonly mcpOAuth: McpOAuthService | null
  private readonly gitCredentials: Pick<GitCredentialStore, 'resolve'> | null

  constructor(
    private readonly db: Db,
    private readonly log: EventLog,
    private readonly config: Config,
    private readonly registry: AgentRegistry,
    private readonly secrets: SecretStore,
    private readonly accounts: SessionAccounts,
    /** Absent in tests that do not look at consumption. */
    private readonly usage: TurnUsageRecorder | null,
    private readonly hooks: RunnerContextHooks,
    tools: RunnerTools = {},
  ) {
    this.browsers = tools.browsers ?? null
    this.userBrowsers = tools.userBrowsers ?? null
    this.mcpOAuth = tools.mcpOAuth ?? null
    this.gitCredentials = tools.gitCredentials ?? null
  }

  /** Maximum duration of a scheduled task, or null once the task is gone. */
  private scheduleDuration(scheduleId: string): number | null {
    return this.db
      .select({ minutes: scheduledTasks.maxDurationMinutes })
      .from(scheduledTasks)
      .where(eq(scheduledTasks.id, scheduleId))
      .get()?.minutes ?? null
  }

  build(conversation: ConversationRow, lease?: RunnerLease): RunnerContext {
    return this.context(conversation, { lease })
  }

  /**
   * For adopting a native session (`SessionManager.importNativeHistory`): what the runner replays
   * goes to the returned history, which the caller finishes once the runner has stopped.
   */
  buildImport(conversation: ConversationRow): { context: RunnerContext; history: HistoryImport } {
    const history = new HistoryImport(this.log, conversation.id, this.usage)
    return { context: this.context(conversation, { history }), history }
  }

  private context(conversation: ConversationRow, { lease, history }: { lease?: RunnerLease; history?: HistoryImport }): RunnerContext {
    const memoryDirOrNull = (agent: ConversationRow['agent'], dir: string | null, sillageMcp: boolean) =>
      agent !== 'claude' && dir ? memoryAppendixForCodex(dir, sillageMcp, 'project', true, agent !== 'antigravity') : null
    const conversationId = conversation.id
    const adapter = this.registry.adapter(conversation.agent)
    const config = parseAgentConfig(conversation.config)
    const cwd = resolveConversationCwd(this.db, conversation)
    // At every launch, before the CLI starts: each one is let into it from the outset. A benchmark
    // run has none of its own: its folder is all the benchmark collects, and agents that found a
    // separate outputs folder delivered there, out of the comparison (card:344).
    const outputsDir = conversation.benchmarkId ? null : ensureConversationOutputsDir(conversationOutputsRoot(this.config.paths.data), conversationId)
    // One context per launch: the moving overview goes with its first message only.
    let liveSent = false
    // Spoken messages since this CLI started: the first gets the full voice guidance.
    let spokenMessages = 0
    // History imports run without a lease: nothing to be superseded by.
    const superseded = () => {
      if (!lease) return false
      // Shutdown has journaled each turn's end itself: a runner unwinding after `stop` must not
      // mark its conversation idle, which hid it from restart recovery and from schedules.
      if (this.hooks.closing()) return true
      const live = this.hooks.liveLease(conversationId)
      return live !== undefined && live !== lease
    }
    // Reread on every call rather than fix here: modes may change between runner
    // starts and depend on directory contents for legacy projects.
    const instructions = () => {
      if (conversation.projectId === null) return null
      const project = this.db
        .select({ instructionsMode: projects.instructionsMode, workspacePath: projects.workspacePath, memoryMode: projects.memoryMode })
        .from(projects)
        .where(eq(projects.id, conversation.projectId))
        .get()
      return project ? { ...project, mode: resolveInstructionsMode(project) } : null
    }
    // Create and initially import prior Claude workspace memory:
    // without import, moving directories would erase learning. Null in native
    // mode: each CLI retains its own memory and Sillage injects nothing.
    // Tool families, read once per launch (switches apply at the next CLI start). `families` is
    // null for a personal discussion, which keeps every built-in tool; `toolFamilies` also covers
    // it for the browser, which follows the instance default there.
    const toolFamilies = agentToolsFor(this.db, this.config, conversation.projectId)
    const families = sessionFamilies(this.db, conversation, toolFamilies)
    // Whether this launch's CLI holds the `sillage-browser` server, as its servers were last
    // resolved (at launch, and again when a live change adds it), and the browser note the agent
    // last got: a new one goes out whenever that changes, rather than once per launch (card #234).
    // Reads a change to write its guide: its own two tools, and no question to the person.
    const reviewing = isReviewWriter(this.db, conversationId)
    const external = externalPermission(this.db, conversation)
    let browserGiven = false
    let browserNoteKey: string | null = null
    const agentBrowserNote = (): string | null => {
      if (!this.browsers || conversation.welcome || reviewing) return null
      let key: string
      let text: () => string | null
      if (browserGiven) {
        const profile = this.db.select({ id: conversationBrowserProfiles.profileId }).from(conversationBrowserProfiles)
          .where(eq(conversationBrowserProfiles.conversationId, conversationId)).get()?.id ?? ''
        // A profile chosen from the panel since: the note names the browser the agent acts in now.
        key = `given:${profile}`
        text = () => browserToolsNote(this.db, { id: conversationId, userId: conversation.userId, projectId: conversation.projectId })
      } else {
        const row = this.db.select({ projectId: conversations.projectId, config: conversations.config }).from(conversations).where(eq(conversations.id, conversationId)).get()
        const availability = row ? browserToolsAvailability(this.db, this.config, this.browsers, row) : null
        // Off by choice: the family, or strict MCP, which also keeps the user's own servers out.
        if (!availability || (!availability.available && (availability.reason === 'family_off' || availability.reason === 'strict_mcp'))) {
          key = 'off'
          text = () => null
        } else {
          // Available now but not held: the tools arrived after this CLI started.
          const reason = availability.available ? 'stale' : availability.reason
          const error = availability.available ? null : availability.error
          key = `missing:${reason}`
          text = () => browserMissingNote(reason, error)
        }
      }
      // What happened to its browser since its last message: a page the user prepared, a close.
      const notes = browserGiven ? this.browsers.takeNotes(conversationId) : []
      if (key === browserNoteKey) return notes.length ? notes.join('\n') : null
      browserNoteKey = key
      return [text(), ...notes].filter((part) => part !== null).join('\n\n') || null
    }
    // The user's browser (family `userBrowser`): the offer until the account links one, then the
    // tools. Personal like the device itself: a session reaches its owner's browsers only.
    // Benchmarks measure the same tools for every variant, so they never get it.
    // The welcome conversation works with Sillage's tools alone (`welcome/policy.ts`), so no browser.
    // An account that switched the feature off is not even offered it.
    const userSettings = readUserSettings(this.db, conversation.userId)
    const userBrowserTier: UserBrowserTier = !this.userBrowsers || !toolFamilies.userBrowser || conversation.benchmarkId || conversation.welcome || reviewing
      || !featureOn(userSettings, 'userBrowser')
      ? 'off'
      : this.userBrowsers.hasDevices(conversation.userId) ? 'tools' : 'offer'
    // Features off in the person's interface (card 285): any of them turned on when they ask for it,
    // and those off by the profile's preset alone offered back. Benchmarks give every variant the
    // same tools and context, so none.
    const capabilities = instanceCapabilities(INSTANCE_PROFILE)
    const requestable = conversation.benchmarkId ? [] : requestableFeatures(userSettings, capabilities)
    const proposable = conversation.benchmarkId || isReviewWriter(this.db, conversationId) ? [] : proposableFeatures(userSettings, capabilities)
    const memoryDir = () => {
      // Benchmark runs share nothing: a variant that read what the previous one wrote would
      // not be measured on the same prompt.
      if (conversation.benchmarkId) return null
      if (conversation.projectId === null) return personalMemoryDir(this.config.paths.memory, conversation.userId)
      const project = instructions()
      if (project?.memoryMode === 'native') return null
      return ensureProjectMemory(this.config.paths.memory, conversation.projectId, project?.workspacePath ?? cwd)
    }
    const sessionEnv = (env: NodeJS.ProcessEnv): Record<string, string> => ({
      ...processOrigins(this.config.paths.data).environment(conversation.projectId, conversationId, conversation.projectId === null ? conversation.userId : undefined),
      // A benchmark run's variable names its own folder: scripts and guides that write there
      // deliver into the comparison.
      [OUTPUTS_DIR_ENV]: outputsDir ?? cwd,
      [LEGACY_OUTPUTS_DIR_ENV]: outputsDir ?? cwd,
      ...sessionGitEnv({ paths: this.config.paths, ownerId: conversation.userId, agent: conversation.agent, credentials: this.gitCredentials, env }),
    })
    // Follow MCP server switches except `strictMcp`, which excludes undeclared
    // servers and therefore concerns tools rather than
    // Sillage's descriptions of platform state.
    //
    // SILLAGE.md bypasses these switches: user instructions are not optional
    // platform additions.
    const overviewParts = (current: AgentConfig): OverviewParts => {
      const sillageMcp = builtinMcpEnabled(this.config.mcp.sillageServer, current)
      // Source-conversation handoff context uses the same channel as SILLAGE.md,
      // outside all switches: this is the conversation's history,
      // not platform additions. Reread at every start because CLIs lose it
      // on resume, like instructions.
      const handoff = this.db
        .select({ text: conversationHandoffs.text })
        .from(conversationHandoffs)
        .where(eq(conversationHandoffs.conversationId, conversationId))
        .get()?.text ?? null
      // A benchmark run gets the prompt and how the harness collects its result, nothing else:
      // platform descriptions and memory would add context one variant might use and another ignore.
      if (conversation.benchmarkId) return { handoff, instructions: BENCHMARK_RUN_NOTE, memory: null, platform: null }
      return {
        handoff,
        instructions: joined([
          external ? 'This session was launched through the Sillage API or MCP. Sillage answers extra tool permission requests automatically using the connection’s current permissions. A refusal has no pending approval card. Respect it, continue within your permissions and report any remaining blocker. Keep asking genuine questions when needed.' : null,
          conversation.welcome ? welcomePlan({ profile: INSTANCE_PROFILE, isAdmin: this.db.select({ isAdmin: users.isAdmin }).from(users).where(eq(users.id, conversation.userId)).get()?.isAdmin ?? false }) : null,
          conversation.projectId === null ? `This is a personal Sillage discussion with its own persistent working directory. Keep new work and files here unless the user chooses another location. No project owns this discussion: never borrow Sandbox or another unrelated project just because a tool requires one. Model discovery with list_models needs no project. When the user wants this discussion to become a project, keep this same session and full history. For a new project call continue_in_project with mode "move", selected relative files and, only if asked to keep working now, a prompt for the next turn. For an existing project use move_session with its exact name or ID (list_projects if needed), even if it already has sessions. Finish the turn immediately after a successful move. Never reconstruct the history, delegate the transfer or start a replacement session. Before moving to a shared project, explain that members can read all messages and attachments and get explicit consent. If the user wants a separate session or a private source, use mode "brief" with a self-contained brief for a new project instead. Original files and personal memory stay here. You may inspect, steer, interrupt and resume this account's project sessions using read_session, steer_session, interrupt_session and message_session. Use existing projects only when the user targets them. Use native file tools elsewhere only as requested and permitted by the CLI. Cite sessions as session:<id>.` : null,
          instructionsAppendix(this.db, {
            projectId: conversation.projectId,
            userId: conversation.userId,
            mode: instructions()?.mode ?? 'repo',
            sillageMcp,
            instructionsTools: families?.instructions !== false,
            outputsDir: outputsDir ?? undefined,
          }),
        ]),
        // Claude loads its memory index itself; Codex and opencode have only
        // the information supplied explicitly. Nothing in native mode.
        memory: conversation.projectId === null
          ? `${memoryAppendixForCodex(memoryDir()!, sillageMcp, 'personal', conversation.agent !== 'claude', conversation.agent !== 'antigravity') ?? ''}\n\nRetain durable preferences and decisions automatically, keep notes concise, and mention meaningful memory updates to the user. Memory belongs to this account and is shared across personal discussions. Never copy it into projects automatically.`
          : memoryDirOrNull(conversation.agent, memoryDir(), sillageMcp),
        platform: this.config.mcp.sillageServer && current.sillageMcp && conversation.projectId
          ? projectOverview(this.db, {
              projectId: conversation.projectId,
              conversationId,
              sillageMcp,
              families,
            })
          : null,
      }
    }

    return {
      conversationId,
      cwd,
      config,
      // Resolve once here rather than in each runner: Codex passes this to `spawn`,
      // which searches PATH but ignores Sillage's managed installation
      // prefix. Bare runner names would miss
      // interface-installed CLIs. The probe's choice, not plain resolution: a newer
      // system copy may run instead of the managed one, and the version a runner
      // reads from the same probe must describe this binary.
      binary: adapter.cli.launchPath(),
      attachmentsRoot: this.config.paths.attachments,
      outputsDir: outputsDir ?? undefined,
      // The owner's, not the viewer's: a member's session in a shared project follows the member.
      cliOptions: userSettings.cliOptions,
      neverAskInBypass: () => readUserSettings(this.db, conversation.userId).cliOptions.claude.neverAskInBypass,
      accountSignedOut: async () => {
        if (config.agent !== 'antigravity') return
        if (config.account) await this.hooks.stopAntigravityAccount(config.account, conversationId)
        const home = this.accounts.home('antigravity', conversation.userId, config.account) ?? userAntigravityHome()
        await logoutAntigravity(await adapter.cli.executable(), home)
        if (config.account) this.accounts.signedOut('antigravity', config.account)
      },
      processEnv: {
        ...sessionEnv(process.env),
        // Tells Claude Code a local host scheduled it rather than a person opening it
        // (probed 2.1.291). Other CLIs ignore this.
        ...(conversation.scheduleId && conversation.agent === 'claude'
          ? { CLAUDE_CODE_HOST_SCHEDULED_RUN: '1' }
          : {}),
        // Nobody resends an unattended run that an API overload failed: let Claude wait it out.
        ...(conversation.agent === 'claude' ? unattendedRetryEnv({
          scheduleId: conversation.scheduleId,
          createdByTokenId: conversation.createdByTokenId,
          maxDurationMinutes: conversation.scheduleId ? this.scheduleDuration(conversation.scheduleId) : null,
        }) : {}),
        ...this.accounts.accountEnv(conversation, config),
      },
      sessionEnv,
      // Sillage's server goes last: order resolves duplicate tool names,
      // and user-declared servers must win
      // over platform-added servers.
      resolveMcpServers: (current) => {
        const builtin = builtinMcpServer({
          enabled: this.config.mcp.sillageServer,
          config: current,
          databasePath: this.config.paths.database,
          projectId: conversation.projectId,
          conversationId,
          memoryDir: memoryDir(),
          memoryRoot: this.config.paths.memory,
          disabledTools: [
            ...(families ? disabledSillageTools(families) : []),
            ...(userBrowserTier === 'offer' ? [] : ['offer_user_browser']),
            // The welcome conversation may launch before the profile is recorded (all on, nothing to ask).
            ...(requestable.length > 0 || conversation.welcome ? [] : ['propose_feature']),
            ...(conversation.welcome ? WELCOME_TOOLS_OFF : []),
          ],
          familyTable: families ? familyTableForMcp() : undefined,
          welcome: conversation.welcome,
          review: reviewing,
        })
        // Other servers would only offer tools the welcome policy refuses, and crowd its plan.
        if (conversation.welcome || reviewing) {
          this.browsers?.recordAgentTools(conversationId, false)
          return { servers: builtin ? [builtin] : [], failures: [] }
        }
        const oauth = this.mcpOAuth
        const resolved = resolveMcpServers(this.db, this.secrets, current.mcpServers, conversation.projectId, oauth ? {
          userId: conversation.userId,
          connected: (serverId, userId) => oauth.connected(serverId, userId),
          relay: (server) => relayedServer(this.config, oauth, server, conversationId),
        } : undefined)
        // Agent browser (tool family `browser`): only when the family is on for this project
        // and the tools are installed. Benchmarks get the same tools for every variant or none:
        // they follow the instance default like personal discussions.
        // `strictMcp` promises only declared servers, like the built-in one below.
        // The family is reread here rather than taken from the launch: the panel hands the tools
        // to a running session (`reloadConfig`) switched on or installed since, and Claude adds a
        // server live (card #234).
        const strict = declaredMcpOnly(current)
        const browserFamily = this.browsers !== null && agentToolsFor(this.db, this.config, conversation.projectId).browser
        // A missing MCP server installs on the spot; this launch goes without, and gets it once ready.
        if (this.browsers && browserFamily && !strict) this.browsers.ensureTools()
        const browser = this.browsers && !strict && browserFamily
          ? this.browsers.mcpServerFor(conversationId)
          : null
        browserGiven = browser !== null
        this.browsers?.recordAgentTools(conversationId, browserGiven)
        const userBrowser = this.userBrowsers && !strict && userBrowserTier === 'tools'
          ? userBrowserMcpServer(this.config, this.userBrowsers, conversationId)
          : null
        const servers = [...resolved.servers, ...(browser ? [browser] : []), ...(userBrowser ? [userBrowser] : []), ...(builtin ? [builtin] : [])]
        return { ...resolved, servers }
      },

      // The first message of each launch also carries the moving overview (`liveSessionContext`):
      // a resumed Claude or Grok keeps its first system prompt, and opencode's cache needs a stable one.
      sessionReferenceContext: (text, current) => {
        const sillageMcp = builtinMcpEnabled(this.config.mcp.sillageServer, current)
        const live = liveSent || conversation.benchmarkId ? null : liveSessionContext(this.db, {
          projectId: conversation.projectId,
          conversationId,
          sillageMcp,
          activity: this.config.mcp.sillageServer && current.sillageMcp,
          families,
        })
        // Read before liveSent flips: once per launch, and an account change relaunches.
        const account = liveSent ? null : claudeAccountNote(this.accounts.claudeAccountLabel(conversation, config))
        const browserNote = liveSent ? null : userBrowserNote(userBrowserTier)
        const featuresNote = liveSent ? null : proposableFeaturesNote(proposable)
        const diskNote = liveSent || current.agent !== 'claude' || !conversation.agentSessionId ? null : claudeResumeDiskNote()
        // How the user prepares pages for its browser and the profiles it may act in, when its
        // browser tools are there; otherwise why they are not, so it neither guesses nor reaches
        // for other browser tools. Again whenever that changes.
        // The user wrote to it: whatever they were doing by hand in its browser is done (card #234).
        this.browsers?.releaseControl(conversationId)
        const browserToolsContext = agentBrowserNote()
        liveSent = true
        const references = sessionReferenceContext(
          this.db, conversation.projectId, text, publicUrlOf(this.db, this.config), sillageMcp && (families?.history !== false), conversation.userId,
        )
        // Last, next to the words it is about.
        const voice = this.hooks.spoken(conversationId) ? voiceNote(spokenMessages++) : null
        return [live, account, diskNote, browserNote, featuresNote, browserToolsContext, references, voice].filter((part) => part !== null).join('\n\n') || null
      },

      projectOverview: (current) => {
        const { handoff, instructions, memory, platform } = overviewParts(current)
        return joined([handoff, instructions, memory, platform])
      },
      overviewParts,
      receivedParts: () => {
        const sent = this.db.select({ digests: conversations.instructionsSent }).from(conversations).where(eq(conversations.id, conversationId)).get()?.digests
        return sent ? JSON.parse(sent) as PartDigests : {}
      },
      setReceivedParts: (digests) => {
        if (superseded()) return
        this.db.update(conversations).set({ instructionsSent: JSON.stringify(digests) }).where(eq(conversations.id, conversationId)).run()
      },
      carryConversation: () => !superseded() && carryConversation(this.db, this.log, conversationId, this.hooks.delivering(conversationId)),
      memoryDir,
      maskedInstructionRoots: () => {
        const current = instructions()
        return current?.mode === 'sillage' ? [current.workspacePath, cwd] : []
      },
      skillRoots: (current) =>
        this.config.skills.library && current.skillLibrary
          ? new SkillLibraryLayout(this.config.paths.skillLibrary).rootsFor(conversation.projectId)
          : [],
      workTrees: () => conversation.projectId ? linkedWorktreePaths(this.db, conversationId, conversation.projectId) : [],
      scheduled: conversation.scheduleId !== null,
      resumeSessionId: conversation.agentSessionId,

      // What an event means for the conversation row (model, context, cost, tokens, turn count) is
      // written by the append itself, in the journal's transaction (`projectConversationRow`).
      // What remains here are effects on processes and services that live outside the database.
      emit: (event: SillageEvent, raw?: unknown, rawFormat?: string) => {
        if (superseded()) return
        // An adopted session's past: journaled as an import (`HistoryImport`), and none of the
        // effects below concern it. No process of this daemon ran those turns, nobody waits on them.
        if (history) {
          history.add(event, raw, rawFormat ?? adapter.rawFormat)
          return
        }
        const entry = this.log.append(conversationId, event, raw, rawFormat ?? adapter.rawFormat)
        this.usage?.observe(conversationId, entry, raw)
        if (event.type === 'turn.completed' && conversation.projectId === null && !conversation.benchmarkId) {
          void readPersonalMemory(this.db, personalMemoryDir(this.config.paths.memory, conversation.userId), conversation.userId, conversationId)
            .catch((err: unknown) => subsystemLogger('memory', { conversationId }).warn({ err }, 'personal memory refresh failed'))
        }
        detach(this.hooks.notify(conversationId, event), 'notification of an absent user')
        // Journals suffice for open conversations folding events; conversation lists and
        // other processes have only conversation rows to determine
        // that work continues elsewhere.
        if (event.type === 'background.updated') {
          this.hooks.setActivity(conversationId, { background: event.tasks.length })
        }
        if (event.type === 'loops.updated') {
          this.hooks.setActivity(conversationId, { loops: event.loops.length })
        }
        if (event.type === 'file.edited') {
          this.hooks.markEdited(conversationId, event.path)
        }
        // Turn completion and snapshot completion are separate milestones: start capture
        // here without awaiting; status becomes idle independently.
        if (event.type === 'turn.completed' || event.type === 'session.ended') {
          this.hooks.closeCheckpoint(conversationId)
        }
        if (event.type === 'turn.completed') {
          // CLIs summarize sessions only after turns finish,
          // the first moment useful titles exist.
          detach(this.hooks.adoptSuggestedTitle(conversationId), 'title adoption')
        }
      },

      setStatus: (status) => {
        if (superseded()) return
        // The broadcast reads the row's counters: the history replayed so far goes in first, as
        // when each event was appended on its own.
        history?.flush()
        this.hooks.setStatus(conversationId, status)
      },

      setAgentSessionId: (sessionId) => {
        if (superseded()) return
        this.db
          .update(conversations)
          .set({ agentSessionId: sessionId })
          .where(eq(conversations.id, conversationId))
          .run()
      },

      updateConfig: (config) => {
        if (superseded()) return
        this.db
          .update(conversations)
          .set({ config: JSON.stringify(config) })
          .where(eq(conversations.id, conversationId))
          .run()
      },

      storedConfig: () => {
        const row = this.db.select({ config: conversations.config }).from(conversations).where(eq(conversations.id, conversationId)).get()
        return row ? tryParseAgentConfig(row.config) : null
      },

      autoPermission: conversation.welcome ? welcomeToolDecision : reviewing ? reviewToolDecision : external,
    }
  }
}

/** Texts one after the other, null when there is none. */
function joined(texts: (string | null)[]): string | null {
  const present = texts.filter((text) => text !== null)
  return present.length > 0 ? present.join('\n\n') : null
}

/**
 * A resumed Claude Code rebuilds its file-read tracking from the transcript, which records only
 * Read/Write/Edit: files the agent itself changed through Bash (which its bypass-mode prompt
 * encourages) come back as "changed on disk since you last read it" (seen on 2.1.334). Agents then
 * spent turns checking for another writer in a worktree only they use.
 */
function claudeResumeDiskNote(): string {
  return 'After this resume, Claude Code may report files as "changed on disk since you last read it" when you changed them yourself through shell commands earlier in this session: they report your own edits, so there is no need to check for another writer. Look into such a note only for a file you never changed, or when another session works in the same tree.'
}

/**
 * Claude Code puts the email of the machine's own sign-in (`oauthAccount` in ~/.claude.json) in
 * its context even when CLAUDE_CODE_OAUTH_TOKEN runs another subscription (probed 2.1.334): asked
 * which account it uses, the model named the host's. This note gives it the one that pays.
 */
function claudeAccountNote(label: string | null): string | null {
  if (!label) return null
  return `This session runs on the Claude account “${label}” that the user chose in Sillage; that subscription pays for it. The email address Claude Code shows you belongs to the machine's own CLI sign-in and does not tell which account this session uses. If asked which account you run on, name “${label}”.`
}
