import type { UserBrowserOffers } from '../user-browser/offers.js'
import type { BrowserManager } from '../browser/manager.js'
import type { BrowserSigninRequests } from '../browser/signin-requests.js'
import { browserMissingNote, listBrowserProfiles, useBrowserProfile } from '../browser/profile-agents.js'
import { browserToolsAvailability } from '../browser/agent-access.js'
import type { GitAccessRequests } from '../git-credentials/access-requests.js'
import type { WelcomeConversations } from '../welcome/cards.js'
import type { FeatureProposals } from '../features/proposals.js'
import { applyUserSetting } from '../welcome/settings.js'
import { readUserSettings } from '../settings/user-settings.js'
import { publicUrlOf } from '../settings/app-settings.js'
import { continueInProject } from '../conversations/continue-in-project.js'
import { personalMemoryDir, writePersonalMemory } from '../memory/personal.js'
import { agentProjectInput, createProject } from '../projects/create.js'
import { attachProjectFolder } from '../projects/folders.js'
import { readProjectImageFile, writeProjectImage } from '../projects/image.js'
import { deleteProject } from '../projects/delete.js'
import { CROSS_PROJECTS_OFF, crossProjectsEnabled } from '../projects/cross-projects.js'
import { searchTree } from '../search/search-files.js'
import type { AttachmentStore } from '../attachments/store.js'
import type { TerminalManager } from '../terminals/terminal-manager.js'
import { and, asc, eq, isNotNull, isNull } from 'drizzle-orm'
import type { TaskScheduler } from '../scheduler/task-scheduler.js'
import {
  agentRequests,
  apiTokens,
  conversations,
  projects,
  users,
  type AgentRequestRow,
  type ConversationRow,
} from '@sillage/db'
import {
  conversationPath,
  featureOn,
  MAX_LANDMARK_CAPTION_CHARS,
  interfaceLandmarkSchema,
  memoryFileSchema,
  openExplorerFolderBodySchema,
  renameSessionBodySchema,
  writeMemoryFileBodySchema,
} from '@sillage/protocol'
import type { ActionRunner } from '../actions/actions.js'
import type { AgentRegistry } from '../agents/registry.js'
import type { AppEvents } from '../events/app-events.js'
import type { EventLog } from '../events/event-log.js'
import { adoptSessionTitle } from '../conversations/title.js'
import type { AppContext } from '../context.js'
import { allowedProjectIds } from '../http/v1/access.js'
import { DomainError } from '../errors.js'
import type { BoardSync } from '../board/board-sync.js'
import type { DecisionService } from '../decisions/service.js'
import type { Notifications } from '../notifications/dispatcher.js'
import { proposeMcpInstall } from '../agents/mcp-install.js'
import { proposeSkillInstall, searchSkills, type AgentSkillDeps } from '../skill-library/agent-install.js'
import type { WorktreeCleanup } from '../worktrees/cleanup.js'
import type { WorktreeStatusService } from '../worktrees/status-service.js'
import type { SessionManager } from './session-manager.js'
import { detach } from '../detach.js'
import { subsystemLogger, type Logger } from '../logging/logger.js'
import { ActionRequests } from './agent-requests-actions.js'
import { TerminalRequests } from './agent-requests-terminals.js'
import { NoticeRequests } from './agent-requests-notices.js'
import { CardRequests } from './agent-requests-cards.js'
import { SessionLaunches } from './agent-requests-launch.js'
import { LaunchConfigs } from './agent-requests-models.js'
import { ScheduleRequests } from './agent-requests-schedules.js'
import { SessionOperations } from './agent-requests-sessions.js'
import { describeError, Refusal, topicParam, type Requester } from './agent-requests-shared.js'
import { describePreview } from './agent-requests-previews.js'
import type { ReviewGuideService } from '../review-guides/service.js'
import type { PullRequestWatchService } from '../pull-requests/service.js'
import { pullRequestTool } from './agent-requests-pulls.js'
import { WorktreeRequests } from './agent-requests-worktrees.js'
import { setConversationTopic } from '../topics/topics.js'
import { canReadProject } from '../projects/access.js'

export { launchRefusal, MAX_LAUNCH_DEPTH, MAX_LAUNCH_PROMPT_CHARS } from './agent-requests-launch.js'
export { matchEffort, matchModel } from './agent-requests-models.js'
export { MAX_AGENT_SCHEDULES_PER_PROJECT, MIN_AGENT_SCHEDULE_MINUTES } from './agent-requests-schedules.js'

/** Handles MCP daemon requests: session launches, cards, scheduling and model catalogs. MCP only has database access, deposits requests and waits for this sweep to write results. Sweep faster than relays because agents await replies. Responses are model-facing English like other tools; errors explain corrections. Each request kind's work lives in a collaborator (`agent-requests-*.ts`); this class claims, routes and settles. */

const POLL_MS = 500

/** Ignore requests older than this: their MCP callers returned long ago, and launching sessions whose IDs nobody receives would be worse than doing nothing. */
const STALE_MS = 5 * 60 * 1000

/** Concurrent requests per daemon. Enough that sessions never queue behind one another in practice, low enough that a burst cannot launch dozens of CLIs at once. */
const MAX_IN_FLIGHT = 8

/**
 * What the agent requests reach, by name. Past the sessions, the registry and the event bus each
 * one is optional, for tests that do not look at it: without it, the tools needing it are refused,
 * as each says.
 */
export interface AgentRequestServices {
  sessions: SessionManager
  registry: AgentRegistry
  /** Where the lists an agent changes are announced, as when the interface changes them. */
  events: AppEvents
  /** Absent means `run_action` is rejected. */
  actions?: ActionRunner
  /** Webhook signing-secret key; absent means `create_automation` is rejected. */
  encryptionKey?: Buffer
  /** GitHub board connection; absent keeps `create_card` local. */
  board?: BoardSync
  /** Autonomous-session decisions; absent means `request_decision` is rejected. */
  decisions?: DecisionService
  /** Journal for finding open requests resolved by `reply_session`. */
  log?: EventLog
  /** Worktree progress; absent means `list_worktrees` is rejected. */
  worktreeStatus?: WorktreeStatusService
  pullRequests?: PullRequestWatchService
  /** Guided reviews; absent means their reading sessions' tools are rejected. */
  reviewGuides?: ReviewGuideService
  /** With the terminals, `delete_project` of a personal discussion; absent means it is rejected. */
  attachments?: AttachmentStore
  terminals?: TerminalManager
  /** Worktree cleanup; absent means `remove_worktree` is rejected. */
  worktreeCleanup?: WorktreeCleanup
  /** Skill library and sources; absent means `search_skills` and `install_skill` are rejected. */
  skills?: Omit<AgentSkillDeps, 'log' | 'paths' | 'enabled'>
  /** Notification routing; with decisions, it carries `notify_user`. Also reaches the account's open tabs: settings changed, a part of the interface to highlight. */
  notifications?: Notifications
  /** Offers to set up the user's browser; absent means `offer_user_browser` is rejected. */
  userBrowserOffers?: UserBrowserOffers
  /** Offers to turn a feature on; absent means `propose_feature` is rejected. */
  featureProposals?: FeatureProposals
  /** Agent browsers; absent means `use_browser_profile` and `list_browser_profiles` are rejected. */
  browsers?: BrowserManager
  /** Agents asking the user to sign in to a site; absent, or without the browsers, means `request_browser_signin` is rejected. */
  browserSignins?: BrowserSigninRequests
  /** Requests for a forge token; absent means `request_git_access` is rejected. */
  gitAccess?: GitAccessRequests
  /** The welcome conversation's cards; absent means its tools are rejected. */
  welcome?: WelcomeConversations
  /** Linked browsers follow the account's look, as when the interface changes it. */
  appearanceChanged?: (userId: string) => void
  /** Fires scheduled runs; absent means `run_schedule` is rejected. */
  tasks?: Pick<TaskScheduler, 'runNow'>
  /** Where failed sweeps and requests are logged; the process logger's `agent-requests` child otherwise. */
  logger?: Logger
}

export class AgentRequests {
  private timer: NodeJS.Timeout | null = null
  private readonly sessions: SessionManager
  private readonly events: AppEvents
  private readonly decisions?: DecisionService
  private readonly log?: EventLog
  private readonly attachments?: AttachmentStore
  private readonly terminals?: TerminalManager
  private readonly skills?: Omit<AgentSkillDeps, 'log' | 'paths' | 'enabled'>
  private readonly userBrowserOffers: UserBrowserOffers | null
  private readonly featureProposals: FeatureProposals | null
  private readonly browsers: BrowserManager | null
  private readonly browserSignins: BrowserSigninRequests | null
  private readonly gitAccess: GitAccessRequests | null
  private readonly welcome: WelcomeConversations | null
  private readonly appearanceChanged: ((userId: string) => void) | null
  private readonly notifications: Notifications | null
  private readonly inFlight = new Set<string>()
  private readonly logger: Logger
  private readonly configs: LaunchConfigs
  private readonly launches: SessionLaunches
  private readonly pullRequests?: PullRequestWatchService
  private readonly reviewGuides?: ReviewGuideService
  private readonly worktreeRequests: WorktreeRequests
  private readonly schedules: ScheduleRequests
  private readonly cards: CardRequests
  private readonly actionRequests: ActionRequests
  private readonly terminalRequests: TerminalRequests
  private readonly sessionOps: SessionOperations
  private readonly notices: NoticeRequests | null

  constructor(private readonly ctx: AppContext, services: AgentRequestServices) {
    const { sessions, registry, events, decisions, log, worktreeStatus, notifications } = services
    this.sessions = sessions
    this.events = events
    this.decisions = decisions
    this.log = log
    this.attachments = services.attachments
    this.terminals = services.terminals
    this.skills = services.skills
    this.userBrowserOffers = services.userBrowserOffers ?? null
    this.featureProposals = services.featureProposals ?? null
    this.browsers = services.browsers ?? null
    this.browserSignins = services.browserSignins ?? null
    this.gitAccess = services.gitAccess ?? null
    this.welcome = services.welcome ?? null
    this.appearanceChanged = services.appearanceChanged ?? null
    this.notifications = notifications ?? null
    this.logger = services.logger ?? subsystemLogger('agent-requests')
    this.configs = new LaunchConfigs(ctx, registry, sessions)
    this.launches = new SessionLaunches(ctx, sessions, events, this.configs, worktreeStatus)
    this.pullRequests = services.pullRequests
    this.reviewGuides = services.reviewGuides
    this.worktreeRequests = new WorktreeRequests(ctx, worktreeStatus, services.worktreeCleanup)
    this.schedules = new ScheduleRequests(ctx, events, this.configs, services.encryptionKey, services.tasks)
    this.cards = new CardRequests(ctx, events, services.board)
    this.actionRequests = new ActionRequests(ctx, events, services.actions)
    this.terminalRequests = new TerminalRequests(services.terminals)
    this.sessionOps = new SessionOperations(ctx, { sessions, events }, log)
    this.notices = decisions && notifications ? new NoticeRequests(ctx, decisions, notifications) : null
  }

  start(): void {
    this.closeInterrupted()
    this.timer = setInterval(() => detach(this.sweep(), 'agent request pass'), POLL_MS)
    this.timer.unref()
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer)
    this.timer = null
  }

  /**
   * Requests run concurrently, bounded by `MAX_IN_FLIGHT`. Sequential handling let one slow
   * request (a cold model catalog, a CLI slow to boot on Windows) hold every other session's
   * request past its MCP wait, so callers saw “Sillage did not respond” while nothing was wrong
   * with the service. Each sweep awaits only the requests it started, so tests driving `sweep()`
   * still observe their own request settled.
   */
  async sweep(): Promise<void> {
    // Runs from a timer: a failure (a busy database, a project move that throws) is logged and
    // retried at the next poll, never left to reject.
    try {
      await this.sweepOnce()
    } catch (err) {
      this.logger.error({ err }, 'agent request sweep failed')
    }
  }

  private async sweepOnce(): Promise<void> {
    await this.sessions.applyPendingProjectMoves?.()
    const room = MAX_IN_FLIGHT - this.inFlight.size
    if (room <= 0) return
    const pending = this.ctx.db
      .select()
      .from(agentRequests)
      .where(and(isNull(agentRequests.settledAt), isNull(agentRequests.claimedAt)))
      .orderBy(asc(agentRequests.createdAt))
      .limit(20)
      .all()
      .filter((request) => !this.inFlight.has(request.id))

    const started: Promise<void>[] = []
    for (const request of pending) {
      if (request.createdAt < Date.now() - STALE_MS) {
        this.settle(request.id, 'Request expired: Sillage did not process it in time.', true)
        continue
      }
      if (started.length >= room) break
      // Claim before any effect, and only if the caller has not cancelled meanwhile.
      if (!this.claim(request.id)) continue
      this.inFlight.add(request.id)
      started.push(this.handle(request).finally(() => this.inFlight.delete(request.id)))
    }
    await Promise.all(started)
  }

  private claim(id: string): boolean {
    return this.ctx.db
      .update(agentRequests)
      .set({ claimedAt: Date.now() })
      .where(and(eq(agentRequests.id, id), isNull(agentRequests.settledAt), isNull(agentRequests.claimedAt)))
      .run().changes === 1
  }

  /**
   * Requests a previous daemon claimed and never settled: it stopped while handling them. Their
   * effects may already exist (a session started, an issue published), so running them again
   * would duplicate them for a caller long gone. Close them, saying what to check.
   */
  private closeInterrupted(): void {
    const closed = this.ctx.db
      .update(agentRequests)
      .set({
        settledAt: Date.now(),
        isError: true,
        result: 'Interrupted: Sillage restarted while handling this request, which may have partly taken effect. Check the result (list_sessions, list_cards…) before submitting it again.',
      })
      .where(and(isNull(agentRequests.settledAt), isNotNull(agentRequests.claimedAt)))
      .run().changes
    if (closed > 0) this.logger.warn({ closed }, 'agent requests interrupted by the previous shutdown')
  }

  private async handle(request: AgentRequestRow): Promise<void> {
    try {
      const payload = JSON.parse(request.payload) as Record<string, unknown>
      const conversation = request.conversationId
        ? this.ctx.db.select().from(conversations).where(eq(conversations.id, request.conversationId)).get()
        : null
      if (request.conversationId && !conversation) throw new Refusal('The requesting session no longer exists.')
      // A project session acts in its own project unless that project lets its sessions reach the
      // account's other projects; the target's own access check below still applies.
      if (conversation?.projectId && conversation.projectId !== request.projectId && !crossProjectsEnabled(this.ctx.db, conversation.projectId)) {
        throw new Refusal(CROSS_PROJECTS_OFF)
      }
      if (conversation && request.userId && request.userId !== conversation.userId) throw new Refusal('The request account does not match its session.')
      const userId = conversation?.userId ?? request.userId
      const user = userId ? this.ctx.db.select().from(users).where(eq(users.id, userId)).get() : undefined
      if (!userId || !user) throw new Refusal('The requesting account no longer exists.')

      if (request.kind === 'mcp_started') {
        if (!conversation) throw new Refusal('Only the server of a session announces its start.')
        this.sessions.sillageToolsStarted(conversation.id)
        this.settle(request.id, 'Noted.', false)
        return
      }
      if (request.kind === 'rename_session') {
        if (!conversation) throw new Refusal('This tool only renames your own session.')
        const { title } = renameSessionBodySchema.parse(payload)
        const result = adoptSessionTitle(this.ctx.db, this.events, conversation.id, title, 'agent')
        this.settle(request.id, result === 'protected' ? 'The user chose the title; it is preserved.' : `Your session title: “${title}”.`, false)
        return
      }
      if (request.kind === 'set_topic') {
        if (!conversation?.projectId) throw new Refusal('This tool files your own project session only; personal discussions have no topics.')
        if (typeof payload.topic !== 'string' || !payload.topic.trim()) throw new Refusal('The `topic` parameter is required: a topic name, or `@none`.')
        const topic = topicParam(this.ctx.db, this.events, conversation.projectId, payload.topic, conversation.topicId, conversation)
        setConversationTopic(this.ctx.db, this.events, conversation.id, topic.id)
        this.settle(request.id, topic.name
          ? `Your session is under topic “${topic.name}”${topic.created ? ', created for it' : ''}.`
          : 'Your session is outside every topic.', false)
        return
      }
      if (request.kind === 'read_review_change' || request.kind === 'publish_review_guide') {
        if (!conversation || !this.reviewGuides) throw new Refusal('This tool belongs to a guided review started from Sillage.')
        this.settle(request.id, await this.reviewGuides.tool(conversation.id, request.kind, payload), false)
        return
      }
      if (request.kind === 'describe_preview') {
        if (!conversation) throw new Refusal('This tool only presents dev servers your own session started.')
        this.settle(request.id, await describePreview(this.ctx, conversation, user, payload), false)
        return
      }
      if (request.kind === 'move_session') {
        if (!conversation) throw new Refusal('This tool moves your own session only.')
        const target = typeof payload.project === 'string' ? payload.project.trim() : ''
        if (!target) throw new Refusal('Provide the exact destination project name or ID.')
        const moved = await this.sessions.moveToProject(conversation.id, userId, target, { allowShared: payload.allowShared === true })
        this.settle(request.id, moved.pending
          ? `Move to “${moved.projectName}” scheduled. Finish this turn now; Sillage moves this same session when the turn and background work finish. The full journal is retained. Original files and memory stay in place. Do not create a replacement session.`
          : `This same session now belongs to “${moved.projectName}”. History is retained. The next turn uses its directory and instructions.`, false)
        return
      }
      if (request.kind === 'write_personal_memory' || request.kind === 'delete_personal_memory') {
        if (!conversation || conversation.projectId !== null) throw new Refusal('Personal memory requires a personal discussion.')
        const file = memoryFileSchema.parse(payload.file)
        const content = request.kind === 'delete_personal_memory' ? null : writeMemoryFileBodySchema.parse(payload).content
        await writePersonalMemory(this.ctx.db, personalMemoryDir(this.ctx.config.paths.memory, userId), userId, file, content, conversation.id)
        this.settle(request.id, `Personal memory updated: ${file}. The change is visible and editable in Sillage.`, false)
        return
      }
      if (request.kind === 'create_project' || request.kind === 'continue_in_project') {
        if (!conversation || conversation.projectId !== null) throw new Refusal('This action requires a personal discussion.')
        if (request.kind === 'continue_in_project') {
          const result = await continueInProject(this.ctx, { sessions: this.sessions, events: this.events }, conversation, userId, {
            ...payload, project: agentProjectInput(this.ctx, userId, payload.project),
          })
          if (result.move) {
            this.settle(request.id, `Project “${result.project.name}” created at ${result.project.workspacePath}. This same session ${result.move.pending ? 'will move there after the turn and background work finish' : 'has moved there'} with its full history. Selected files were copied. ${payload.prompt ? 'The next action starts automatically after the move.' : 'The next message continues there.'} Finish this turn now. Do not start or message another session.`, false)
            return
          }
          this.settle(request.id, `Project “${result.project.name}” created at ${result.project.workspacePath}. Continue in session:${result.conversation.id} (${conversationPath(result.conversation)}). The brief is saved and visible there. ${payload.prompt ? 'The requested first turn has been sent.' : 'The session is ready: use message_session with this ID to begin the next action; do not create a second continuation.'} This discussion stays personal and its original files are preserved.`, false, result.conversation.id)
        } else {
          const project = await createProject(this.ctx, this.events, userId, agentProjectInput(this.ctx, userId, payload))
          this.settle(request.id, `Project “${project.name}” created: ${project.id}, ${project.workspacePath}.`, false)
        }
        return
      }
      if (request.kind === 'find_files') {
        if (!conversation || conversation.projectId !== null) throw new Refusal('This action requires a personal discussion.')
        const query = typeof payload.query === 'string' ? payload.query.trim() : ''
        if (query.length < 2) throw new Refusal('Provide at least two characters to search for.')
        const accessible = this.ctx.db.select().from(projects).all().filter(project => canReadProject(project, userId) && (!request.projectId || project.id === request.projectId))
        const results = []
        for (const project of accessible.slice(0, 30)) {
          const found = await searchTree(project.workspacePath, query)
          results.push({ project: project.name, directory: project.workspacePath, ...found })
        }
        this.settle(request.id, JSON.stringify({ results, truncated: accessible.length > 30, hint: 'These are accessible Sillage project folders. Use native CLI file tools to search elsewhere as requested and permitted.' }), false)
        return
      }
      if (request.kind === 'propose_feature') {
        // A card in the requesting conversation; the switch belongs to its owner.
        if (!conversation || !this.featureProposals) throw new Refusal('This tool is only available from a Sillage session.')
        this.settle(request.id, this.featureProposals.propose(conversation, payload), false)
        return
      }
      if (request.kind === 'show_welcome_card' || request.kind === 'apply_user_setting' || request.kind === 'show_interface') {
        this.settle(request.id, this.welcomeRequest(request.kind, conversation, user, payload), false)
        return
      }
      if (request.kind === 'list_models' && conversation?.projectId === null && !request.projectId) {
        this.settle(request.id, await this.configs.listModels(conversation, null, payload), false)
        return
      }
      // A session's own browser and Git access: they need no project, so a personal discussion
      // reaches them too (its MCP server lists them). Handled before the project gate below.
      if (request.kind === 'list_browser_profiles' || request.kind === 'use_browser_profile') {
        // A session's own browser: its owner's profiles and its project's, nobody else's.
        if (!conversation || !this.browsers) throw new Refusal('This tool is only available from a Sillage session with the browser tools.')
        // Without the `sillage-browser` server, a profile changes nothing the agent can reach:
        // answering "your tools now act in it" sent an agent to other browser tools (card #234).
        if (this.browsers.agentToolsGiven(conversation.id) === false) {
          const availability = browserToolsAvailability(this.ctx.db, this.ctx.config, this.browsers, conversation)
          throw new Refusal(availability.available ? browserMissingNote('stale') : browserMissingNote(availability.reason, availability.error))
        }
        const session = { id: conversation.id, userId: conversation.userId, projectId: conversation.projectId }
        this.settle(request.id, request.kind === 'list_browser_profiles'
          ? listBrowserProfiles(this.ctx.db, session)
          : useBrowserProfile(this.ctx.db, this.browsers, session, payload, publicUrlOf(this.ctx.db, this.ctx.config)), false)
        return
      }
      if (request.kind === 'request_browser_signin') {
        if (!conversation || !this.browsers || !this.browserSignins) throw new Refusal('This tool is only available from a Sillage session with the browser tools.')
        if (this.browsers.agentToolsGiven(conversation.id) === false) {
          const availability = browserToolsAvailability(this.ctx.db, this.ctx.config, this.browsers, conversation)
          throw new Refusal(availability.available ? browserMissingNote('stale') : browserMissingNote(availability.reason, availability.error))
        }
        this.settle(request.id, await this.browserSignins.request(conversation, payload), false)
        return
      }
      if (request.kind === 'request_git_access') {
        // The card is posted in the requesting conversation; the token goes to its owner's Git access.
        if (!conversation || !this.gitAccess) throw new Refusal('This tool is only available from a Sillage session.')
        this.settle(request.id, this.gitAccess.request(conversation, payload), false)
        return
      }
      // A personal discussion naming no project acts on the account's personal automations, which
      // live outside every project; a personal task's run tells its owner like a project run.
      if (conversation && conversation.projectId === null && !request.projectId) {
        const requester = { id: conversation.id, userId, agent: conversation.agent, scheduleId: conversation.scheduleId }
        if (request.kind === 'schedule_task') {
          this.settle(request.id, await this.schedules.scheduleTask(requester, null, payload), false)
          return
        }
        if (request.kind === 'list_schedules') {
          this.settle(request.id, this.schedules.listSchedules(requester, null), false)
          return
        }
        if (request.kind === 'update_schedule') {
          this.settle(request.id, await this.schedules.updateSchedule(requester, null, payload), false)
          return
        }
        if (request.kind === 'run_schedule') {
          this.settle(request.id, await this.schedules.runSchedule(requester, null, payload), false)
          return
        }
        if (request.kind === 'create_automation') {
          this.settle(request.id, await this.schedules.createAutomation(requester, null, payload), false)
          return
        }
        if (request.kind === 'notify_user') {
          if (!this.notices) throw new Refusal('This tool is only for autonomous sessions: outside a session there is nobody to tell.')
          this.settle(request.id, await this.notices.notify(conversation, payload), false)
          return
        }
      }
      if (!request.projectId) throw new Refusal('Select a target project for this action.')
      const project = this.ctx.db.select().from(projects).where(eq(projects.id, request.projectId)).get()
      if (!project || !canReadProject(project, userId)) throw new Refusal('The target project is unavailable to this account.')
      // An archived project is dormant: the scheduler, automations and the API leave it alone, and
      // so do other sessions. A session inside it keeps working there, since archiving did not stop it.
      if (project.archivedAt !== null && conversation?.projectId !== project.id) {
        throw new Refusal(`Project “${project.name}” is archived. The user can unarchive it in Sillage before you act on it.`)
      }
      const requester: Requester = conversation
        ? {
            ...conversation,
            projectId: project.id,
            personal: conversation.projectId === null,
            worktreeId: conversation.projectId === project.id ? conversation.worktreeId : null,
            // A topic belongs to one project: work started elsewhere does not inherit it.
            topicId: conversation.projectId === project.id ? conversation.topicId : null,
            // Named in what it starts or signs there, so the other project's sessions know where it comes from.
            fromProject: conversation.projectId && conversation.projectId !== project.id
              ? this.ctx.db.select({ name: projects.name }).from(projects).where(eq(projects.id, conversation.projectId)).get()?.name
              : undefined,
          }
        : this.principal(request, project.id, payload)
      if (request.kind === 'delete_project') {
        if (!conversation || conversation.projectId !== null || !this.attachments || !this.terminals) throw new Refusal('Project deletion is unavailable here.')
        // The project's cascade must not erase this request before the caller reads its result.
        this.ctx.db.update(agentRequests).set({ projectId: null }).where(eq(agentRequests.id, request.id)).run()
        await deleteProject(this.ctx, { attachments: this.attachments, terminals: this.terminals, sessions: this.sessions, events: this.events }, project.id, userId)
        this.settle(request.id, `Project “${project.name}” removed from Sillage. Its directory is preserved: ${project.workspacePath}.`, false)
        return
      }

      if (request.kind === 'attach_project_folder') {
        if (conversation?.projectId !== project.id) throw new Refusal('A project session can attach folders to its own project.')
        const { path } = openExplorerFolderBodySchema.parse(payload)
        const folder = await attachProjectFolder(this.ctx, this.events, user, project.id, path)
        this.settle(request.id, `Available in the Files menu for all members of “${project.name}”: ${folder.path}`, false)
        return
      }
      if (request.kind === 'set_project_image') {
        // The interface's rule: a project's image belongs to its owner.
        if (project.ownerId !== userId) throw new Refusal("A project's image belongs to its owner, and this session runs for another account. Leave it as it is.")
        if (typeof payload.path !== 'string' || !payload.path) throw new Refusal('The `path` parameter is required.')
        const provisional = payload.provisional === true
        writeProjectImage(this.ctx.db, this.events, project.id, { ...await readProjectImageFile(payload.path), provisional })
        this.settle(request.id, provisional
          ? 'Project image set as provisional: later sessions will be reminded to replace it when the project has a real logo.'
          : 'Project image updated.', false)
        return
      }
      if (request.kind === 'start_session') {
        const { text, launchedId } = await this.launches.startSession(request, requester, project, payload)
        this.settle(request.id, text, false, launchedId)
      } else if (request.kind === 'schedule_task') {
        this.settle(request.id, await this.schedules.scheduleTask(requester, project, payload), false)
      } else if (request.kind === 'list_schedules') {
        this.settle(request.id, this.schedules.listSchedules(requester, project), false)
      } else if (request.kind === 'update_schedule') {
        this.settle(request.id, await this.schedules.updateSchedule(requester, project, payload), false)
      } else if (request.kind === 'run_schedule') {
        this.settle(request.id, await this.schedules.runSchedule(requester, project, payload), false)
      } else if (request.kind === 'request_decision' || request.kind === 'withdraw_decision') {
        // Decisions require autonomous session identities: without sessions, none.
        if (!conversation) throw new Refusal('This tool is only for autonomous sessions: there is no decision to request outside a session.')
        this.settle(request.id, await this.decide(request.kind, conversation, payload), false)
      } else if (request.kind === 'notify_user') {
        if (!conversation || !this.notices) throw new Refusal('This tool is only for autonomous sessions: outside a session there is nobody to tell.')
        this.settle(request.id, await this.notices.notify(conversation, payload), false)
      } else if (request.kind === 'install_mcp_server') {
        // The proposal is posted in the requesting conversation, so a sessionless client has nowhere to show it.
        if (!conversation || !this.log) throw new Refusal('This tool is only available from a Sillage session.')
        const proposal = proposeMcpInstall(this.ctx.db, this.log, conversation, payload)
        this.settle(request.id, proposal.text, false)
        // Appended outside a runner, so the usual emit path did not notify an absent user.
        this.sessions.notifyRequest(conversation.id, proposal.event)
      } else if (request.kind === 'offer_user_browser') {
        // The card is posted in the requesting conversation and concerns its owner's browser.
        if (!conversation || !this.userBrowserOffers) throw new Refusal('This tool is only available from a Sillage session.')
        // A session started before the person switched the feature off still lists the tool.
        if (!featureOn(readUserSettings(this.ctx.db, conversation.userId), 'userBrowser')) {
          throw new Refusal('The person turned off "Your browser" in Sillage: do not offer it.')
        }
        this.settle(request.id, this.userBrowserOffers.offer(conversation, payload), false)
      } else if (request.kind === 'search_skills' || request.kind === 'install_skill') {
        if (!conversation || !this.log || !this.skills) throw new Refusal('This tool is only available from a Sillage session.')
        const deps: AgentSkillDeps = {
          log: this.log,
          ...this.skills,
          paths: this.ctx.config.paths,
          enabled: this.ctx.config.skills.library,
        }
        if (request.kind === 'search_skills') {
          this.settle(request.id, await searchSkills(deps, conversation.projectId, typeof payload.query === 'string' ? payload.query : ''), false)
        } else {
          const proposal = await proposeSkillInstall(deps, conversation, payload)
          this.settle(request.id, proposal.text, false)
          this.sessions.notifyRequest(conversation.id, proposal.event)
        }
      } else if (request.kind === 'link_cards' || request.kind === 'unlink_cards') {
        this.settle(request.id, this.cards.link(request.kind, requester, payload), false)
      } else if (request.kind === 'attach_card' || request.kind === 'detach_card') {
        this.settle(request.id, this.cards.attach(request.kind, requester, payload), false)
      } else if (request.kind === 'update_card') {
        this.settle(request.id, this.cards.update(requester, payload), false)
      } else if (request.kind === 'create_card') {
        this.settle(request.id, await this.cards.create(requester, payload), false)
      } else if (request.kind === 'register_action') {
        this.settle(request.id, this.actionRequests.register(requester, payload), false)
      } else if (request.kind === 'remove_action') {
        this.settle(request.id, await this.actionRequests.remove(requester, payload), false)
      } else if (request.kind === 'create_automation') {
        this.settle(request.id, await this.schedules.createAutomation(requester, project, payload), false)
      } else if (request.kind === 'run_action') {
        this.settle(request.id, await this.actionRequests.run(requester, payload), false)
      } else if (request.kind === 'read_action_output') {
        this.settle(request.id, await this.actionRequests.output(requester, payload), false)
      } else if (request.kind === 'list_terminals') {
        this.settle(request.id, this.terminalRequests.list(requester, project), false)
      } else if (request.kind === 'read_terminal') {
        this.settle(request.id, await this.terminalRequests.read(requester, project, payload), false)
      } else if (
        request.kind === 'watch_pull_request' ||
        request.kind === 'list_pull_request_watches' ||
        request.kind === 'update_pull_request_watch' ||
        request.kind === 'get_pull_request_watch_settings' ||
        request.kind === 'update_pull_request_watch_settings'
      ) {
        this.settle(request.id, await pullRequestTool(this.ctx.db, this.pullRequests, request.kind, requester, payload), false)
      } else if (request.kind === 'create_worktree') {
        this.settle(request.id, await this.worktreeRequests.create(requester, project, payload), false)
      } else if (request.kind === 'list_worktrees') {
        this.settle(request.id, await this.worktreeRequests.list(requester, project), false)
      } else if (request.kind === 'remove_worktree') {
        this.settle(request.id, await this.worktreeRequests.remove(requester, project, payload), false)
      } else if (
        request.kind === 'message_session' ||
        request.kind === 'steer_session' ||
        request.kind === 'interrupt_session' ||
        request.kind === 'reply_session'
      ) {
        this.settle(request.id, await this.sessionOps.actOnSession(request.kind, requester, payload), false)
      } else if (request.kind === 'list_models') {
        this.settle(request.id, await this.configs.listModels(requester, project, payload), false)
      } else {
        // Written by `sillage-mcp.mjs`, outside the type graph, or by another daemon version: an
        // unknown kind says so. It used to fall through to the model catalog, which read as a
        // tool silently returning the wrong answer. `webhook_launch` rows are written settled by the
        // scheduler and never come here; a new kind without a branch above fails to compile.
        const unhandled: 'webhook_launch' = request.kind
        throw new Refusal(`Sillage does not handle “${String(unhandled)}” requests. It may need updating.`)
      }
    } catch (err) {
      // A refusal, or a service's own error (a card not found, a worktree that exists): an answer
      // the agent can act on. Anything else is a fault worth a log line.
      if (!(err instanceof DomainError)) {
        this.logger.warn({ err, request: request.id, kind: request.kind }, 'agent request failed')
      }
      this.settle(request.id, describeError(err), true)
    }
  }

  /** Sessionless requester account named in the request. Default CLI is Claude like new interface projects; global clients specify `agent` for another, as descriptions explain. */
  private principal(request: AgentRequestRow, projectId: string, payload: Record<string, unknown>): Requester {
    if (!request.userId) throw new Refusal('The request has no session or account: Sillage does not know whom to act for.')
    const user = this.ctx.db.select().from(users).where(eq(users.id, request.userId)).get()
    if (!user) throw new Refusal('The account to act for no longer exists.')
    const tokenId = payload.__apiTokenId
    const token = typeof tokenId === 'string' ? this.ctx.db.select().from(apiTokens).where(eq(apiTokens.id, tokenId)).get() : undefined
    if (tokenId !== undefined) {
      if (!token || token.userId !== user.id || token.revokedAt !== null || (token.expiresAt !== null && token.expiresAt <= Date.now())) {
        throw new Refusal('The API token is no longer valid.')
      }
      const allowed = allowedProjectIds(token)
      const project = this.ctx.db.select().from(projects).where(eq(projects.id, projectId)).get()
      if (!project || project.archivedAt !== null || !canReadProject(project, user.id) ||
        (allowed.length > 0 && !allowed.includes(project.id))) throw new Refusal('The API token cannot access this project.')
    }

    return {
      id: '',
      projectId,
      userId: user.id,
      agent: token?.agent ?? 'claude',
      apiToken: token,
      worktreeId: null,
      topicId: null,
      scheduleId: null,
      title: user.displayName,
    }
  }

  /** The welcome conversation's tools (card 285), for its own agent only. */
  private welcomeRequest(
    kind: 'show_welcome_card' | 'apply_user_setting' | 'show_interface',
    conversation: ConversationRow | null | undefined,
    user: { id: string; isAdmin: boolean },
    payload: Record<string, unknown>,
  ): string {
    if (!conversation?.welcome || !this.welcome) throw new Refusal('This tool works in the welcome conversation only.')
    if (kind === 'show_welcome_card') return this.welcome.post(conversation, user.isAdmin, payload)
    if (kind === 'apply_user_setting') {
      const applied = applyUserSetting(this.ctx.db, user.id, payload)
      this.notifications?.settingsChanged(user.id)
      if (applied.appearance) this.appearanceChanged?.(user.id)
      return `${applied.text} Tell the person in one line, and that Settings can change it.`
    }
    const landmark = interfaceLandmarkSchema.safeParse(payload.element)
    if (!landmark.success) throw new Refusal(`\`element\` must be one of: ${interfaceLandmarkSchema.options.join(', ')}.`)
    const caption = typeof payload.caption === 'string' ? payload.caption.trim() : ''
    if (!caption || caption.length > MAX_LANDMARK_CAPTION_CHARS) throw new Refusal(`\`caption\` must contain 1 to ${MAX_LANDMARK_CAPTION_CHARS} characters.`)
    const shown = this.notifications?.highlight(user.id, conversation.id, landmark.data, caption) ?? 0
    return shown > 0
      ? 'The person sees it highlighted with your caption, until they close it.'
      : 'Nothing was shown: the person has no window on this conversation open right now. Describe where it is instead.'
  }

  private settle(id: string, result: string, isError: boolean, launchedId: string | null = null): void {
    this.ctx.db
      .update(agentRequests)
      .set({ settledAt: Date.now(), result, isError, launchedConversationId: launchedId })
      .where(eq(agentRequests.id, id))
      .run()
  }

  // --- request_decision / withdraw_decision --------------------------------------

  private async decide(kind: 'request_decision' | 'withdraw_decision', requester: ConversationRow, payload: Record<string, unknown>): Promise<string> {
    if (!this.decisions) throw new Refusal('Decisions are unavailable on this server.')
    return kind === 'request_decision' ? await this.decisions.request(requester, payload) : this.decisions.withdraw(requester, payload)
  }
}
