import { randomUUID } from 'node:crypto'
import { gitHostSchema, type AgentKind, type SillageEvent } from '@sillage/protocol'
import type { EventLog } from '../events/event-log.js'
import { ghReceivesSillageToken } from '../git-credential/session-env.js'
import type { SessionManager } from '../sessions/session-manager.js'
import { GITHUB_HOST } from './github.js'
import type { GitCredentialStore } from './store.js'
import { Refusal } from '../errors.js'
import { subsystemLogger, type Logger } from '../logging/logger.js'

type Requested = Extract<SillageEvent, { type: 'git.access_requested' }>

/** Beyond this, the explanation belongs in the agent's reply, not on the card. */
const MAX_REASON_CHARS = 300

/** Agent-facing refusals returned verbatim. */
export class GitAccessRefusal extends Refusal {}

/** The open git access request of a conversation, if any. */
export function pendingGitAccess(log: EventLog, conversationId: string): Requested | null {
  const resolved = new Set<string>()
  for (const entry of log.latest(conversationId, ['git.access_requested', 'git.access_resolved'], 20)) {
    const event = entry.event
    if (event.type === 'git.access_resolved') resolved.add(event.requestId)
    else if (event.type === 'git.access_requested' && !resolved.has(event.requestId)) return event
  }
  return null
}

/**
 * Host of a remote as Git access stores it, or a refusal. A token only serves https remotes: an
 * ssh remote (`git@host:owner/repo`, `ssh://`) authenticates with a key, which no card can supply.
 */
export function remoteHost(remote: string): string {
  const value = remote.trim()
  if (/^(ssh:\/\/|git@|[\w.-]+@[\w.-]+:)/i.test(value)) {
    throw new GitAccessRefusal('This remote uses SSH, which authenticates with a key, not a token. Tell the user; switch it to its https address (`git remote set-url`) only if they agree.')
  }
  let url: URL
  try {
    url = new URL(value)
  } catch {
    throw new GitAccessRefusal('`remote` is not a git remote address: give its https URL (`git remote get-url origin`) or the `host`.')
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new GitAccessRefusal('Only https remotes take a token.')
  return url.hostname.toLowerCase()
}

/**
 * Agents asking the user for a forge access token after a git command failed for want of one
 * (`request_git_access`): a push, fetch or clone refused, or a token lacking a scope. A card in the
 * conversation takes the token straight into the account's Git access, which git reads through
 * Sillage's credential helper at its next call; the agent never sees it. Non-blocking, like a
 * sign-in request: the agent ends its turn and learns the answer as a message.
 */
export class GitAccessRequests {
  constructor(
    private readonly log: EventLog,
    private readonly sessions: Pick<SessionManager, 'sendMessage' | 'notifyRequest' | 'releaseRunner'>,
    private readonly credentials: Pick<GitCredentialStore, 'resolve'>,
    /** Whether a session's `gh` takes its token from Git access; depends on the machine, so tests set it. */
    private readonly ghGetsToken: (agent: AgentKind) => boolean = (agent) => ghReceivesSillageToken(agent),
    private readonly logger: Logger = subsystemLogger('git-access'),
  ) {}

  /** `conversation.userId` is the account whose Git access the session's git reads (`sessionGitEnv`). */
  request(conversation: { id: string; userId: string }, payload: Record<string, unknown>): string {
    if (pendingGitAccess(this.log, conversation.id)) {
      throw new GitAccessRefusal('The user is already asked for git access in this conversation. End your turn: their answer arrives as a message.')
    }
    const reason = typeof payload.reason === 'string' ? payload.reason.trim() : ''
    if (reason.length > MAX_REASON_CHARS) throw new GitAccessRefusal(`\`reason\` is limited to ${MAX_REASON_CHARS} characters.`)
    const given = typeof payload.host === 'string' ? payload.host.trim().toLowerCase() : ''
    const remote = typeof payload.remote === 'string' ? payload.remote.trim() : ''
    const raw = given || (remote ? remoteHost(remote) : '')
    if (!raw) throw new GitAccessRefusal('Give the forge `host` (e.g. `github.com`) or the `remote` URL that failed.')
    const parsed = gitHostSchema.safeParse(raw)
    if (!parsed.success) throw new GitAccessRefusal('`host` must be a host name alone, such as `github.com`: no scheme, port or path.')
    const host = parsed.data

    const replace = this.credentials.resolve(conversation.userId, host) !== undefined
    const event: Requested = { type: 'git.access_requested', requestId: randomUUID(), host, reason: reason || null, replace }
    this.log.append(conversation.id, event)
    // Appended outside a runner, so the usual emit path would not notify an absent user.
    this.sessions.notifyRequest(conversation.id, event)
    return [
      `The user is asked, in this conversation, to ${replace ? 'replace their access token' : 'add an access token'} for ${host} in Sillage.`,
      'End your turn now: their answer arrives as a message. Never ask for the token in the conversation, and do not send them to configure git or gh by hand.',
    ].join(' ')
  }

  /**
   * The person answered the card. The route has already stored the token when `added`. `gh` reads
   * no credential helper, only `GH_TOKEN`, set when the CLI starts: when Sillage is what gives it a
   * token, the idle session restarts so the next turn has it too.
   */
  async resolve(conversation: { id: string; agent: AgentKind }, requestId: string, outcome: 'added' | 'dismissed'): Promise<boolean> {
    const pending = pendingGitAccess(this.log, conversation.id)
    if (!pending || pending.requestId !== requestId) return false
    this.log.append(conversation.id, { type: 'git.access_resolved', requestId, outcome })
    const { host } = pending
    let lines: string[]
    if (outcome === 'added') {
      const gh = host === GITHUB_HOST && this.ghGetsToken(conversation.agent)
      const restarted = gh && (await this.sessions.releaseRunner(conversation.id))
      lines = [
        '[Sillage — git access added]',
        '',
        `The user saved their token for ${host} in Sillage. Retry what failed: git asks Sillage for the token at each fetch and push, there is nothing to configure.`,
        ...(gh ? [restarted ? 'Your session restarted so that `gh` receives it too.' : '`gh` receives it at your next session start.'] : []),
        'If git fails the same way again, a credential helper set up on this machine (`gh auth setup-git`, a keychain) may answer before Sillage: tell the user instead of asking again.',
      ]
    } else {
      lines = [
        '[Sillage — git access declined]',
        '',
        `The user will not give a token for ${host} now. Do not ask again for this task: continue without it, or tell them what remains to do by hand.`,
      ]
    }
    try {
      await this.sessions.sendMessage(conversation.id, randomUUID(), lines.join('\n'))
    } catch (err) {
      // The card is resolved and the token stored; a message lost to a stopped session is not a failure.
      this.logger.info({ err, conversationId: conversation.id }, 'agent not told of the answer')
    }
    return true
  }
}
