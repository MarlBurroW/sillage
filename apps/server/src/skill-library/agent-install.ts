import { randomUUID } from 'node:crypto'
import { basename } from 'node:path'
import type { ConversationRow, SkillSourceRow } from '@sillage/db'
import {
  SKILL_INSTALL_PREVIEW_CHARS,
  librarySkillScopeSchema,
  skillNameSchema,
  type AnswerSkillInstallBody,
  type LibrarySkillDto,
  type LibrarySkillScope,
  type SillageEvent,
  type SourceSkillPreviewDto,
} from '@sillage/protocol'
import type { Paths } from '../config.js'
import type { EventLog } from '../events/event-log.js'
import { credentialEnv } from '../git-credential/helper.js'
import { badRequest, conflict, forbidden, Refusal } from '../errors.js'
import type { SessionManager } from '../sessions/session-manager.js'
import { searchSkillsSh } from './skills-sh.js'
import { comparableUrl, normalizeSourceUrl, type CatalogEntry, type SkillSources } from './sources.js'
import type { SkillLibrary } from './store.js'
import { subsystemLogger } from '../logging/logger.js'

/**
 * Agent-proposed library skills, on the model of agent-proposed MCP servers (`agents/mcp-install.ts`).
 *
 * `search_skills` looks where the skills page looks: the library, the catalogs of registered
 * sources and skills.sh. `install_skill` reads the skill at a fixed commit and posts it to the
 * conversation; nothing is installed until the user confirms there, and the answer refuses a skill
 * whose content moved since. A skill is instructions the agent will follow and scripts it may run,
 * so the user reads `SKILL.md` before saying yes, not after.
 *
 * Installing follows the scope rule like the skills page: the project owner for the project, an
 * administrator for the instance. Registering a repository not yet known as a source is instance
 * configuration, an administrator's call, exactly as adding a source by hand.
 */

/** Agent-facing rejections returned verbatim. */
export class SkillInstallRefusal extends Refusal {}

const MAX_PURPOSE_CHARS = 300
const MAX_LISTED_FILES = 200
/** Per section of the search answer: enough to choose, short enough for the context. */
const MAX_SEARCH_RESULTS = 10

type RequestedEvent = Extract<SillageEvent, { type: 'skill_install.requested' }>

export interface AgentSkillDeps {
  log: EventLog
  library: SkillLibrary
  sources: SkillSources
  paths: Pick<Paths, 'data' | 'database'>
  /** `skills.library` in the configuration: off, the library reaches no session. */
  enabled: boolean
}

function assertEnabled(deps: AgentSkillDeps): void {
  if (!deps.enabled) throw new SkillInstallRefusal('The Sillage skill library is disabled on this instance.')
}

/** Words of the query found in a name or description; zero means unrelated. */
function score(terms: string[], ...texts: string[]): number {
  const haystack = texts.join(' ').toLowerCase()
  return terms.filter((term) => haystack.includes(term)).length
}

function clip(text: string, max = 160): string {
  const line = text.replace(/\s+/g, ' ').trim()
  return line.length > max ? `${line.slice(0, max)}…` : line
}

/** Searches the library, registered sources and skills.sh, and says how to propose each result. */
export async function searchSkills(deps: AgentSkillDeps, projectId: string | null, query: string): Promise<string> {
  assertEnabled(deps)
  const terms = query.toLowerCase().split(/\s+/).filter(Boolean)
  if (terms.length === 0) throw new SkillInstallRefusal('`query` is required: a few words describing the skill.')

  const ranked = <T>(items: T[], texts: (item: T) => string[]) =>
    items
      .map((item) => ({ item, score: score(terms, ...texts(item)) }))
      .filter((entry) => entry.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, MAX_SEARCH_RESULTS)
      .map((entry) => entry.item)

  const installed = ranked(deps.library.summaries(projectId ? [projectId] : []), (skill) => [skill.name, skill.description])
  const catalog = ranked(
    deps.sources
      .list()
      .filter((source) => source.enabled)
      .flatMap((source) => deps.sources.entries(source).filter((entry) => entry.problem === null).map((entry) => ({ source, entry }))),
    ({ entry }) => [entry.name, entry.description],
  )
  const directory = await searchSkillsSh(query)
  // A skills.sh result already listed from a registered source would only repeat it.
  const known = new Set(catalog.map(({ source, entry }) => `${comparableUrl(source.url)}#${entry.name}`))
  const remote = (directory ?? [])
    .filter((result) => !known.has(`${comparableUrl(normalizeSourceUrl(result.repository).url)}#${result.name}`))
    .slice(0, MAX_SEARCH_RESULTS)

  const lines: string[] = []
  if (installed.length > 0) {
    lines.push('Already in the library (available to this session unless disabled; nothing to install):')
    for (const skill of installed) lines.push(`- ${skill.name}${skill.projectId ? ' (project)' : ' (global)'}${skill.enabled ? '' : ', disabled'}: ${clip(skill.description)}`)
  }
  if (catalog.length > 0) {
    lines.push('', 'In the library sources (propose with install_skill and the repository and path shown):')
    for (const { source, entry } of catalog) {
      lines.push(`- ${entry.name}: ${clip(entry.description)}\n  repository: ${source.url}, path: ${entry.path || '(root)'}${entry.scripts ? ', runs scripts' : ''}`)
    }
  }
  if (remote.length > 0) {
    lines.push('', 'On skills.sh, the public directory (propose with install_skill, repository and skill as shown; an administrator confirms adding the repository):')
    for (const result of remote) lines.push(`- ${result.name} — repository: ${result.repository}, skill: ${result.slug} (${result.installs} installs)`)
  } else if (directory === null) {
    lines.push('', 'skills.sh did not answer; only the library and its sources were searched.')
  }
  if (lines.length === 0) return `No skill matches “${query}”. Try other words, or propose a repository you know with install_skill.`
  return lines.join('\n').trim()
}

/** The latest proposal of a conversation still awaiting an answer, if any. */
export function pendingSkillInstall(log: EventLog, conversationId: string): RequestedEvent | null {
  const entries = log.latest(conversationId, ['skill_install.requested', 'skill_install.resolved'], 20)
  const resolved = new Set<string>()
  for (const entry of entries) {
    const event = entry.event
    if (event.type === 'skill_install.resolved') resolved.add(event.requestId)
    else if (event.type === 'skill_install.requested' && !resolved.has(event.requestId)) return event
  }
  return null
}

/** Picks the skill an agent named in a repository's catalog, or explains what it holds. */
function pickEntry(entries: CatalogEntry[], repository: string, path: string | null, skill: string | null): CatalogEntry {
  const usable = entries.filter((entry) => entry.problem === null)
  const listing = () =>
    usable.slice(0, 30).map((entry) => `${entry.name} (path: ${entry.path || '(root)'})`).join(', ') + (usable.length > 30 ? `, and ${usable.length - 30} more` : '')
  if (usable.length === 0) throw new SkillInstallRefusal(`No readable skill (a folder with a SKILL.md) in ${repository}.`)

  let match: CatalogEntry | undefined
  if (path !== null) {
    const wanted = path.replace(/^\/+|\/+$/g, '')
    match = entries.find((entry) => entry.path === wanted)
  } else if (skill !== null) {
    const wanted = skill.toLowerCase()
    match = entries.find((entry) => entry.name.toLowerCase() === wanted) ?? entries.find((entry) => basename(entry.path).toLowerCase() === wanted)
  } else if (usable.length === 1) {
    match = usable[0]
  } else {
    throw new SkillInstallRefusal(`${repository} holds ${usable.length} skills: name one with \`skill\` or \`path\`. Available: ${listing()}.`)
  }
  if (!match) throw new SkillInstallRefusal(`No such skill in ${repository}. Available: ${listing()}.`)
  if (match.problem === 'skill_name_invalid') throw new SkillInstallRefusal(`The skill at ${match.path || '(root)'} has an invalid name (“${match.name}”) and cannot be installed as is.`)
  if (match.problem) throw new SkillInstallRefusal(`The SKILL.md at ${match.path || '(root)'} cannot be read.`)
  return match
}

/**
 * Reads the requested skill and posts it to the conversation. Returns the text for the agent and
 * the posted event, for notification. Clones with the conversation owner's git credentials, so a
 * private team repository they can read works the same as on the skills page.
 */
export async function proposeSkillInstall(
  deps: AgentSkillDeps,
  conversation: Pick<ConversationRow, 'id' | 'projectId' | 'userId'>,
  payload: Record<string, unknown>,
): Promise<{ text: string; event: RequestedEvent }> {
  assertEnabled(deps)
  const { log, library, sources } = deps
  const text = (key: string) => (typeof payload[key] === 'string' ? (payload[key] as string).trim() : '')

  const repositoryInput = text('repository')
  if (!repositoryInput) throw new SkillInstallRefusal('`repository` is required: `owner/repo` for GitHub (as search_skills shows), or a git URL.')
  // A registered source answers to its URL or name as stored, which search_skills prints; anything
  // else must be a repository URL, never a server path.
  let source = sources.findByUrl(repositoryInput) ?? sources.list().find((row) => row.name === repositoryInput) ?? null
  let remote: { url: string; name: string }
  if (source) {
    remote = { url: source.url, name: source.name }
  } else {
    try {
      remote = normalizeSourceUrl(repositoryInput)
    } catch {
      throw new SkillInstallRefusal('`repository` must be `owner/repo` for GitHub or a git URL (https or ssh); local paths are refused.')
    }
    source = sources.findByUrl(remote.url)
  }

  const scopeInput = payload.scope === undefined ? (conversation.projectId ? 'project' : 'global') : payload.scope
  const parsedScope = librarySkillScopeSchema.safeParse(scopeInput)
  if (!parsedScope.success) throw new SkillInstallRefusal('`scope` must be "project" or "global".')
  const scope = parsedScope.data
  if (scope === 'project' && !conversation.projectId) throw new SkillInstallRefusal('This discussion has no project: only the "global" scope is possible here.')

  const purpose = text('purpose')
  if (purpose.length > MAX_PURPOSE_CHARS) throw new SkillInstallRefusal(`\`purpose\` is limited to ${MAX_PURPOSE_CHARS} characters.`)

  const pending = pendingSkillInstall(log, conversation.id)
  if (pending) {
    throw new SkillInstallRefusal(`A proposal (“${pending.name}”) is already waiting for the user: only one at a time. Wait for their answer, which arrives as a message.`)
  }

  const env = credentialEnv(deps.paths, conversation.userId)
  let entries: CatalogEntry[]
  let commit: string
  let preview: (path: string) => SourceSkillPreviewDto
  let dispose = () => {}
  if (source) {
    // A source never fetched has no catalog yet; filling it is what opening its catalog would do.
    if (!sources.hasCatalog(source.id)) await sources.refresh(source, env)
    const fresh = sources.row(source.id)
    entries = sources.entries(fresh)
    commit = fresh.lastCommit ?? ''
    preview = (path) => sources.preview(fresh, path)
  } else {
    const peek = await sources.peek(remote.url, env)
    entries = peek.entries
    commit = peek.commit
    preview = peek.preview
    dispose = peek.dispose
  }

  try {
    const entry = pickEntry(entries, source?.name ?? remote.name, text('path') || (payload.path === '' ? '' : null), text('skill') || null)
    const name = text('name') || entry.name
    if (!skillNameSchema.safeParse(name).success) {
      throw new SkillInstallRefusal(`“${name}” is not a valid skill name: lowercase letters, digits and hyphens. Pass \`name\` to install it under another one.`)
    }
    const clash = library.nameClash(name, scope, scope === 'project' ? conversation.projectId : null)
    if (clash) {
      const same = source !== null && clash.sourceId === source.id && clash.sourcePath === entry.path
      throw new SkillInstallRefusal(
        same
          ? `This skill is already installed as “${clash.name}” (${clash.scope === 'project' ? 'project' : 'global'}${clash.enabled ? '' : ', disabled'}). Nothing to install.`
          : `A skill named “${name}” is already in the library where this one would be visible. Pass \`name\` to install it under another name, or check with search_skills whether the existing one does the job.`,
      )
    }

    const read = preview(entry.path)
    const event: RequestedEvent = {
      type: 'skill_install.requested',
      requestId: randomUUID(),
      name,
      skill: entry.name,
      description: entry.description,
      repository: source?.name ?? remote.name,
      url: source?.url ?? remote.url,
      sourceId: source?.id ?? null,
      path: entry.path,
      commit,
      hash: entry.hash,
      files: read.files.slice(0, MAX_LISTED_FILES),
      main: read.main.slice(0, SKILL_INSTALL_PREVIEW_CHARS),
      mainTruncated: read.main.length > SKILL_INSTALL_PREVIEW_CHARS,
      scripts: entry.scripts,
      purpose: purpose || null,
      scope,
    }
    log.append(conversation.id, event)

    return {
      event,
      text: [
        `The skill “${name}” from ${event.repository} (commit ${commit.slice(0, 12)}) is shown to the user in this conversation with its SKILL.md and files, for them to install or decline.`,
        'Do not wait for it: end your turn or continue independent work. You will receive a message with the outcome; once installed, the skill reaches this session without a restart.',
        source
          ? 'Installing a project skill takes the project owner, a global one an administrator.'
          : 'This repository is not a library source yet: installing adds it as one, which takes an administrator.',
        'Do not propose it again meanwhile.',
      ].join(' '),
    }
  } finally {
    dispose()
  }
}

export interface SkillInstallAnswerDeps extends AgentSkillDeps {
  sessions: Pick<SessionManager, 'sendMessage'>
}

/**
 * Applies the user's answer. The route has checked that the actor may write the chosen scope;
 * this adds the source when needed (administrators only), verifies the skill is still the one
 * shown, installs it and tells the agent. Returns the installed skill, or null when declined.
 */
export async function answerSkillInstall(
  deps: SkillInstallAnswerDeps,
  conversation: Pick<ConversationRow, 'id' | 'projectId'>,
  request: RequestedEvent,
  body: AnswerSkillInstallBody,
  actor: { id: string; isAdmin: boolean },
): Promise<LibrarySkillDto | null> {
  const { log, library, sources, sessions } = deps

  if (body.decision === 'declined') {
    log.append(conversation.id, { type: 'skill_install.resolved', requestId: request.requestId, decision: 'declined', skillId: null, name: null, scope: null, decidedBy: actor.id })
    await notify(sessions, conversation.id, [
      '[Sillage — skill proposal declined]',
      '',
      `The user declined installing the skill “${request.name}”. Continue without it; do not propose it again unless asked.`,
    ])
    return null
  }

  if (!deps.enabled) throw conflict('skill_library_disabled', 'The skill library is disabled on this instance.')
  if (body.scope === 'project' && !conversation.projectId) {
    throw badRequest('skill_install_no_project', 'This discussion has no project: choose the global scope.')
  }
  const projectId = body.scope === 'project' ? conversation.projectId : null

  // The source the proposal read, or one an administrator registered since for the same repository.
  let source: SkillSourceRow | null = (request.sourceId && sources.list().find((row) => row.id === request.sourceId)) || sources.findByUrl(request.url)
  let created = false
  if (!source) {
    if (!actor.isAdmin) {
      throw forbidden('skill_install_source_admin', 'Installing this skill adds {repository} as a library source, which takes an administrator.', { repository: request.repository })
    }
    source = sources.create({ url: request.url, ref: null, subpath: null })
    created = true
  }

  try {
    if (created || !sources.hasCatalog(source.id)) source = await sources.refresh(source, credentialEnv(deps.paths, actor.id))
    const entry = sources.entry(source, request.path)
    if (entry.hash !== request.hash) {
      throw conflict('skill_install_changed', 'The skill changed in its repository since the agent proposed it. Decline, and ask the agent to propose it again so you can review the new version.')
    }
    const installed = library.install(sources.files(source, request.path), { scope: body.scope, projectId, name: body.name }, actor.id, {
      sourceId: source.id,
      path: entry.path,
      commit: entry.commit,
      hash: entry.hash,
    })

    log.append(conversation.id, {
      type: 'skill_install.resolved',
      requestId: request.requestId,
      decision: 'installed',
      skillId: installed.id,
      name: installed.name,
      scope: body.scope,
      decidedBy: actor.id,
    })
    await notify(sessions, conversation.id, [
      '[Sillage — skill installed]',
      '',
      `The skill “${installed.name}” is installed ${describeScope(body.scope)}${installed.name === request.name ? '' : ` (renamed from “${request.name}”)`}.`,
      'Sillage delivers it to open sessions, this one included: use it by name when the task calls for it. If your CLI does not list it yet, it will after this turn.',
    ])
    return installed
  } catch (err) {
    // A source added only for this skill must not stay behind a failed installation.
    if (created && source) sources.remove(source)
    throw err
  }
}

function describeScope(scope: LibrarySkillScope): string {
  return scope === 'project' ? 'in project scope, for every conversation of this project' : 'in global scope, for every conversation of the instance'
}

async function notify(sessions: SkillInstallAnswerDeps['sessions'], conversationId: string, lines: string[]): Promise<void> {
  try {
    await sessions.sendMessage(conversationId, randomUUID(), lines.join('\n'))
  } catch (err) {
    // The library write already succeeded; a message lost to a stopped session is not a failure.
    subsystemLogger('skills', { conversationId }).info({ err }, 'agent not told of the skill install answer')
  }
}

