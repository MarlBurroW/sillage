import { DEFAULT_TERMINAL_READ_LINES, MAX_TERMINAL_READ_LINES, type TerminalDto } from '@sillage/protocol'
import type { ProjectRow } from '@sillage/db'
import { ago } from '../agents/overview.js'
import type { TerminalManager } from '../terminals/terminal-manager.js'
import { tailLines } from '../terminals/screen-text.js'
import { Refusal, type Requester } from './agent-requests-shared.js'

/** A long single line (minified output, a JSON dump) must not fill a model's context alone. */
const MAX_TERMINAL_READ_CHARS = 40_000

/**
 * `list_terminals` and `read_terminal`: the project's panel terminals, read only. The common case
 * is the user's own shell (“look at the error in my terminal”); a project's members already share
 * these terminals, so an agent of the project reads what they read. Agents never type into them:
 * a person's shell is theirs, and agents have their own.
 */
export class TerminalRequests {
  constructor(private readonly terminals?: TerminalManager) {}

  private manager(): TerminalManager {
    if (!this.terminals) throw new Refusal('Terminals are unavailable on this server.')
    return this.terminals
  }

  list(requester: Requester, project: Pick<ProjectRow, 'workspacePath'>): string {
    const terminals = this.manager().list(requester.projectId)
    if (terminals.length === 0) return 'No panel terminal is open in this project.'
    const now = Date.now()
    const rows = terminals.map((terminal) => `- ${describe(terminal, project.workspacePath, now)}`)
    return [`${terminals.length} panel terminal(s), in tab order:`, ...rows, '', 'Read one with read_terminal and its id.'].join('\n')
  }

  async read(requester: Requester, project: Pick<ProjectRow, 'workspacePath'>, payload: Record<string, unknown>): Promise<string> {
    const terminals = this.manager()
    const terminal = this.resolve(requester, payload.terminal)
    const lines = boundedLines(payload.lines)
    const screen = await terminals.output(requester.projectId, terminal.id)
    const { text, omitted } = tailLines(screen.text, lines, MAX_TERMINAL_READ_CHARS)
    const notes = [
      omitted > 0 ? `${omitted} earlier lines not shown${lines < MAX_TERMINAL_READ_LINES ? `, pass \`lines\` (up to ${MAX_TERMINAL_READ_LINES}) for more` : ''}` : null,
      screen.truncated ? 'the terminal keeps its most recent history only, so older output is gone' : null,
    ].filter(Boolean)
    return [
      describe(terminal, project.workspacePath, Date.now()),
      notes.length > 0 ? `Note: ${notes.join('; ')}.` : null,
      'History and screen, colors removed:',
      '```text',
      text || '(empty)',
      '```',
    ].filter((part) => part !== null).join('\n')
  }

  /** By id, or by title when it names exactly one, as the user would (“shell 2”). */
  private resolve(requester: Requester, value: unknown): TerminalDto {
    const wanted = typeof value === 'string' ? value.trim() : ''
    if (!wanted) throw new Refusal('The `terminal` parameter is required: an id or title from list_terminals.')
    const terminals = this.manager().list(requester.projectId)
    const byId = terminals.find((terminal) => terminal.id === wanted)
    if (byId) return byId
    const byTitle = terminals.filter((terminal) => terminal.title.toLowerCase() === wanted.toLowerCase())
    if (byTitle.length === 1) return byTitle[0]!
    if (byTitle.length > 1) throw new Refusal(`Several terminals are titled “${wanted}”: pass the id from list_terminals.`)
    throw new Refusal(`No terminal “${wanted}” in this project: use list_terminals.`)
  }
}

function boundedLines(value: unknown): number {
  if (value === undefined || value === null) return DEFAULT_TERMINAL_READ_LINES
  if (!Number.isInteger(value) || (value as number) < 1 || (value as number) > MAX_TERMINAL_READ_LINES) {
    throw new Refusal(`\`lines\` must be an integer from 1 to ${MAX_TERMINAL_READ_LINES}.`)
  }
  return value as number
}

function describe(terminal: TerminalDto, workspace: string, now: number): string {
  const kind = terminal.actionId ? 'project action terminal' : 'shell'
  const state = terminal.alive
    ? 'running'
    : terminal.interrupted
      ? 'interrupted by a Sillage restart'
      : terminal.exitCode !== null
        ? `ended (exit ${terminal.exitCode})`
        : 'ended'
  const opened = terminal.cwd === workspace ? `the project workspace (${workspace})` : terminal.cwd
  const moved = terminal.currentCwd && terminal.currentCwd !== terminal.cwd ? `, now in ${terminal.currentCwd}` : ''
  return `“${terminal.title}” (${kind}, id ${terminal.id}): ${state}, opened ${ago(terminal.createdAt, now)} in ${opened}${moved}.`
}
