import { createHash } from 'node:crypto'
import { and, asc, desc, eq, gt, inArray, isNotNull, isNull, or, sql } from 'drizzle-orm'
import { conversationFavorites, conversationHandoffs, conversationReads, conversations, notificationMutes, projects, topics, type Db, type machineGrants } from '@sillage/db'
import { MACHINE_ASIDE_BYTES, MACHINE_TOPIC_LIMIT, MACHINE_SESSION_PAGE, MACHINE_FOLLOW_PAGE, MACHINE_LIMIT, SEARCH_RESULT_LIMIT, agentDefaultOf, conversationWorktree, isAcpAgent, readProjectDefaults, worktreeDisplayState, type AgentKind, type MachineAction, type MachineThread } from '@sillage/protocol'
import type { Services } from '../composition.js'
import { markConversationRead, setFavorite } from '../conversations/lists.js'
import { searchMessages } from '../search/search-messages.js'
import { sessionMetrics } from '../conversations/metrics.js'
import { conversationsUsage } from '../pricing/conversation-usage.js'
import { personalWorkspaceRoot } from '../conversations/personal-workspaces.js'
import { createConversation, draftConversationId } from '../conversations/create.js'
import { updateConversation } from '../conversations/update.js'
import { readStoredConfig } from '../conversations/stored-config.js'
import { continueOnMachine } from './continuations.js'
import { composer, mergeSelection, refused, revision, selection, validateSelection, type Target } from './composer.js'
import { suggestions } from './commands.js'
import { control } from './control.js'
import { timeline, toolBody } from './timeline.js'
import { createTopic, findTopicByName, projectTopicRefs, setConversationTopic } from '../topics/topics.js'
import { describeAgents, draftContext, draftUsage, makeWorktree } from './draft.js'
import { MAX_PEER_REPLY_BYTES } from './transport.js'
import { machineActions } from './actions.js'
import { machineGit } from './git.js'
import type { MachineFiles } from './files.js'
import { mentionsAllowed, type FileScope } from './file-access.js'
import { assertWorkingDirectory, assertWorktreeBelongs, projectCwd } from '../workspace.js'
import { deliverMessage } from '../conversations/send.js'
import { collectHandoffItems } from '../conversations/handoff.js'
import { pendingProjectMove } from '../conversations/project-transfer.js'
import { unauthorized } from '../errors.js'
import { readableProjectsFilter, requireReadableProject } from '../projects/access.js'
import { hasMessageReceipt, hasPendingMessage, receivedMessage } from '../sessions/message-queue.js'
import { readUserSettings } from '../settings/user-settings.js'

export type Runtime = Pick<Services, 'actions' | 'attachments' | 'terminals' | 'previews' | 'log' | 'sessions' | 'registry' | 'events' | 'worktreeStatus' | 'accounts' | 'config' | 'prices' | 'sandboxSupport' | 'quotas' | 'webhooks'>
type Grant = typeof machineGrants.$inferSelect
const cols = { id: conversations.id, projectId: conversations.projectId, agent: conversations.agent,
  status: conversations.status, title: conversations.title, updatedAt: conversations.updatedAt }
const summary = <T extends { title: string }>(row: T) => ({ ...row, title: row.title.slice(0, 512) })

function includesProject(grant: Grant, projectId: string | null) {
  return grant.projectIds === null || (projectId !== null && grant.projectIds.includes(projectId))
}

export function allowed(grant: Grant) {
  return and(readableProjectsFilter(grant.userId, { includeArchived: false }), grant.projectIds === null ? undefined : inArray(projects.id, grant.projectIds))
}

export function sessionsFor(db: Db, grant: Grant, archived = false) {
  const within = inArray(conversations.projectId, db.select({ id: projects.id }).from(projects).where(allowed(grant)))
  return and(eq(conversations.userId, grant.userId), archived ? isNotNull(conversations.archivedAt) : isNull(conversations.archivedAt),
    isNull(conversations.benchmarkId), eq(conversations.welcome, false),
    grant.projectIds !== null ? within : or(within, and(isNull(conversations.projectId), isNull(conversations.scheduleId))))
}

function sessionRows(db: Db, grant: Grant) {
  return db.select({
    topic: { id: topics.id, name: topics.name, color: topics.color },
    external: sql<number>`${conversations.originLabel} is not null`, transport: conversations.originTransport,
    ...cols, lastSeq: conversations.lastSeq, muted: notificationMutes.sourceId, worktreeId: conversations.worktreeId, createdAt: conversations.createdAt,
    turnCount: conversations.turnCount, model: conversations.model, contextUsedTokens: conversations.contextUsedTokens,
    contextMaxTokens: conversations.contextMaxTokens, contextCompactTokens: conversations.contextCompactTokens,
    background: conversations.backgroundCount, statusChangedAt: conversations.statusChangedAt,
    notable: conversations.lastNotableSeq, read: conversationReads.lastReadSeq, favorite: conversationFavorites.createdAt,
  }).from(conversations)
    .leftJoin(topics, and(eq(conversations.topicId, topics.id), eq(conversations.projectId, topics.projectId)))
    .leftJoin(notificationMutes, and(eq(notificationMutes.userId, grant.userId), eq(notificationMutes.sourceType, 'conversation'),
      eq(notificationMutes.sourceId, conversations.id)))
    .leftJoin(conversationReads, and(eq(conversationReads.conversationId, conversations.id), eq(conversationReads.userId, grant.userId)))
    .leftJoin(conversationFavorites, and(eq(conversationFavorites.conversationId, conversations.id), eq(conversationFavorites.userId, grant.userId)))
}

type SessionRow = Awaited<ReturnType<typeof sessionRows>>[number]
function sessionRow(row: SessionRow, grant: Grant, runtime?: Runtime, includeTopic = true) {
  const { id, title, status, agent, projectId, updatedAt } = row
  const list = projectId && runtime?.worktreeStatus.known(projectId)
  const tree = list && conversationWorktree(list, id)
  return {
    ...summary({ id, title, status, agent, projectId, updatedAt }),
    ...(row.external ? { origin: { transport: row.transport } } : {}),
    ...(includeTopic && projectId && grant.writable && runtime && (row.topic || grant.access.includes('organize'))
      ? { topic: row.topic } : {}),
    ...(!tree && !row.worktreeId ? {} : { tree: tree
      ? { state: worktreeDisplayState(tree), branch: tree.branch?.slice(0, 256) ?? null }
      : { state: 'unknown' as const, branch: null } }),
    ...(grant.writable && runtime && grant.access.includes('organize') ? {
      organize: { archiveSeq: (status === 'idle' || status === 'error' || status === 'interrupted') && !row.background ? row.lastSeq : null },
    } : {}),
    ...(grant.writable && runtime ? { marks: { favorite: row.favorite !== null, unreadAt: row.notable > (row.read ?? 0) ? row.notable : 0 } } : {}),
  }
}

// Resolve an added CLI once per visible key. A read-only grant must never
// learn the names of agents outside the rows it can see.
function agentNames(runtime: Runtime | undefined, keys: AgentKind[]) {
  return [...new Set(keys)].filter(isAcpAgent)
    .map(agent => ({ agent, label: runtime?.registry.adapter(agent).label.slice(0, 512) ?? agent }))
}

/** Only an open custom view or palette needs the rest of the directory. Page on an immutable id: status and
 * recency can both change during the read. No message bodies or effective configuration. */
export function follow(db: Db, grant: Grant, runtime: Runtime, { after, directory, known, projectId }: Extract<MachineAction, { action: 'follow' }>) {
  const size = directory ? MACHINE_SESSION_PAGE : MACHINE_FOLLOW_PAGE
  const rows = sessionRows(db, grant).where(and(sessionsFor(db, grant),
    projectId ? eq(conversations.projectId, projectId) : undefined,
    after ? gt(conversations.id, after) : undefined,
    directory ? undefined : or(
      grant.writable ? isNotNull(conversationFavorites.createdAt) : undefined,
      and(isNull(conversations.scheduleId), or(
        inArray(conversations.status, ['awaiting_input', 'running']), gt(conversations.backgroundCount, 0),
        grant.writable ? gt(conversations.lastNotableSeq, sql`coalesce(${conversationReads.lastReadSeq}, 0)`) : undefined,
      )),
    ),
  )).orderBy(asc(conversations.id)).limit(size + 1).all()
  const shown = rows.slice(0, size)
  const details = directory !== 'titles' && grant.writable
  const totals = details && runtime.prices ? conversationsUsage(db, runtime.prices, shown.map(row => row.id)) : null
  const names = new Map<AgentKind, string>(agentNames(runtime, shown.map(row => row.agent)).map(row => [row.agent, row.label]))
  const page = shown.map(row => ({
    ...sessionRow(row, grant, runtime, directory !== 'titles'), createdAt: row.createdAt, statusChangedAt: row.statusChangedAt,
    background: row.background > 0,
    metrics: details ? sessionMetrics({ ...row, model: row.model?.slice(0, 512) ?? null }, totals?.get(row.id)) : undefined,
    silent: grant.writable && row.muted !== null ? true as const : undefined,
    customLabel: names.get(row.agent),
  }))
  // A directory can be large. Keep pages under the peer byte limit even with
  // long Unicode titles. Reuse an unchanged page only after applying today's
  // grant, with no server-side snapshot or journal content in memory.
  const hash = directory ? createHash('sha256') : null
  let left = MAX_PEER_REPLY_BYTES - 1024
  for (const [i, row] of page.entries()) {
    const json = JSON.stringify(row)
    left -= Buffer.byteLength(json) + 1
    if (left < 0) { page.length = i; break }
    hash?.update(json)
  }
  const next = rows.length > page.length ? page.at(-1)!.id : null
  const tag = hash?.digest('hex')
  return tag && tag === known ? { rows: [], next, tag, unchanged: true as const } : { rows: page, next, tag }
}

export function overview(db: Db, grant: Grant, runtime: Runtime | undefined, action: Extract<MachineAction, { action: 'list' }>) {
  if (action.archived && (!grant.writable || !grant.access.includes('organize') || action.catalog || action.projectId === undefined)) throw unauthorized()
  const changed = grant.accessVersion > 0 ? {
    accessVersion: grant.accessVersion, access: grant.access, files: grant.files ? 1 : undefined,
  } : {}
  const visible = db.select({ id: projects.id, name: projects.name, color: projects.color }).from(projects)
    .where(allowed(grant)).orderBy(projects.position, projects.name, projects.id).all()
  // The rail never needs to retrieve conversation titles, branches or CLI configuration.
  if (action.catalog) {
    const counts = new Map(db.select({
      projectId: conversations.projectId,
      awaiting: sql<number>`sum(${conversations.status} = 'awaiting_input')`,
      running: sql<number>`sum(${conversations.status} = 'running')`,
    }).from(conversations).where(and(sessionsFor(db, grant), inArray(conversations.status, ['awaiting_input', 'running'])))
      .groupBy(conversations.projectId).all().map(row => [row.projectId, row]))
    return { version: 1, ...changed, follow: runtime ? 1 : undefined, directory: runtime ? 1 : undefined, writable: grant.writable, personal: grant.projectIds === null, agents: [], sessions: [], more: false,
      projects: visible.map(project => {
        const count = counts.get(project.id)
        return { ...project, awaiting: count?.awaiting ?? 0, running: count?.running ?? 0 }
      }) }
  }
  const rows = sessionRows(db, grant)
    .where(and(sessionsFor(db, grant, action.archived), action.projectId === undefined ? undefined
      : action.projectId === null ? isNull(conversations.projectId) : eq(conversations.projectId, action.projectId)))
    .orderBy(...(action.archived ? [desc(conversations.archivedAt)] : []), desc(sql`${conversations.status} = 'awaiting_input'`), desc(sql`${conversations.status} = 'running'`),
      desc(conversations.updatedAt), conversations.id)
    .limit(MACHINE_LIMIT + 1).offset(action.offset).all()
  const agents = grant.writable && runtime ? runtime.registry.all().flatMap(({ kind }) => {
    try { runtime.sessions.assertCliEnabled(kind); return [kind] } catch { return [] }
  }) : []
  const sessions = rows.slice(0, MACHINE_LIMIT).map(row => sessionRow(row, grant, runtime))
  const customAgents = agentNames(runtime, [...agents, ...sessions.map(row => row.agent)])
  const composer = grant.writable && runtime ? 1 : undefined
  return { version: 1, accessVersion: grant.accessVersion || undefined, follow: runtime ? 1 : undefined, directory: runtime ? 1 : undefined, composer, draft: composer, personalDraft: grant.projectIds === null ? composer : undefined, receipts: composer, references: runtime ? 1 : undefined, files: runtime?.attachments && grant.files ? 1 : undefined, timeline: runtime ? 1 : undefined, writable: grant.writable, personal: grant.projectIds === null,
    access: runtime && grant.access.length ? grant.access : undefined,
    agents, customAgents, projects: visible,
    more: rows.length > MACHINE_LIMIT, sessions }
}

type Compose = Extract<MachineAction, { action: 'settings' | 'configure' | 'launch' | 'launchIn' | 'start' | 'usage' | 'handoff' }>

function ownedSession(db: Db, grant: Grant, projectId: string | null, id: string) {
  const row = db.select().from(conversations).where(and(eq(conversations.id, id), sessionsFor(db, grant))).get()
  if (!row || row.projectId !== projectId || pendingProjectMove(db, id)) throw unauthorized()
  return row
}

/** Always called again after a CLI probe. A transfer, deletion or revoked grant takes effect immediately. */
function targetOf(db: Db, grant: Grant, runtime: Runtime, action: Compose): Target {
  const { agent, projectId } = action
  const { userId } = grant
  if (!includesProject(grant, projectId)) throw unauthorized()
  if ('id' in action && action.id) {
    const row = ownedSession(db, grant, projectId, action.id)
    if (row.agent !== agent) throw unauthorized()
    runtime.sessions.assertCliEnabled(agent)
    return { userId, projectId, sessionId: row.id, config: readStoredConfig('conversation', row.config) }
  }
  const project = projectId ? requireReadableProject(db, projectId, userId, { archived: 'exclude' }) : null
  runtime.sessions.assertCliEnabled(agent)
  const config = (project && readProjectDefaults(project.defaultConfig)[agent]) ?? agentDefaultOf(readUserSettings(db, userId).agentDefaults, agent)
  return { userId, projectId, sessionId: null, config }
}

type FileLocation = Pick<Extract<MachineAction, { action: 'file' }>, 'projectId' | 'sessionId' | 'worktreeId'>
export function machineWorkspace(db: Db, grant: Grant, action: FileLocation) {
  const { projectId, sessionId } = action
  if (!includesProject(grant, projectId) || (sessionId && action.worktreeId)) throw unauthorized()
  const session = sessionId ? ownedSession(db, grant, projectId, sessionId) : null
  if (!projectId) {
    // All-project grants include personal discussions, never their arbitrary working directory.
    if (!session) throw unauthorized()
    return null
  }
  requireReadableProject(db, projectId, grant.userId, { archived: 'exclude' })
  const worktreeId = session ? session.worktreeId : action.worktreeId
  if (worktreeId) assertWorktreeBelongs(db, projectId, worktreeId)
  return projectCwd(db, projectId, grant.userId, worktreeId)
}

type Request = Exclude<MachineAction, { action: 'list' | 'terminal' | 'preview' }>
export async function perform(db: Db, grant: Grant, runtime: Runtime, request: Request, recheck: () => void, files: MachineFiles, signal?: AbortSignal) {
  const scopeFor = (location: FileLocation, capability: 'file' | 'git' = 'file'): FileScope => {
    if (capability === 'file' ? !grant.files : !grant.access.includes(capability)) throw unauthorized()
    // Before the first message there is no personal directory. Only an
    // unclaimed attachment can be staged, never a path on the host.
    const staging = !location.projectId && !location.sessionId && !location.worktreeId && grant.projectIds === null &&
      grant.writable && request.action === 'file' && ['upload', 'cancel', 'discard'].includes(request.request.kind)
    const root = staging ? null : machineWorkspace(db, grant, location)
    const check = () => {
      recheck()
      if (signal?.aborted || (!staging && machineWorkspace(db, grant, location) !== root)) throw unauthorized()
    }
    return { userId: grant.userId, sessionId: location.sessionId, root,
      data: runtime.config.paths.data, attachments: runtime.attachments, writable: grant.writable, check }
  }
  if (request.action === 'actions') {
    if (!grant.writable || !grant.access.includes('actions')) throw unauthorized()
    const { projectId, sessionId, worktreeId } = request
    const base = machineWorkspace(db, grant, request)
    if (!base) throw unauthorized()
    const check = () => {
      recheck()
      if (signal?.aborted || machineWorkspace(db, grant, request) !== base) throw unauthorized()
    }
    const result = await machineActions(db, runtime.actions, request, base, check)
    check()
    return { projectId, sessionId, worktreeId, result }
  }
  if (request.action === 'git') {
    const { projectId, sessionId, worktreeId } = request
    return { projectId, sessionId, worktreeId, result: await machineGit(scopeFor(request, 'git'), request.request) }
  }
  if (request.action === 'file') return files.respond(grant, request, scopeFor(request))
  if (request.action === 'postFiles') {
    const ids = files.verify(grant, request)
    const { message, mentions = [] } = request
    if (mentions.length) {
      const sessionId = 'id' in message ? message.id : null
      const scope = scopeFor({ projectId: message.projectId, sessionId, worktreeId: 'worktreeId' in message ? message.worktreeId : null })
      // A file might have been renamed by the previous turn before its receipt arrived.
      const id = sessionId ?? draftConversationId(grant.userId, message.projectId, message.clientMessageId)
      const received = hasMessageReceipt(db, id, message.clientMessageId, { text: message.text, attachmentIds: ids, mentions, skills: [] },
        message.action === 'steer' ? 'steer' : 'send')
      if (!received && !await mentionsAllowed(scope, mentions)) throw refused()
      scope.check()
    }
    if (message.action === 'steer') {
      const row = ownedSession(db, grant, message.projectId, message.id)
      return { id: row.id, outcome: await control(db, runtime, row, { ...message, kind: 'steer' }, ids, mentions) }
    }
    const result = await performSession(db, grant, runtime, message, recheck, ids, mentions)
    if (!('id' in result)) throw unauthorized()
    return { id: result.id, outcome: 'ok' }
  }
  return performSession(db, grant, runtime, request, recheck, [], [], signal)
}

function addTopic(db: Db, runtime: Runtime, grant: Grant, projectId: string, name: string) {
  if (findTopicByName(db, projectId, name)) return { kind: 'duplicate' } as const
  if (db.select({ id: topics.id }).from(topics).where(eq(topics.projectId, projectId)).limit(1).offset(MACHINE_TOPIC_LIMIT - 1).get()) {
    return { kind: 'limit' } as const
  }
  const created = createTopic(db, runtime.events, projectId, { name }, { userId: grant.userId, conversationId: null })
  return { kind: 'created', topic: { id: created.id, name: created.name, color: created.color } } as const
}

async function performSession(db: Db, grant: Grant, runtime: Runtime, action: Exclude<Request, { action: 'file' | 'postFiles' | 'git' | 'actions' }>,
  recheck: () => void, attachmentIds: string[], mentions: string[], signal?: AbortSignal) {
  const { sessions, events, log, registry } = runtime
  const outgoing = () => attachmentIds.length ? runtime.attachments.outgoing(grant.userId, attachmentIds) : []
  const deps = { db, sessions, events }
  if (action.action === 'follow') return follow(db, grant, runtime, action)
  if (action.action === 'find') {
    // Match inside the grant in SQL, before ranking or limiting. A result only
    // names a message. The client already has its title in the same directory.
    const rows = searchMessages(db, grant.userId, action.query, SEARCH_RESULT_LIMIT, undefined, sessionsFor(db, grant))
    return { matches: rows.map(({ conversationId, projectId, seq, role, excerpt }) => ({
      conversationId, projectId, seq, role, excerpt: excerpt.slice(0, 2048),
    })) }
  }
  if (action.action !== 'thread' && action.action !== 'timeline' && !grant.writable) throw unauthorized()
  if (action.action === 'targets') {
    const { id, projectId } = action
    ownedSession(db, grant, projectId, id)
    const descriptions = await describeAgents(runtime)
    recheck()
    const source = ownedSession(db, grant, projectId, id)
    const agents = descriptions.flatMap(({ agent, installed, version }) => {
      if (!installed || agent === source.agent) return []
      try { sessions.assertCliEnabled(agent) } catch { return [] }
      return [{ agent, version }]
    })
    return { id, projectId, agents }
  }
  if (action.action === 'fork' || action.action === 'handoff') {
    const { source, projectId, requestId } = action
    const result = await continueOnMachine(db, runtime, grant.userId, action, id => {
      recheck()
      return ownedSession(db, grant, projectId, id)
    }, request => targetOf(db, grant, runtime, request))
    return { source, projectId, requestId, result }
  }
  if (action.action === 'aside') {
    const { id, projectId, body } = action
    const source = ownedSession(db, grant, projectId, id)
    if (!source.agentSessionId || Buffer.byteLength(JSON.stringify(body)) > MACHINE_ASIDE_BYTES) throw refused()
    const check = () => {
      recheck()
      const current = ownedSession(db, grant, projectId, id)
      if (current.agent !== source.agent || current.agentSessionId !== source.agentSessionId) throw refused()
    }
    const answer = await sessions.askSideQuestion(id, body.question, body.history, signal ?? new AbortController().signal, check)
    check()
    if (answer.length > 512_000 || Buffer.byteLength(JSON.stringify(answer)) > MAX_PEER_REPLY_BYTES - 1024) throw refused()
    return { id, projectId, answer }
  }
  if (action.action === 'commands') {
    const { sessionId, agent, account, projectId, worktreeId } = action
    const scope = { sessionId, agent, account, projectId, worktreeId }
    if (sessionId) {
      if (account || worktreeId || ownedSession(db, grant, projectId, sessionId).agent !== agent) throw unauthorized()
      const last = log.latest(sessionId, ['commands.updated'], 1, { bodies: true })[0]?.event
      return { ...scope, ...suggestions(last?.type === 'commands.updated' ? last.commands : []) }
    }
    const root = machineWorkspace(db, grant, action)
    if (!root || !projectId) throw unauthorized()
    sessions.assertCliEnabled(agent)
    const adapter = registry.adapter(agent)
    if (!adapter.capabilities(null).draftCommands) throw refused()
    assertWorkingDirectory(root)
    const credential = account ? runtime.accounts.get(agent).credential(grant.userId, account) : undefined
    if (account && !credential) throw refused()
    const result = await adapter.commands(root, false, credential ?? undefined)
    recheck()
    if (signal?.aborted || machineWorkspace(db, grant, action) !== root) throw unauthorized()
    return { ...scope, ...suggestions(result.commands) }
  }
  if (action.action === 'receipt') {
    const { projectId, clientMessageId } = action
    if (!includesProject(grant, projectId)) throw unauthorized()
    if (projectId) requireReadableProject(db, projectId, grant.userId, { archived: 'exclude' })
    const id = action.id ?? draftConversationId(grant.userId, projectId, clientMessageId)
    const received = receivedMessage(db, id, clientMessageId)
    // An unaccepted first message need not have created a conversation yet.
    if (action.id || received) ownedSession(db, grant, projectId, id)
    return { receivedIn: received ? id : null, projectId, clientMessageId }
  }
  if (action.action === 'topics') {
    const { projectId, request } = action
    if (!grant.access.includes('organize') || !includesProject(grant, projectId)) throw unauthorized()
    requireReadableProject(db, projectId, grant.userId, { archived: 'exclude' })
    if (request.kind === 'list') return { projectId, result: { kind: 'list', topics: projectTopicRefs(db, projectId, MACHINE_TOPIC_LIMIT) } }
    return { projectId, result: addTopic(db, runtime, grant, projectId, request.name) }
  }
  if (action.action === 'organize') {
    if (!grant.access.includes('organize')) throw unauthorized()
    const { id, projectId, change } = action
    const row = db.select().from(conversations).where(and(eq(conversations.id, id),
      sessionsFor(db, grant, change.kind === 'restore'))).get()
    if (!row || row.projectId !== projectId || pendingProjectMove(db, id)) throw unauthorized()
    if (change.kind === 'topic' || change.kind === 'newTopic') {
      if (!projectId) throw unauthorized()
      if (row.topicId !== change.previous) return { id, projectId, outcome: 'changed' }
      // This also checks the destination belongs to the SAME project, even
      // when the link can see several of them.
      if (change.kind === 'newTopic') {
        const created = addTopic(db, runtime, grant, projectId, change.name)
        if (created.kind !== 'created') return { id, projectId, outcome: created.kind }
        setConversationTopic(db, events, id, created.topic.id)
      } else setConversationTopic(db, events, id, change.topicId)
      return { id, projectId, outcome: 'ok' }
    }
    // Never archive a different turn, a queued message, or work in progress
    // because a confirmation sheet was left open on another machine.
    if (change.kind !== 'restore' && row.title.slice(0, 512) !== change.previous) return { id, projectId, outcome: 'changed' }
    if (change.kind === 'archive') {
      if (row.lastSeq !== change.last) return { id, projectId, outcome: 'changed' }
      if ((row.status !== 'idle' && row.status !== 'error' && row.status !== 'interrupted') || row.backgroundCount || hasPendingMessage(db, id)) {
        return { id, projectId, outcome: 'busy' }
      }
    }
    await updateConversation({ db, config: runtime.config }, deps, row, change.kind === 'rename'
      ? { title: change.title } : { archived: change.kind === 'archive' })
    return { id, projectId, outcome: 'ok' }
  }
  if (action.action === 'mark') {
    const row = ownedSession(db, grant, action.projectId, action.id)
    if ('read' in action.change) markConversationRead(db, events, row.id, grant.userId, row, action.change.read)
    else setFavorite(db, events, row.id, grant.userId, action.change.favorite)
    return { id: row.id, projectId: row.projectId }
  }
  if (action.action === 'timeline') {
    return timeline(runtime, action, () => {
      recheck()
      const row = db.select({ ...cols, config: conversations.config, lastSeq: conversations.lastSeq, agentSessionId: conversations.agentSessionId }).from(conversations)
        .where(and(eq(conversations.id, action.id), sessionsFor(db, grant))).get()
      if (!row || row.projectId !== action.projectId) throw unauthorized()
      const { config, lastSeq, agentSessionId, ...session } = row
      const writable = grant.writable && !pendingProjectMove(db, row.id)
      // An empty continuation has no visible messages yet. Point back to the
      // source only while that same grant can still open it in this project.
      const origin = writable && lastSeq === 0 && !action.parent ? db.select({
        id: conversations.id, agent: conversations.agent, title: conversations.title, budgetTokens: conversationHandoffs.budgetTokens,
      }).from(conversationHandoffs).innerJoin(conversations, eq(conversations.id, conversationHandoffs.fromConversationId))
        .where(and(eq(conversationHandoffs.conversationId, row.id), sessionsFor(db, grant),
          row.projectId ? eq(conversations.projectId, row.projectId) : isNull(conversations.projectId))).get() : undefined
      return { session: summary(session), continuation: origin && origin.id !== row.id ? summary(origin) : undefined, lastSeq, hasContext: !!agentSessionId, writable, fileOwner: grant.files && action.files ? grant.userId : undefined, pending: hasPendingMessage(db, row.id),
        revision: writable ? revision(readStoredConfig('conversation', config)) : undefined }
    }, signal)
  }
  if (action.action === 'toolBody') {
    ownedSession(db, grant, action.projectId, action.id)
    return toolBody(log, action)
  }
  if (action.action === 'control') {
    const row = ownedSession(db, grant, action.projectId, action.id)
    return { id: action.id, outcome: await control(db, runtime, row, action.command, [], [], () => {
      recheck()
      if (signal?.aborted) throw unauthorized()
      return ownedSession(db, grant, action.projectId, action.id)
    }) }
  }
  if (action.action === 'draft' || action.action === 'worktree') {
    const { projectId } = action
    if (!includesProject(grant, projectId)) throw unauthorized()
    if (projectId === null) return draftContext(db, runtime, null, sessionsFor(db, grant), recheck)
    const current = () => {
      recheck()
      return requireReadableProject(db, projectId, grant.userId, { archived: 'exclude' })
    }
    const project = current()
    const check = () => {
      if (current().workspacePath !== project.workspacePath) throw unauthorized()
    }
    const trees = grant.access.includes('worktrees')
    if (action.action === 'draft') {
      const draft = await draftContext(db, runtime, projectId, sessionsFor(db, grant), check, trees ? project.workspacePath : undefined)
      if (grant.access.includes('organize')) draft.newTopic = 1
      return draft
    }
    if (!trees) throw unauthorized()
    const result = await makeWorktree(db, runtime, grant.userId, project, action, check)
    check()
    return { projectId, name: action.name, result }
  }
  if (action.action === 'settings' || action.action === 'configure' || action.action === 'usage') {
    const target = targetOf(db, grant, runtime, action)
    const current = () => { recheck(); return targetOf(db, grant, runtime, action) }
    if (action.action === 'usage') return draftUsage(runtime, target, action, current)
    if (action.action === 'settings') return composer(db, runtime, target, action, current)
    await validateSelection(runtime, target, mergeSelection(db, runtime, target, action))
    const config = mergeSelection(db, runtime, current(), action)
    const row = ownedSession(db, grant, action.projectId, action.id)
    await updateConversation({ db, config: runtime.config }, deps, row, { config })
    return selection(runtime, current())
  }
  if (action.action === 'start' || action.action === 'launch' || action.action === 'launchIn') {
    const { worktreeId, topicId } = action.action === 'launchIn' ? action : { worktreeId: null, topicId: null }
    const { userId } = grant
    const { agent, projectId, text, clientMessageId } = action
    if (!projectId && (worktreeId || topicId || mentions.length)) throw unauthorized()
    const target = targetOf(db, grant, runtime, action)
    const id = draftConversationId(userId, projectId, clientMessageId)
    const existing = () => db.select(cols).from(conversations).where(and(eq(conversations.id, id), sessionsFor(db, grant))).get()
    // A reply may be lost after creation. Its retry must leave later settings intact.
    const resume = async () => {
      const row = ownedSession(db, grant, projectId, id)
      if (row.agent !== agent || row.worktreeId !== worktreeId || row.topicId !== topicId) throw unauthorized()
      if (!hasMessageReceipt(db, id, clientMessageId, { text, attachmentIds, mentions, skills: [] }, 'send')) {
        await sessions.sendMessage(id, clientMessageId, text, outgoing(), mentions, [])
      }
      return { id }
    }
    if (existing()) return resume()
    const settings = action.action !== 'start' ? mergeSelection(db, runtime, target, action) : target.config
    if (action.action !== 'start') await validateSelection(runtime, target, settings)
    const config = await registry.adapter(agent).resolveDefaults(settings)
    recheck()
    const current = targetOf(db, grant, runtime, action)
    if (existing()) return resume()
    if (action.action !== 'start') {
      const fresh = mergeSelection(db, runtime, current, action)
      if (JSON.stringify(fresh) !== JSON.stringify(settings)) throw refused()
    }
    if (projectId && worktreeId) assertWorktreeBelongs(db, projectId, worktreeId)
    await createConversation(deps, { id, userId, projectId, agent, config, worktreeId, topicId, cardId: null, origin: null,
      workspaceRoot: projectId ? undefined : personalWorkspaceRoot(runtime.config.paths.data),
      firstMessage: { clientMessageId, text, attachments: outgoing(), mentions, skills: [] } })
    return { id }
  }
  const row = db.select({ ...cols, config: conversations.config }).from(conversations).where(and(eq(conversations.id, action.id), sessionsFor(db, grant))).get()
  if (!row || row.projectId !== action.projectId) throw unauthorized()
  const { config, ...session } = row
  // SessionManager applies a pending move before accepting a send. A link to the
  // old project must never deliver a message into the destination.
  const writable = grant.writable && !pendingProjectMove(db, session.id)
  if (action.action === 'send') {
    if (!writable) throw unauthorized()
    if (hasMessageReceipt(db, session.id, action.clientMessageId, { text: action.text, attachmentIds, mentions, skills: [] }, 'send')) return { id: session.id }
    if (action.revision && action.revision !== revision(readStoredConfig('conversation', config))) throw refused()
    await deliverMessage(deps, { id: session.id, archivedAt: null }, { clientMessageId: action.clientMessageId, text: action.text, attachments: outgoing(), mentions }, { origin: 'user', mode: 'send' })
    return { id: session.id }
  }
  const entries = log.latest(session.id, ['message.completed'], 61, { bodies: true, before: action.before })
  // Keep the text a user sees. Never send raw events, tool arguments, reasoning or attachment paths.
  const messages: MachineThread['messages'] = []
  let before: number | null = entries.length > 60 ? entries[59]!.seq : null
  let size = 0
  for (const item of collectHandoffItems(entries.slice(0, 60).reverse()).reverse()) {
    if (item.kind !== 'user' && item.kind !== 'assistant') continue
    const text = item.text.length <= 64_000 ? item.text : item.text.slice(0, 63_999) + '…'
    size += text.length
    if (size > 200_000) { before = messages.at(-1)!.seq; break }
    messages.push({ role: item.kind, seq: item.seq, text })
  }
  const stamp = writable && !action.before ? revision(readStoredConfig('conversation', config)) : undefined
  return { session: summary(session), revision: stamp, messages: messages.reverse(), before, writable, pending: hasPendingMessage(db, session.id) }
}
