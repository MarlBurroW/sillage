import { realpath } from 'node:fs/promises'
import { isAbsolute } from 'node:path'
import type { ClaudeSessionDto } from '@sillage/protocol'
import type { AcpResolvedLaunch } from '../../../acp-agents/service.js'
import { subsystemLogger } from '../../../logging/logger.js'
import { samePath } from '../../paths.js'
import { AgentStartError } from '../../start-error.js'
import { fields, list, text } from '../content.js'
import { AgentStart, startErrorCode } from './handshake.js'
import { withoutContext } from './prompt.js'

/** Sessions offered for import at once, newest first, as for the built-in CLIs. */
const LISTED = 40
const TITLE_CHARS = 120
/** An agent that ignores the cursor gives its first page for ever. */
const MAX_PAGES = 50

/**
 * Sessions the agent keeps for `workspace`, from `session/list`: no prompt is sent. The folder goes
 * with the request, but glm-acp-agent and kimi answer with the sessions of every project, and
 * `session/load` opens any of them from anywhere: only those whose own folder is this one are given.
 */
export async function listAcpSessions(launch: AcpResolvedLaunch, label: string, workspace: string): Promise<ClaudeSessionDto[]> {
  const start = new AgentStart()
  try {
    start.launch(launch, workspace, {})
    await start.initialize()
    const listed = new Map<string, Record<string, unknown>>()
    let cursor: string | null = null
    for (let page = 0; page === 0 || (cursor !== null && page < MAX_PAGES); page++) {
      const answer = fields(await start.call('session/list', { cwd: workspace, ...(cursor === null ? {} : { cursor }) }))
      for (const session of list(answer.sessions)) {
        const id = text(session.sessionId)
        if (id !== null) listed.set(id, session)
      }
      cursor = text(answer.nextCursor)
    }

    const folder = await realFolder(workspace)
    const kept = await Promise.all([...listed].map(async ([sessionId, { cwd, title, updatedAt }]): Promise<ClaudeSessionDto[]> => {
      if (typeof cwd !== 'string' || !isAbsolute(cwd) || !samePath(await realFolder(cwd), folder)) return []
      // One that Sillage began, whose conversation is gone, may be named after all that its first message held.
      const name = start.redact(withoutContext(text(title) ?? '')) || sessionId
      const lastModified = Date.parse(text(updatedAt) ?? '')
      return [{
        sessionId, title: name.length > TITLE_CHARS ? `${name.slice(0, TITLE_CHARS - 1)}…` : name,
        firstPrompt: null, gitBranch: null, lastModified: Number.isNaN(lastModified) ? 0 : lastModified,
      }]
    }))
    return kept.flat().sort((a, b) => b.lastModified - a.lastModified).slice(0, LISTED)
  } catch (error) {
    // The agent may still open sessions: this is no failure of its own, only of the list.
    const failure = await start.failure(error, startErrorCode(error))
    subsystemLogger('acp-sessions').warn({ agent: label, failure }, 'sessions of an added agent not listed')
    throw new AgentStartError(failure.code, label)
  } finally {
    await start.client?.closeAndWait()
  }
}

/** As the agent names it: a folder may be reached through a link. */
const realFolder = (path: string) => realpath(path).catch(() => path)
