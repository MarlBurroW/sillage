import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'
import { join } from 'node:path'

/**
 * Writing to the database of a Sillage under test: what no route creates, and dates in the past. The
 * identifiers come from a name, so that an address of one instance is the same on every other.
 */

export const MINUTE = 60_000
export const HOUR = 60 * MINUTE
export const DAY = 24 * HOUR

export function sceneId(name) {
  const hex = createHash('sha256').update(`scene:${name}`).digest('hex')
  return [hex.slice(0, 8), hex.slice(8, 12), `4${hex.slice(13, 16)}`, `8${hex.slice(17, 20)}`, hex.slice(20, 32)].join('-')
}

const column = (key) => key.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`)
const value = (given) => given === undefined ? null
  : typeof given === 'boolean' ? Number(given)
    : given !== null && typeof given === 'object' && !Buffer.isBuffer(given) ? JSON.stringify(given) : given

export function openStore(dataDir) {
  const require = createRequire(join(import.meta.dirname, '../../../apps/server/package.json'))
  const db = new (require('better-sqlite3'))(join(dataDir, 'sillage.db'))
  db.pragma('busy_timeout = 10000')
  db.pragma('foreign_keys = ON')
  return {
    db,
    /** Objects and arrays become JSON, booleans 0 or 1; the columns are named as in the schema's code. */
    insert(table, row) {
      const keys = Object.keys(row)
      try {
        db.prepare(`insert into ${table} (${keys.map((key) => `"${column(key)}"`).join(', ')}) values (${keys.map(() => '?').join(', ')})`).run(...keys.map((key) => value(row[key])))
      } catch (error) {
        throw new Error(`${table}: ${error.message}\n${JSON.stringify(row).slice(0, 400)}`)
      }
      return row
    },
    update(table, id, change, key = 'id') {
      const keys = Object.keys(change)
      db.prepare(`update ${table} set ${keys.map((name) => `"${column(name)}" = ?`).join(', ')} where "${key}" = ?`).run(...keys.map((name) => value(change[name])), id)
    },
    one: (sql, ...args) => db.prepare(sql).get(...args),
    all: (sql, ...args) => db.prepare(sql).all(...args),
    close: () => db.close(),
  }
}

export const CLAUDE = {
  agent: 'claude', model: 'claude-opus-5-6', effort: 'medium', permissionMode: 'manual', additionalDirectories: [], mcpServers: [], sillageMcp: true, strictMcp: false,
}
export const CODEX = {
  agent: 'codex', model: 'gpt-6-codex', reasoningEffort: 'medium', askForApproval: 'on-request', collaborationMode: 'default', sandbox: 'workspace-write',
  networkAccess: '', serviceTier: '', additionalDirectories: [], mcpServers: [], sillageMcp: true,
}
/** What the other CLIs of the demo start with. */
const CONFIGS = {
  claude: CLAUDE, codex: CODEX,
  grok: { agent: 'grok', model: 'grok-test', reasoningEffort: '', permissionMode: 'default', webSearch: true, additionalDirectories: [], mcpServers: [], sillageMcp: true },
  opencode: { agent: 'opencode', model: 'fixture/small', variant: '', primaryAgent: 'build', permissions: {}, additionalDirectories: [], mcpServers: [], sillageMcp: true },
  copilot: { agent: 'copilot', model: 'gpt-6', reasoningEffort: '', autoTier: '', mode: 'agent', allowAll: 'off', additionalDirectories: [], mcpServers: [], sillageMcp: true },
}

/** One exchange as its journal keeps it: enough for the thread, the list's excerpt and the search. */
function exchange({ agent, model, cwd, ask, answer, tool, error, status }) {
  const user = (text, id) => ({ type: 'message.completed', messageId: id, role: 'user', blocks: [{ type: 'text', text }], parentToolCallId: null })
  return [
    { type: 'session.started', agent, agentSessionId: sceneId(`session ${ask}`), model, cwd, tools: [] },
    user(ask, 'user-1'),
    { type: 'turn.started' },
    ...(tool ? [
      { type: 'tool.started', toolCallId: 'tool-1', name: tool.name, input: tool.input, parentToolCallId: null },
      ...(tool.file ? [{ type: 'file.edited', toolCallId: 'tool-1', path: tool.file, action: 'modified' }] : []),
      { type: 'tool.completed', toolCallId: 'tool-1', output: tool.output ?? '', isError: false, durationMs: 640 },
    ] : []),
    ...(answer ? [{ type: 'message.completed', messageId: 'answer-1', role: 'assistant', blocks: [{ type: 'text', text: answer }], parentToolCallId: null }] : []),
    ...(error ? [{ type: 'error', code: 'turn_failed', message: error, recoverable: true }] : []),
    ...(status === 'running' ? [] : [{ type: 'turn.completed', stopReason: error ? 'error' : 'success', outcome: error ? 'failed' : status === 'interrupted' ? 'interrupted' : 'completed', costUsd: 0.04, inputTokens: 1200, outputTokens: 400, cacheCreationTokens: 0, cacheReadTokens: 24_000 }]),
  ]
}

/**
 * A session with its journal. `ago` dates its last word; `unread` leaves the answer to read; what
 * else a row may hold (worktreeId, cardId, topicId, scheduleId, archivedAt, …) is taken as it is.
 */
export function addConversation(store, name, { userId, projectId = null, agent = 'claude', config, model, ask, answer, tool, error, title, cwd = '/', ago = HOUR, status = 'idle', unread = false, position = 50, ...row }) {
  const id = sceneId(name)
  const chosen = config ?? CONFIGS[agent]
  const events = exchange({ agent, model: model ?? chosen.model, cwd, ask, answer, tool, error, status })
  const end = Date.now() - ago
  store.insert('conversations', {
    id, userId, projectId, title: title ?? ask.slice(0, 60), titleSetByUser: true, agent, agentSessionId: sceneId(`cli ${name}`), config: chosen, status,
    model: model ?? chosen.model, lastSeq: events.length, lastNotableSeq: events.length, turnCount: 1, journalBytes: JSON.stringify(events).length,
    contextUsedTokens: 48_000, contextMaxTokens: 200_000, costUsd: 0.04, inputTokens: 1200, outputTokens: 400, position,
    lastExcerpt: (answer ?? ask).slice(0, 160), lastExcerptRole: answer ? 'assistant' : 'user',
    statusChangedAt: end, createdAt: end - 4 * MINUTE, updatedAt: end, ...row,
  })
  for (const [index, event] of events.entries()) {
    store.insert('events', { conversationId: id, seq: index + 1, ts: end - (events.length - index) * 20_000, type: event.type, payload: event })
  }
  store.insert('conversation_reads', { conversationId: id, userId, lastReadSeq: unread ? 2 : events.length, updatedAt: end })
  return id
}
