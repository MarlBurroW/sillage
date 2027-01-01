/** Sillage MCP server exposes platform knowledge unavailable to CLIs. Each CLI conversation starts without knowledge of previous conversations, whereas Sillage retains their journals and project board; these tools expose that memory and state within the current project. Any session can edit project cards and relations without attachment; notes retain work history while descriptions hold current requirements. Content and relation edits go through the daemon to share interface validation. Inter-session messages are only deposited here: this process holds a database, no runners; the daemon delivers them by steering or waking recipients (`apps/server/src/sessions/session-relay.ts`). Keep this as `.mjs`, like probes, rather than compiled TypeScript: CLIs launch it directly, and excluding it from the server module graph prevents accidental imports from bundling half the app. Its only dependency is existing `better-sqlite3`. Outside the type graph, its copies of protocol constants, its request kinds and its raw SQL are held to the protocol, the daemon and the migrated schema by `test/mcp-parity.test.ts`. Reads use the database directly, read-only, avoiding HTTP tokens and ports; the environment carries scope, never secrets. This is convenience rather than a security boundary because agents already have shell and disk access. Conversation mode is project-scoped and acts as that session. Manual launches without `SILLAGE_MCP_PROJECT` are global (`docs/mcp.md`): tools accept `project`, `list_projects` lists projects, and writes use `SILLAGE_MCP_USER` rather than a session. Session-only messaging, watches and decisions are omitted. */
import { AsyncLocalStorage } from 'node:async_hooks'
import { createInterface } from 'node:readline'
import { randomUUID } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import Database from 'better-sqlite3'

const DB_PATH = process.env.SILLAGE_MCP_DB
/** Global mode: no fixed project; each call names its own (see header). */
const GLOBAL = !process.env.SILLAGE_MCP_PROJECT
/** In-app personal sessions retain their identity while targeting accessible projects. */
const PERSONAL = GLOBAL && process.env.SILLAGE_MCP_PERSONAL === '1'
/** The welcome conversation (card 285): its tools are offered there only. Must match `WELCOME_MCP_ENV` in `agents/mcp-builtin.ts`. */
const WELCOME = PERSONAL && process.env.SILLAGE_MCP_WELCOME === '1'
/** A guided review's reading session (card 361). Must match `REVIEW_MCP_ENV` in `agents/mcp-builtin.ts`. */
const REVIEW = process.env.SILLAGE_MCP_REVIEW === '1'
/** Must match `@sillage/protocol` (`review-guide.ts`). */
const MAX_REVIEW_STEPS = 12
const MAX_REVIEW_EXCERPTS = 8
/** Served project of conversation-mode processes; empty in global mode, where each call names its own. */
const HOME_PROJECT_ID = process.env.SILLAGE_MCP_PROJECT ?? ''
// Keep the reference prefix aligned with packages/protocol/src/session-references.ts.
const sessionReference = (id) => `session:${id}`
/** Exclude from results so agents do not reread themselves and loop. */
const CURRENT_CONVERSATION = process.env.SILLAGE_MCP_CONVERSATION ?? ''
/** Project memory directory shared with Claude automatic memory. In global mode, `SILLAGE_MCP_MEMORY` identifies the memory root (default `memory/` beside the database, like the daemon), and each call selects its project's directory. */
const HOME_MEMORY_DIR = GLOBAL ? '' : (process.env.SILLAGE_MCP_MEMORY ?? '')
const MEMORY_TOOLS = new Set(['read_memory', 'write_memory', 'delete_memory'])
/**
 * Project and memory directory of the tool call being handled. Each call starts from the home
 * ones and may switch to another project (global mode, cross-project tools) for itself only.
 * Held per call rather than in module variables: those forced every call to wait for the previous
 * one, so a 100 s `wait_for_session` stalled unrelated reads, and callers timed out on a healthy
 * server.
 */
const callScopes = new AsyncLocalStorage()
const outsideCalls = { projectId: HOME_PROJECT_ID, memoryDir: HOME_MEMORY_DIR }
function callScope() {
  return callScopes.getStore() ?? outsideCalls
}
const MEMORY_ROOT = GLOBAL && DB_PATH ? (PERSONAL ? process.env.SILLAGE_MCP_MEMORY_ROOT : process.env.SILLAGE_MCP_MEMORY) || join(dirname(DB_PATH), 'memory') : ''
/** Global write identity: configured username or the database's sole account. */
const USER_NAME = process.env.SILLAGE_MCP_USER ?? ''
const API_TOKEN_ID = process.env.SILLAGE_MCP_TOKEN_ID ?? ''
/** Set for an agent an administrator added: it may accept this server and never start it, so the server says that it was. */
const ANNOUNCE = process.env.SILLAGE_MCP_ANNOUNCE === '1'
/**
 * Tools of the families switched off for this session's project (`AgentToolFamily` in
 * `packages/protocol/src/agent-tools.ts`), computed by the daemon so this file needs no copy of the
 * family table. Hidden from `tools/list` and refused if called anyway.
 */
const TOOLS_OFF = new Set((process.env.SILLAGE_MCP_TOOLS_OFF ?? '').split(',').filter(Boolean))
/**
 * Defaults and tool table of the families (`familyTableForMcp()` in `agents/agent-tools.ts`), so a
 * cross-project call honours the target project's switches, not only this session's. Absent
 * outside sessions: external clients are not agents of a project.
 */
const FAMILY_TABLE = (() => {
  try {
    return JSON.parse(process.env.SILLAGE_MCP_TOOL_FAMILIES ?? 'null')
  } catch {
    return null
  }
})()

/** Whether `tool` belongs to a family the project (or, failing a choice, the instance) turned off. Same resolution as `resolveAgentTools`. */
function familyOffIn(projectId, tool) {
  if (!FAMILY_TABLE) return false
  const family = Object.keys(FAMILY_TABLE.tools).find((key) => FAMILY_TABLE.tools[key].includes(tool))
  if (!family) return false
  const parse = (raw) => {
    try {
      const value = JSON.parse(raw ?? '{}')
      return value && typeof value === 'object' ? value : {}
    } catch {
      return {}
    }
  }
  const project = parse(db.prepare('SELECT agent_tools AS value FROM projects WHERE id = ?').get(projectId)?.value)
  const instance = parse(db.prepare("SELECT value FROM app_settings WHERE key = 'agentTools'").get()?.value)
  const choice = typeof project[family] === 'boolean' ? project[family] : typeof instance[family] === 'boolean' ? instance[family] : FAMILY_TABLE.defaults[family]
  return choice === false
}

/** Must match `TOOL_FAMILY_OFF` in `apps/server/src/agents/agent-tools.ts`. */
const TOOL_FAMILY_OFF = "This Sillage tool is turned off for this project. The project owner can turn its family back on from the project page, Agents tab, “Agent tools” (French interface: onglet « Agents », « Outils des agents »); an administrator sets the default under Settings › Agent tools. Tell the user about this setting instead of working around it."
/** Global allowed project IDs, comma-separated; empty means everything visible to the account. API-token allowlist supplied by the HTTP bridge. */
const ALLOWED_PROJECTS = (process.env.SILLAGE_MCP_PROJECTS ?? '').split(',').map((id) => id.trim()).filter(Boolean)

/** Beyond this size, history displaces ongoing work from context. */
const MAX_THREAD_CHARS = 20000

/** Maximum budget share for one message. Use a quarter rather than a low fixed limit: verification sessions sometimes fit entirely in their final message, and tight caps truncated the sought conclusion. A quarter allows reports of thousands of characters without letting one message monopolize long conversations. */
const MAX_MESSAGE_CHARS = Math.floor(MAX_THREAD_CHARS / 4)

/** Must match protocol `builtinAgentSchema`. `tools/list` adds the agents an administrator added (`withAddedAgents`). */
const BUILTIN_AGENTS = ['claude', 'codex', 'opencode', 'grok', 'antigravity', 'copilot']

/** Default `list_sessions` window. Fifteen minutes answers the usual question of who is working now. Wider defaults encourage fetching everything; models seeking today's work can explicitly request twenty-four hours. */
const RECENT_MINUTES = 15

/** Default `find_file_edits` window. Wider than session discovery because uncommitted edits outlive their sessions and provenance is often sought after work stops. Still bounded: journals retain committed edits indefinitely, which no longer explain current tree state and could imply closed sessions are still writing. */
const EDIT_MINUTES = 120

/** Maximum session/file pairs returned; report truncation when reached. */
const EDIT_ROW_LIMIT = 40

/** Readable board column labels. Stored values (`todo`, `in_progress`) are identifiers, not language: raw values would force models to infer that `review` means awaiting human review rather than an agent actively reviewing. */
const COLUMN_LABELS = {
  todo: 'to do',
  in_progress: 'in progress',
  review: 'awaiting review',
  done: 'done',
  abandoned: 'abandoned',
}

/** Beyond this limit, boards cost more context than guidance. Report truncation. */
const CARD_LIMIT = 40

/** Full descriptions may span pages; board lists show previews only. */
const CARD_EXCERPT_CHARS = 160

/** Maximum inter-session message length. Messages enter recipients' context unsolicited during their own work: brief colleague notes rather than reports. Longer content belongs in files or `read_conversation`. */
const MAX_PEER_MESSAGE_CHARS = 4000

/** Feature ids and the offer's sentence limit, matching protocol `FEATURE_IDS` and `MAX_FEATURE_PROPOSAL_REASON_CHARS` (`packages/protocol/src/features.ts`). The daemon revalidates. */
const FEATURE_IDS = ['machines', 'pullRequests', 'benchmarks', 'radio', 'consumption', 'services', 'resources', 'voice', 'news', 'sharing', 'sideQuestion', 'threadGoals', 'handoff', 'compact', 'mcp', 'skills', 'board', 'schedules', 'previews', 'agentBrowser', 'git', 'backgroundAgents', 'terminals', 'worktrees', 'usageResume', 'restartResume', 'pullRequestWatch', 'phoneNotifications', 'userBrowser']
const MAX_FEATURE_PROPOSAL_REASON_CHARS = 300

/** Keep these options in sync with packages/protocol/src/pull-request-watch.ts. */
const PR_WATCH_EVENTS = ['failed', 'conflict', 'changesRequested', 'comment', 'inline', 'approved', 'passed', 'dequeued', 'merged', 'closed']
const PR_WATCH_AUTONOMY = ['analyze', 'edit', 'push', 'merge']
const PR_WATCH_REACTIONS = ['ignore', 'notify', 'wake']

/** Project action limits matching protocol `MAX_ACTION_LABEL_CHARS`, `MAX_ACTION_COMMAND_CHARS`, `DEFAULT_ACTION_OUTPUT_LINES`, `MAX_ACTION_OUTPUT_LINES` and `MAX_ACTION_OUTPUT_WAIT_SECONDS` (`packages/protocol/src/actions.ts`). The daemon revalidates; these inform tool descriptions and the request deadline. */
const MAX_ACTION_LABEL_CHARS = 60
const MAX_ACTION_COMMAND_CHARS = 4000
const DEFAULT_ACTION_OUTPUT_LINES = 100
const MAX_ACTION_OUTPUT_LINES = 500
const MAX_ACTION_OUTPUT_WAIT_SECONDS = 45

/** `read_terminal` bounds matching protocol `DEFAULT_TERMINAL_READ_LINES` and `MAX_TERMINAL_READ_LINES` (`packages/protocol/src/terminal.ts`). The daemon revalidates. */
const DEFAULT_TERMINAL_READ_LINES = 100
const MAX_TERMINAL_READ_LINES = 500

/** How long tools wait for daemon request processing. Session starts launch CLIs and sometimes worktrees, usually seconds but longer under load. After this timeout, report that processing continues rather than remain suspended. */
const REQUEST_WAIT_MS = {
  rename_session: 15000,
  set_topic: 15000,
  // Lists listening ports like the Services page.
  describe_preview: 15000,
  create_project: 30000,
  delete_project: 60000,
  continue_in_project: 60000,
  move_session: 15000,
  find_files: 60000,
  write_personal_memory: 15000,
  delete_personal_memory: 15000,
  start_session: 90000,
  create_card: 15000,
  update_card: 15000,
  link_cards: 15000,
  unlink_cards: 15000,
  attach_card: 15000,
  detach_card: 15000,
  // Cold catalogs boot one CLI each; Windows startups are slow. The daemon keeps probing after this wait, so a retry finds warm caches.
  list_models: 60000,
  schedule_task: 30000,
  list_schedules: 15000,
  update_schedule: 30000,
  // Opens the run's session before answering.
  run_schedule: 60000,
  register_action: 15000,
  remove_action: 20000,
  // Start a systemd unit, then wait to confirm it stays running.
  run_action: 30000,
  // Covers the longest `wait` plus the reply.
  read_action_output: (MAX_ACTION_OUTPUT_WAIT_SECONDS + 10) * 1000,
  list_terminals: 15000,
  read_terminal: 15000,
  create_automation: 30000,
  request_decision: 15000,
  withdraw_decision: 15000,
  // Reads and copies up to five files of 10 MB from the session's tree.
  notify_user: 30000,
  install_mcp_server: 15000,
  offer_user_browser: 15000,
  propose_feature: 15000,
  list_browser_profiles: 15000,
  use_browser_profile: 15000,
  // Opening the page may start the conversation's browser first.
  request_browser_signin: 30000,
  request_git_access: 15000,
  show_welcome_card: 15000,
  apply_user_setting: 15000,
  show_interface: 15000,
  // skills.sh answers within its own 8 s timeout.
  search_skills: 20000,
  // A proposal shallow-clones the repository; Codex gives up on a tool call after 60 s by default.
  install_skill: 60000,
  message_session: 20000,
  steer_session: 20000,
  interrupt_session: 20000,
  reply_session: 20000,
  // `git worktree add` checks out the whole tree, taking seconds for large repositories.
  create_worktree: 60000,
  read_review_change: 30000,
  publish_review_guide: 60000,
  mcp_started: 15000,
  watch_pull_request: 15000,
  list_pull_request_watches: 15000,
  update_pull_request_watch: 15000,
  get_pull_request_watch_settings: 15000,
  update_pull_request_watch_settings: 15000,
  attach_project_folder: 15000,
  set_project_image: 15000,
  // The first progress assessment launches several Git commands per tree.
  list_worktrees: 30000,
  // Stops services in the tree, then `git worktree remove` deletes it file by file.
  remove_worktree: 60000,
}

/** Maximum wait_for_session timeout, below the HTTP bridge's two-minute limit. */
const MAX_WAIT_SECONDS = 100
const WAIT_POLL_MS = 1000

const REQUEST_POLL_MS = 200
/** Tests shorten every wait to exercise what happens when the caller gives up. */
const REQUEST_WAIT_OVERRIDE_MS = Number(process.env.SILLAGE_MCP_REQUEST_WAIT_MS) || null

/** Must match `MAX_LAUNCH_PROMPT_CHARS` in `agent-requests.ts`. */
const MAX_LAUNCH_PROMPT_CHARS = 20000

/** Must match protocol `MAX_SESSION_TITLE_CHARS` in session-title.ts. */
const MAX_SESSION_TITLE_CHARS = 60

/** Must match protocol `MAX_PREVIEW_TITLE_CHARS` in previews.ts. */
const MAX_PREVIEW_TITLE_CHARS = 60

/** Scheduled task limits matching protocol `MAX_SCHEDULE_PROMPT_CHARS`, `DEFAULT_SCHEDULE_DURATION_MINUTES` and `MIN_AGENT_SCHEDULE_MINUTES` in `apps/server/src/sessions/agent-requests.ts`. The daemon revalidates; these only inform descriptions. */
const MAX_SCHEDULE_PROMPT_CHARS = 20000
const DEFAULT_SCHEDULE_DURATION_MINUTES = 30
const MIN_AGENT_SCHEDULE_MINUTES = 15
/** Pre-turn checks matching protocol `CHECK_SKIP_EXIT_CODE`, `CHECK_NOTIFY_EXIT_CODE`, `MAX_CHECK_SCRIPT_CHARS` and `DEFAULT_CHECK_TIMEOUT_SECONDS`. */
const CHECK_SKIP_EXIT_CODE = 10
const CHECK_NOTIFY_EXIT_CODE = 11
const MAX_CHECK_SCRIPT_CHARS = 20000
const DEFAULT_CHECK_TIMEOUT_SECONDS = 120
/** `notify_user` limits matching protocol `NOTIFICATION_MAX_*`. The daemon revalidates; these inform descriptions and early refusals. */
const NOTIFICATION_MAX_TITLE_CHARS = 80
const NOTIFICATION_MAX_BODY_CHARS = 300
const NOTIFICATION_MAX_MARKDOWN_CHARS = 10000
const NOTIFICATION_MAX_ATTACHMENTS = 5
const NOTIFICATION_MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024
const NOTIFICATION_MAX_LINKS = 3
const NOTIFICATION_MAX_RUN_BUTTONS = 2
const NOTIFICATION_MAX_BUTTON_CHARS = 40

/** Most recent messages returned by read_session_messages. */
const PEER_HISTORY_LIMIT = 20

/** Relay safeguards informing senders immediately when messages will be held. Must match `apps/server/src/sessions/session-relay.ts`, the authoritative decision maker, which this standalone module cannot import. */
const MAX_HOPS = 6
const WAKES_PER_HOUR = 6

/** SILLAGE.md section limit matching protocol `MAX_INSTRUCTIONS_CHARS`. */
const MAX_INSTRUCTIONS_CHARS = 40000

/** Project memory constants must match protocol `memoryFileSchema`, `MEMORY_INDEX_FILE`, `MAX_MEMORY_FILE_CHARS` and `apps/server/src/memory/store.ts`. */
const MEMORY_INDEX = 'MEMORY.md'
const MEMORY_FILE_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,120}\.md$/
const MAX_MEMORY_FILE_CHARS = 100000

/** Must match protocol `REPO_INSTRUCTION_FILES`. */
const REPO_INSTRUCTION_FILES = ['AGENTS.md', 'CLAUDE.md']
/** Must match protocol `PERSONAL_INSTRUCTIONS_PREFIX`: an account's personal SILLAGE.md row is `user:<id>`. */
const PERSONAL_INSTRUCTIONS_PREFIX = 'user:'

const log = (msg) => process.stderr.write(`[sillage-mcp] ${msg}\n`)
const send = (payload) => process.stdout.write(`${JSON.stringify(payload)}\n`)

if (!DB_PATH) {
  log('SILLAGE_MCP_DB is required')
  process.exit(1)
}

const db = new Database(DB_PATH, { readonly: true, fileMustExist: true })

/** Global account resolved at startup from the environment or the database's sole account, covering most instances. Without one, cards and sessions have no author; fail immediately rather than reject every write later. */
const USER = GLOBAL ? resolveUser() : null
function resolveUser() {
  const columns = 'id, username, display_name AS displayName, is_admin AS admin'
  if (PERSONAL) {
    const session = db.prepare('SELECT user_id FROM conversations WHERE id = ? AND project_id IS NULL').get(CURRENT_CONVERSATION)
    const user = session && db.prepare(`SELECT ${columns} FROM users WHERE id = ?`).get(session.user_id)
    if (!user) { log('Personal session identity is missing or invalid'); process.exit(1) }
    return user
  }
  if (USER_NAME) {
    const row = db.prepare(`SELECT ${columns} FROM users WHERE username = ?`).get(USER_NAME)
    if (!row) {
      log(`no account “${USER_NAME}” (SILLAGE_MCP_USER)`)
      process.exit(1)
    }
    return row
  }
  const rows = db.prepare(`SELECT ${columns} FROM users ORDER BY created_at LIMIT 2`).all()
  if (rows.length !== 1) {
    log(rows.length === 0 ? 'no account in the database' : 'multiple accounts: SILLAGE_MCP_USER must select one')
    process.exit(1)
  }
  return rows[0]
}

/** Write connection opened lazily and retained. Separate from the read-only connection: almost all tools observe and only one writes. Two handles expose this asymmetry and prevent faulty reads from mutating data. Set `busy_timeout` because the daemon continuously journals while agents work; without waiting, card notes fail on the first overlap. Match server connection settings in `packages/db`. */
let writable = null
function writeDb() {
  if (!writable) {
    writable = new Database(DB_PATH, { fileMustExist: true })
    writable.pragma('busy_timeout = 5000')
    writable.pragma('foreign_keys = ON')
  }
  return writable
}

/** Must match TOPIC_NAME_MAX and NO_TOPIC in @sillage/protocol (`packages/protocol/src/topics.ts`). */
const MAX_TOPIC_NAME_CHARS = 60
const NO_TOPIC = '@none'

/** Shared by start_session, create_card and update_card; `fallback` says what omitting it does. */
function topicParam(fallback) {
  return {
    type: 'string',
    maxLength: MAX_TOPIC_NAME_CHARS,
    description: `Topic, a named group of sessions and cards in the session list: an existing topic name (case-insensitive; your startup context lists them), a new name to create one only when none fits, or \`${NO_TOPIC}\` for no topic. ${fallback}`,
  }
}

/** Shared by create_card and update_card. Limits must match CARD_TAG_NAME_MAX and CARD_TAGS_PER_CARD_MAX in @sillage/protocol. */
const TAGS_PARAM = {
  type: 'array',
  items: { type: 'string' },
  description:
    "Tag names classifying the card (at most 8, each at most 40 characters); replaces the card's full set, an empty list clears it. Reuse the catalog listed by list_cards, matching each tag's description; names match regardless of case. A new name creates a tag when the project allows it: do so only when no existing tag fits, with a short lowercase name.",
}

// Codex asks before each unmarked call in on-request mode. Only annotate tools without side
// effects: read_session_messages, for example, marks messages delivered.
const TOOLS = [
  {
    name: 'move_session',
    description: 'Move this same session to an existing project when the user identifies the correct project after starting in the wrong one. Keep its ID and full conversation history. Give the exact project name or ID; use list_projects to find it. The move happens after this turn and background work finish: after success, finish your turn and let the user continue here. The next turn uses the destination directory, instructions, memory, skills and MCP tools, with selected past messages as context and the full journal available through read_conversation. Files and project memory stay where they are. Moving to a shared project makes the conversation visible there. Do not create another session.',
    inputSchema: { type: 'object', properties: { project: { type: 'string', description: 'Exact destination project name or ID.' } }, required: ['project'], additionalProperties: false },
  },
  {
    name: 'rename_session',
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    description:
      "Give your own session a short, descriptive title for the sidebar. Do this once you understand the request: use 3 to 6 words in the user's language, naming the concrete subject (for example “Sidebar redesign”), without a preamble or progress report. Change it only if the main subject changes. A title manually chosen by the user takes priority: if Sillage preserves it, do not retry. Cannot rename another session.",
    inputSchema: {
      type: 'object',
      properties: { title: { type: 'string', minLength: 1, maxLength: MAX_SESSION_TITLE_CHARS, description: `Single-line title, at most ${MAX_SESSION_TITLE_CHARS} characters.` } },
      required: ['title'],
      additionalProperties: false,
    },
  },
  {
    name: 'set_topic',
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    description:
      `File your own session under a topic of this project: topics group sessions and cards by subject in the session list. Use it when the user asks you to file or move this session, not on your own initiative. Reuse an existing topic, as listed in your startup context; a new name creates one. \`${NO_TOPIC}\` takes the session out of every topic. Cannot file another session.`,
    inputSchema: {
      type: 'object',
      properties: { topic: { type: 'string', minLength: 1, maxLength: MAX_TOPIC_NAME_CHARS, description: `Topic name, case-insensitive, or \`${NO_TOPIC}\`.` } },
      required: ['topic'],
      additionalProperties: false,
    },
  },
  {
    name: 'describe_preview',
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    description:
      "Show the user a dev server you started: the thread gets a card with your title, the address and a button to open the preview. Call it when you have something for the user to look at or try (a web app, a page, a mockup, a demo), with a title saying what it is and, when one page matters, its `path`. Servers you do not present get no card; they stay in the Preview tab. So do not call it for test instances, fixtures, APIs or workers. Call it again with a new `path` when the page to look at changes, or with `show: false` to take the card away. You may call it right after starting the server, before it listens. Omitted fields keep their previous value.",
    inputSchema: {
      type: 'object',
      properties: {
        port: { type: 'integer', minimum: 1, maximum: 65535, description: 'Port the server listens on.' },
        title: { type: 'string', minLength: 1, maxLength: MAX_PREVIEW_TITLE_CHARS, description: `What the user will see, in their language, at most ${MAX_PREVIEW_TITLE_CHARS} characters, e.g. “Mockup of the new sidebar”.` },
        path: { type: 'string', maxLength: 500, description: 'Page to open, from the root of the app, e.g. `/settings/profile` or `/demo?theme=dark`. `/` goes back to the root.' },
        show: { type: 'boolean', description: 'false takes the card away from the thread.' },
      },
      required: ['port'],
      additionalProperties: false,
    },
  },
  {
    name: 'search_history',
    annotations: { readOnlyHint: true },
    description:
      "Search past Sillage conversations in this project across CLIs. Returns conversations with excerpts, not their full contents; use read_conversation to read one. Call before concluding that a topic is new, when a decision may already exist, a bug seems familiar, or the user refers to earlier work.",
    inputSchema: {
      type: 'object',
      properties: {
        query: {
          type: 'string',
          description: 'Words to search for. Full-text search over message bodies.',
        },
        limit: {
          type: 'integer',
          description: 'Maximum conversations returned. Defaults to 10, at most 50.',
        },
      },
      required: ['query'],
    },
  },
  {
    name: 'read_conversation',
    annotations: { readOnlyHint: true },
    description:
      "Read a past conversation in this project using the `id` returned by search_history. Returns user and agent messages without tool calls. For a thread too long to fit, returns the initial request and the end, stating how many messages were omitted and how to read them.",
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'Sillage identifier or session:<id> reference returned by search_history or list_sessions, including archived sessions.' },
        before: {
          type: 'integer',
          description:
            "Read earlier messages: returns the slice before this message number, as reported by a previous call. Omit to read the initial request and the end.",
        },
      },
      required: ['id'],
    },
  },
  {
    name: 'work_log',
    description:
      "Account work log for a date range: per day and per project, your sessions with their active time, card and branch, from the session journals. Use for timesheets, reports or remembering what you worked on. Active time adds up journal activity with pauses of more than 5 minutes left out: an estimate of time spent, not billing truth. Omit project for every project this session can reach. Read a session with read_conversation for detail.",
    inputSchema: {
      type: 'object',
      properties: {
        from: { type: 'string', description: 'First day, YYYY-MM-DD, in the server time zone. Defaults to 6 days before `to`.' },
        to: { type: 'string', description: 'Last day included, YYYY-MM-DD. Defaults to today.' },
      },
    },
    annotations: { readOnlyHint: true },
  },
  {
    name: 'list_sessions',
    annotations: { readOnlyHint: true },
    description:
      "List conversations in this project that are working now or worked recently, with their worktree, branch and modified file count. Call before starting work to check whether another session is already handling it, and before manipulating the Git working tree: another conversation may have left it on its own branch.",
    inputSchema: {
      type: 'object',
      properties: {
        within_minutes: {
          type: 'integer',
          description:
            "Recent activity window in minutes. Defaults to 15. Use 1440 for the day's work. Currently working conversations are returned regardless of this window.",
        },
      },
    },
  },
  {
    name: 'find_file_edits',
    annotations: { readOnlyHint: true },
    description:
      "Find which other session edited a file and what it is doing now. Call when you find changes you did not make, before reverting or working around them or abandoning your turn: they often come from a session working in the same tree, and the result says whether it is still active. Without `path`, returns files recently edited by other sessions in the same tree.",
    inputSchema: {
      type: 'object',
      properties: {
        path: {
          type: 'string',
          description:
            "File path relative to the working directory. If no exact match exists, returns a same-named file elsewhere with its actual path. Omit to see all recently edited files.",
        },
        within_minutes: {
          type: 'integer',
          description:
            "Search window in minutes. Defaults to 120. Expand if unexplained changes exist but the result is empty: edits remain in the journal indefinitely, but yesterday's edits usually no longer explain the working tree.",
        },
      },
    },
  },
  {
    name: 'list_cards',
    annotations: { readOnlyHint: true },
    description:
      "List this project's board: cards representing work to do, in progress, awaiting review or done. A card survives the conversations working on it and can have several. Call before starting a new topic to check for an existing card, and when the user cites a card (`card:12`). Cite a card as `card:12` in replies and descriptions: Sillage shows it as a link to the card. A bare `#12` is never a card: keep it for the repository's pull requests and issues. Returns a summary per card with its tags, and the project's tag catalog with what each tag means; use read_card for full descriptions.",
    inputSchema: {
      type: 'object',
      properties: {
        column: {
          type: 'string',
          enum: ['todo', 'in_progress', 'review', 'done', 'abandoned'],
          description:
            "Return only this column. Omit for the whole board, including done and abandoned cards.",
        },
        tag: {
          type: 'string',
          description: 'Return only cards carrying this tag (name, case-insensitive).',
        },
        cursor: { type: 'integer', minimum: 0, description: 'Continue from the cursor returned by the previous page, with the same project, column and tag.' },
        limit: { type: 'integer', minimum: 1, maximum: CARD_LIMIT, description: `Cards per page (default and maximum ${CARD_LIMIT}).` },
      },
    },
  },
  {
    name: 'read_card',
    annotations: { readOnlyHint: true },
    description:
      "Read a project card in full: description, attachments with local paths, column, sessions that worked on it and referring cards. Call before starting work on an assigned or cited card: its description states expectations, and previous sessions show what has been tried. Use move_card to change its column.",
    inputSchema: {
      type: 'object',
      properties: {
        number: {
          type: 'integer',
          description: "Card number, as written after `#`.",
        },
      },
      required: ['number'],
    },
  },
  {
    name: 'add_card_note',
    description:
      "Add a note to any card in this project; attachment to the card is not required. Leave later sessions information they cannot rediscover: work completed and current state, failed attempts and why, decisions or constraints found in the code. Call when finishing work and before a long interruption. Do not duplicate repository content or `git log`: useful notes save time at the next session's start. Notes are appended, not deleted; use update_card to change the title or description.",
    inputSchema: {
      type: 'object',
      properties: {
        number: { type: 'integer', description: 'Project card number. Omit for this conversation\'s card.' },
        body: {
          type: 'string',
          description:
            "Note in Markdown. A few sentences or a short list, not a report: later sessions read it in full at startup.",
        },
        github: {
          type: 'boolean',
          description:
            "For a card tracking a GitHub issue (shown by read_card), also publish the note as an issue comment, visible to everyone if the repository is public. Sillage adds your invisible session marker and the board signature if configured. Notes stay local by default.",
        },
      },
      required: ['body'],
    },
  },
  {
    name: 'move_card',
    description:
      "Change the column of any project card; attachment is not required. Move cards affected by your work to review when ready for a person to check. Set done or abandoned only when the user asks: they decide when work is closed. The move is recorded in card activity. For cards tracking a GitHub issue, Sillage synchronizes the column through labels, closing or reopening.",
    inputSchema: {
      type: 'object',
      properties: {
        number: {
          type: 'integer',
          description: "Card number as written after `#`. Omit for this conversation's card.",
        },
        column: {
          type: 'string',
          enum: ['todo', 'in_progress', 'review', 'done', 'abandoned'],
          description: 'Destination column: todo, in_progress, review (awaiting human review), done, abandoned.',
        },
        reason: {
          type: 'string',
          description: "Optional one-sentence reason, added to the activity entry.",
        },
      },
      required: ['column'],
    },
  },
  ...['link_cards', 'unlink_cards'].map((name) => ({
    name,
    description: `${name === 'link_cards' ? 'Add' : 'Remove'} an explicit relation between two project cards; attachment is not required. Direction runs from number to target: blocks, blocked_by, related, duplicates, duplicated_by, parent (contains target as a sub-ticket), child (is a sub-ticket of target), replaces, replaced_by. The inverse link appears automatically. Relations stay local to Sillage, without column changes or GitHub synchronization. Read cards before changing their relations.`,
    inputSchema: {
      type: 'object',
      properties: {
        number: { type: 'integer', description: 'Source card number in this project.' },
        target: { type: 'integer', description: 'Target card number in the same project.' },
        // Must match cardRelationKindSchema in @sillage/protocol.
        kind: { type: 'string', enum: ['blocks', 'blocked_by', 'related', 'duplicates', 'duplicated_by', 'parent', 'child', 'replaces', 'replaced_by'] },
      },
      required: ['number', 'target', 'kind'],
    },
  })),
  {
    name: 'attach_card',
    description:
      "Attach this session to a project card when you start working on it and the session is not attached yet, for instance when the user asks you to handle `card:12` here. The board counts attached sessions as work on the card, and the user sees the card on this session in the session list and header; merely citing `card:12` does not attach. A todo card moves to in progress. A session handles one card at a time: attaching replaces the previous card. Not needed for sessions started from a card.",
    inputSchema: {
      type: 'object',
      properties: {
        number: { type: 'integer', description: 'Card number, as written after `#`.' },
      },
      required: ['number'],
    },
  },
  {
    name: 'detach_card',
    description:
      "Detach this session from its card, when it was attached by mistake or the work moved elsewhere. The card keeps its column and notes; use move_card separately if its state should change.",
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'update_card',
    description:
      "Edit the title, description or tags of any card in this project; attachment is not required. Read the card first to preserve useful information. The supplied description replaces the full text; an empty string clears it. Changes to GitHub-linked cards are also synchronized to the issue; tags stay local to Sillage. Use add_card_note for notes and move_card to change columns.",
    inputSchema: {
      type: 'object',
      properties: {
        number: { type: 'integer', description: 'Card number in this project.' },
        title: { type: 'string', description: 'New nonempty title (at most 200 characters).' },
        description: { type: 'string', description: 'New full description in Markdown (at most 20,000 characters).' },
        tags: TAGS_PARAM,
        topic: topicParam('Omit to keep the current one.'),
      },
      required: ['number'],
    },
  },
  {
    name: 'create_card',
    description:
      "Create a card in this project's todo column to retain work outside this conversation's scope: a bug, technical debt or a follow-up mentioned by the user. This is the default for discoveries you make yourself; start a session with start_session only when the user asks. Call list_cards first to avoid duplicates. Use update_card to extend an existing card and move_card to change columns.",
    inputSchema: {
      type: 'object',
      properties: {
        title: {
          type: 'string',
          description: 'Short ticket-style title: what needs doing, not what was observed.',
        },
        description: {
          type: 'string',
          description:
            "Markdown description understandable without this thread: symptoms, relevant files and lines, reproduction steps and a possible fix. Use `card:12` to cite another card; `#12` stays plain text.",
        },
        tags: TAGS_PARAM,
        topic: topicParam('Omit to file it under your own session\'s topic.'),
        github: {
          type: 'boolean',
          description:
            "Only for boards linked to GitHub (reported by list_cards): true publishes an issue, visible to everyone if the repository is public; false keeps the card local. If omitted, the board setting applies, as shown by list_cards. Force true only at the user's request; write public issues for outsiders, without internal details.",
        },
      },
      required: ['title'],
    },
  },
  {
    name: 'request_decision',
    description:
      "Request a user decision without waiting for the answer. Only for autonomous sessions (scheduled tasks, automations, board maintenance) whose source allows it. Use when instructed to ask or when a choice exceeds your instructions; otherwise decide yourself. The request appears in Decisions and notifies the user. Then end your turn or continue independent work; the reply arrives as a message. Only one pending request at a time.",
    inputSchema: {
      type: 'object',
      properties: {
        question: { type: 'string', description: 'Short, self-contained question (at most 300 characters).' },
        context: {
          type: 'string',
          description: "Context needed to decide, in Markdown: findings, links (PR, issue, files), and consequences of each choice.",
        },
        options: {
          type: 'array',
          items: { type: 'string' },
          description: '2 to 6 short suggested answers. A free-text answer is always available.',
        },
        default: { type: 'string', description: "Choice applied if nobody answers in time; must exactly match one of `options`." },
        expires_in_hours: {
          type: 'number',
          description: "Response deadline in hours, bounded by the source's maximum, which applies when omitted.",
        },
      },
      required: ['question'],
    },
  },
  {
    name: 'withdraw_decision',
    description:
      "Withdraw your pending decision request when it no longer applies, for example because the situation changed or you found the answer elsewhere.",
    inputSchema: {
      type: 'object',
      properties: { reason: { type: 'string', description: 'One-sentence reason shown to the user in history.' } },
    },
  },
  {
    name: 'notify_user',
    description:
      `Tell the user something worth their attention, as a notification they keep: a result, a file your run produced, something that changed. Only for autonomous sessions (scheduled tasks, automations, board maintenance); a person reading this thread sees your reply instead. It reaches the account that owns the task or the board as a toast, a push on their devices, a row in Activity and an entry in their notification history. One notification per run, so put everything in it. \`files\` are copied from your working directory and stay with the notification: the user opens them in one click. To get a choice back instead, use request_decision when it is offered.`,
    inputSchema: {
      type: 'object',
      properties: {
        title: { type: 'string', maxLength: NOTIFICATION_MAX_TITLE_CHARS, description: `One line: what happened, such as “Extension published on the Chrome Web Store” (at most ${NOTIFICATION_MAX_TITLE_CHARS} characters).` },
        body: { type: 'string', maxLength: NOTIFICATION_MAX_BODY_CHARS, description: `One or two plain sentences, shown in the toast and the push (at most ${NOTIFICATION_MAX_BODY_CHARS} characters).` },
        details: { type: 'string', maxLength: NOTIFICATION_MAX_MARKDOWN_CHARS, description: `Optional Markdown shown under the body in the history: findings, lists, links. Cite cards as card:12 and sessions as session:<id> (at most ${NOTIFICATION_MAX_MARKDOWN_CHARS} characters).` },
        files: {
          type: 'array',
          items: { type: 'string' },
          maxItems: NOTIFICATION_MAX_ATTACHMENTS,
          description: `Paths relative to your working directory: reports, built files, screenshots (at most ${NOTIFICATION_MAX_ATTACHMENTS}, ${NOTIFICATION_MAX_ATTACHMENT_BYTES / 1024 / 1024} MB each). Copy a file into your working directory first if it lives elsewhere.`,
        },
        links: {
          type: 'array',
          maxItems: NOTIFICATION_MAX_LINKS,
          description: `Buttons opening a page (at most ${NOTIFICATION_MAX_LINKS}): an https:// address or a Sillage path starting with /.`,
          items: {
            type: 'object',
            properties: {
              label: { type: 'string', maxLength: NOTIFICATION_MAX_BUTTON_CHARS, description: 'Button text, a few words.' },
              url: { type: 'string', description: 'https:// address or Sillage path.' },
            },
            required: ['label', 'url'],
          },
        },
        actions: {
          type: 'array',
          maxItems: NOTIFICATION_MAX_RUN_BUTTONS,
          description: `Buttons running one of this project's actions the user already approved, such as a deploy (at most ${NOTIFICATION_MAX_RUN_BUTTONS}); list_actions gives their IDs. The click runs it in your working tree.`,
          items: {
            type: 'object',
            properties: {
              action: { type: 'string', description: 'Project action ID.' },
              label: { type: 'string', maxLength: NOTIFICATION_MAX_BUTTON_CHARS, description: "Button text; the action's own label when omitted." },
            },
            required: ['action'],
          },
        },
      },
      required: ['title', 'body'],
    },
  },
  {
    name: 'update_issue',
    description:
      "Close or reopen the GitHub issue tracked by a project card; attachment is not required. Closing as completed moves the card to done, not_planned to abandoned, and reopening to todo. Sillage applies the change on GitHub within seconds. Refused for local cards.",
    inputSchema: {
      type: 'object',
      properties: {
        number: { type: 'integer', description: 'Project card number. Omit for this conversation\'s card.' },
        state: { type: 'string', enum: ['closed', 'open'], description: 'closed to close, open to reopen.' },
        reason: {
          type: 'string',
          enum: ['completed', 'not_planned'],
          description: 'When closing: completed (default) or not_planned.',
        },
      },
      required: ['state'],
    },
  },
  {
    name: 'list_actions',
    annotations: { readOnlyHint: true },
    description:
      "List project actions: buttons in Sillage's Actions panel that run a command (development server, tests, seed). Returns each action's ID, kind, command and user approval status. Call before register_action to update an existing button instead of creating a duplicate.",
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'register_action',
    description:
      `Create or update a project action: a one-click button in Sillage's Actions menu that runs a command in the worktree of the conversation where the user clicks. Users rarely write one themselves: propose one without waiting to be asked when your work shows a command they will want to rerun (development server, test suite, type check or lint, database seed, debug script), using the project's real commands rather than one-off ones. Check list_actions first and update an existing action instead of duplicating it. Then tell the user in one sentence what the button does: they review its command in the conversation before the first run. Two kinds: \`service\` runs continuously, in a sillage-app-* systemd unit visible on Services and surviving this session where user systemd exists (Linux), otherwise in a panel terminal; \`task\` finishes in a panel terminal with an exit code. Nothing is written to the repository. New actions, or changes to their command, kind or directory, require user approval before their first one-click launch. Supply \`id\` to update an existing action; only supplied fields change.`,
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: "ID of an existing action to update (see list_actions). Omit to create one." },
        label: { type: 'string', description: `Short button label (at most ${MAX_ACTION_LABEL_CHARS} characters), such as “Dev server” or “E2E tests”.` },
        kind: { type: 'string', enum: ['task', 'service'], description: '`service` runs continuously; `task` finishes.' },
        command: {
          type: 'string',
          description: `Shell command (at most ${MAX_ACTION_COMMAND_CHARS} characters), run by \`$SHELL -lc\`. It must work from any project worktree: no absolute path to the current one. Servers must listen on 127.0.0.1.`,
        },
        description: { type: 'string', description: 'One sentence explaining the button, shown below its label.' },
        subdir: { type: 'string', description: 'Relative subdirectory to run in (e.g. `apps/web`). Omit for the worktree root.' },
        url: {
          type: 'string',
          description:
            "For a `service`: URL displayed as a link while running. `{port}` is replaced by its listening port (e.g. `http://my-host:{port}`). It must be reachable from the user's browser: do not use localhost when Sillage runs on another machine; use the address in your instructions if provided.",
        },
      },
    },
  },
  {
    name: 'remove_action',
    description: "Delete a project action and stop its service if running. Only at the user's request, or for a button you created that is no longer needed.",
    inputSchema: {
      type: 'object',
      properties: { id: { type: 'string', description: "Action ID (see list_actions)." } },
      required: ['id'],
    },
  },
  {
    name: 'run_action',
    description:
      "Run a project action in this conversation's worktree, as a user click would. A `task` runs in a panel terminal the user can open; a `service` starts its systemd unit on Linux (the result reports whether it stayed up and its ports), or a panel terminal elsewhere. Read the output with read_action_output. An already running action is not duplicated.",
    inputSchema: {
      type: 'object',
      properties: { id: { type: 'string', description: "Action ID (see list_actions)." } },
      required: ['id'],
    },
  },
  {
    name: 'read_action_output',
    annotations: { readOnlyHint: true },
    description:
      `Read the latest run of a project action, whether the user or an agent started it: state, exit code, directory and the end of its output (colors removed; for a systemd service, its journal). Use it when the user says they ran an action, or after run_action. The terminal keeps only recent output, so a long run may have lost its start.`,
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: "Action ID (see list_actions)." },
        lines: { type: 'integer', description: `Lines to return from the end. Defaults to ${DEFAULT_ACTION_OUTPUT_LINES}, at most ${MAX_ACTION_OUTPUT_LINES}.` },
        wait: {
          type: 'integer',
          description: `Seconds to wait for a still-running task to finish before reading, at most ${MAX_ACTION_OUTPUT_WAIT_SECONDS}. Defaults to 0. Call again to wait longer.`,
        },
      },
      required: ['id'],
    },
  },
  {
    name: 'list_terminals',
    annotations: { readOnlyHint: true },
    description:
      "List this project's panel terminals: shells the user opened beside the conversation, and the terminals project actions run in. Gives each one's title, id, state and directory, including where a shell is now after a `cd`. Use it when the user mentions their terminal, then read_terminal.",
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'read_terminal',
    annotations: { readOnlyHint: true },
    description:
      `Read what a panel terminal shows: the end of its history and screen as plain text, colors removed. Use it when the user points you at their terminal (“look at the error in my terminal”) instead of asking them to paste it. Read only: you cannot type into the user's terminals; run commands in your own shell.`,
    inputSchema: {
      type: 'object',
      properties: {
        terminal: { type: 'string', description: 'Terminal id from list_terminals, or its exact title when only one has it (“shell 2”).' },
        lines: { type: 'integer', description: `Lines to return from the end. Defaults to ${DEFAULT_TERMINAL_READ_LINES}, at most ${MAX_TERMINAL_READ_LINES}.` },
      },
      required: ['terminal'],
    },
  },
  {
    name: 'create_automation',
    description:
      "Create a webhook-triggered automation in this project: each matching call opens a new session visible to the user. Use when requested, for example to handle labeled issues or failed CI. Returns the URL and signing secret to configure at the caller, using `gh api repos/OWNER/REPO/hooks` for GitHub. Templates prefill conditions, subject and prompt: `github_issue_label` (label `sillage`), `github_comment_command` (comment starting with `/sillage`), `github_pr_opened` (PR review), `github_ci_failed` (failed workflow), `gitlab_generic`. Reference call data with `{{payload.…}}` and `{{headers.…}}`. Launch-chain limits match start_session; include the session marker from your instructions in forge publications. The user adjusts conditions, scripts and safeguards in Automations.",
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string', description: "Short automation name." },
        template: {
          type: 'string',
          enum: ['github_issue_label', 'github_comment_command', 'github_pr_opened', 'github_ci_failed', 'gitlab_generic'],
          description: 'Starting template. Omit for a generic webhook and provide `prompt` and `conditions`.',
        },
        prompt: { type: 'string', description: "Instructions for each session, with `{{payload.path}}` placeholders. Optional with a template, which provides a prompt." },
        conditions: {
          type: 'array',
          description: "Replace template conditions. Each rule: `path` (e.g. `headers.x-github-event`, `payload.action`, `payload.issue.labels.*.name`), `op` (equals, not_equals, contains, not_contains, in, matches, exists, missing), `value`.",
          items: {
            type: 'object',
            properties: { path: { type: 'string' }, op: { type: 'string' }, value: { type: 'string' } },
            required: ['path', 'op'],
          },
        },
        match: { type: 'string', enum: ['all', 'any'], description: 'Match all conditions (default) or at least one.' },
        subject_path: { type: 'string', description: 'Subject path (e.g. `payload.issue.number`): pending calls with the same subject merge.' },
        verification: { type: 'string', enum: ['github', 'gitlab', 'none'], description: 'Override template verification.' },
        agent: { type: 'string', description: 'Session CLI: claude, codex, opencode, grok, antigravity or copilot. Defaults to yours.' },
        model: { type: 'string', description: 'Session model (see list_models).' },
        effort: { type: 'string', description: 'Session effort level.' },
      },
      required: ['name'],
    },
  },
  {
    name: 'start_session',
    description:
      "Start a new Sillage conversation in this project, visible and resumable by the user. Use when the user asks to delegate work to another session, such as a Codex session at maximum effort, or to handle a board card separately. For unsolicited discoveries, use create_card instead. For subtasks supporting your own task, use your subagents instead. The new session has no context from this thread: `prompt` must stand alone. It starts with project defaults for that CLI, including permissions, plus model and effort if supplied. Returns its ID; use notify_when_done if you need to resume when it finishes.",
    inputSchema: {
      type: 'object',
      properties: {
        prompt: {
          type: 'string',
          description: `Self-contained mission in Markdown, at most ${MAX_LAUNCH_PROMPT_CHARS} characters: context, relevant files, expectations, verification and what must remain untouched. Do not refer to “what we discussed”: the session cannot see this thread.`,
        },
        title: {
          type: 'string',
          description: 'Conversation title in Sillage. Omit to derive it from the mission.',
        },
        agent: {
          type: 'string',
          enum: BUILTIN_AGENTS,
          description: 'Session CLI. Omit to use yours.',
        },
        model: {
          type: 'string',
          description:
            "Model value or display name as named by the user (“opus”, “Astra”). Omit for the project default. Use list_models for available models.",
        },
        effort: {
          type: 'string',
          description:
            "Effort level (`low`, `medium`, `high`, etc., depending on the model). `max` uses that level if available, otherwise the highest supported level. Omit for the project default.",
        },
        worktree: {
          type: 'string',
          description:
            "Working location. Omit for your current tree; `@root` for the project root; otherwise an existing worktree name or a branch to create as a worktree from HEAD (e.g. `fix/truncated-title`). Prefer a separate worktree for unrelated work to avoid mixing changes.",
        },
        card: {
          type: 'integer',
          description: 'Card number to handle. The session is attached to it; todo cards move to in_progress.',
        },
        topic: topicParam("Omit to use the card's topic, else your own session's."),
      },
      required: ['prompt'],
    },
  },
  {
    name: 'read_review_change',
    annotations: { readOnlyHint: true },
    description: 'Read the change this guided review is about. Without `path`, lists the changed files. With `path`, returns that file\'s diff with line numbers, to cite in publish_review_guide. With `path` and `whole`, returns any file of the repository in full, as the change leaves it.',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'A changed file, exactly as listed. With `whole`, any file, named the same way.' },
        whole: { type: 'boolean', description: 'The whole file rather than its diff: the code around a change, or a file it does not touch.' },
        offset: { type: 'integer', description: 'Where to continue a long answer, as given by the previous call.' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'publish_review_guide',
    description: 'Publish the guide: ordered steps, most important first. Line numbers must be those of the diff. If a reference is wrong nothing is published: correct it and call again. Call once the whole change is read, then end your turn.',
    inputSchema: {
      type: 'object',
      properties: {
        steps: {
          type: 'array', minItems: 1, maxItems: MAX_REVIEW_STEPS,
          items: {
            type: 'object',
            properties: {
              title: { type: 'string', maxLength: 140, description: 'What this part of the change does, in one short sentence.' },
              summary: { type: 'string', maxLength: 1500, description: 'How it works and why, in one to three sentences.' },
              attention: { type: 'string', maxLength: 600, description: 'A real point to check closely. Omit when there is none.' },
              excerpts: {
                type: 'array', maxItems: MAX_REVIEW_EXCERPTS,
                items: {
                  type: 'object',
                  properties: {
                    path: { type: 'string' },
                    start: { type: 'integer', minimum: 1 },
                    end: { type: 'integer', minimum: 1 },
                    side: { type: 'string', enum: ['new', 'old'], description: 'Defaults to `new`; `old` for removed lines only.' },
                  },
                  required: ['path', 'start', 'end'], additionalProperties: false,
                },
              },
              files: { type: 'array', items: { type: 'string' }, description: 'Other changed files this step covers.' },
            },
            required: ['title', 'summary'], additionalProperties: false,
          },
        },
      },
      required: ['steps'], additionalProperties: false,
    },
  },
  {
    name: 'watch_pull_request',
    description: 'On request, watch an open GitHub PR in this session’s own checkout. This may spend quota and push fixes or merge as configured by the project owner. PRs you create are followed automatically by default. Never poll for changes yourself.',
    inputSchema: { type: 'object', properties: { url: { type: 'string', description: 'https://github.com/owner/repo/pull/42' } }, required: ['url'], additionalProperties: false },
  },
  {
    name: 'list_pull_request_watches',
    annotations: { readOnlyHint: true },
    description: 'List this session’s GitHub PR watches with their IDs, checks, pauses and recent interventions.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'update_pull_request_watch',
    description: 'Pause, resume or stop this session’s watch on user request. Resume resets the correction limit.',
    inputSchema: {
      type: 'object', properties: { id: { type: 'string' }, action: { type: 'string', enum: ['pause', 'resume', 'stop'] } },
      required: ['id', 'action'], additionalProperties: false,
    },
  },
  {
    name: 'get_pull_request_watch_settings',
    annotations: { readOnlyHint: true },
    description: 'Read this project’s automatic PR tracking, autonomy and reactions to GitHub events.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'update_pull_request_watch_settings',
    description: 'Only on explicit request from the project owner. Change PR watch defaults and active watch behavior. Analyze only, edit locally, push fixes, or also merge eligible PRs. Omitted values stay as they are.',
    inputSchema: {
      type: 'object',
      properties: {
        automatic: { type: 'boolean', description: 'Automatically follow new PRs opened by Sillage agents.' },
        autonomy: { type: 'string', enum: PR_WATCH_AUTONOMY },
        reactions: {
          type: 'object',
          properties: Object.fromEntries(PR_WATCH_EVENTS
            .map((event) => [event, { type: 'string', enum: PR_WATCH_REACTIONS }])),
          additionalProperties: false,
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'create_worktree',
    description:
      "Create a Git worktree through Sillage and attach your session to it. The user sees its branch and state in the sidebar and can clean it up after merging from Worktrees; once merged, remove_worktree lets you clean it up yourself in a session of the project owner. Use this to work separately from the main tree; do not run `git worktree add` or `git worktree remove` yourself, as Sillage would not track the tree or your work in it. Your working directory does not change: use the absolute paths returned. Call list_worktrees first to reuse an existing tree. To delegate work to a new session in a separate tree, prefer start_session with `worktree`.",
    inputSchema: {
      type: 'object',
      properties: {
        branch: {
          type: 'string',
          description:
            "Branch name, also used for the worktree: letters, digits, . _ - /, e.g. `fix/truncated-title`. Existing branches are reused as-is; an existing Sillage worktree with this name is returned without recreation.",
        },
        base: {
          type: 'string',
          description: "Starting point for a new branch. Omit for the project's default branch (origin/HEAD, otherwise main).",
        },
      },
      required: ['branch'],
    },
  },
  {
    name: 'list_worktrees',
    annotations: { readOnlyHint: true },
    description:
      "List project worktrees, including those created outside Sillage, with their state relative to the default branch (uncommitted, awaiting merge, merged, missing) and sessions working in them. Use before create_worktree to reuse a tree, and before remove_worktree to check whether work is already merged.",
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'remove_worktree',
    description:
      "Remove a project worktree through Sillage once its work is merged: the tree, its Sillage entry, services running in it and the sessions that lived there are cleaned up together. Do not run `git worktree remove` or delete the directory yourself: Sillage would keep showing the tree as missing. Without `force`, only trees whose commits and files are already in the default branch (merged, or missing) are removed; uncommitted, unmerged or leftover work is refused and described. Sessions still working in the tree block the removal; finished sessions whose working directory was the tree are archived unless `archive_sessions` is false. Your own working tree cannot be removed, and only sessions of the project owner may remove trees, as in Worktrees. Call list_worktrees first.",
    inputSchema: {
      type: 'object',
      properties: {
        worktree: {
          type: 'string',
          description: 'Worktree name as listed by list_worktrees (its branch, e.g. `fix/truncated-title`), or its absolute path.',
        },
        force: {
          type: 'boolean',
          description:
            'Also remove a tree with uncommitted changes, unmerged commits or leftover files. Everything absent from the default branch is lost; use only when the user asked for it. Defaults to false.',
        },
        delete_branch: {
          type: 'boolean',
          description: 'Delete the branch with the tree. Defaults to true when the work is merged, false otherwise so the commits survive.',
        },
        archive_sessions: {
          type: 'boolean',
          description: 'Archive the finished sessions whose working directory was this tree. Defaults to true. Sessions that edited the tree from elsewhere are never archived.',
        },
      },
      required: ['worktree'],
    },
  },
  {
    name: 'schedule_task',
    description:
      "Create a scheduled project task: Sillage replays `prompt` at the requested cadence in a fresh session, even with no open sessions and after restarts. This durable scheduler works across CLIs; session-specific loops (`/loop`, `CronCreate`) die with their session. Use only when the user requests recurring or deferred work: each run consumes quota. Runs are unattended, at the project root, with project default permissions for the CLI. They appear under the task rather than in the session list; the user manages them in Scheduling. To change an existing task, use update_schedule; to test one, offer the user a run with run_schedule. Supply exactly one of `every_minutes`, `cron`, `at` and `windows`; `windows` suits a number of runs at varying times (“3 times a day, any time”, “5 times between 9:00 and 12:00”) or a frequency that changes with the hour or the day.",
    inputSchema: {
      type: 'object',
      properties: {
        name: {
          type: 'string',
          description: 'Short task name shown in the sidebar, such as “CLI watch” or “Dependency audit”.',
        },
        prompt: {
          type: 'string',
          description: `Instructions replayed at each run, in Markdown, at most ${MAX_SCHEDULE_PROMPT_CHARS} characters. Must stand alone: what to check, where, how to handle findings (card, report), and what to leave untouched. Sillage adds the run date and the previous run's date, link and final answer; use \`{{date}}\`, \`{{previous_run_date}}\`, \`{{previous_run_url}}\` and \`{{previous_run_summary}}\` to place them.`,
        },
        every_minutes: {
          type: 'integer',
          description: `Interval in minutes, at least ${MIN_AGENT_SCHEDULE_MINUTES}. The first run starts one interval after creation.`,
        },
        cron: {
          type: 'string',
          description:
            "Five-field cron pattern (minute hour day month weekday), in server time: `0 9 * * 1` for Mondays at 09:00.",
        },
        at: {
          type: 'string',
          description: 'Date and time for a single run, ISO 8601 with timezone: `2026-10-12T09:00:00+02:00`.',
        },
        windows: {
          type: 'array',
          minItems: 1,
          maxItems: 8,
          description: `Runs placed in daily time windows; the runs of all windows add up. Each window gives either \`times\` (that many runs drawn at random inside it, per day or per week) or \`every_minutes\` (regular runs from the window's start, optionally moved by up to \`jitter_minutes\` either way). “3 times a day, any time”: \`[{ "times": 3 }]\`. “5 times between 9:00 and 12:00”: \`[{ "from": "09:00", "to": "12:00", "times": 5 }]\`. Every 30 minutes on weekday office hours and twice at night: \`[{ "days": [1,2,3,4,5], "from": "09:00", "to": "18:00", "every_minutes": 30 }, { "from": "22:00", "to": "06:00", "times": 2 }]\`. Runs stay at least ${MIN_AGENT_SCHEDULE_MINUTES} minutes apart. Random times are drawn once and stay stable; the response lists the next ones.`,
          items: {
            type: 'object',
            properties: {
              days: { type: 'array', items: { type: 'integer', minimum: 1, maximum: 7 }, description: 'ISO weekdays the window opens on, 1 = Monday to 7 = Sunday. Omit for every day.' },
              from: { type: 'string', description: 'Window start, HH:MM. Defaults to 00:00.' },
              to: { type: 'string', description: 'Window end, HH:MM; 24:00 for midnight. Earlier than `from` crosses midnight. Defaults to 24:00.' },
              times: { type: 'integer', minimum: 1, maximum: 100, description: 'Number of runs drawn at random in the window.' },
              per: { type: 'string', enum: ['day', 'week'], description: 'With `times`: per window each day (default), or spread over the whole week\'s windows (“3 times a week”).' },
              min_gap_minutes: { type: 'integer', minimum: 1, description: `With \`times\`: minimum minutes between two drawn runs. Defaults to half the average spacing, at least ${MIN_AGENT_SCHEDULE_MINUTES}.` },
              every_minutes: { type: 'integer', minimum: 1, description: 'Regular runs every N minutes inside the window, from its start.' },
              jitter_minutes: { type: 'integer', minimum: 0, description: 'With `every_minutes`: each run moves by up to this many minutes either way, at most half the interval.' },
            },
          },
        },
        timezone: {
          type: 'string',
          description: 'IANA time zone the `windows` hours are read in, such as Europe/Paris. Defaults to the one the user chose in their settings, else the server\'s.',
        },
        agent: {
          type: 'string',
          enum: BUILTIN_AGENTS,
          description: 'CLI for runs. Omit to use yours.',
        },
        model: {
          type: 'string',
          description: 'Model value or display name. Omit for the project default. Use list_models for available models.',
        },
        effort: {
          type: 'string',
          description: 'Effort level, as in start_session. Omit for the project default.',
        },
        max_duration_minutes: {
          type: 'integer',
          description: `Maximum run duration in minutes before interruption. Defaults to ${DEFAULT_SCHEDULE_DURATION_MINUTES}.`,
        },
        overlap: {
          type: 'string',
          enum: ['skip', 'wait'],
          description:
            'If the previous run is still active: `skip` skips this run (default); `wait` starts it once the previous run finishes.',
        },
        check_script: {
          type: 'string',
          description: `Check script run by Sillage before each turn, waking the LLM only when work is needed (new release, changed file, failing test). Shell by default, or any language with a shebang; at most ${MAX_CHECK_SCRIPT_CHARS} characters. Runs at the project root. Exit 0 starts the turn; ${CHECK_SKIP_EXIT_CODE} skips it without a session (first stdout line gives the reason); ${CHECK_NOTIFY_EXIT_CODE} sends stdout to the task's owner as a notification instead of starting a session, as JSON with notify_user's fields (\`title\`, \`body\`, \`details\`, \`links\`, \`actions\`, \`files\` relative to the project root or inside SILLAGE_STATE_DIR) or as plain text whose first line is the title, which suits a watch that only has to say something happened; any other code fails without starting a session. Stdout is passed to the turn (place it with \`{{check_output}}\`). Variables: SILLAGE_STATE_DIR (persistent across runs for comparisons), SILLAGE_FIRED_AT, SILLAGE_TRIGGER, SILLAGE_PREVIOUS_RUN_AT, SILLAGE_PROJECT_DIR. The script runs only after user approval: tell them.`,
        },
        check_timeout_seconds: {
          type: 'integer',
          description: `Check script timeout in seconds. Defaults to ${DEFAULT_CHECK_TIMEOUT_SECONDS}.`,
        },
      },
      required: ['name', 'prompt'],
    },
  },
  {
    name: 'list_schedules',
    description:
      "List this project's scheduled tasks and webhook automations: id, state, cadence, next and last run, CLI and model, the start of each prompt, and which ones you may change. Use before update_schedule when you do not have the task's id.",
    annotations: { readOnlyHint: true },
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'update_schedule',
    description:
      `Change an existing scheduled task, as the user does in Automations: rename it, rewrite its prompt, give it a new cadence, switch its CLI, model or effort, adjust its safeguards or check script, pause or resume it. Only what you pass changes; permissions stay as the task has them. Only the task's creator or the project owner may change it. Use when the user asks to modify a task, not on your own initiative. A scheduled run may change its own task's cadence and nothing else, to pace itself when its instructions call for it: omit \`task\`, and pass \`every_minutes\` to set the delay before its next run (counted from the start of this run) or \`windows\` for new windows. A cadence takes the same parameters and limits as schedule_task (at most one of \`every_minutes\`, \`cron\`, \`at\`, \`windows\`); the next run is rearmed from now.`,
    inputSchema: {
      type: 'object',
      properties: {
        task: { type: 'string', description: 'Task id, or its exact name when unique, from list_schedules. A scheduled run omits it to change its own task.' },
        name: { type: 'string', description: 'New task name.' },
        prompt: { type: 'string', description: `New instructions replayed at each run, at most ${MAX_SCHEDULE_PROMPT_CHARS} characters. Replaces the whole prompt.` },
        every_minutes: { type: 'integer', description: `New interval in minutes, at least ${MIN_AGENT_SCHEDULE_MINUTES}.` },
        cron: { type: 'string', description: 'New five-field cron pattern, in server time.' },
        at: { type: 'string', description: 'New single run, ISO 8601 with timezone.' },
        windows: { type: 'array', items: { type: 'object' }, description: 'New time windows, in the same format as schedule_task’s `windows`. They keep the task’s current time zone unless `timezone` is given.' },
        timezone: { type: 'string', description: 'IANA time zone for `windows`. Alone, it moves the current windows to that zone.' },
        redraw: { type: 'boolean', description: 'With a `windows` cadence: draw other random times for the same windows.' },
        agent: { type: 'string', enum: BUILTIN_AGENTS, description: 'Another CLI for runs; its settings, permissions included, then follow the project defaults.' },
        model: { type: 'string', description: 'Model value or display name, as in list_models.' },
        effort: { type: 'string', description: 'Effort level, as in start_session.' },
        max_duration_minutes: { type: 'integer', description: 'Maximum run duration in minutes before interruption.' },
        overlap: { type: 'string', enum: ['skip', 'wait'], description: 'If the previous run is still active: `skip` or `wait`.' },
        check_script: { type: 'string', description: 'New check script, as in schedule_task; an empty string removes it. A script you write waits for user approval before it runs.' },
        check_timeout_seconds: { type: 'integer', description: 'Check script timeout in seconds.' },
        enabled: { type: 'boolean', description: '`false` pauses the task, `true` resumes it.' },
      },
    },
  },
  {
    name: 'run_schedule',
    description:
      "Start one run of a scheduled task now, as the user's “Run now” button does: a fresh unattended session with the task's own prompt and settings, the schedule left unchanged. Each run consumes quota: after creating or changing a task, offer the user a test run and start it only once they agree, or when they ask. Only the task's creator or the project owner may run it; one run at a time; a webhook automation runs from a received call instead; a scheduled run cannot start runs. Returns the run's session: give the user its link, and use notify_when_done on it to follow the result.",
    inputSchema: {
      type: 'object',
      properties: {
        task: { type: 'string', description: 'Task id, or its exact name when unique, from list_schedules or the schedule_task reply.' },
        skip_check: { type: 'boolean', description: 'Run without the task\'s check script, to test the prompt alone. Required while an agent-written script awaits the user\'s approval, which you may never run yourself. Defaults to false.' },
      },
      required: ['task'],
    },
  },
  {
    name: 'list_models',
    annotations: { readOnlyHint: true },
    description:
      "List models offered by each CLI, their effort levels, and defaults for sessions in this project. Call when the user names a model for start_session and you are unsure of its value.",
    inputSchema: {
      type: 'object',
      properties: {
        agent: {
          type: 'string',
          enum: BUILTIN_AGENTS,
          description: 'Return only this CLI. Omit for all.',
        },
      },
    },
  },
  {
    name: 'list_project_folders',
    description: 'List the additional disk folders attached to this project. Project members can browse and edit them from Files in every project session.',
    annotations: { readOnlyHint: true },
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'attach_project_folder',
    description: 'Make an existing directory available in the project’s Files menu. Use this when project work lives outside its main folder and people need to inspect the results or return to that directory. All project members can browse and edit its contents. Available to sessions of the project owner. Reopening the same directory reuses its attachment.',
    inputSchema: {
      type: 'object',
      properties: { path: { type: 'string', description: 'Absolute path to the existing project-related directory on this machine.' } },
      required: ['path'],
    },
  },
  {
    name: 'set_project_image',
    description:
      "Set or replace the project image used for recognition in Sillage navigation. It appears in a small square: prefer a text-free icon or logo to a banner. First use an existing repository logo or icon; otherwise draw a simple SVG or generate an image with an available tool, setting `provisional: true` in either case. Also call when the project gains or changes its real logo.",
    inputSchema: {
      type: 'object',
      properties: {
        path: {
          type: 'string',
          description:
            "Absolute image path: PNG, JPEG, GIF, WebP or SVG, preferably square, at most 1 MiB. The file is copied and may then be deleted.",
        },
        provisional: {
          type: 'boolean',
          description:
            "True for a temporary image drawn or generated because the project lacks a logo: later sessions are reminded to replace it when a real logo exists. False by default for the project's real logo.",
        },
      },
      required: ['path'],
    },
  },
  {
    name: 'send_session_message',
    description:
      "Send a message to another project conversation using its `id`: from the session list in your startup context, a session:<id> reference, or list_sessions and find_file_edits when available. Sillage delivers it within seconds, during its turn if working or by resuming it otherwise. Any reply arrives the same way. Use when coordination cannot wait for the user: warn before editing shared files, request release of a tree or branch, announce a dependency is ready, or ask about a decision. Not for chat or reports: each message costs the recipient a turn. If you need a reply to continue, end your turn after sending; the reply resumes you. Do not poll.",
    inputSchema: {
      type: 'object',
      properties: {
        to: {
          type: 'string',
          description: 'Recipient conversation ID: from the session list in your startup context, a session:<id> reference, or list_sessions when available.',
        },
        body: {
          type: 'string',
          description: `Self-contained message in Markdown, at most ${MAX_PEER_MESSAGE_CHARS} characters. The recipient cannot see your thread or the user's request to you.`,
        },
        reply_to: {
          type: 'string',
          description:
            "ID of the message you are replying to, if applicable, included in the received message. Allows Sillage to bound looping exchanges.",
        },
      },
      required: ['to', 'body'],
    },
  },
  {
    name: 'broadcast_session_message',
    description:
      "Broadcast to all other currently working conversations in this project only; idle sessions are not resumed. Use for actions affecting everyone: restarting Sillage or a shared development server, changing branches or rebasing a shared tree, or regenerating files others read. Recipients do not reply. Use send_session_message for a question to a specific session.",
    inputSchema: {
      type: 'object',
      properties: {
        body: {
          type: 'string',
          description: `Announcement, at most ${MAX_PEER_MESSAGE_CHARS} characters: what you will do, when, and what others should avoid until then.`,
        },
      },
      required: ['body'],
    },
  },
  {
    name: 'notify_when_done',
    description:
      "Request notification when another project conversation finishes working: no active turn, background work or loop. Sillage resumes you with its state and last message. Use when you depend on its work or it occupies a file or tree you need. Then end your turn instead of polling list_sessions. The watch expires after 24 hours.",
    inputSchema: {
      type: 'object',
      properties: {
        session: {
          type: 'string',
          description: 'Conversation ID to watch: from the session list in your startup context, a session:<id> reference, or list_sessions when available.',
        },
      },
      required: ['session'],
    },
  },
  {
    name: 'read_session_messages',
    description:
      "Read messages exchanged with other project sessions, sent and received, with delivery status. Incoming messages arrive automatically; use this to recover them after compaction, check delivery, or read messages held without waking the session.",
    inputSchema: {
      type: 'object',
      properties: {
        with: {
          type: 'string',
          description: 'Return exchanges with this conversation only. Omit for all.',
        },
      },
    },
  },
  {
    name: 'read_instructions',
    annotations: { readOnlyHint: true },
    description:
      "Read SILLAGE.md, the project, personal or global user instructions injected into each session across CLIs. Your prompt contains the version from session startup; read the current version before editing.",
    inputSchema: {
      type: 'object',
      properties: {
        scope: {
          type: 'string',
          enum: ['project', 'personal', 'global'],
          description:
            "`project` for this project (default in a project); `personal` for every conversation of the account this session runs for, in any project (default in a personal discussion); `global` for every account's sessions. Personal writes are the account's own, project writes the project owner's, global writes require an administrator account.",
        },
      },
    },
  },
  {
    name: 'edit_instructions',
    description:
      "Edit SILLAGE.md like a file: replace an exact passage. `old_text` must occur once unless `replace_all` is set. Read with read_instructions first. Use to add, correct or remove instructions at the user's request, or retain durable instructions they give. Do not store task-specific details. Applies to sessions starting afterward.",
    inputSchema: {
      type: 'object',
      properties: {
        old_text: {
          type: 'string',
          description: 'Exact passage to replace, including newlines. Empty to append `new_text`.',
        },
        new_text: { type: 'string', description: 'Replacement text. Empty to delete the passage.' },
        replace_all: { type: 'boolean', description: 'Replace every occurrence. Defaults to false.' },
        scope: {
          type: 'string',
          enum: ['project', 'personal', 'global'],
          description:
            "`project` for this project (default in a project); `personal` for every conversation of the account this session runs for, in any project (default in a personal discussion); `global` for every account's sessions. Personal writes are the account's own, project writes the project owner's, global writes require an administrator account.",
        },
      },
      required: ['old_text', 'new_text'],
    },
  },
  {
    name: 'write_instructions',
    description:
      "Rewrite an entire SILLAGE.md section: supplied content replaces everything in it. Prefer edit_instructions for small changes. Read with read_instructions first to preserve existing information.",
    inputSchema: {
      type: 'object',
      properties: {
        content: { type: 'string', description: 'Full new content in Markdown. Empty to clear it.' },
        scope: {
          type: 'string',
          enum: ['project', 'personal', 'global'],
          description:
            "`project` for this project (default in a project); `personal` for every conversation of the account this session runs for, in any project (default in a personal discussion); `global` for every account's sessions. Personal writes are the account's own, project writes the project owner's, global writes require an administrator account.",
        },
      },
      required: ['content'],
    },
  },
  {
    name: 'read_memory',
    annotations: { readOnlyHint: true },
    description:
      "Read project memory left by previous sessions across CLIs. Without `file`, returns the `MEMORY.md` index and note list; with `file`, the full note. Notes can become outdated: verify them before relying on them.",
    inputSchema: { type: 'object', properties: { file: { type: 'string', description: 'Note to read. Omit for the index.' } } },
  },
  {
    name: 'write_memory',
    description:
      "Write a project memory note, replacing existing content like a file. Retain useful information the repository does not provide: user preferences, decisions and reasons, pitfalls or external resources. Begin with `---` frontmatter containing `name`, one-line `description` for relevance, and `type` (`user`, `feedback`, `project` or `reference`), followed by the information. New notes are automatically added to `MEMORY.md`, which can also be edited directly. Update an existing note rather than duplicating a topic. Rules the user sets for all agents belong in SILLAGE.md instead.",
    inputSchema: {
      type: 'object',
      properties: {
        file: {
          type: 'string',
          description: 'Flat `.md` filename: `MEMORY.md` for the index, otherwise a short kebab-case name (`dev-server-port.md`).',
        },
        content: { type: 'string', description: 'Full note content in Markdown.' },
      },
      required: ['file', 'content'],
    },
  },
  {
    name: 'delete_memory',
    description:
      "Remove a project memory note and its index entry when it becomes false or irrelevant.",
    inputSchema: { type: 'object', properties: { file: {
          type: 'string',
          description: 'Flat `.md` filename: `MEMORY.md` for the index, otherwise a short kebab-case name (`dev-server-port.md`).',
        }, }, required: ['file'] },
  },
  {
    name: 'list_mcp_servers',
    description:
      "List the MCP servers Sillage can hand to this session: instance-wide ones and those scoped to the current project, with their transport and whether this session currently receives them. Call before install_mcp_server to avoid proposing a server that already exists. Secret values are never shown, only their {{secret.NAME}} references.",
    annotations: { readOnlyHint: true },
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'install_mcp_server',
    description:
      "Propose an MCP server for the user to install, when a task needs tools Sillage does not provide (an external API, a database, a SaaS). Nothing is installed by this call: the user sees the proposal in this conversation as an editable form and confirms it, choosing the scope. Credentials must appear only as {{secret.NAME}} references in env or headers; the user types the actual value in the form and it goes to Sillage's encrypted store. Never ask for a secret in the conversation and never write one in clear. Returns immediately: end your turn or continue independent work, the outcome arrives as a message and the tools become available once installed. One pending proposal at a time.",
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'Server name, 1 to 64 letters, digits, hyphens or underscores; the CLI prefixes its tools with it (mcp__<name>__<tool>).' },
        transport: {
          type: 'object',
          description: 'Either {type:"stdio", command, args?, env?} for a local process, or {type:"http"|"sse", url, headers?, oauth?} for a remote server. Use {{secret.NAME}} for every credential in env or headers (for example Authorization: "Bearer {{secret.GITHUB_TOKEN}}"). For a hosted server that signs users in with OAuth (its documentation mentions OAuth or a browser sign-in, as Atlassian, Linear or Notion do), use {type:"http", url, oauth:{}} and no Authorization header: each user then signs in from Sillage. oauth.clientId and oauth.clientSecret (a {{secret.NAME}}) only for providers that refuse dynamic client registration; oauth.scope only when the documentation requires one.',
          properties: {
            type: { type: 'string', enum: ['stdio', 'http', 'sse'] },
            command: { type: 'string' },
            args: { type: 'array', items: { type: 'string' } },
            env: { type: 'object', additionalProperties: { type: 'string' } },
            url: { type: 'string' },
            headers: { type: 'object', additionalProperties: { type: 'string' } },
            oauth: {
              type: 'object',
              properties: { clientId: { type: 'string' }, clientSecret: { type: 'string' }, scope: { type: 'string' } },
            },
          },
          required: ['type'],
        },
        purpose: { type: 'string', description: 'One sentence for the user on what the server brings to the current task (at most 300 characters).' },
        scope: { type: 'string', enum: ['project', 'global'], description: 'Suggested scope, which the user can change: "project" (default in a project) makes it available to every conversation of this project only; "global" offers it to every conversation of the instance.' },
        secret_hints: {
          type: 'object',
          additionalProperties: { type: 'string' },
          description: 'For each referenced secret name, where the user obtains the value (a settings page, a URL). Shown next to the input field.',
        },
      },
      required: ['name', 'transport'],
    },
  },
  {
    name: 'offer_user_browser',
    description:
      "Offer the user to let you act in their own browser (their signed-in accounts, their open tabs) through the Sillage extension. Posts a card in this conversation that walks them through installing it; nothing is installed by this call. Use it when a task needs their logged-in sites or a page they have open, rather than asking them to copy things by hand. Returns immediately: end your turn or continue independent work. A message tells you once a browser is linked, and the `user-browser` tools arrive after that turn.",
    inputSchema: {
      type: 'object',
      properties: {
        purpose: { type: 'string', description: 'One sentence for the user on what you need their browser for (at most 300 characters).' },
      },
    },
  },
  {
    name: 'propose_feature',
    description:
      "Turn on a Sillage feature that is off in the person's interface. When they ask for one in their own words (\"turn on voice\"), set `asked`: it is on at once, and a card in this conversation says so and opens what it still needs. Otherwise, offer one from the list your context gives when it would clearly help with what they ask (dictation when they would rather talk, worktrees when they want sessions side by side): a card shows it with your sentence, they turn it on or decline, and a declined feature is never offered again. You are not told their answer: go on with your turn. Offer each feature once per conversation; never set `asked` on your own initiative.",
    inputSchema: {
      type: 'object',
      properties: {
        feature: { type: 'string', enum: FEATURE_IDS, description: 'The feature to turn on or offer.' },
        asked: { type: 'boolean', description: 'True only when the person asked for this feature themselves: it is turned on at once.' },
        reason: { type: 'string', description: `For an offer, one sentence for the person on what it would help with here, in their language (at most ${MAX_FEATURE_PROPOSAL_REASON_CHARS} characters).` },
      },
      required: ['feature'],
    },
  },
  {
    name: 'list_browser_profiles',
    description:
      "List the browser profiles this session may act in: persistent browsers the user signed in to themselves (their personal ones and this project's), with the accounts each holds, and which one your `sillage-browser` tools use now. Call when a task needs a site signed in as the user (LinkedIn, GitHub, a SaaS), before asking them for cookies or credentials.",
    annotations: { readOnlyHint: true },
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'use_browser_profile',
    description:
      "Make your `sillage-browser` tools act in a browser profile the user signed in to, so sites see you signed in as them; `none` returns to this session's own browser, signed in to nothing. Your next browser tool call reconnects there, in a tab of your own: the profile's other tabs stay hidden. You act as the user: ask them before anything irreversible or public (sending, posting, buying, deleting).",
    inputSchema: {
      type: 'object',
      properties: { profile: { type: 'string', description: 'Profile name or id from list_browser_profiles, or `none`.' } },
      required: ['profile'],
    },
  },
  {
    name: 'request_browser_signin',
    description:
      "Ask the user to sign in to a site in your `sillage-browser` browser when a page needs their account: a login form, a company's single sign-on, a second factor, a captcha or bot check. Opens the page in a tab of your browser and posts a card in this conversation that takes the user there; never ask for their password nor type it yourself. Returns immediately: end your turn. Their answer arrives as a message once they are done; then check the page and continue.",
    inputSchema: {
      type: 'object',
      properties: {
        url: { type: 'string', description: 'Page to sign in on. Omit to use the tab you are on.' },
        site: { type: 'string', description: 'The site, as the user knows it, when `url` is omitted (e.g. `spark.example.com`).' },
        reason: { type: 'string', description: 'One sentence for the user on what you need the account for (at most 300 characters).' },
      },
    },
  },
  {
    name: 'request_git_access',
    description:
      "Ask the user for an access token to a git forge when a git command fails for want of credentials: a push, fetch or clone over https refused (\"Authentication failed\", \"could not read Username\", 401/403, \"Permission denied to …\"), or a token lacking a scope (\"refusing to allow a Personal Access Token to create or update workflow\"). Posts a card in this conversation where the user pastes a token, saved to their Sillage Git access; git then gets it from Sillage on its next call. Never ask for the token in the conversation, nor tell the user to configure git, a keychain or gh by hand. Not for ssh remotes, which use keys. Returns immediately: end your turn. Their answer arrives as a message; then retry the command.",
    inputSchema: {
      type: 'object',
      properties: {
        host: { type: 'string', description: 'Forge host alone, e.g. `github.com` or `gitlab.example.com`.' },
        remote: { type: 'string', description: 'The https remote URL that failed, instead of `host` (`git remote get-url origin`).' },
        reason: { type: 'string', description: 'One sentence for the user on what failed, e.g. "git push to MarlBurroW/site was refused: no token" (at most 300 characters).' },
      },
    },
  },
  {
    name: 'show_welcome_card',
    description:
      "Show the person a settings card in this welcome conversation. Sillage renders it in the thread under everything you write in this turn, and saves what they choose; their answer arrives as their next message. Returns immediately. Say once, in one short sentence, what the card is for, before or after this call, then end your turn. One card at a time: a new card closes the one left unanswered.",
    inputSchema: {
      type: 'object',
      properties: {
        card: {
          type: 'string',
          enum: ['appearance', 'work', 'features', 'projects', 'instructions', 'address', 'remote', 'recap', 'profile'],
          description: '`appearance`: theme, ambience and text size, with a live preview. `work`: how much agents ask before acting. `features`: an overview of what Sillage can do and what is on for them, preset from their profile; nothing to decide. `projects`: where new projects keep their instructions and memory. `instructions`: their personal instructions, from your draft in `content`, which they edit and save. `address`: the address this Sillage is reached at, confirmed there by an administrator, with how to install it on a phone and turn on notifications (hosted Sillage). `remote`: reaching this computer from their other devices (Sillage Desktop). `recap`: what was set, leading to their first project. `profile`: ask again what kind of user they are.',
        },
        content: { type: 'string', description: 'For `instructions`: your draft of their personal instructions, in Markdown, a few short lines.' },
      },
      required: ['card'],
    },
  },
  {
    name: 'apply_user_setting',
    description:
      "Set one of the person's own settings in their place, when they could not judge it (someone who is not technical). Takes effect at once, in their open windows too. Then tell them in one line what you set and that Settings can change it.",
    inputSchema: {
      type: 'object',
      properties: {
        setting: {
          type: 'string',
          enum: ['profile', 'theme', 'ambience', 'permission', 'project_instructions', 'project_memory'],
          description: '`profile`, the kind of user they said they are when they wrote it instead of answering the card: developer, technical or nonTechnical. `theme`: light, dark or dark-contrast. `ambience`: sillage (tinted), soft or neutral. `permission`, how much agents ask before acting in new conversations: manual (before every action), auto (before anything risky, the usual choice) or acceptEdits (edits files without asking). `project_instructions`, where new projects keep their instructions: auto, sillage or repo. `project_memory`, where new projects keep their memory: sillage or native.',
        },
        value: { type: 'string', description: 'One of the values listed for the setting.' },
      },
      required: ['setting', 'value'],
    },
  },
  {
    name: 'show_interface',
    description:
      "Highlight a part of the Sillage interface for the person, with a short caption, in the windows where this conversation is open. Returns immediately; the highlight stays until they close it.",
    inputSchema: {
      type: 'object',
      properties: {
        element: {
          type: 'string',
          enum: ['rail', 'column', 'composer', 'panel', 'palette', 'menu'],
          description: '`rail`: the bar on the far left that switches between spaces (Activity, projects, settings). `column`: the list beside it, with what the space picked in the rail holds, such as its conversations. `composer`: the message box, with the model and effort. `panel`: the button that opens the side panel (files, changes, terminal, preview). `palette`: the search, which finds projects, conversations, settings and actions (Ctrl K or ⌘ K). `menu`: the button that opens the navigation on a phone; Sillage points at it by itself when the rail or the column is not on screen.',
        },
        caption: { type: 'string', description: 'One or two short sentences in the person\'s language (at most 200 characters).' },
      },
      required: ['element', 'caption'],
    },
  },
  {
    name: 'search_skills',
    description:
      "Search for a skill (packaged instructions, sometimes with scripts, that a CLI loads when a task calls for it): in the Sillage skill library this session already receives, in the library's registered git sources, and on skills.sh, the public directory. Use when the user asks for a skill or a task would clearly benefit from one. Returns what each result needs for install_skill.",
    annotations: { readOnlyHint: true },
    inputSchema: {
      type: 'object',
      properties: { query: { type: 'string', description: 'A few words on what the skill should do, e.g. "pdf forms" or "react testing".' } },
      required: ['query'],
    },
  },
  {
    name: 'install_skill',
    description:
      "Propose a skill from a git repository for the user to install into the Sillage skill library. Nothing is installed by this call: Sillage reads the skill at the repository's current commit and shows the user its SKILL.md and files in this conversation; they choose the scope and confirm or decline. Returns immediately: end your turn or continue independent work, the outcome arrives as a message and an installed skill reaches this session without a restart. One pending proposal at a time.",
    inputSchema: {
      type: 'object',
      properties: {
        repository: { type: 'string', description: 'GitHub `owner/repo` (as search_skills and skills.sh show it) or a git URL.' },
        skill: { type: 'string', description: 'Skill name or skills.sh identifier in that repository. Needed when it holds several skills.' },
        path: { type: 'string', description: 'Skill folder in the repository, instead of `skill`, as search_skills shows it for library sources.' },
        name: { type: 'string', description: 'Library name to install under, only when the skill\'s own name is already taken: lowercase letters, digits and hyphens.' },
        purpose: { type: 'string', description: 'One sentence for the user on what the skill brings to the current task (at most 300 characters).' },
        scope: { type: 'string', enum: ['project', 'global'], description: 'Suggested scope, which the user can change: "project" (default in a project) for this project\'s conversations only; "global" for every conversation of the instance.' },
      },
      required: ['repository'],
    },
  },
  {
    name: 'count_active_sessions',
    annotations: { readOnlyHint: true },
    description:
      "Count working conversations across the entire instance, not just this project. Use to assess whether restarting Sillage is safe: restarting kills all running CLI processes, including this conversation's. Returns counts only, without titles, projects or content.",
    inputSchema: { type: 'object', properties: {} },
  },
]

/** Global-only tools acting on existing sessions. Sillage sessions use send_session_message and daemon delivery instead. External clients act like interface users: inspect progress, send messages, answer requests, interrupt and wait. */
const SESSION_PARAM = { type: 'string', description: 'Session ID returned by list_sessions or start_session.' }
const GLOBAL_ONLY_TOOLS = [
  {
    name: 'read_session',
    annotations: { readOnlyHint: true },
    description:
      "Read session progress: state, current activity, last message and any pending request (question, permission, plan, input), with the information needed for reply_session. Call after start_session or message_session, and before replying to a session listed as awaiting input.",
    inputSchema: { type: 'object', properties: { session: SESSION_PARAM }, required: ['session'] },
  },
  {
    name: 'wait_for_session',
    annotations: { readOnlyHint: true },
    description:
      "Wait until a session finishes its turn or pauses for a question, then return its state as read_session does. Blocks up to `timeout_seconds`; on timeout, returns current state while the session continues. Use after start_session or message_session to avoid polling.",
    inputSchema: {
      type: 'object',
      properties: {
        session: SESSION_PARAM,
        timeout_seconds: { type: 'integer', description: `Maximum wait in seconds. Defaults to 60, at most ${MAX_WAIT_SECONDS}.` },
      },
      required: ['session'],
    },
  },
  {
    name: 'message_session',
    description:
      "Send a message to an existing session as if typed by the user in Sillage. An idle session resumes with its context; a working session receives it after its turn. Prefer start_session for a new mission and steer_session for mid-turn corrections.",
    inputSchema: {
      type: 'object',
      properties: { session: SESSION_PARAM, body: { type: 'string', description: 'Message in Markdown.' } },
      required: ['session', 'body'],
    },
  },
  {
    name: 'steer_session',
    description:
      "Steer a session's current turn: the CLI reads the message immediately during work. If no turn is active or the CLI does not support steering, sends an ordinary message instead.",
    inputSchema: {
      type: 'object',
      properties: { session: SESSION_PARAM, body: { type: 'string', description: 'Short correction: what to change or stop doing.' } },
      required: ['session', 'body'],
    },
  },
  {
    name: 'interrupt_session',
    description:
      "Interrupt a session's current turn. Context is retained; message_session resumes it. Use when a session heads in the wrong direction and steering would not suffice.",
    inputSchema: { type: 'object', properties: { session: SESSION_PARAM }, required: ['session'] },
  },
  {
    name: 'reply_session',
    description:
      "Answer a session's pending request as described by read_session. Fields depend on the request: permission takes `decision` (allowed or denied) and `scope` (once, session, always), or the `option` of an agent that lists its own; question takes `answers`, an object { question ID: [answers] }, or `status: cancelled`; plan takes `decision` (approved or rejected) and optional `followUpMode`; input takes `action` (accept, decline, cancel) and `content`. Without `request_id`, answers the pending request if exactly one exists.",
    inputSchema: {
      type: 'object',
      properties: {
        session: SESSION_PARAM,
        request_id: { type: 'string', description: 'Request ID returned by read_session.' },
        decision: { type: 'string', description: 'Permission: allowed or denied. Plan: approved or rejected.' },
        scope: { type: 'string', enum: ['once', 'session', 'always'], description: 'Permission scope, once by default.' },
        option: { type: 'string', description: 'Permission: identifier of the choice, among those read_session lists.' },
        answers: { type: 'object', description: 'Question: { "<id>": ["answer"] }, multiple answers if allowed.' },
        status: { type: 'string', enum: ['answered', 'cancelled'], description: 'Question: cancelled to decline answering.' },
        followUpMode: { type: 'string', description: 'Accepted plan: follow-up identifier offered by read_session.' },
        action: { type: 'string', enum: ['accept', 'decline', 'cancel'], description: 'MCP input: accept with `content`, or decline.' },
        content: { type: 'object', description: 'MCP input: requested values.' },
      },
      required: ['session'],
    },
  },
]

/** Global tool list replacing project-scoped tools. Add `list_projects` and `project` parameters, required except where calls make sense without projects (instance-wide account or global SILLAGE.md). Omit inter-session tools because external clients have neither a sender identity nor a turn receiving messages. */
const LIST_PROJECTS = {
  name: 'list_projects',
  annotations: { readOnlyHint: true },
  description:
    "List projects on this Sillage instance, their directories, working sessions and latest activity. Other tools accept `project`: a name or ID returned here. Call first when you do not know a project's Sillage name.",
  inputSchema: { type: 'object', properties: {} },
}

// Project creation fields mirror createProjectBodySchema; the daemon validates them again.
const PROJECT_CREATE_PROPERTIES = {
  name: { type: 'string', description: 'Project name.' },
  parentDir: { type: 'string', description: 'Existing absolute parent directory for a new folder.' },
  directory: { type: 'string', description: 'Name of the new folder inside parentDir.' },
  workspacePath: { type: 'string', description: 'Alternatively, register this existing absolute directory.' },
  folderPaths: { type: 'array', items: { type: 'string' }, description: 'Additional existing absolute directories to make available in this project’s Files menu.' },
  visibility: { type: 'string', enum: ['private', 'shared'], default: 'private' },
}
/**
 * Automation tools a personal discussion reaches without a project: without `project` they act on
 * the account's personal automations (`scheduled_tasks.project_id` NULL), as the daemon's
 * `ScheduleRequests` does with a null scope.
 */
const PERSONAL_SCHEDULE_TOOLS = ['schedule_task', 'list_schedules', 'update_schedule', 'run_schedule', 'create_automation']
const PERSONAL_SCHEDULE_NOTE = "Omit project for this account's personal automations: they belong to no project, only this account sees them, and each runs in its own directory, shared by its runs, with this account's default settings. Pass project only when the user targets one of their projects."

const SHARED_CONSENT = { type: 'boolean', description: 'Set true only after the user explicitly agrees to share all messages and attachments with members of a shared project.' }
const PERSONAL_TOOLS = [
  {
    name: 'move_session',
    description: 'Move this discussion itself into an existing project, preserving its ID, all messages and attachments. Use even if the project already has another session. Original files and personal memory stay in place. Finish this turn immediately after success. The move waits for background work, then the next turn uses the project workspace. For a new project use continue_in_project with mode move.',
    inputSchema: { type: 'object', properties: { project: { type: 'string', description: 'Exact destination project name or ID from list_projects.' }, allowShared: SHARED_CONSENT }, required: ['project'], additionalProperties: false },
  },
  { name: 'create_project', description: 'Create a Sillage project for this account, in a new folder or an existing directory. To turn this discussion into a project use continue_in_project with mode move instead.', inputSchema: { type: 'object', properties: PROJECT_CREATE_PROPERTIES, required: ['name'] } },
  {
    name: 'continue_in_project',
    description: 'Create a project for this discussion. Normally use mode move to keep this same session and its entire history. Finish your turn after success. Use mode brief only for a separate linked session that leaves the original discussion private. Both copy only selected files without overwriting. For an existing project use move_session.',
    inputSchema: { type: 'object', properties: {
      mode: { type: 'string', enum: ['move', 'brief'] },
      project: { type: 'object', description: 'A name creates the usual project folder. Override parentDir and directory, or supply workspacePath for an existing folder.', properties: PROJECT_CREATE_PROPERTIES, required: ['name'] },
      allowShared: SHARED_CONSENT,
      brief: { type: 'string', description: 'Required only in brief mode. The only history sent to the separate session.', maxLength: 40000 },
      prompt: { type: 'string', description: 'Next action to run automatically in the project, only when requested. Otherwise wait for the user.', maxLength: 40000 },
      files: { type: 'array', description: 'Relative file paths from this discussion to copy. Originals stay here.', items: { type: 'string' }, maxItems: 100 },
    }, required: ['project', 'mode'] },
  },
  { name: 'delete_project', description: 'Delete a project owned by this account from Sillage, including its conversations and board. Its disk workspace is preserved. Use an exact project name or ID; resolve ambiguous requests before deleting.', annotations: { destructiveHint: true, readOnlyHint: false }, inputSchema: { type: 'object', properties: { project: { type: 'string' } }, required: ['project'] } },
  { name: 'find_files', description: 'Find filenames in accessible Sillage project folders; optionally target one project. Returns absolute directory and relative file paths. To search elsewhere, use native CLI tools subject to their permissions and the user request.', annotations: { readOnlyHint: true }, inputSchema: { type: 'object', properties: { query: { type: 'string', minLength: 2 }, project: { type: 'string' } }, required: ['query'] } },
]
/**
 * The user guide (usesillage.dev/guide), bundled with this version as `guide/index.json` beside
 * this file in a build, read from `site/guide/` in a source checkout. Same pages as the website,
 * but those of the installed version: an agent asked what Sillage can do, or where a setting
 * lives, answers from them rather than from what it remembers. Always on, in every mode: they
 * read nothing of the user's.
 */
const GUIDE_LANGUAGE = { type: 'string', enum: ['en', 'fr'], description: 'Language of the pages, which also sets the interface labels they name. Defaults to the language of the user\'s Sillage interface, so the labels match their screen; set it only when the user asks for the other one.' }
const GUIDE_TOOLS = [
  {
    name: 'search_guide',
    annotations: { readOnlyHint: true, openWorldHint: false },
    description: "Search Sillage's user guide, for the version installed here. Use it when the user asks what Sillage can do, how to do something in Sillage, or where a setting lives, before answering from memory: then tell them where to go in the interface, with the labels the guide names, and who may change it. Returns the best matching pages with their summary, where each feature lives, who may use it and the editions (Desktop, Server) that offer it; read_guide gives a whole page.",
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', minLength: 2, description: 'What the user wants to do or know, in a few words, e.g. "schedule a nightly task" or "share a project with a colleague".' },
        language: GUIDE_LANGUAGE,
      },
      required: ['query'],
      additionalProperties: false,
    },
  },
  {
    name: 'read_guide',
    annotations: { readOnlyHint: true, openWorldHint: false },
    description: "Read a page of Sillage's user guide, for the version installed here, by its name from search_guide (e.g. `mcp-servers`). Without a page, lists every page by section.",
    inputSchema: {
      type: 'object',
      properties: {
        page: { type: 'string', description: 'Page name, as search_guide returns it. Omit for the list of pages.' },
        language: GUIDE_LANGUAGE,
      },
      additionalProperties: false,
    },
  },
]
const GUIDE_TOOL_NAMES = new Set(GUIDE_TOOLS.map((tool) => tool.name))

let guideIndex
function loadGuide() {
  if (guideIndex !== undefined) return guideIndex
  const candidates = [join(import.meta.dirname, 'guide/index.json'), join(import.meta.dirname, '../../../../site/guide/index.json')]
  const found = candidates.find((path) => existsSync(path))
  guideIndex = found ? JSON.parse(readFileSync(found, 'utf8')) : null
  return guideIndex
}

const foldText = (value) => String(value ?? '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase()
const GUIDE_STOPWORDS = new Set(['a', 'an', 'the', 'to', 'of', 'in', 'on', 'for', 'and', 'or', 'is', 'how', 'do', 'i', 'my', 'can', 'what', 'where', 'with', 'le', 'la', 'les', 'un', 'une', 'des', 'de', 'du', 'et', 'ou', 'en', 'comment', 'mon', 'ma', 'mes', 'je', 'est', 'pour', 'dans', 'sur', 'avec', 'que', 'quoi', 'ou'])

/** The address a page names inside the instance: the current project filled in, the public address in front when the administrator set one. */
function guideAddress(path) {
  if (!path) return ''
  const filled = HOME_PROJECT_ID ? path.replace(':project', HOME_PROJECT_ID) : path
  let base = ''
  try {
    const raw = db.prepare("SELECT value FROM app_settings WHERE key = 'publicUrl'").get()?.value
    const value = raw ? JSON.parse(raw) : ''
    if (typeof value === 'string' && /^https?:\/\//.test(value)) base = value.replace(/\/+$/, '')
  } catch { /* An unreadable setting leaves the path relative. */ }
  return `${base}${filled}`
}

function guideFacts(entry) {
  const lines = entry.where.map((where) => `  Where: ${where.label}${where.path ? ` (${guideAddress(where.path)})` : ''}`)
  if (entry.who) lines.push(`  Who: ${entry.who}`)
  lines.push(`  Editions: ${entry.editions.map((edition) => edition === 'desktop' ? 'Desktop' : 'Server').join(', ')}`)
  return lines
}

/**
 * The language of the session owner's Sillage interface, which the web records in their settings
 * (`interfaceLanguage`): the guide then names the labels they see. English when unknown.
 */
function interfaceLanguage() {
  try {
    const userId = USER?.id ?? (CURRENT_CONVERSATION ? db.prepare('SELECT user_id FROM conversations WHERE id = ?').get(CURRENT_CONVERSATION)?.user_id : null)
    const raw = userId ? db.prepare('SELECT data FROM user_settings WHERE user_id = ?').get(userId)?.data : null
    return raw && JSON.parse(raw).interfaceLanguage === 'fr' ? 'fr' : 'en'
  } catch {
    return 'en'
  }
}

function guideTool(name, args) {
  const index = loadGuide()
  if (!index) return { ...text('The user guide is not bundled with this build. It is online at https://usesillage.dev/docs.html.'), isError: true }
  const language = args?.language === 'fr' || args?.language === 'en' ? args.language : interfaceLanguage()
  const entryOf = (page) => page[language] ?? page.en
  if (name === 'read_guide') {
    const wanted = typeof args?.page === 'string' ? args.page.trim().replace(/\.(md|html)$/, '') : ''
    if (!wanted) {
      const sections = index.sections.map((section) => [`## ${section.title[language] ?? section.title.en}`, ...section.pages.map((slug) => {
        const page = index.pages.find((candidate) => candidate.slug === slug)
        return page ? `- ${slug}: ${entryOf(page).title}. ${entryOf(page).summary}` : null
      }).filter(Boolean)].join('\n'))
      return text(`Sillage user guide, ${index.pages.length} pages. Read one with read_guide({ page }).\n\n${sections.join('\n\n')}`)
    }
    const page = index.pages.find((candidate) => candidate.slug === wanted)
    if (!page) return { ...text(`No guide page “${wanted}”. Call read_guide without a page for the list, or search_guide.`), isError: true }
    const entry = entryOf(page)
    const addresses = entry.where.filter((where) => where.path).map((where) => `${where.label}: ${guideAddress(where.path)}`)
    const note = addresses.length ? `\n\nAddresses in this instance: ${addresses.join('; ')}.` : ''
    return text(`${entry.markdown.trim()}${note}\n\nOnline: https://usesillage.dev/${language === 'fr' ? 'fr/' : ''}guide/${page.slug}.html`)
  }
  const query = typeof args?.query === 'string' ? args.query : ''
  const terms = [...new Set(foldText(query).split(/[^a-z0-9]+/).filter((term) => term.length > 1 && !GUIDE_STOPWORDS.has(term)))]
  if (!terms.length) return { ...text('The `query` parameter needs at least one meaningful word.'), isError: true }
  // Both languages' words count, so a French question finds an English page and the reverse.
  const scored = index.pages.map((page) => {
    let score = 0
    for (const entry of [page.en, page.fr].filter(Boolean)) {
      const fields = [[entry.title, 6], [entry.keywords.join(' '), 4], [entry.summary, 3], [entry.where.map((where) => where.label).join(' '), 3]]
      const body = foldText(entry.markdown)
      for (const term of terms) {
        for (const [field, weight] of fields) if (foldText(field).includes(term)) score += weight
        const hits = body.split(term).length - 1
        score += Math.min(hits, 6) * 0.5
      }
    }
    return { page, score }
  }).filter((result) => result.score > 0).sort((a, b) => b.score - a.score).slice(0, 5)
  if (!scored.length) return text(`No guide page matches “${query}”. Call read_guide without a page for the list of pages.`)
  const blocks = scored.map(({ page }) => {
    const entry = entryOf(page)
    const lines = entry.markdown.split('\n').filter((line) => line.trim() && !line.startsWith('#') && !line.startsWith('- ') && !line.startsWith('>'))
    const best = lines.map((line) => ({ line, hits: terms.filter((term) => foldText(line).includes(term)).length })).sort((a, b) => b.hits - a.hits)[0]
    return [`- ${page.slug}: ${entry.title}`, `  ${entry.summary}`, ...guideFacts(entry), ...(best?.hits ? [`  Excerpt: ${best.line.trim().slice(0, 300)}`] : [])].join('\n')
  })
  return text(`Guide pages for “${query}” (read one with read_guide):\n\n${blocks.join('\n\n')}`)
}

const PERSONAL_DEFAULT_TOOLS = new Set(['rename_session', 'work_log', 'search_history', 'read_conversation', 'list_sessions', 'read_memory', 'write_memory', 'delete_memory', 'create_project', 'continue_in_project', 'find_files', 'list_models', ...PERSONAL_SCHEDULE_TOOLS])

function personalTools() {
  return [
    ...globalTools().map(tool => {
      if (tool.name === 'start_session') return { ...tool, description: `${tool.description} For a new idea from this personal discussion, create its dedicated project with continue_in_project first. Use an existing project only when the user explicitly targets it; never choose a catch-all project just because this tool requires a project. Control the returned session with read_session, message_session, steer_session and interrupt_session.` }
      if (!PERSONAL_DEFAULT_TOOLS.has(tool.name)) return tool
      const required = (tool.inputSchema.required ?? []).filter(key => key !== 'project')
      const memory = MEMORY_TOOLS.has(tool.name)
      return { ...tool,
        description: tool.name === 'list_models' ? `${tool.description} Omit project to use this account's defaults; no project is needed to discover models.` : memory ? `${tool.description} Without project, this is the account's shared personal memory. Changes are visible and editable in Sillage.` : PERSONAL_SCHEDULE_TOOLS.includes(tool.name) ? `${tool.description} ${PERSONAL_SCHEDULE_NOTE}` : `${tool.description} Omit project to include your personal discussions and accessible projects.`,
        inputSchema: { ...tool.inputSchema, required },
      }
    }),
    // A personal task's run tells its owner like a project run does.
    ...(noticesAllowed() ? [TOOLS.find(tool => tool.name === 'notify_user')] : []),
    TOOLS.find(tool => tool.name === 'rename_session'),
    TOOLS.find(tool => tool.name === 'describe_preview'),
    // A personal discussion reaches the account's own browser profiles.
    TOOLS.find(tool => tool.name === 'list_browser_profiles'),
    TOOLS.find(tool => tool.name === 'use_browser_profile'),
    TOOLS.find(tool => tool.name === 'request_browser_signin'),
    TOOLS.find(tool => tool.name === 'request_git_access'),
    TOOLS.find(tool => tool.name === 'propose_feature'),
    ...(WELCOME ? TOOLS.filter(tool => WELCOME_TOOLS.has(tool.name)) : []),
    ...PERSONAL_TOOLS,
  ]
}

const SESSION_ONLY_TOOLS = new Set([
  'describe_preview',
  'attach_project_folder',
  'list_project_folders',
  'move_session',
  'rename_session',
  'set_topic',
  'attach_card',
  'detach_card',
  'send_session_message',
  'broadcast_session_message',
  'notify_when_done',
  'read_session_messages',
  'read_review_change',
  'publish_review_guide',
  'request_decision',
  'withdraw_decision',
  'notify_user',
  'install_mcp_server',
  'list_mcp_servers',
  'search_skills',
  'install_skill',
  'offer_user_browser',
  'propose_feature',
  'list_browser_profiles',
  'use_browser_profile',
  'request_browser_signin',
  'request_git_access',
  'show_welcome_card',
  'apply_user_setting',
  'show_interface',
])

/** A guided review's reading session has these tools and no other (`REVIEW`). Must match `REVIEW_TOOLS` in `review-guides/policy.ts`. */
const REVIEW_TOOLS = new Set(['read_review_change', 'publish_review_guide'])

/** The welcome conversation's own tools, offered there only (`WELCOME`). */
const WELCOME_TOOLS = new Set(['show_welcome_card', 'apply_user_setting', 'show_interface'])

/** Session tools a personal discussion keeps, though it runs without a project. */
const PERSONAL_SESSION_TOOLS = new Set(['move_session', 'rename_session', 'describe_preview', 'list_browser_profiles', 'use_browser_profile', 'request_browser_signin', 'request_git_access', 'propose_feature', 'notify_user', ...WELCOME_TOOLS])

/** Tools permitting some calls without projects. */
const PROJECT_OPTIONAL_TOOLS = new Set(['count_active_sessions', 'read_instructions', 'edit_instructions', 'write_instructions'])

const PROJECT_PARAM = {
  type: 'string',
  description: 'Target project name or ID from list_projects.',
}

/** `card` replaces the current conversation's card, unavailable to external clients. */
const CARD_PARAM = { type: 'integer', description: 'Target card number from list_cards.' }

function globalTools() {
  return [
    LIST_PROJECTS,
    ...[...TOOLS.filter((tool) => !SESSION_ONLY_TOOLS.has(tool.name)), ...GLOBAL_ONLY_TOOLS].map((tool) => {
      const byCard = tool.name === 'add_card_note' || tool.name === 'update_issue'
      const optional = PROJECT_OPTIONAL_TOOLS.has(tool.name)
      const required = [...(optional ? [] : ['project']), ...(byCard ? ['card'] : []), ...(tool.inputSchema.required ?? [])]
      const properties = Object.fromEntries(
        Object.entries(tool.inputSchema.properties ?? {}).map(([key, value]) =>
          // Outside sessions, 'yours' identifies no CLI: the daemon selects Claude.
          key === 'agent' && !PERSONAL && typeof value.description === 'string'
            ? [key, { ...value, description: value.description.replace('Omit to use yours.', 'Omit to use Claude.').replace('Defaults to yours.', 'Defaults to Claude.') }]
            : [key, value],
        ),
      )
      return {
        ...tool,
        description: byCard ? `${tool.description} Outside a session, select the card with the required card parameter.` : tool.description.replace('Returns its ID; use notify_when_done if you need to resume when it finishes.', 'Returns its ID; use read_session or wait_for_session to follow its progress.'),
        inputSchema: {
          ...tool.inputSchema,
          properties: {
            project: optional ? { ...PROJECT_PARAM, description: `${PROJECT_PARAM.description} Omit for ${tool.name === 'count_active_sessions' ? 'the whole instance' : 'global scope only'}.` } : PROJECT_PARAM,
            ...(byCard ? { card: CARD_PARAM } : {}),
            ...properties,
          },
          ...(required.length > 0 ? { required } : {}),
        },
      }
    }),
  ]
}

/** Global call project set in `callScope().projectId` and `callScope().memoryDir`, or rejection returned unchanged. Resolve by ID, exact name, then unique approximate name; guessing between two would write to the wrong project. */
function selectProject(name, args) {
  if (name === 'list_projects') return null
  if (PERSONAL && (PERSONAL_SESSION_TOOLS.has(name) || name === 'create_project' || name === 'continue_in_project' || (PERSONAL_DEFAULT_TOOLS.has(name) && !args?.project))) {
    callScope().projectId = ''
    callScope().memoryDir = join(MEMORY_ROOT, 'users', USER.id)
    return null
  }
  const wanted = typeof args?.project === 'string' ? args.project.trim() : ''
  if (!wanted) {
    if (name === 'count_active_sessions' || (PROJECT_OPTIONAL_TOOLS.has(name) && (args?.scope === 'global' || (PERSONAL && args?.scope !== 'project')))) {
      callScope().projectId = ''
      callScope().memoryDir = ''
      return null
    }
    return { ...text('The `project` parameter is required: a project name or ID from list_projects.'), isError: true }
  }
  const rows = visibleProjects()
  const lower = wanted.toLowerCase()
  let found = rows.filter((row) => row.id === wanted)
  if (found.length === 0) found = rows.filter((row) => row.name.toLowerCase() === lower)
  if (found.length === 0) found = rows.filter((row) => row.name.toLowerCase().includes(lower))
  if (found.length !== 1) {
    return {
      ...text(
        found.length === 0
          ? `No project “${wanted}”. Use list_projects for names and IDs.`
          : `Multiple projects match “${wanted}”: ${found.map((row) => `${row.name} (${row.id})`).join(', ')}. Be more specific.`,
      ),
      isError: true,
    }
  }
  callScope().projectId = found[0].id
  callScope().memoryDir = join(MEMORY_ROOT, 'projects', callScope().projectId)
  return null
}

/** Global projects visible in the account's interface (owned and shared, archived ones left out), further restricted by optional allowlists. Combine both filters like API tokens: borrowing identities never expands them. A copy of the read rule in `apps/server/src/projects/access.ts`: `scope-rule.test.ts` checks that both list the same projects. */
function visibleProjects() {
  const accountId = USER?.id ?? db.prepare('SELECT user_id AS id FROM conversations WHERE id = ?').get(CURRENT_CONVERSATION)?.id
  if (!accountId) return []
  return db
    .prepare(
      `SELECT id, name FROM projects
       WHERE archived_at IS NULL AND (owner_id = ? OR visibility = 'shared')
       ORDER BY position, name`,
    )
    .all(accountId)
    .filter((row) => ALLOWED_PROJECTS.length === 0 || ALLOWED_PROJECTS.includes(row.id))
}

/** Refusal for a call aimed at another project while the home project keeps its sessions inside it. Must match `CROSS_PROJECTS_OFF` in `apps/server/src/projects/cross-projects.ts`, which the daemon returns for the same case. */
const CROSS_PROJECTS_OFF =
  "This session can only act within its own project. To let this project's sessions read and act on the account's other projects, the project owner enables “Act on my other projects” on the project page, Agents tab, under “Agent tools” (French interface: « Agir sur mes autres projets », onglet « Agents », « Outils des agents »). Tell the user about this setting instead of working around it."

/** Conversation-mode tools that accept `project` to work in another of the account's projects. Work, not configuration: reading history and state, sessions, cards, worktrees, actions and schedules, plus read-only memory and instructions. Configuration edits and tools bound to this session (rename, move, own card attachment, decisions, MCP proposals) stay in the home project. */
const CROSS_TOOLS = new Set([
  'work_log', 'search_history', 'read_conversation', 'list_sessions', 'find_file_edits',
  'list_cards', 'read_card', 'add_card_note', 'move_card', 'update_card', 'create_card', 'link_cards', 'unlink_cards', 'update_issue',
  'list_actions', 'run_action', 'read_action_output', 'list_terminals', 'read_terminal', 'start_session', 'list_worktrees', 'schedule_task', 'list_schedules', 'update_schedule', 'run_schedule', 'list_models',
  'send_session_message', 'notify_when_done', 'read_instructions', 'read_memory',
])

const CROSS_PROJECT_PARAM = {
  type: 'string',
  description:
    "Another of this account's projects, by name or ID from list_projects; omit for this project. Requires this project's “Act on my other projects” setting: without it the call says so, and you should tell the user how to enable it.",
}

/** Read on every call rather than at startup, so toggling the setting applies to running sessions. */
function crossProjectsOpen() {
  if (GLOBAL) return false
  try {
    return Boolean(db.prepare('SELECT cross_projects AS open FROM projects WHERE id = ?').get(HOME_PROJECT_ID)?.open)
  } catch {
    // Database older than the setting.
    return false
  }
}

/** Conversation-mode tools: a `project` parameter on the cross-project ones. Offered whether or not the setting is on, so a request about another project reaches the explanation instead of a silent limit. */
function projectTools(tools) {
  return tools.map((tool) => !CROSS_TOOLS.has(tool.name)
    ? tool
    : { ...tool, inputSchema: { ...tool.inputSchema, properties: { project: CROSS_PROJECT_PARAM, ...(tool.inputSchema.properties ?? {}) } } })
}

/** Points a conversation-mode call at the requested project, or returns the refusal. The caller restores the home project afterward. */
function selectCrossProject(name, args) {
  const wanted = typeof args?.project === 'string' ? args.project.trim() : ''
  if (!wanted || !CROSS_TOOLS.has(name)) return null
  const rows = visibleProjects()
  const lower = wanted.toLowerCase()
  let found = rows.filter((row) => row.id === wanted)
  if (found.length === 0) found = rows.filter((row) => row.name.toLowerCase() === lower)
  if (found.length === 0) found = rows.filter((row) => row.name.toLowerCase().includes(lower))
  if (found.length === 1 && found[0].id === HOME_PROJECT_ID) return null
  if (!crossProjectsOpen()) return { ...text(CROSS_PROJECTS_OFF), isError: true }
  if (found.length !== 1) {
    return {
      ...text(
        found.length === 0
          ? `No project “${wanted}” accessible to this account. Use list_projects for names and IDs.`
          : `Multiple projects match “${wanted}”: ${found.map((row) => `${row.name} (${row.id})`).join(', ')}. Be more specific.`,
      ),
      isError: true,
    }
  }
  if (familyOffIn(found[0].id, name)) {
    return { ...text(`${name} is turned off in project “${found[0].name}”: its owner chose not to give agents this tool family there. Tell the user instead of working around it.`), isError: true }
  }
  callScope().projectId = found[0].id
  const mode = db.prepare('SELECT memory_mode AS mode FROM projects WHERE id = ?').get(callScope().projectId)?.mode
  // Project memory directories are siblings under the memory root; a native-memory project has none.
  const root = HOME_MEMORY_DIR ? dirname(dirname(HOME_MEMORY_DIR)) : join(dirname(DB_PATH), 'memory')
  callScope().memoryDir = mode === 'native' ? '' : join(root, 'projects', callScope().projectId)
  return null
}

/** Agents an administrator added, by name. The ones turned off or removed are not `offered`, but past sessions still name them. */
function addedAgents() {
  try {
    return db.prepare('SELECT key, name, enabled AND removed_at IS NULL AS offered FROM acp_agents ORDER BY name COLLATE NOCASE, key').all()
  } catch {
    // Database older than the table.
    return []
  }
}

/** An agent as tools print it: `claude`, `Goose (acp-goose)`. Must match `describeAgent` in `apps/server/src/sessions/agent-requests-models.ts`. */
function agentName(agent) {
  const added = addedAgents().find(({ key }) => key === agent)
  return added ? `${added.name} (${agent})` : agent
}

/** Added agents this caller may start. An API token hears only of those it names: in its rules, or as its default agent when it has none. */
function offeredAgents() {
  const offered = addedAgents().filter((agent) => agent.offered)
  if (!API_TOKEN_ID) return offered
  const token = db.prepare('SELECT agent, execution_policy AS policy FROM api_tokens WHERE id = ?').get(API_TOKEN_ID)
  const named = token.policy ? JSON.parse(token.policy).agents.map((rule) => rule.agent) : [token.agent]
  return offered.filter(({ key }) => named.includes(key))
}

/** The `agent` parameters with the added agents, read on every list: they come and go while a session runs. */
function withAddedAgents(tools) {
  const offered = offeredAgents()
  if (offered.length === 0) return tools
  const names = offered.map(({ key }) => agentName(key)).join(', ')
  return tools.map((tool) => {
    const agent = tool.inputSchema.properties?.agent
    if (!agent) return tool
    const widened = {
      ...agent,
      ...(agent.enum ? { enum: [...agent.enum, ...offered.map(({ key }) => key)] } : {}),
      description: `${agent.description} Also on this server: ${names}.`,
    }
    return { ...tool, inputSchema: { ...tool.inputSchema, properties: { ...tool.inputSchema.properties, agent: widened } } }
  })
}

/** Explains a conversation missing from the targeted project when it lives in another project of the account: name that project if this one may reach it, otherwise the setting. Empty when there is nothing to add. */
function elsewhereHint(id) {
  if (GLOBAL || !id) return ''
  const bare = id.replace(/^session:/, '').trim()
  const row = db.prepare('SELECT project_id AS projectId FROM conversations WHERE id = ? AND project_id IS NOT NULL AND project_id != ?').get(bare, callScope().projectId)
  const project = row && visibleProjects().find((entry) => entry.id === row.projectId)
  if (!project) return ''
  return crossProjectsOpen()
    ? ` It belongs to project “${project.name}”: call again with project="${project.name}".`
    : ` It belongs to project “${project.name}”. ${CROSS_PROJECTS_OFF}`
}

/** Session that wrote to this one from another project, so a reply can reach it even when this project keeps its sessions inside it: answering is not reaching out. */
function replyPeer(id) {
  return (
    db
      .prepare(
        `SELECT c.id AS id, c.title AS title, c.agent AS agent, c.status AS status,
                c.background_count AS background, c.loop_count AS loops,
                c.archived_at AS archivedAt, c.project_id AS projectId
         FROM conversations AS c
         WHERE c.id = ? AND c.project_id IS NOT NULL AND EXISTS (
           SELECT 1 FROM session_messages AS m WHERE m.from_conversation_id = c.id AND m.to_conversation_id = ?)`,
      )
      .get(id, CURRENT_CONVERSATION) ?? null
  )
}

/** Pauses longer than this between journal events are not counted as work: the session was waiting for someone. */
const WORK_GAP_MS = 5 * 60_000
const WORK_LOG_MAX_DAYS = 31
const WORK_LOG_MAX_SESSIONS = 300

function localDay(ts) {
  const d = new Date(ts)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

function parseDay(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(typeof value === 'string' ? value.trim() : '')
  if (!match) return null
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]))
  return localDay(date.getTime()) === match[0] ? date.getTime() : null
}

function hoursMinutes(ms) {
  const minutes = Math.round(ms / 60_000)
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, '0')}`
}

const clock = (ts) => new Date(ts).toTimeString().slice(0, 5)

/** Projects work_log covers: the targeted one, or without `project` every project this session may reach (plus personal discussions outside a project session). */
function workLogScope(args) {
  const named = typeof args?.project === 'string' && args.project.trim() !== ''
  if (callScope().projectId && (named || (GLOBAL && !PERSONAL))) return { projects: [callScope().projectId], personal: false, note: '' }
  if (GLOBAL) return { projects: visibleProjects().map((row) => row.id), personal: PERSONAL, note: '' }
  if (crossProjectsOpen()) return { projects: visibleProjects().map((row) => row.id), personal: false, note: '' }
  return { projects: [HOME_PROJECT_ID], personal: false, note: `Only this project is listed. ${CROSS_PROJECTS_OFF}` }
}

function workLog(args) {
  const toDay = args?.to === undefined ? parseDay(localDay(Date.now())) : parseDay(args.to)
  if (toDay === null) return { ...text('`to` must be a date as YYYY-MM-DD.'), isError: true }
  const fromDay = args?.from === undefined ? new Date(toDay).setDate(new Date(toDay).getDate() - 6) : parseDay(args.from)
  if (fromDay === null) return { ...text('`from` must be a date as YYYY-MM-DD.'), isError: true }
  if (fromDay > toDay) return { ...text('`from` must not be after `to`.'), isError: true }
  const end = new Date(toDay).setDate(new Date(toDay).getDate() + 1)
  if (end - fromDay > (WORK_LOG_MAX_DAYS + 1) * 86_400_000) return { ...text(`At most ${WORK_LOG_MAX_DAYS} days per call: split the range.`), isError: true }

  const accountId = USER?.id ?? db.prepare('SELECT user_id AS id FROM conversations WHERE id = ?').get(CURRENT_CONVERSATION)?.id
  const scope = workLogScope(args)
  const placeholders = scope.projects.map(() => '?').join(', ') || 'NULL'
  // Archived sessions count too: archiving tidies the list, the work was still done.
  const sessions = db
    .prepare(
      `SELECT c.id AS id, c.title AS title, c.agent AS agent, c.project_id AS projectId,
              p.name AS projectName, k.number AS cardNumber, k.title AS cardTitle, w.name AS branch
       FROM conversations AS c
       LEFT JOIN projects AS p ON p.id = c.project_id
       LEFT JOIN cards AS k ON k.id = c.card_id
       LEFT JOIN worktrees AS w ON w.id = c.worktree_id
       WHERE c.user_id = ? AND c.updated_at >= ? AND c.created_at < ?
         AND (c.project_id IN (${placeholders})${scope.personal ? ' OR c.project_id IS NULL' : ''})
       ORDER BY c.created_at
       LIMIT ${WORK_LOG_MAX_SESSIONS + 1}`,
    )
    .all(accountId, fromDay, end, ...scope.projects)
  const truncated = sessions.length > WORK_LOG_MAX_SESSIONS

  // Only the timestamp column is read, so large payloads are never loaded.
  const stamps = db.prepare('SELECT ts FROM events WHERE conversation_id = ? AND ts >= ? AND ts < ? ORDER BY seq')
  /** day → project → { active, first, last, sessions[] } */
  const days = new Map()
  for (const session of sessions.slice(0, WORK_LOG_MAX_SESSIONS)) {
    const perDay = new Map()
    let previous = null
    for (const { ts } of stamps.iterate(session.id, fromDay, end)) {
      const day = localDay(ts)
      const entry = perDay.get(day) ?? { active: 0, first: ts, last: ts }
      if (previous !== null && localDay(previous) === day && ts - previous <= WORK_GAP_MS) entry.active += Math.max(0, ts - previous)
      entry.last = Math.max(entry.last, ts)
      entry.first = Math.min(entry.first, ts)
      perDay.set(day, entry)
      previous = ts
    }
    for (const [day, entry] of perDay) {
      const projects = days.get(day) ?? new Map()
      const key = session.projectName ?? 'Personal discussions'
      const group = projects.get(key) ?? { active: 0, first: entry.first, last: entry.last, sessions: [] }
      group.active += entry.active
      group.first = Math.min(group.first, entry.first)
      group.last = Math.max(group.last, entry.last)
      group.sessions.push({ ...session, ...entry })
      projects.set(key, group)
      days.set(day, projects)
    }
  }

  const range = `${localDay(fromDay)} to ${localDay(toDay)}`
  if (days.size === 0) return text([`No session activity from ${range}.`, scope.note].filter(Boolean).join('\n\n'))
  const lines = [`Work log from ${range} (server time zone; active time excludes pauses over 5 minutes):`]
  for (const day of [...days.keys()].sort()) {
    const projects = days.get(day)
    const total = [...projects.values()].reduce((sum, group) => sum + group.active, 0)
    lines.push('', `## ${day} — ${hoursMinutes(total)} active`)
    for (const [name, group] of [...projects].sort((a, b) => b[1].active - a[1].active)) {
      lines.push(`- ${name}: ${hoursMinutes(group.active)} (${clock(group.first)}–${clock(group.last)})`)
      for (const entry of group.sessions.sort((a, b) => b.active - a.active)) {
        const extras = [
          entry.cardNumber ? `card:${entry.cardNumber} “${entry.cardTitle}”` : null,
          entry.branch ? `branch ${entry.branch}` : null,
        ].filter(Boolean)
        lines.push(`  - ${sessionReference(entry.id)} “${entry.title}” (${agentName(entry.agent)}): ${hoursMinutes(entry.active)}, ${clock(entry.first)}–${clock(entry.last)}${extras.length ? ` · ${extras.join(' · ')}` : ''}`)
      }
    }
  }
  if (truncated) lines.push('', `Only the first ${WORK_LOG_MAX_SESSIONS} sessions were counted: narrow the range.`)
  if (scope.note) lines.push('', scope.note)
  return text(lines.join('\n'))
}

/** Footer of list_projects in conversation mode: whether those projects are reachable from here. */
function crossProjectsNote() {
  return crossProjectsOpen()
    ? 'This project lets its sessions act on these projects: pass `project` to the tools that accept it.'
    : CROSS_PROJECTS_OFF
}

function listProjects() {
  const visible = new Set(visibleProjects().map((row) => row.id))
  return db
    .prepare(
      `SELECT p.id AS id, p.name AS name, p.workspace_path AS path, p.visibility,
              sum(CASE WHEN ${WORKING} THEN 1 ELSE 0 END) AS working,
              max(c.updated_at) AS lastActivity
       FROM projects AS p
       LEFT JOIN conversations AS c ON c.project_id = p.id AND c.archived_at IS NULL
       GROUP BY p.id
       ORDER BY p.position, p.name`,
    )
    .all()
    .filter((row) => visible.has(row.id))
}

function renderProjects(rows) {
  if (rows.length === 0) return 'No projects in this instance.'
  if (callScope().hideHistory) return rows.map((row) => `- ${row.name} (id ${row.id}) — ${row.path}`).join('\n')
  return [
    `${rows.length} project(s):`,
    ...rows.map(
      (row) =>
        `- ${row.name} (id ${row.id}) — ${row.path}${PERSONAL && row.visibility === 'shared' ? ' — shared (members can read moved sessions)' : ''}${row.working ? ` — ${row.working} working session(s)` : ''}${row.lastActivity ? ` — latest activity ${ago(row.lastActivity)}` : ' — no conversations'}`,
    ),
  ].join('\n')
}

/** Converts free text to FTS5 queries. Quote every term to neutralize engine syntax: `-` or `\"` inside sentences must not fail queries. Unlike interface search, omit final-term prefixes because complete queries arrive without ongoing typing. Must match `apps/server/src/search/search-messages.ts`. */
function toMatchQuery(input) {
  return input
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((term) => `"${term.replaceAll('"', '""')}"`)
    .join(' ')
}

/** Project conversations with matching messages. Retain only each conversation's highest-ranked message because agents seek conversations to open, not isolated messages; overfetch SQL results then trim. Read server-maintained `search_messages` (`apps/server/src/search/search-index.ts`), a derived index rather than authority, repairable with `pnpm search:reindex`. */
/** Bound visibility in SQL before selecting transcripts or search excerpts. */
function conversationScope(alias = 'c') {
  return PERSONAL && !callScope().projectId
    ? { sql: `((${alias}.project_id IS NULL AND ${alias}.user_id = ?) OR ${alias}.project_id IN (SELECT id FROM projects WHERE owner_id = ? OR visibility = 'shared'))`, args: [USER.id, USER.id] }
    : { sql: `${alias}.project_id = ?`, args: [callScope().projectId] }
}

function searchHistory(query, limit) {
  const scope = conversationScope()
  const match = toMatchQuery(query)
  if (!match) return []

  const rows = db
    .prepare(
      `SELECT m.conversation_id AS id,
              c.title AS title,
              c.agent AS agent,
              c.archived_at AS archivedAt,
              m.ts AS ts,
              snippet(search_messages, 0, '', '', '...', 15) AS excerpt
       FROM search_messages AS m
       JOIN conversations AS c ON c.id = m.conversation_id
       WHERE search_messages MATCH ?
         AND ${scope.sql}
         AND c.id != ?
       ORDER BY bm25(search_messages)
       LIMIT ?`,
    )
    .all(match, ...scope.args, CURRENT_CONVERSATION, limit * 5)

  const best = new Map()
  for (const row of rows) {
    if (!best.has(row.id)) best.set(row.id, row)
    if (best.size >= limit) break
  }
  return [...best.values()]
}

/** Conversation messages excluding tools. Match search extraction: same text blocks and exclusion of subagent messages belonging to side panels. Check `project_id` here as well as during search because agents can fabricate IDs. */
function readConversation(id) {
  const scope = conversationScope()
  id = id.replace(/^session:/i, '')
  const conversation = db
    .prepare(
      `SELECT c.id, c.title, c.agent, c.created_at AS createdAt
       FROM conversations AS c
       WHERE c.id = ? AND ${scope.sql}`,
    )
    .get(id, ...scope.args)
  if (!conversation) return null

  const messages = db
    .prepare(
      `SELECT event.seq AS seq,
              event.payload ->> '$.role' AS role,
              event.ts AS ts,
              group_concat(block.value ->> '$.text', char(10)) AS text
       FROM events AS event, json_each(event.payload ->> '$.blocks') AS block
       WHERE event.conversation_id = ?
         AND event.type = 'message.completed'
         AND block.value ->> '$.type' = 'text'
         AND coalesce(event.payload ->> '$.parentToolCallId', '') = ''
       GROUP BY event.seq
       ORDER BY event.seq`,
    )
    .all(id)

  return { conversation, messages }
}

/** Conversations work while turns run or detached work continues afterward. Read counters from conversation rows rather than derive them from journals: `idle` means turn completion, not work completion, and replaying every listed journal would be expensive. Daemon startup zeroes counters so nonzero values describe live processes. */
const WORKING = `(c.status = 'running' OR c.background_count > 0 OR c.loop_count > 0)`

/** Working and recently seen project conversations. Include working conversations regardless of window: sessions started three hours ago but still running are precisely what must not be missed. The window limits only others. */
function listSessions(withinMinutes) {
  const scope = conversationScope()
  return db
    .prepare(
      `SELECT c.id AS id,
              c.title AS title,
              c.agent AS agent,
              c.status AS status,
              c.background_count AS background,
              c.loop_count AS loops,
              c.updated_at AS updatedAt,
              w.name AS worktree,
              t.name AS topic,
              coalesce(w.path, p.workspace_path, d.path) AS path
       FROM conversations AS c
       LEFT JOIN projects AS p ON p.id = c.project_id
       LEFT JOIN worktrees AS w ON w.id = c.worktree_id
       LEFT JOIN personal_workspaces AS d ON d.id = c.workspace_id
       LEFT JOIN topics AS t ON t.id = c.topic_id
       WHERE ${scope.sql}
         AND c.id != ?
         AND c.archived_at IS NULL
         AND (${WORKING} OR c.updated_at >= ?)
       ORDER BY c.updated_at DESC
       LIMIT 50`,
    )
    .all(...scope.args, CURRENT_CONVERSATION, Date.now() - withinMinutes * 60_000)
}

/** Worktree branch and modified-file count, or null if git fails. Read disk at call time: journals cannot reliably describe current trees when sessions change branches beneath others. One call per distinct tree rather than session, so ten root sessions share one `git status`. */
function gitState(path, cache) {
  if (cache.has(path)) return cache.get(path)
  let state = null
  try {
    const out = execFileSync('git', ['-C', path, 'status', '--porcelain=v1', '--branch'], {
      encoding: 'utf8',
      timeout: 3000,
      stdio: ['ignore', 'pipe', 'ignore'],
    })
    const [head = '', ...files] = out.split('\n').filter(Boolean)
    const branch = head.startsWith('## HEAD (no branch)')
      ? 'detached HEAD'
      : head.replace(/^## (No commits yet on )?/, '').split('...')[0].split(' ')[0]
    state = { branch, dirty: files.length }
  } catch {
    // Nonrepository, missing directory, or absent Git: information is simply unavailable.
  }
  cache.set(path, state)
  return state
}

/** Whether a conversation works, from a row containing status and counters. */
const isWorking = (row) => row.status === 'running' || row.background > 0 || row.loops > 0

/** Whether messages would be held instead of waking idle recipients. Apply relay rules during send so senders awaiting replies immediately know human intervention is required. */
function predictHold(to, replyTo) {
  let depth = 0
  let parent = replyTo
  const up = db.prepare(`SELECT reply_to AS replyTo FROM session_messages WHERE id = ?`)
  while (parent && depth < MAX_HOPS) {
    depth++
    parent = up.get(parent)?.replyTo ?? null
  }
  if (depth >= MAX_HOPS) return 'loop'

  const row = db
    .prepare(
      `SELECT count(*) AS total FROM session_messages
       WHERE to_conversation_id = ? AND kind = 'message' AND delivered_via = 'wake'
         AND delivered_at > ?`,
    )
    .get(to, Date.now() - 60 * 60 * 1000)
  return row.total >= WAKES_PER_HOUR ? 'rate' : null
}

function broadcast(body) {
  const targets = db
    .prepare(
      `SELECT c.id AS id FROM conversations AS c
       WHERE c.project_id = ? AND c.id != ? AND c.archived_at IS NULL AND ${WORKING}`,
    )
    .all(callScope().projectId, CURRENT_CONVERSATION)
  if (targets.length === 0) return 0

  const insert = writeDb().prepare(
    `INSERT INTO session_messages
       (id, project_id, from_conversation_id, to_conversation_id, kind, body, created_at)
     VALUES (?, ?, ?, ?, 'broadcast', ?, ?)`,
  )
  const now = Date.now()
  // Immediate, like `writeTransaction` in packages/db: take the write lock up front so busy_timeout applies.
  writeDb().transaction(() => {
    for (const target of targets) insert.run(randomUUID(), callScope().projectId, CURRENT_CONVERSATION, target.id, body, now)
  }).immediate()
  return targets.length
}

/** Adds a watch unless an open watch for the same target already exists. */
function watch(target) {
  const open = db
    .prepare(
      `SELECT 1 AS yes FROM session_watches
       WHERE watcher_conversation_id = ? AND target_conversation_id = ? AND fired_at IS NULL`,
    )
    .get(CURRENT_CONVERSATION, target)
  if (open) return false
  writeDb()
    .prepare(
      `INSERT INTO session_watches (id, project_id, watcher_conversation_id, target_conversation_id, created_at)
       VALUES (?, ?, ?, ?, ?)`,
    )
    .run(randomUUID(), callScope().projectId, CURRENT_CONVERSATION, target, Date.now())
  return true
}

/** Current conversation worktree, or `undefined` when its identity is unknown. Compare only shared trees: identical relative paths in separate worktrees represent different disk files and cannot collide. */
function currentWorktree() {
  if (PERSONAL) return undefined
  const row = db
    .prepare(`SELECT worktree_id AS worktreeId FROM conversations WHERE id = ?`)
    .get(CURRENT_CONVERSATION)
  return row ? row.worktreeId : undefined
}

/** Other sessions editing this file and their current state. Include activity with edits: callers need both provenance and whether work continues to decide whether to wait. Specific-path queries are unbounded because uncommitted edits outlive sessions; general lists need bounded windows. Scan events without type indexes: measured 30 ms over 115,000 rows for an occasional diagnostic tool. A partial index is the next step if this becomes hot. */
/** Most recent edit outside the window, so empty results disclose older evidence. Otherwise 'nothing in 120 minutes' would imply nobody touched the file. Run one extra query only when results are empty. */
function oldestOutsideWindow({ path, byName, withinMinutes }) {
  const worktree = currentWorktree()
  const filters = [
    `e.type = 'file.edited'`,
    `c.project_id = ?`,
    `c.id != ?`,
    worktree === undefined ? null : `c.worktree_id IS ?`,
    `e.ts < ?`,
    path === null
      ? null
      : byName
        ? `e.payload ->> '$.path' LIKE '%/' || ?`
        : `e.payload ->> '$.path' = ?`,
  ].filter(Boolean)

  const params = [callScope().projectId, CURRENT_CONVERSATION]
  if (worktree !== undefined) params.push(worktree)
  params.push(Date.now() - withinMinutes * 60_000)
  if (path !== null) params.push(path)

  const row = db
    .prepare(
      `SELECT max(e.ts) AS ts
       FROM events AS e
       JOIN conversations AS c ON c.id = e.conversation_id
       WHERE ${filters.join(' AND ')}`,
    )
    .get(...params)
  return row?.ts ?? null
}

function findFileEdits({ path, withinMinutes }) {
  const exact = path ? path.replace(/^\.\//, '') : null
  const rows = queryEdits({ path: exact, byName: false, withinMinutes })
  if (rows.length > 0 || !exact) return rows

  // Fallback rather than union: exact-path matches make same-named files elsewhere
  // irrelevant. Basename matching serves callers knowing only filenames or using
  // a directory different from journal paths.
  return queryEdits({ path: exact.split('/').pop(), byName: true, withinMinutes })
}

function queryEdits({ path, byName, withinMinutes }) {
  const worktree = currentWorktree()

  const filters = [
    `e.type = 'file.edited'`,
    `c.project_id = ?`,
    `c.id != ?`,
    // `IS` rather than `=`: null worktrees mean project roots, the common case,
    // and SQL equality never matches nulls.
    worktree === undefined ? null : `c.worktree_id IS ?`,
    // Apply windows to path searches too. Journals retain edits indefinitely, including
    // long-committed ones: unbounded results would mix edits unrelated to current
    // tree state with relevant changes
    // and imply sessions are still working on them.
    `e.ts >= ?`,
    path === null
      ? null
      : byName
        ? `e.payload ->> '$.path' LIKE '%/' || ?`
        : `e.payload ->> '$.path' = ?`,
  ].filter(Boolean)

  const params = [callScope().projectId, CURRENT_CONVERSATION]
  if (worktree !== undefined) params.push(worktree)
  params.push(Date.now() - withinMinutes * 60_000)
  if (path !== null) params.push(path)

  return db
    .prepare(
      `SELECT e.conversation_id AS id,
              c.title AS title,
              c.agent AS agent,
              c.status AS status,
              c.background_count AS background,
              c.loop_count AS loops,
              w.name AS worktree,
              e.payload ->> '$.path' AS path,
              e.payload ->> '$.action' AS action,
              max(e.ts) AS ts,
              count(*) AS edits
       FROM events AS e
       JOIN conversations AS c ON c.id = e.conversation_id
       LEFT JOIN worktrees AS w ON w.id = c.worktree_id
       WHERE ${filters.join(' AND ')}
       -- Group by expressions rather than aliases: worktrees has a path column
       -- and events has a ts column, which SQLite prefers over output aliases.
       -- Grouping by aliases used to group only by conversation, accumulating
       -- counts across files and choosing an arbitrary path from each group.
       GROUP BY e.conversation_id, e.payload ->> '$.path'
       ORDER BY max(e.ts) DESC
       LIMIT ${EDIT_ROW_LIMIT}`,
    )
    .all(...params)
}

/** Instance-wide counts solely to answer whether restarting the service is safe. Return numbers only: callers need to know if anyone would be interrupted, not identities or work titles that would expose unrelated projects. */
function countActiveSessions() {
  const row = db
    .prepare(
      `SELECT
         sum(CASE WHEN ${WORKING} THEN 1 ELSE 0 END) AS working,
         sum(CASE WHEN ${WORKING} AND c.project_id = ? THEN 1 ELSE 0 END) AS here,
         sum(CASE WHEN c.status = 'awaiting_input' THEN 1 ELSE 0 END) AS awaiting,
         min(CASE WHEN ${WORKING} THEN c.updated_at END) AS oldest
       FROM conversations AS c
       WHERE c.archived_at IS NULL`,
    )
    .get(callScope().projectId)

  const self = db
    .prepare(`SELECT 1 AS yes FROM conversations AS c WHERE c.id = ? AND ${WORKING}`)
    .get(CURRENT_CONVERSATION)

  return {
    working: row?.working ?? 0,
    here: row?.here ?? 0,
    awaiting: row?.awaiting ?? 0,
    oldest: row?.oldest ?? null,
    includesSelf: Boolean(self),
  }
}

const asDate = (ts) => new Date(ts).toISOString().slice(0, 10)

/** Readable age avoids requiring models to subtract absolute timestamps. */
function ago(ts) {
  const minutes = Math.max(0, Math.round((Date.now() - ts) / 60_000))
  if (minutes < 1) return 'just now'
  if (minutes < 60) return `${minutes} min ago`
  const hours = Math.round(minutes / 60)
  return hours < 24 ? `${hours} h ago` : `${Math.round(hours / 24)} days ago`
}

const STATUS_LABELS = {
  running: 'running',
  idle: 'idle',
  awaiting_input: 'awaiting a reply',
  interrupted: 'interrupted',
  error: 'failed',
}

/** Conversation activity summarized in one clause combining status and detached work. */
function describeActivity(row) {
  const parts = [STATUS_LABELS[row.status] ?? row.status]
  if (row.background > 0) parts.push(`${row.background} background job(s)`)
  if (row.loops > 0) parts.push(`${row.loops} loop(s)`)
  return parts.join(', ')
}

function renderSessions(rows, withinMinutes) {
  if (rows.length === 0) {
    return `No other project conversation has worked in the last ${withinMinutes} minutes.`
  }

  const cache = new Map()
  const lines = rows.map((row) => {
    const where = row.worktree ? `worktree ${row.worktree}` : 'project root'
    const git = row.path ? gitState(row.path, cache) : null
    const tree = git
      ? `, branch ${git.branch}${git.dirty > 0 ? `, ${git.dirty} modified file(s)` : ''}`
      : ''
    const topic = row.topic ? ` | topic “${row.topic}”` : ''
    return `- ${row.id} | ${sessionReference(row.id)} | ${agentName(row.agent)} | ${describeActivity(row)} | ${where}${tree}${topic} | ${ago(row.updatedAt)}\n  ${row.title}`
  })
  return `${rows.length} conversation(s), ${withinMinutes} min window:\n${lines.join('\n')}`
}

const ACTION_LABELS = { created: 'created', modified: 'modified', deleted: 'deleted' }

/** Lead with a conclusion instead of a table requiring interpretation. Called when uncertain whether to wait or proceed, so explicitly report ongoing work rather than bury it in statuses. */
function renderFileEdits(rows, { path, withinMinutes, older }) {
  if (rows.length === 0) {
    const scope = path ? `touched “${path}”` : 'edited any file'
    const head = `No other session in this working tree ${scope} in the last ${withinMinutes} minutes.`
    return older === null
      ? `${head} No older edits either.`
      : `${head} The latest edit was ${ago(older)}: call again with a wider window to see it.`
  }

  const busy = rows.filter((row) => row.status === 'running' || row.background > 0 || row.loops > 0)
  const lead = busy.length > 0
    ? `Warning: ${busy.length} of these sessions are still working; waiting may be preferable to undoing their changes.`
    : 'None of these sessions is still working: their changes are no longer evolving.'

  // Two groupings answer different questions. With paths, each row describes a session
  // that touched the file. Without paths, group by session:
  // grouping by file repeated titles and states identically fifteen times in a real
  // case, wasting context in a tool intended to save it.
  const lines = path ? renderByFile(rows) : renderBySession(rows)
  const capped =
    rows.length >= EDIT_ROW_LIMIT
      ? `\n\n[List capped at ${EDIT_ROW_LIMIT} session/file pairs; some may be missing.]`
      : ''

  return `${lead}\n\n${lines.join('\n')}${capped}`
}

function renderByFile(rows) {
  return rows.map((row) => {
    const where = row.worktree ? `worktree ${row.worktree}` : 'project root'
    const times = row.edits > 1 ? ` (${row.edits} times)` : ''
    return `- ${row.path} | ${ACTION_LABELS[row.action] ?? row.action}${times} | ${ago(row.ts)}\n  by ${row.id} (${agentName(row.agent)}, ${describeActivity(row)}, ${where})\n  ${row.title}`
  })
}

/** Beyond this limit, one session's files overwhelm the others. */
const FILES_PER_SESSION = 8

function renderBySession(rows) {
  const sessions = new Map()
  for (const row of rows) {
    const found = sessions.get(row.id)
    if (found) found.files.push(row)
    else sessions.set(row.id, { head: row, files: [row] })
  }

  return [...sessions.values()].map(({ head, files }) => {
    const where = head.worktree ? `worktree ${head.worktree}` : 'project root'
    // Sort by edit count rather than date: heavily edited files carry higher collision
    // risk and belong first.
    const sorted = [...files].sort((a, b) => b.edits - a.edits)
    const shown = sorted
      .slice(0, FILES_PER_SESSION)
      .map((file) => `${file.path}${file.edits > 1 ? ` (${file.edits}×)` : ''}`)
    const rest = sorted.length - shown.length
    const tail = rest > 0 ? `, and ${rest} other(s)` : ''

    return `- ${head.id} (${agentName(head.agent)}, ${describeActivity(head)}, ${where}), ${ago(head.ts)}\n  ${head.title}\n  ${files.length} file(s): ${shown.join(', ')}${tail}`
  })
}

/** Project board, one row per card. Count sessions with subqueries rather than joins: joining `conversations` duplicates cards per session, and compensating `GROUP BY` would hide cards without sessions. */
function listCards(column, tag, cursor, limit) {
  const filters = ['c.project_id = ?']
  const params = [callScope().projectId]
  if (column) {
    filters.push('c.column = ?')
    params.push(column)
  }
  if (tag) {
    // Older databases have no tags, so no card can match this filter.
    if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'card_tags'").get()) return []
    filters.push(`c.id IN (SELECT l.card_id FROM card_tag_links AS l
      JOIN card_tags AS t ON t.id = l.tag_id WHERE t.project_id = ? AND t.name_key = ?)`)
    params.push(callScope().projectId, tag.trim().replace(/\s+/g, ' ').toLocaleLowerCase())
  }
  // Count and page the same snapshot. Fetch descriptions and session counts only for the page.
  const rows = db
    .prepare(
      `WITH page AS (
         SELECT c.id, c.position, c.number, COUNT(*) OVER () AS total,
                CASE c.column WHEN 'todo' THEN 0 WHEN 'in_progress' THEN 1 WHEN 'review' THEN 2
                              WHEN 'done' THEN 3 ELSE 4 END AS column_order
         FROM cards AS c WHERE ${filters.join(' AND ')}
         ORDER BY column_order, c.position, c.number LIMIT ? OFFSET ?
       )
       SELECT c.id, c.number, c.title, c.column, c.description, page.total,
              (SELECT COUNT(*) FROM conversations AS v WHERE v.card_id = c.id) AS sessions,
              i.number AS issue, i.author AS issueAuthor, i.detached AS detached,
              tp.name AS topic
       FROM page JOIN cards AS c ON c.id = page.id
       LEFT JOIN card_issues AS i ON i.card_id = c.id
       LEFT JOIN topics AS tp ON tp.id = c.topic_id
       ORDER BY page.column_order, page.position, page.number`,
    )
    .all(...params, limit, cursor)
  const tags = cardTagsOf(rows.map((row) => row.id))
  for (const row of rows) row.tags = tags.get(row.id) ?? []
  return rows
}

/** Tag names per card. Tables must match `card_tags` and `card_tag_links` in `packages/db/src/schema.ts`. */
function cardTagsOf(cardIds) {
  const grouped = new Map()
  if (cardIds.length === 0) return grouped
  try {
    const rows = db
      .prepare(
        `SELECT l.card_id AS cardId, t.name AS name
         FROM card_tag_links AS l JOIN card_tags AS t ON t.id = l.tag_id
         WHERE l.card_id IN (${cardIds.map(() => '?').join(',')})
         ORDER BY t.name_key`,
      )
      .all(...cardIds)
    for (const row of rows) grouped.set(row.cardId, [...(grouped.get(row.cardId) ?? []), row.name])
  } catch {
    // Databases predating tags have none.
  }
  return grouped
}

/** Project tag catalog with usage, and whether agents may add to it. */
function tagCatalog() {
  try {
    const tags = db
      .prepare(
        `SELECT t.name AS name, t.description AS description,
                (SELECT COUNT(*) FROM card_tag_links AS l WHERE l.tag_id = t.id) AS cards
         FROM card_tags AS t WHERE t.project_id = ? ORDER BY t.name_key`,
      )
      .all(callScope().projectId)
    const project = db.prepare('SELECT agent_card_tags AS open FROM projects WHERE id = ?').get(callScope().projectId)
    return { tags, open: Boolean(project?.open ?? 1) }
  } catch {
    return { tags: [], open: true }
  }
}

function describeTagCatalog() {
  const { tags, open } = tagCatalog()
  const rule = open
    ? 'Tag cards through create_card and update_card; a new name creates a tag, so reuse these when one fits.'
    : 'The user closed this catalog: agents may only use these tags.'
  if (tags.length === 0) return `No tags defined yet. ${open ? 'A new name passed to create_card or update_card creates one.' : rule}`
  return `Tags (${rule}):\n${tags.map((tag) => `- ${tag.name}${tag.description ? ` — ${tag.description}` : ''} (${tag.cards} card(s))`).join('\n')}`
}

function listActions() {
  return db
    .prepare(
      `SELECT id, label, description, kind, command, subdir, url,
              approved_at AS approvedAt
       FROM project_actions
       WHERE project_id = ?
       ORDER BY created_at`,
    )
    .all(callScope().projectId)
}

function renderActions(actions) {
  if (actions.length === 0) {
    return 'No actions in this project. Use register_action to create a button the user can run with one click.'
  }
  return actions
    .map((action) => {
      const status = action.approvedAt ? 'approved' : 'awaiting user approval'
      const where = action.subdir ? ` — in \`${action.subdir}\`` : ''
      const about = action.description ? `\n  ${action.description}` : ''
      const link = action.url ? `\n  open ${action.url}` : ''
      return `- « ${action.label} » (${action.kind}, ${status}, id \`${action.id}\`)${where}${about}${link}\n  \`${action.command.replace(/\n/g, ' ⏎ ')}\``
    })
    .join('\n')
}

function readCard(number) {
  const card = db
    .prepare(
      `SELECT c.id, c.number, c.title, c.column, c.description, c.created_at AS createdAt, t.name AS topic
       FROM cards AS c LEFT JOIN topics AS t ON t.id = c.topic_id
       WHERE c.project_id = ? AND c.number = ?`,
    )
    .get(callScope().projectId, number)
  if (!card) return null

  card.sessions = db
    .prepare(
      `SELECT v.id AS id, v.title AS title, v.agent AS agent, v.status AS status,
              v.background_count AS background, v.loop_count AS loops,
              v.updated_at AS updatedAt, w.name AS worktree
       FROM conversations AS v
       LEFT JOIN worktrees AS w ON w.id = v.worktree_id
       WHERE v.card_id = ?
       ORDER BY v.created_at`,
    )
    .all(card.id)

  card.references = db
    .prepare(
      `SELECT t.number AS number, t.title AS title, t.column AS column
       FROM card_refs AS r JOIN cards AS t ON t.id = r.target_id
       WHERE r.source_id = ? ORDER BY t.number`,
    )
    .all(card.id)

  card.referencedBy = db
    .prepare(
      `SELECT sc.number AS number, sc.title AS title, sc.column AS column
       FROM card_refs AS r JOIN cards AS sc ON sc.id = r.source_id
       WHERE r.target_id = ? ORDER BY sc.number`,
    )
    .all(card.id)

  // Labels must match protocol CARD_RELATION_INVERSE.
  const labels = {
    blocks: ['Blocks', 'Blocked by'], related: ['Related to', 'Related to'],
    duplicates: ['Duplicates', 'Duplicated by'], parent: ['Contains', 'Child of'],
    replaces: ['Replaces', 'Replaced by'],
  }
  card.relations = db.prepare(
    `SELECT r.source_id AS sourceId, r.kind, c.number, c.title, c.column
     FROM card_relations r JOIN cards c ON c.id = CASE WHEN r.source_id = ? THEN r.target_id ELSE r.source_id END
     WHERE (r.source_id = ? OR r.target_id = ?) AND c.project_id = ? ORDER BY c.number`
  ).all(card.id, card.id, card.id, callScope().projectId).map(r => ({
    ...r, label: labels[r.kind]?.[r.sourceId === card.id ? 0 : 1] ?? r.kind,
  }))

  card.attachments = db.prepare(
    'SELECT filename, mime_type AS mimeType, size_bytes AS sizeBytes, storage_path AS path FROM attachments WHERE card_id = ? ORDER BY created_at'
  ).all(card.id)
  card.issue = cardIssue(card.id)
  // Linked by a person, then followed by one of its sessions; repositories are in lowercase in both.
  card.pulls = db.prepare(
    `SELECT repo, number, max(title) AS title FROM (
       SELECT repo, number, title FROM card_pulls WHERE card_id = ?
       UNION ALL
       SELECT w.repo, w.number, NULL FROM pull_request_watches w JOIN conversations v ON v.id = w.conversation_id WHERE v.card_id = ?
     ) GROUP BY repo, number ORDER BY number`
  ).all(card.id, card.id)
  card.tags = cardTagsOf([card.id]).get(card.id) ?? []
  return card
}

/** GitHub board connection when present. Column names and meanings must match `board_links` in `packages/db/src/schema.ts`. */
function boardLink() {
  return (
    db
      .prepare(
        `SELECT repo, new_cards AS newCards, identity, signature
         FROM board_links WHERE project_id = ?`,
      )
      .get(callScope().projectId) ?? null
  )
}

/** Issue tracked by a card, attached or detached. */
function cardIssue(cardId) {
  return (
    db
      .prepare(
        `SELECT number, url, author, state, labels, detached
         FROM card_issues WHERE card_id = ?`,
      )
      .get(cardId) ?? null
  )
}

/** Linked board header identifying where new cards go. */
function describeBoardLink(link) {
  const where =
    link.newCards === 'github'
      ? 'new cards become GitHub issues, including create_card unless `github: false`'
      : 'new cards stay local unless create_card uses `github: true`'
  return `Board linked to issues at github.com/${link.repo}: a card marked “GitHub #n” is an issue, public if the repository is public; other cards are local. Here, ${where}.`
}

/** Card handled by the current conversation, if any. None while a call targets another project: that card belongs to the home board. */
function currentCard() {
  if (callScope().projectId !== HOME_PROJECT_ID) return null
  return (
    db
      .prepare(
        `SELECT c.id AS id, c.number AS number, c.title AS title
         FROM conversations AS v JOIN cards AS c ON c.id = v.card_id
         WHERE v.id = ?`,
      )
      .get(CURRENT_CONVERSATION) ?? null
  )
}

const DECISION_TOOLS = new Set(['request_decision', 'withdraw_decision'])
const NOTICE_TOOLS = new Set(['notify_user'])

/** Whether the current session may request decisions. Must match `DecisionService.sourceOf` (`apps/server/src/decisions/service.ts`): scheduled tasks or automations through `schedule_id`, maintenance sessions through tracked issues (`card_issues.responder_id`). */
function decisionsAllowed() {
  if (!CURRENT_CONVERSATION) return false
  try {
    const conversation = db.prepare('SELECT schedule_id AS scheduleId FROM conversations WHERE id = ?').get(CURRENT_CONVERSATION)
    if (!conversation) return false
    if (conversation.scheduleId) {
      const task = db.prepare('SELECT decisions_enabled AS enabled FROM scheduled_tasks WHERE id = ?').get(conversation.scheduleId)
      return Boolean(task?.enabled)
    }
    const link = db
      .prepare(
        `SELECT l.decisions_enabled AS enabled FROM card_issues AS i
         JOIN board_links AS l ON l.project_id = i.project_id
         WHERE i.responder_id = ?`,
      )
      .get(CURRENT_CONVERSATION)
    return Boolean(link?.enabled)
  } catch {
    // Databases predating these columns have no decisions.
    return false
  }
}

/** Whether the current session is autonomous, whoever may read its decisions. Must match `DecisionService.sourceOf` without its `enabled` test: a scheduled task or automation through `schedule_id`, board maintenance through a tracked issue. */
function noticesAllowed() {
  if (!CURRENT_CONVERSATION) return false
  try {
    const conversation = db.prepare('SELECT schedule_id AS scheduleId FROM conversations WHERE id = ?').get(CURRENT_CONVERSATION)
    if (!conversation) return false
    if (conversation.scheduleId) return Boolean(db.prepare('SELECT id FROM scheduled_tasks WHERE id = ?').get(conversation.scheduleId))
    return Boolean(
      db
        .prepare(
          `SELECT l.project_id AS projectId FROM card_issues AS i
           JOIN board_links AS l ON l.project_id = i.project_id
           WHERE i.responder_id = ?`,
        )
        .get(CURRENT_CONVERSATION),
    )
  } catch {
    return false
  }
}

/** Card notes oldest first with authors. */
function cardNotes(cardId) {
  return db
    .prepare(
      `SELECT n.body AS body, n.created_at AS createdAt,
              n.conversation_id AS conversationId,
              v.title AS conversationTitle, v.agent AS agent,
              u.display_name AS userName,
              n.external_author AS githubAuthor, n.publication AS publication
       FROM card_notes AS n
       LEFT JOIN conversations AS v ON v.id = n.conversation_id
       LEFT JOIN users AS u ON u.id = n.user_id
       WHERE n.card_id = ?
       ORDER BY n.created_at`,
    )
    .all(cardId)
}

/**
 * `publish` queues notes: only the daemon decrypts GitHub credentials and posts comments on the next pass.
 * `move` ({ from, to, reason }, matching `CardNoteMove` in `packages/protocol`) lets the interface word
 * a column change in the reader's language; the English body stays for agents and other readers.
 */
function addCardNote(cardId, body, publish, move = null) {
  writeDb()
    .prepare(
      `INSERT INTO card_notes (id, card_id, conversation_id, user_id, body, created_at, publication, move)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      randomUUID(), cardId, CURRENT_CONVERSATION || null, USER?.id ?? null, body, Date.now(),
      publish ? 'pending' : null, move ? JSON.stringify(move) : null,
    )
}

/** Moves cards to the end of a column, matching card details. For tracked cards, the daemon detects issue differences and applies them to GitHub. */
function moveCard(cardId, column) {
  const db = writeDb()
  const { last } = db
    .prepare('SELECT MAX(position) AS last FROM cards WHERE project_id = ? AND "column" = ?')
    .get(callScope().projectId, column)
  db.prepare('UPDATE cards SET "column" = ?, position = ?, updated_at = ? WHERE id = ?').run(
    column,
    (last ?? 0) + 1,
    Date.now(),
    cardId,
  )
}

/** Project instruction mode. Must match `resolveInstructionsMode` in `apps/server/src/instructions/store.ts`: projects predating this setting follow repositories when instruction files exist. */
function projectInstructionsMode() {
  const project = db
    .prepare('SELECT instructions_mode AS mode, workspace_path AS path FROM projects WHERE id = ?')
    .get(callScope().projectId)
  if (!project) return { mode: 'repo', chosen: true }
  if (project.mode) return { mode: project.mode, chosen: true }
  const hasFile = REPO_INSTRUCTION_FILES.some((name) => {
    try {
      return statSync(resolve(project.path, name)).isFile()
    } catch {
      return false
    }
  })
  return { mode: hasFile ? 'repo' : 'sillage', chosen: false }
}

/** Account this session acts for: the global mode's account, else the one that opened the conversation. */
function actingAccountId() {
  return USER?.id ?? (CURRENT_CONVERSATION ? db.prepare('SELECT user_id AS userId FROM conversations WHERE id = ?').get(CURRENT_CONVERSATION)?.userId : null) ?? null
}

/**
 * Whether the acting account owns the served project. Project configuration (instructions, image)
 * belongs to its owner; members of a shared project work in it without changing it. Agent-side
 * twin of `assertScopeWriter` in `apps/server/src/http/scope-access.ts`, with which it must agree.
 */
function actingAccountOwnsProject() {
  if (!callScope().projectId) return false
  const actor = actingAccountId()
  const owner = db.prepare('SELECT owner_id AS ownerId FROM projects WHERE id = ?').get(callScope().projectId)?.ownerId
  return Boolean(actor) && actor === owner
}

/** Whether the account that opened this conversation is an administrator. */
function conversationOwnerIsAdmin() {
  if (!CURRENT_CONVERSATION) return false
  const row = db
    .prepare(
      `SELECT u.is_admin AS admin FROM conversations c JOIN users u ON u.id = c.user_id
       WHERE c.id = ?`,
    )
    .get(CURRENT_CONVERSATION)
  return Boolean(row?.admin)
}

/** Target SILLAGE.md section as stored in the database. */
function readInstructionsRow(target) {
  return db
    .prepare('SELECT content, updated_at AS updatedAt FROM instructions WHERE id = ?')
    .get(target.id)
}

/** Rewrites SILLAGE.md sections from their current version inside a transaction: edits computed before another session's change must not erase it. `transform` returns new content or an error string inside `{ error }`. */
function saveInstructions(target, transform) {
  const { id, projectId, userId, fixMode } = target
  const write = writeDb()
  return write.transaction(() => {
    const current = write.prepare('SELECT content FROM instructions WHERE id = ?').get(id)
    const result = transform(current?.content ?? '')
    if (typeof result !== 'string') return result
    if (result.length > MAX_INSTRUCTIONS_CHARS) {
      return {
        error: `SILLAGE.md would exceed ${MAX_INSTRUCTIONS_CHARS} characters in this scope (${result.length}). It enters every session's context: shorten it.`,
      }
    }

    write
      .prepare(
        `INSERT INTO instructions
           (id, project_id, user_id, content, updated_at, updated_by_user_id, updated_by_conversation_id)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (id) DO UPDATE SET
           content = excluded.content, updated_at = excluded.updated_at,
           updated_by_user_id = excluded.updated_by_user_id,
           updated_by_conversation_id = excluded.updated_by_conversation_id`,
      )
      .run(id, projectId, userId, result, Date.now(), USER?.id ?? null, CURRENT_CONVERSATION || null)
    if (fixMode) {
      write
        .prepare(`UPDATE projects SET instructions_mode = 'sillage' WHERE id = ? AND instructions_mode IS NULL`)
        .run(callScope().projectId)
    }
    return { content: result }
    // Immediate, like `writeTransaction` in packages/db: this reads then writes, and a deferred
    // transaction upgrading after the daemon committed fails at once with SQLITE_BUSY_SNAPSHOT,
    // without waiting for busy_timeout.
  }).immediate()
}

/** Requested scope or rejection returned unchanged. `writing` distinguishes globally readable sections, matching the interface. */
function instructionsTarget(args, writing) {
  const requested = args?.scope === 'global' || args?.scope === 'personal' ? args.scope : 'project'
  // A personal discussion has no project section: its default is the account's own.
  const scope = requested === 'project' && PERSONAL && !callScope().projectId ? 'personal' : requested
  if (scope === 'personal') {
    const userId = actingAccountId()
    if (!userId) return { refusal: 'No account is attached to this session: personal SILLAGE.md instructions have no owner here.' }
    // Its own account's only: the section is read and written for the account the session runs for.
    return { scope, id: `${PERSONAL_INSTRUCTIONS_PREFIX}${userId}`, projectId: null, userId, fixMode: false }
  }
  if (scope === 'global') {
    if (writing && !(USER ? Boolean(USER.admin) : conversationOwnerIsAdmin())) {
      return {
        refusal:
          "Global SILLAGE.md instructions enter every session on this instance. Only administrators can edit them, and this conversation does not belong to one. Use project scope (`scope: project`), or ask the user to make the change themselves.",
      }
    }
    return { scope, id: 'global', projectId: null, userId: null, fixMode: false }
  }

  const { mode, chosen } = projectInstructionsMode()
  if (mode === 'repo') {
    return {
      refusal:
        "This project keeps instructions in its repository's `AGENTS.md` or `CLAUDE.md`: read and edit them with your file tools. SILLAGE.md tools apply only to the user's personal instructions (`scope: personal`) and to global ones (`scope: global`).",
    }
  }
  if (writing && !actingAccountOwnsProject()) {
    return {
      refusal:
        "This project's SILLAGE.md section belongs to the project owner, and this session runs for another account. Tell the user: the owner can record the instruction, here or in the project page.",
    }
  }
  return { scope, id: callScope().projectId, projectId: callScope().projectId, userId: null, fixMode: !chosen }
}

const scopeLabel = (scope) => `${scope} section`

/** Memory notes, index first. */
function memoryFiles() {
  let names = []
  try {
    names = readdirSync(callScope().memoryDir)
  } catch {
    return []
  }
  return names
    .filter((name) => MEMORY_FILE_PATTERN.test(name))
    .sort((a, b) => (a === MEMORY_INDEX ? -1 : b === MEMORY_INDEX ? 1 : a.localeCompare(b)))
}

function readMemoryFile(file) {
  try {
    return readFileSync(join(callScope().memoryDir, file), 'utf8')
  } catch {
    return null
  }
}

/** Note header metadata for its index entry. */
function frontmatterField(content, field) {
  const head = /^---\n([\s\S]*?)\n---/.exec(content)?.[1] ?? ''
  const line = head.split('\n').find((candidate) => candidate.startsWith(`${field}:`))
  return line ? line.slice(field.length + 1).trim().replace(/^["']|["']$/g, '') : null
}

/** Adds index entries for notes not yet listed. Claude maintains its own index; this tool does so for Codex because unindexed notes are notes nobody reads. */
function indexNote(file, content) {
  const index = readMemoryFile(MEMORY_INDEX) ?? ''
  if (index.includes(`](${file})`)) return false
  const name = frontmatterField(content, 'name') ?? file.replace(/\.md$/, '')
  const description = frontmatterField(content, 'description')
  const line = `- [${name}](${file})${description ? ` — ${description}` : ''}`
  writeFileSync(join(callScope().memoryDir, MEMORY_INDEX), index.trimEnd() ? `${index.trimEnd()}\n${line}\n` : `${line}\n`)
  return true
}

/** Reachable project conversation for this session, or null. */
function peerConversation(id) {
  return (
    db
      .prepare(
        `SELECT c.id AS id, c.title AS title, c.agent AS agent, c.status AS status,
                c.background_count AS background, c.loop_count AS loops,
                c.archived_at AS archivedAt
         FROM conversations AS c
         WHERE c.id = ? AND c.project_id = ?`,
      )
      .get(id, callScope().projectId) ?? null
  )
}

function sendSessionMessage({ to, body, replyTo }) {
  const id = randomUUID()
  writeDb()
    .prepare(
      `INSERT INTO session_messages
         (id, project_id, from_conversation_id, to_conversation_id, body, reply_to, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(id, callScope().projectId, CURRENT_CONVERSATION, to, body, replyTo, Date.now())
  return id
}

/** Inter-session exchanges oldest first. Mark received undelivered messages read: subsequent injection would repeat already-read content and interrupt ongoing work. */
function readSessionMessages(withId) {
  const rows = db
    .prepare(
      `SELECT m.id AS id, m.from_conversation_id AS fromId, m.to_conversation_id AS toId,
              m.body AS body, m.kind AS kind, m.reply_to AS replyTo, m.created_at AS createdAt,
              m.delivered_at AS deliveredAt, m.delivered_via AS via,
              o.title AS otherTitle, o.agent AS otherAgent
       FROM session_messages AS m
       LEFT JOIN conversations AS o
         ON o.id = CASE WHEN m.from_conversation_id = @me THEN m.to_conversation_id
                        ELSE m.from_conversation_id END
       WHERE (m.from_conversation_id = @me OR m.to_conversation_id = @me)
         AND (@with IS NULL OR m.from_conversation_id = @with OR m.to_conversation_id = @with)
       ORDER BY m.created_at DESC
       LIMIT ${PEER_HISTORY_LIMIT}`,
    )
    .all({ me: CURRENT_CONVERSATION, with: withId })
    .reverse()

  const unread = rows.filter((row) => row.toId === CURRENT_CONVERSATION && row.deliveredAt === null)
  if (unread.length > 0) {
    const mark = writeDb().prepare(
      `UPDATE session_messages SET delivered_at = ?, delivered_via = 'read'
       WHERE id = ? AND delivered_at IS NULL`,
    )
    const now = Date.now()
    for (const row of unread) mark.run(now, row.id)
  }
  return rows
}

function renderCards(rows, column, tag, cursor) {
  if (rows.length === 0) {
    if (cursor > 0) return 'No more cards match these filters.'
    if (tag) return `No cards tagged “${tag}”${column ? ` in “${COLUMN_LABELS[column]}”` : ''}.\n\n${describeTagCatalog()}`
    return column
      ? `No cards in this project's “${COLUMN_LABELS[column]}” column.`
      : `This project has no cards. An empty board does not mean there is no work: not everything is necessarily recorded.\n\n${describeTagCatalog()}`
  }

  const mine = currentCard()?.number ?? null
  const lines = rows.map((row) => {
    const excerpt = (row.description ?? '').trim().replace(/\s+/g, ' ')
    const summary = excerpt
      ? `\n  ${excerpt.length > CARD_EXCERPT_CHARS ? `${excerpt.slice(0, CARD_EXCERPT_CHARS)}...` : excerpt}`
      : ''
    const sessions = !callScope().hideHistory && row.sessions > 0 ? `, ${row.sessions} session(s)` : ''
    const self = row.number === mine ? ' <- this conversation\'s card' : ''
    const issue =
      row.issue === null || row.issue === undefined
        ? ''
        : row.detached
          ? ` (from GitHub issue #${row.issue}, detached)`
          : ` (GitHub #${row.issue}${row.issueAuthor ? ` by @${row.issueAuthor}` : ''})`
    const tags = row.tags.length > 0 ? ` {${row.tags.join(', ')}}` : ''
    const topic = row.topic ? ` (topic “${row.topic}”)` : ''
    return `- card:${row.number} [${COLUMN_LABELS[row.column] ?? row.column}] ${row.title}${tags}${topic}${issue}${sessions}${self}${summary}`
  })

  const link = boardLink()
  const head = `${link ? `${describeBoardLink(link)}\n\n` : ''}${rows.length} card(s)${column ? ` in “${COLUMN_LABELS[column]}”` : ''}${tag ? ` tagged “${tag}”` : ''}:`
  const next = cursor + rows.length
  const remaining = rows[0].total - next
  const tail = remaining > 0
    ? `\n\n${remaining} more card(s). Continue with cursor ${next} and the same filters.`
    : ''
  return `${head}\n${lines.join('\n')}${tail}\n\n${describeTagCatalog()}`
}

function renderCard(card) {
  const parts = [
    `card:${card.number} [${COLUMN_LABELS[card.column] ?? card.column}] ${card.title}`,
  ]

  if (card.issue && !card.issue.detached) {
    const labels = JSON.parse(card.issue.labels || '[]')
    parts.push(
      `GitHub issue #${card.issue.number} (${card.issue.state === 'open' ? 'open' : 'closed'}${card.issue.author ? `, by @${card.issue.author}` : ''}${labels.length ? `, labels: ${labels.join(', ')}` : ''}): ${card.issue.url}\n` +
        "Title, description and comments synchronize with GitHub; update_card edits the title or description. Notes labeled @login are GitHub comments. Your notes stay local unless add_card_note uses `github: true`; update_issue closes or reopens the issue.",
    )
  } else if (card.issue) {
    parts.push(`From GitHub issue #${card.issue.number} (${card.issue.url}), detached: the card is local and the issue is no longer tracked.`)
  }

  if (card.tags.length > 0) parts.push(`Tags: ${card.tags.join(', ')}`)
  if (card.topic) parts.push(`Topic: ${card.topic}; sessions launched for this card start under it.`)
  if (card.pulls.length) {
    parts.push(`GitHub pull requests:\n${card.pulls.map((pull) => `- https://github.com/${pull.repo}/pull/${pull.number}${pull.title ? ` — ${pull.title}` : ''}`).join('\n')}`)
  }
  parts.push(card.description.trim() || '(no description)')
  if (card.attachments.length) {
    parts.push('Attachments — local files to inspect with your reading tools:\n' +
      card.attachments.map((file) => JSON.stringify(file)).join('\n'))
  }

  if (!callScope().hideHistory && card.sessions.length > 0) {
    const lines = card.sessions.map((session) => {
      const where = session.worktree ? `worktree ${session.worktree}` : 'project root'
      const self = session.id === CURRENT_CONVERSATION ? ' <- this session' : ''
      return `- ${agentName(session.agent)} | ${describeActivity(session)} | ${where} | ${ago(session.updatedAt)}${self}\n  ${session.title}`
    })
    parts.push(`${card.sessions.length} session(s) on this card:\n${lines.join('\n')}`)
  } else if (!callScope().hideHistory) {
    parts.push('No session has worked on this card yet.')
  }

  const notes = cardNotes(card.id)
  if (notes.length > 0) {
    const lines = notes.map((note) => {
      const published =
        note.publication === 'published'
          ? ', published on GitHub'
          : note.publication === 'pending'
            ? ', publishing on GitHub'
            : note.publication === 'failed'
              ? ', GitHub publication refused'
              : ''
      const who = note.githubAuthor
        ? `@${note.githubAuthor} on GitHub`
        : note.userName
        ? `${note.userName}${published}`
        : note.conversationId === CURRENT_CONVERSATION
          ? 'this conversation'
          : callScope().hideHistory ? 'session'
          : `session ${agentName(note.agent ?? '?')}${note.conversationTitle ? ` « ${note.conversationTitle} »` : ''}`
      const tail = note.githubAuthor || note.userName ? '' : published
      return `[${who}${tail}, ${ago(note.createdAt)}]\n${note.body}`
    })
    parts.push(`${notes.length} note(s) on this card:\n\n${lines.join('\n\n')}`)
  }

  const link = (rows) =>
    rows.map((row) => `- card:${row.number} [${COLUMN_LABELS[row.column] ?? row.column}] ${row.title}`).join('\n')
  if (card.relations.length > 0) {
    parts.push(`Relations (local to Sillage):\n${card.relations.map(r => `- ${r.label} card:${r.number} “${r.title}” (${COLUMN_LABELS[r.column]})`).join('\n')}`)
  }
  if (card.references.length > 0) parts.push(`This card references:\n${link(card.references)}`)
  if (card.referencedBy.length > 0) parts.push(`Referenced by:\n${link(card.referencedBy)}`)

  return parts.join('\n\n')
}

const DELIVERY_LABELS = {
  steer: 'delivered during the current turn',
  queue: 'delivered at the end of the turn',
  wake: 'delivered by resuming the session',
  read: 'read through read_session_messages',
  failed: 'delivery failed',
  discarded: 'discarded by a person',
  expired: 'expired without delivery',
  skipped: 'not delivered; the session had stopped working',
}

const KIND_LABELS = { message: '', broadcast: 'broadcast ', done: 'work completed ' }

function renderPeerMessages(rows) {
  if (rows.length === 0) {
    return 'No messages exchanged with other project sessions.'
  }

  const lines = rows.map((row) => {
    const outgoing = row.fromId === CURRENT_CONVERSATION
    const other = outgoing ? row.toId : row.fromId
    const who = `${other}${row.otherTitle ? ` « ${row.otherTitle} »` : ''}`
    const state = row.deliveredAt === null
      ? outgoing
        ? 'not delivered yet'
        : 'held, just read'
      : DELIVERY_LABELS[row.via] ?? row.via
    const reply = row.replyTo ? `, replying to ${row.replyTo}` : ''
    const kind = KIND_LABELS[row.kind] ?? ''
    return `[${kind}${outgoing ? 'sent to' : 'received from'} ${who}, ${ago(row.createdAt)}, ${state}${reply}] id ${row.id}\n${row.body}`
  })
  return lines.join('\n\n')
}

function renderCount(state) {
  if (state.working === 0) {
    const suffix =
      state.awaiting > 0
        ? ` ${state.awaiting} awaiting a reply: restarting will expire those requests.`
        : ''
    return `No conversations are working on this instance.${suffix}`
  }

  const parts = [`${state.working} conversation(s) working on this instance`]
  if (state.here > 0) parts.push(`${state.here} in this project`)
  if (state.includesSelf) parts.push('including this one')
  if (state.oldest !== null) parts.push(`oldest active since ${ago(state.oldest)}`)

  const awaiting =
    state.awaiting > 0
      ? ` ${state.awaiting} other(s) awaiting a reply: restarting will expire those requests.`
      : ''
  return `${parts.join(', ')}. Restarting the service interrupts all of them.${awaiting}`
}

function clip(text, max) {
  return text.length > max ? `${text.slice(0, max)}\n[...]` : text
}

function renderSearch(query, results) {
  if (results.length === 0) {
    return `No conversation in this project contains “${query}”.`
  }

  const lines = results.map(
    (row) =>
      `- ${row.id} | ${sessionReference(row.id)} | ${agentName(row.agent)} | exchange on ${asDate(row.ts)}${row.archivedAt !== null ? ' | archived' : ''} | ${row.title}\n  ${row.excerpt}`,
  )
  return `${results.length} conversation(s) for “${query}”:\n${lines.join('\n')}`
}

const block = (role, body) => `## ${role === 'user' ? 'User' : 'Agent'}\n${body}`

/** Fills budgets newest first while retaining chronological order. Return single oversized messages truncated rather than an empty range that leaves callers no recourse. */
function fillFromEnd(messages, budget) {
  const kept = []
  let total = 0

  for (let i = messages.length - 1; i >= 0; i--) {
    const body = clip(messages[i].text ?? '', MAX_MESSAGE_CHARS)
    if (total + body.length > budget && kept.length > 0) break
    total += body.length
    kept.unshift({ ...messages[i], body })
  }
  return kept
}

/** Conversation history within budget. Retain both ends: conclusions come last but the original request provides context; omit the middle while reporting counts and retrieval instructions. Cursors use message numbers, not pages, because sizes vary and later continuation would shift end-relative numbering. */
function renderThread(found, before) {
  const { conversation, messages } = found
  // Say 'opened on' rather than bare dates: search_history dates matching messages,
  // while this date marks conversation creation. Both correct dates otherwise look
  // contradictory without identifying what they measure.
  const header = `${conversation.title} | ${sessionReference(conversation.id)} (${agentName(conversation.agent)}, opened on ${asDate(conversation.createdAt)})`
  if (messages.length === 0) return `${header}\n\nNo messages in this thread.`

  const scoped = before === null ? messages : messages.filter((message) => message.seq < before)
  if (scoped.length === 0) return `${header}\n\nNo messages before ${before} in this thread.`

  // Include the original request only on first reads: callers paging backward already
  // have it, and repeating it consumes the budget for sought content.
  const head = before === null && scoped[0].role === 'user' ? scoped[0] : null
  const rest = head ? scoped.slice(1) : scoped
  const headBody = head ? clip(head.text ?? '', MAX_MESSAGE_CHARS) : ''
  const tail = fillFromEnd(rest, MAX_THREAD_CHARS - headBody.length)

  const parts = head ? [block(head.role, headBody)] : []

  const elided = rest.length - tail.length
  if (elided > 0) {
    parts.push(
      `[${elided} message(s) omitted. Call read_conversation with before=${tail[0].seq} to read earlier messages.]`,
    )
  }
  for (const message of tail) parts.push(block(message.role, message.body))

  return `${header}\n\n${parts.join('\n\n')}`
}

const text = (value) => ({ content: [{ type: 'text', text: value }] })

/**
 * Registry servers this session may receive: instance-wide rows and the project's own. Secret
 * values never reach this process; env and header values are printed as stored, which for
 * credentials is their `{{secret.NAME}}` reference. Mirrors `resolveMcpServers` in
 * `apps/server/src/agents/mcp-registry.ts`: project servers apply without selection.
 */
function listMcpServers() {
  const rows = db
    .prepare('SELECT id, name, enabled, transport, project_id AS projectId FROM mcp_servers WHERE project_id IS NULL OR project_id = ? ORDER BY project_id IS NULL DESC, name')
    .all(callScope().projectId || '')
  let selected = new Set()
  if (CURRENT_CONVERSATION) {
    const row = db.prepare('SELECT config FROM conversations WHERE id = ?').get(CURRENT_CONVERSATION)
    try {
      selected = new Set(JSON.parse(row?.config ?? '{}').mcpServers ?? [])
    } catch {
      selected = new Set()
    }
  }
  return rows.map((row) => {
    let transport = {}
    try {
      transport = JSON.parse(row.transport)
    } catch {
      transport = {}
    }
    const active = Boolean(row.enabled) && (row.projectId ? true : selected.has(row.id))
    return { ...row, transport, active }
  })
}

function renderMcpServers(servers) {
  if (servers.length === 0) return 'No MCP server is declared for this session yet, neither instance-wide nor for this project. Propose one with install_mcp_server if the task needs it.'
  const lines = servers.map((server) => {
    const t = server.transport
    const target = t.type === 'stdio' ? [t.command, ...(t.args ?? [])].join(' ') : t.url
    const pairs = Object.entries((t.type === 'stdio' ? t.env : t.headers) ?? {})
    const scope = server.projectId ? 'this project' : 'global'
    const state = !server.enabled ? 'disabled' : server.active ? 'active in this session' : 'not enabled in this session'
    // Whether this account signed in is the daemon's to know: the inventory reports it per session.
    const auth = t.type !== 'stdio' && t.oauth ? ', OAuth sign-in per user' : ''
    return `- ${server.name} (${scope}, ${t.type}${auth}, ${state}): ${target}${pairs.length ? `\n  ${pairs.map(([key, value]) => `${key}=${value}`).join(', ')}` : ''}`
  })
  return `${servers.length} MCP server(s) declared in Sillage:\n${lines.join('\n')}\nProject servers reach every conversation of the project; global ones are enabled per conversation in the composer.`
}

/** Deposits daemon requests and waits for responses. The daemon polls every half-second; this process rereads rows through its read-only connection until handled. */
async function requestDaemon(kind, payload) {
  const id = randomUUID()
  // The HTTP bridge assigns one transport per worker. Neither field comes from tool arguments.
  const body = JSON.stringify({
    ...payload, __apiTokenId: API_TOKEN_ID || undefined,
    __transport: kind === 'start_session' && API_TOKEN_ID ? process.env.SILLAGE_MCP_TRANSPORT : undefined,
  })
  writeDb()
    .prepare(
      `INSERT INTO agent_requests (id, project_id, conversation_id, user_id, kind, payload, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(id, callScope().projectId || null, CURRENT_CONVERSATION, USER?.id ?? null, kind, body, Date.now())

  const read = db.prepare('SELECT settled_at, result, is_error FROM agent_requests WHERE id = ?')
  const deadline = Date.now() + (REQUEST_WAIT_OVERRIDE_MS ?? REQUEST_WAIT_MS[kind])
  while (Date.now() < deadline) {
    await new Promise((done) => setTimeout(done, REQUEST_POLL_MS))
    const row = read.get(id)
    if (row?.settled_at) return { ...text(row.result ?? ''), ...(row.is_error ? { isError: true } : {}) }
  }
  // Give up cleanly: a request the daemon has not claimed is withdrawn, so retrying cannot run
  // it twice. One it already claimed keeps running; say so instead of inviting a retry.
  // Matches `claim` in apps/server/src/sessions/agent-requests.ts.
  const withdrawn = writeDb()
    .prepare(
      `UPDATE agent_requests SET settled_at = ?, result = ?, is_error = 1
       WHERE id = ? AND settled_at IS NULL AND claimed_at IS NULL`,
    )
    .run(Date.now(), 'Cancelled: the caller stopped waiting before Sillage picked the request up.', id).changes
  if (withdrawn === 1) {
    return {
      ...text('Sillage did not pick up the request in time, so it was cancelled and nothing happened. The service may be busy or not running: try again later.'),
      isError: true,
    }
  }
  const late = read.get(id)
  if (late?.settled_at) return { ...text(late.result ?? ''), ...(late.is_error ? { isError: true } : {}) }
  const slow = {
    start_session: 'Sillage has not finished starting the session (the CLI is slow to start). Do not resubmit: check list_sessions later.',
    list_models: 'The model catalogs are still loading: each CLI is probed once at first use, which can take a while on a cold start. Retry in a moment, or pass `agent` to list a single CLI.',
  }
  return {
    ...text(slow[kind] ?? 'Sillage is still handling this request. Do not resubmit it: check its effect later.'),
    isError: true,
  }
}

/** Explicit numbers select project cards; otherwise retain the conversation card. Global `card` remains backward-compatible for clients. */
function targetCard(args) {
  const explicit = GLOBAL ? (args?.card ?? args?.number) : args?.number
  if (!GLOBAL && explicit === undefined) return currentCard()
  const number = Number.isInteger(explicit) ? explicit : null
  if (number === null) return null
  const card = db
    .prepare('SELECT id, number, title FROM cards WHERE project_id = ? AND number = ?')
    .get(callScope().projectId, number)
  return card ?? null
}

/** Current session state folded backward from its journal. Must match `digest` in `apps/server/src/http/v1/task-view.ts`: event types, window and pending-request rules. */
const DIGEST_TYPES = [
  'tool.started', 'tool.completed', 'message.completed',
  'permission.requested', 'permission.resolved', 'question.requested', 'question.resolved',
  'plan.review_requested', 'plan.review_resolved', 'elicitation.requested', 'elicitation.resolved',
]
const DIGEST_WINDOW = 300
const PROMPT_KINDS = {
  'permission.requested': 'permission',
  'question.requested': 'question',
  'plan.review_requested': 'plan',
  'elicitation.requested': 'elicitation',
}
const RESOLVED_TYPES = new Set(['permission.resolved', 'question.resolved', 'plan.review_resolved', 'elicitation.resolved'])

function sessionRow(id) {
  return (
    db
      .prepare(
        `SELECT c.id AS id, c.title AS title, c.agent AS agent, c.status AS status,
                c.background_count AS background, c.loop_count AS loops, c.updated_at AS updatedAt,
                c.user_id AS userId, w.name AS worktree
         FROM conversations AS c LEFT JOIN worktrees AS w ON w.id = c.worktree_id
         WHERE c.id = ? AND c.project_id = ? AND c.archived_at IS NULL`,
      )
      .get(id, callScope().projectId) ?? null
  )
}

function digestSession(id) {
  const rows = db
    .prepare(
      `SELECT type, ts, payload FROM events
       WHERE conversation_id = ? AND type IN (${DIGEST_TYPES.map(() => '?').join(', ')})
       ORDER BY seq DESC LIMIT ${DIGEST_WINDOW}`,
    )
    .all(id, ...DIGEST_TYPES)
  const completed = new Set()
  const resolved = new Set()
  let activity = null
  let lastMessage = null
  let pending = null
  for (const row of rows) {
    const event = JSON.parse(row.payload)
    if (event.type === 'tool.completed') {
      completed.add(event.toolCallId)
    } else if (event.type === 'tool.started') {
      if (!activity && !completed.has(event.toolCallId)) activity = { name: event.name, at: row.ts }
    } else if (event.type === 'message.completed') {
      if (lastMessage || event.role !== 'assistant' || (event.parentToolCallId ?? null) !== null) continue
      const text = (event.blocks ?? []).filter((block) => block.type === 'text').map((block) => block.text).join('\n').trim()
      if (text) lastMessage = { text, at: row.ts }
    } else if (RESOLVED_TYPES.has(event.type)) {
      resolved.add(event.requestId)
    } else if (PROMPT_KINDS[event.type] && !pending && !resolved.has(event.requestId)) {
      pending = { kind: PROMPT_KINDS[event.type], requestId: event.requestId, at: row.ts, event }
    }
  }
  return { activity, lastMessage, pending }
}

/** Open request with everything needed to answer it. */
function renderPending(pending) {
  const { event } = pending
  const head = `Awaiting a reply (${pending.kind}, request_id ${pending.requestId}, ${ago(pending.at)}):`
  if (pending.kind === 'permission') {
    const asked = `${head}\n  Permission for tool ${event.toolName}${event.input !== undefined ? `, input ${clip(JSON.stringify(event.input), event.exact ? 4000 : 600)}` : ''}.`
    if (!event.exact) return `${asked}\n  Use reply_session with decision allowed or denied, scope once, session or always.`
    // An added agent may say what it asks for in these two alone, and only its own words tell how long it keeps a choice.
    const words = [event.title, event.description].filter(Boolean).map((line) => `\n  ${clip(line, 600)}`).join('')
    // Quoted: a name or an ID could otherwise go on like the rest of the line.
    const choices = event.suggestions.map(({ id, label, scope, behavior }) => `\n  - ${JSON.stringify(label)}: decision ${behavior === 'allow' ? 'allowed' : 'denied'}, option ${JSON.stringify(id)}${scope === 'always' ? ' (the agent keeps it itself, maybe for every project)' : ''}`)
    return `${asked}${words}\n  Use reply_session with one of its choices:${choices.join('')}`
  }
  if (pending.kind === 'question') {
    const questions = (event.questions ?? []).map((question) => {
      const options = (question.options ?? []).map((option) => `« ${option.label}${option.description ? ` : ${option.description}` : ''} »`).join(', ')
      return `  - [${question.id}] ${question.question}${options ? ` Options: ${options}.` : ''}${question.multiSelect ? ' Multiple answers allowed.' : ''}${question.allowOther ? ' Free-text answer allowed.' : ''}`
    })
    return `${head}\n${questions.join('\n')}\n  Use reply_session with answers { "<id>": ["answer"] }, or status cancelled.`
  }
  if (pending.kind === 'plan') {
    const follow = (event.followUpOptions ?? []).map((option) => `${option.id} (${option.label})`).join(', ')
    return `${head}\n  Proposed plan:\n${clip(event.plan ?? '', 4000)}\n  Use reply_session with decision approved or rejected${follow ? `, and followUpMode from ${follow}` : ''}.`
  }
  return `${head}\n  Requested input: ${event.message ?? ''}${event.requestedSchema ? `\n  Schema: ${clip(JSON.stringify(event.requestedSchema), 1500)}` : ''}\n  Use reply_session with action accept and content, or action decline.`
}

function renderSession(row) {
  const { activity, lastMessage, pending } = digestSession(row.id)
  const lines = [
    `Session “${row.title}” (${row.id}), ${agentName(row.agent)}, ${describeActivity(row)}, ${row.worktree ? `worktree ${row.worktree}` : 'project root'}, latest activity ${ago(row.updatedAt)}.`,
  ]
  if (row.status === 'running' && activity) lines.push(`Calling tool ${activity.name} (since ${ago(activity.at)}).`)
  if (pending) lines.push(renderPending(pending))
  lines.push(lastMessage ? `Latest session message (${ago(lastMessage.at)}):\n${clip(lastMessage.text, MAX_MESSAGE_CHARS)}` : 'No reply yet.')
  if (row.status === 'idle' && !pending) lines.push('Idle: message_session resumes it with its context.')
  return lines.join('\n\n')
}

/** Turns finish only when neither active nor detached work remains. */
const settled = (row) => row.status !== 'running' && row.background <= 0 && row.loops <= 0

async function waitForSession(id, timeoutSeconds) {
  const deadline = Date.now() + timeoutSeconds * 1000
  let row = sessionRow(id)
  // Messages may have just been sent: status takes a moment to become `running`,
  // so immediately reporting idle could miss entire turns.
  const grace = Date.now() + 3000
  while (row && Date.now() < deadline) {
    if (settled(row) && Date.now() >= grace) return { row, timedOut: false }
    await new Promise((done) => setTimeout(done, WAIT_POLL_MS))
    row = sessionRow(id)
  }
  return { row, timedOut: Boolean(row) }
}

const NO_CARD =
  'This conversation is not attached to a card, so there is no card thread to write to. Supply a project card number with `number`, or attach the conversation in Sillage.'
function missingTargetCard(args) {
  const number = GLOBAL ? (args?.card ?? args?.number) : args?.number
  if (!GLOBAL && number === undefined) return NO_CARD
  if (Number.isInteger(number)) return `No card number ${number} in this project. Use list_cards to see available cards.`
  const parameter = GLOBAL && (args?.card != null || args?.number === undefined) ? 'card' : 'number'
  return `The \`${parameter}\` parameter must be an integer card number in this project; see list_cards.`
}

async function callTool(name, args) {
  if (PERSONAL && !db.prepare('SELECT id FROM conversations WHERE id = ? AND user_id = ? AND project_id IS NULL').get(CURRENT_CONVERSATION, USER.id)) return { ...text('The personal discussion no longer exists.'), isError: true }
  if (name === 'move_session') return requestDaemon(name, args ?? {})
  if (PERSONAL && PERSONAL_TOOLS.some(tool => tool.name === name)) return requestDaemon(name, args ?? {})
  if (PERSONAL && !callScope().projectId && (name === 'write_memory' || name === 'delete_memory')) return requestDaemon(name === 'write_memory' ? 'write_personal_memory' : 'delete_personal_memory', args ?? {})

  if (name === 'list_projects') {
    if (GLOBAL) return text(renderProjects(listProjects()))
    // Marked per row while closed: a model skimming the list must not take another project for reachable.
    const open = crossProjectsOpen()
    const rows = listProjects().map((row) => row.id === HOME_PROJECT_ID
      ? { ...row, name: `${row.name} [this project]` }
      : open ? row : { ...row, name: `${row.name} [not reachable from this session]` })
    return text(`${renderProjects(rows)}\n\n${crossProjectsNote()}`)
  }

  if (name === 'read_session' || name === 'wait_for_session') {
    const id = typeof args?.session === 'string' ? args.session.trim() : ''
    if (!id) return { ...text('The `session` parameter is required.'), isError: true }
    let row = sessionRow(id)
    if (!row || row.userId !== USER?.id) {
      return { ...text(`No session “${id}” belonging to you in this project. Use list_sessions to see available sessions.`), isError: true }
    }
    if (name === 'wait_for_session') {
      const asked = Number.isInteger(args?.timeout_seconds) ? args.timeout_seconds : 60
      const waited = await waitForSession(id, Math.min(Math.max(asked, 1), MAX_WAIT_SECONDS))
      row = waited.row ?? row
      if (waited.timedOut) return text(`Still running after ${Math.min(Math.max(asked, 1), MAX_WAIT_SECONDS)} s. ${renderSession(row)}`)
    }
    return text(renderSession(row))
  }

  if (name === 'work_log') return workLog(args)

  if (name === 'search_history') {
    const query = typeof args?.query === 'string' ? args.query : ''
    if (!query.trim()) return { ...text('The `query` parameter is required.'), isError: true }

    const asked = Number.isInteger(args?.limit) ? args.limit : 10
    const limit = Math.min(Math.max(asked, 1), 50)
    return text(renderSearch(query, searchHistory(query, limit)))
  }

  if (name === 'read_conversation') {
    const id = typeof args?.id === 'string' ? args.id : ''
    const found = id ? readConversation(id) : null
    if (!found) {
      return {
        ...text(`No conversation “${id}” in this project.${elsewhereHint(id)}`),
        isError: true,
      }
    }
    const before = Number.isInteger(args?.before) ? args.before : null
    return text(renderThread(found, before))
  }

  if (name === 'list_sessions') {
    const asked = Number.isInteger(args?.within_minutes) ? args.within_minutes : RECENT_MINUTES
    const within = Math.min(Math.max(asked, 1), 60 * 24 * 7)
    return text(renderSessions(listSessions(within), within))
  }

  if (name === 'find_file_edits') {
    const path = typeof args?.path === 'string' && args.path.trim() ? args.path.trim() : null
    const asked = Number.isInteger(args?.within_minutes) ? args.within_minutes : EDIT_MINUTES
    const withinMinutes = Math.min(Math.max(asked, 1), 60 * 24 * 7)
    const rows = findFileEdits({ path, withinMinutes })
    // Probe only when windows return nothing, the only case where results
    // could imply nobody touched the file.
    const older =
      rows.length === 0
        ? oldestOutsideWindow({
            path: path ? path.replace(/^\.\//, '') : null,
            byName: false,
            withinMinutes,
          })
        : null
    return text(renderFileEdits(rows, { path, withinMinutes, older }))
  }

  if (name === 'list_project_folders') {
    // A running MCP process can outlive a session move or a change in project visibility.
    const project = db.prepare(
      `SELECT p.id FROM projects p JOIN conversations c ON c.project_id = p.id
       WHERE c.id = ? AND p.id = ? AND (p.owner_id = c.user_id OR p.visibility = 'shared')`,
    ).get(CURRENT_CONVERSATION, callScope().projectId)
    if (!project) return { ...text('The project is unavailable to this session.'), isError: true }
    const rows = db.prepare('SELECT path FROM project_folders WHERE project_id = ? ORDER BY path').all(project.id)
    return text(rows.length ? rows.map(row => row.path).join('\n') : 'No additional folders attached to this project.')
  }

  if (name === 'list_actions') {
    return text(renderActions(listActions()))
  }

  if (name === 'list_cards') {
    const column = typeof args?.column === 'string' && COLUMN_LABELS[args.column] ? args.column : null
    const tag = typeof args?.tag === 'string' && args.tag.trim() ? args.tag.trim() : null
    const cursor = args?.cursor ?? 0
    const limit = args?.limit ?? CARD_LIMIT
    if (!Number.isSafeInteger(cursor) || cursor < 0) return { ...text('cursor must be a non-negative integer.'), isError: true }
    if (!Number.isInteger(limit) || limit < 1 || limit > CARD_LIMIT) return { ...text(`limit must be an integer from 1 to ${CARD_LIMIT}.`), isError: true }
    return text(renderCards(listCards(column, tag, cursor, limit), column, tag, cursor))
  }

  if (name === 'read_card') {
    const number = Number.isInteger(args?.number) ? args.number : null
    if (number === null) {
      return { ...text('The `number` parameter is required and must be an integer.'), isError: true }
    }
    const card = readCard(number)
    if (!card) {
      return {
        ...text(`No card number ${number} in this project. Use list_cards to see available cards.`),
        isError: true,
      }
    }
    return text(renderCard(card))
  }

  if (name === 'add_card_note') {
    const body = typeof args?.body === 'string' ? args.body.trim() : ''
    if (!body) return { ...text('The `body` parameter is required.'), isError: true }

    const card = targetCard(args)
    if (!card) return { ...text(missingTargetCard(args)), isError: true }

    if (args?.github === true) {
      const link = boardLink()
      const issue = cardIssue(card.id)
      if (!link || !issue || issue.detached) {
        return {
          ...text(`card:${card.number} does not track a GitHub issue: the note can only be local. Retry without \`github\`.`),
          isError: true,
        }
      }
      addCardNote(card.id, body, true)
      const signed = link.identity === 'ai' && (link.signature ?? '').trim()
      return text(
        `Note added to card:${card.number} and queued for GitHub issue #${issue.number} (${issue.url}): Sillage publishes it within seconds with your session marker${signed ? ` and signature ${JSON.stringify(link.signature.trim())}` : ', without a visible signature'}.`,
      )
    }

    addCardNote(card.id, body, false)
    return text(`Note added to card:${card.number} “${card.title}”.`)
  }

  if (name === 'move_card') {
    const column = typeof args?.column === 'string' && COLUMN_LABELS[args.column] ? args.column : null
    if (!column) {
      return { ...text('The `column` parameter must be todo, in_progress, review, done or abandoned.'), isError: true }
    }
    const number = Number.isInteger(args?.number) ? args.number : null
    const target = number !== null ? { number } : GLOBAL ? null : currentCard()
    if (!target) {
      return {
        ...text(
          GLOBAL
            ? 'The `number` parameter is required to select the card to move.'
            : 'This conversation is not attached to a card: supply its `number` to move one.',
        ),
        isError: true,
      }
    }
    const card = db
      .prepare('SELECT id, number, title, "column" AS column FROM cards WHERE project_id = ? AND number = ?')
      .get(callScope().projectId, target.number)
    if (!card) {
      return {
        ...text(`No card number ${target.number} in this project. Use list_cards to see available cards.`),
        isError: true,
      }
    }
    if (card.column === column) {
      return text(`card:${card.number} “${card.title}” is already in “${COLUMN_LABELS[column]}”.`)
    }
    moveCard(card.id, column)
    const reason = typeof args?.reason === 'string' ? args.reason.trim().slice(0, 500) : ''
    addCardNote(
      card.id,
      `Moved from “${COLUMN_LABELS[card.column]}” to “${COLUMN_LABELS[column]}”.${reason ? ` ${reason}` : ''}`,
      false,
      { from: card.column, to: column, reason },
    )
    const issue = cardIssue(card.id)
    const tracked = issue && !issue.detached && boardLink()
    return text(
      `card:${card.number} “${card.title}” moved from “${COLUMN_LABELS[card.column]}” to “${COLUMN_LABELS[column]}”.` +
        (tracked ? ` Issue #${issue.number} will follow on GitHub within seconds.` : ''),
    )
  }

  if (name === 'update_issue') {
    const state = args?.state === 'open' ? 'open' : args?.state === 'closed' ? 'closed' : null
    if (!state) return { ...text('The `state` parameter must be closed or open.'), isError: true }
    const card = targetCard(args)
    if (!card) return { ...text(missingTargetCard(args)), isError: true }
    const issue = cardIssue(card.id)
    if (!issue || issue.detached || !boardLink()) {
      return {
        ...text(
          `card:${card.number} does not track a GitHub issue: there is nothing to close or reopen.`,
        ),
        isError: true,
      }
    }
    const column = state === 'open' ? 'todo' : args?.reason === 'not_planned' ? 'abandoned' : 'done'
    moveCard(card.id, column)
    const verb = state === 'open' ? 'reopened' : column === 'abandoned' ? 'closed as not planned' : 'closed as completed'
    return text(`card:${card.number} moved to “${COLUMN_LABELS[column]}”: issue #${issue.number} will be ${verb} on GitHub within seconds.`)
  }

  if (name === 'set_project_image') {
    if (!actingAccountOwnsProject()) {
      return { ...text("A project's image belongs to its owner, and this session runs for another account. Leave it as it is."), isError: true }
    }
    const path = typeof args?.path === 'string' ? args.path.trim() : ''
    if (!path) return { ...text('The `path` parameter is required.'), isError: true }
    if (!CURRENT_CONVERSATION && !USER) {
      return { ...text('This session has no identity: Sillage would not know whom to act for.'), isError: true }
    }
    // The daemon writes the image so other tabs see it, and checks the file there: resolved here,
    // where a relative path means the session's directory.
    return requestDaemon('set_project_image', { path: resolve(path), provisional: args?.provisional === true })
  }

  if (name === 'send_session_message') {
    const to = typeof args?.to === 'string' ? args.to.trim() : ''
    const body = typeof args?.body === 'string' ? args.body.trim() : ''
    const replyTo = typeof args?.reply_to === 'string' && args.reply_to.trim() ? args.reply_to.trim() : null
    if (!to || !body) return { ...text('The `to` and `body` parameters are required.'), isError: true }
    if (body.length > MAX_PEER_MESSAGE_CHARS) {
      return {
        ...text(`Message too long (${body.length} characters, maximum ${MAX_PEER_MESSAGE_CHARS}). Summarize or put details in a file and provide its path.`),
        isError: true,
      }
    }
    if (!CURRENT_CONVERSATION) {
      return { ...text('This session has no identity and cannot sign a message.'), isError: true }
    }
    if (to === CURRENT_CONVERSATION) {
      return { ...text('That is the ID of this conversation.'), isError: true }
    }

    let peer = peerConversation(to)
    if (!peer && !GLOBAL) {
      peer = replyPeer(to)
      // Filed under the recipient's project, like any message it receives.
      if (peer) callScope().projectId = peer.projectId
    }
    if (!peer) {
      return {
        ...text(`No conversation “${to}” in this project. Use list_sessions to see available sessions.${elsewhereHint(to)}`),
        isError: true,
      }
    }
    if (peer.archivedAt !== null) {
      return { ...text(`Conversation “${peer.title}” is archived: nobody will read this message.`), isError: true }
    }

    const id = sendSessionMessage({ to, body, replyTo })
    if (peer.status === 'awaiting_input') {
      return text(
        `Message ${id} queued for “${peer.title}” (${agentName(peer.agent)}). It is awaiting a user reply: delivery will occur once the user has answered, which can take a while. If you need a reply, end your turn; its reply will resume you.`,
      )
    }
    if (peer.status === 'running') {
      return text(
        `Message ${id} queued for “${peer.title}” (${agentName(peer.agent)}). It is working: delivery will occur during or just after its turn. If you need a reply, end your turn; its reply will resume you.`,
      )
    }

    const held = predictHold(to, replyTo)
    if (held) {
      const why = held === 'loop'
        ? `your exchange has already reached ${MAX_HOPS} hops`
        : `other sessions have already resumed it ${WAKES_PER_HOUR} times in the last hour`
      return text(
        `Message ${id} queued for “${peer.title}”, but it will not resume the session: ${why}. It is held and visible in the thread until a person delivers or discards it; it will also be delivered if the session resumes work. Do not expect a quick reply or resend it.`,
      )
    }
    return text(
      `Message ${id} queued for “${peer.title}” (${agentName(peer.agent)}). It is ${STATUS_LABELS[peer.status] ?? peer.status}: Sillage will resume it to read the message. If you need a reply, end your turn; its reply will resume you.`,
    )
  }

  if (name === 'broadcast_session_message') {
    const body = typeof args?.body === 'string' ? args.body.trim() : ''
    if (!body) return { ...text('The `body` parameter is required.'), isError: true }
    if (body.length > MAX_PEER_MESSAGE_CHARS) {
      return {
        ...text(`Announcement too long (${body.length} characters, maximum ${MAX_PEER_MESSAGE_CHARS}).`),
        isError: true,
      }
    }
    if (!CURRENT_CONVERSATION) {
      return { ...text('This session has no identity and cannot sign an announcement.'), isError: true }
    }
    const sent = broadcast(body)
    return text(
      sent === 0
        ? 'No other project session is working: the announcement was not sent to anyone.'
        : `Announcement queued for ${sent} working session(s). Delivered during their turns; sessions that finish before delivery will not receive it.`,
    )
  }

  if (name === 'notify_when_done') {
    const target = typeof args?.session === 'string' ? args.session.trim() : ''
    if (!target) return { ...text('The `session` parameter is required.'), isError: true }
    if (!CURRENT_CONVERSATION) {
      return { ...text('This session has no identity: Sillage would not know whom to notify.'), isError: true }
    }
    if (target === CURRENT_CONVERSATION) {
      return { ...text('That is the ID of this conversation.'), isError: true }
    }
    const peer = peerConversation(target)
    if (!peer) {
      return {
        ...text(`No conversation “${target}” in this project. Use list_sessions to see available sessions.${elsewhereHint(target)}`),
        isError: true,
      }
    }
    if (!isWorking(peer) && peer.status !== 'awaiting_input') {
      return text(
        `“${peer.title}” is not working: it is ${STATUS_LABELS[peer.status] ?? peer.status}. Nothing to wait for; read_conversation shows where it stopped.`,
      )
    }
    const created = watch(target)
    const pause = peer.status === 'awaiting_input'
      ? ' It is currently awaiting a user reply: the watch will fire only afterward.'
      : ''
    return text(
      `${created ? 'Watch registered' : 'Watch already registered'} for “${peer.title}”. You will resume when it finishes.${pause} End your turn now if you have no independent work to do.`,
    )
  }

  if (name === 'read_session_messages') {
    const withId = typeof args?.with === 'string' && args.with.trim() ? args.with.trim() : null
    return text(renderPeerMessages(readSessionMessages(withId)))
  }

  if (name === 'count_active_sessions') {
    return text(renderCount(countActiveSessions()))
  }

  if (name === 'list_mcp_servers') {
    return text(renderMcpServers(listMcpServers()))
  }

  if (
    name === 'rename_session' ||
    name === 'set_topic' ||
    name === 'describe_preview' ||
    name === 'attach_project_folder' ||
    name === 'link_cards' ||
    name === 'unlink_cards' ||
    name === 'attach_card' ||
    name === 'detach_card' ||
    name === 'update_card' ||
    name === 'create_card' ||
    name === 'start_session' ||
    name === 'list_models' ||
    name === 'schedule_task' ||
    name === 'list_schedules' ||
    name === 'update_schedule' ||
    name === 'run_schedule' ||
    name === 'register_action' ||
    name === 'remove_action' ||
    name === 'run_action' ||
    name === 'read_action_output' ||
    name === 'list_terminals' ||
    name === 'read_terminal' ||
    name === 'create_automation' ||
    name === 'request_decision' ||
    name === 'withdraw_decision' ||
    name === 'notify_user' ||
    name === 'install_mcp_server' ||
    name === 'offer_user_browser' ||
    name === 'propose_feature' ||
    name === 'list_browser_profiles' ||
    name === 'use_browser_profile' ||
    name === 'request_browser_signin' ||
    name === 'request_git_access' ||
    name === 'show_welcome_card' ||
    name === 'apply_user_setting' ||
    name === 'show_interface' ||
    name === 'search_skills' ||
    name === 'install_skill' ||
    name === 'message_session' ||
    name === 'steer_session' ||
    name === 'interrupt_session' ||
    name === 'reply_session' ||
    name === 'read_review_change' ||
    name === 'publish_review_guide' ||
    name === 'watch_pull_request' ||
    name === 'list_pull_request_watches' ||
    name === 'update_pull_request_watch' ||
    name === 'get_pull_request_watch_settings' ||
    name === 'update_pull_request_watch_settings' ||
    name === 'create_worktree' ||
    name === 'list_worktrees' ||
    name === 'remove_worktree'
  ) {
    if (!CURRENT_CONVERSATION && !USER) {
      return { ...text('This session has no identity: Sillage would not know whom to act for.'), isError: true }
    }
    if (name === 'rename_session') {
      const title = typeof args?.title === 'string' ? args.title.trim() : ''
      if (!title || title.length > MAX_SESSION_TITLE_CHARS) {
        return { ...text(`The \`title\` parameter must contain 1 to ${MAX_SESSION_TITLE_CHARS} characters.`), isError: true }
      }
    }
    if (name === 'use_browser_profile' && (typeof args?.profile !== 'string' || !args.profile.trim())) {
      return { ...text('The `profile` parameter is required: a profile name or id from list_browser_profiles, or `none`.'), isError: true }
    }
    if (name === 'set_topic') {
      const topic = typeof args?.topic === 'string' ? args.topic.trim() : ''
      if (!topic || topic.length > MAX_TOPIC_NAME_CHARS) {
        return { ...text(`The \`topic\` parameter must contain 1 to ${MAX_TOPIC_NAME_CHARS} characters: a topic name, or \`${NO_TOPIC}\`.`), isError: true }
      }
    }
    if (name === 'describe_preview') {
      if (!CURRENT_CONVERSATION) return { ...text('This tool presents dev servers in your own session only.'), isError: true }
      if (!Number.isInteger(args?.port) || args.port < 1 || args.port > 65535) return { ...text('The `port` parameter is required: an integer from 1 to 65535.'), isError: true }
      const title = typeof args?.title === 'string' ? args.title.trim() : undefined
      if (title !== undefined && (!title || title.length > MAX_PREVIEW_TITLE_CHARS)) {
        return { ...text(`The \`title\` parameter must contain 1 to ${MAX_PREVIEW_TITLE_CHARS} characters.`), isError: true }
      }
      if (args?.show !== undefined && typeof args.show !== 'boolean') return { ...text('The `show` parameter must be true or false.'), isError: true }
      // Same rule as protocol `previewPathSchema`: one leading slash, no spaces or control characters.
      if (args?.path !== undefined && (typeof args.path !== 'string' || args.path.length > 500 || !/^\/(?![/\\])[^\s\u0000-\u001f]*$/.test(args.path))) {
        return { ...text('The `path` parameter must be a page of the app starting with a single /, e.g. `/settings`.'), isError: true }
      }
    }
    if (name === 'attach_project_folder' && !actingAccountOwnsProject()) {
      return { ...text('Only sessions of the project owner can attach folders.'), isError: true }
    }
    if (name === 'request_decision' && !(typeof args?.question === 'string' && args.question.trim())) {
      return { ...text('The `question` parameter is required.'), isError: true }
    }
    if (name === 'notify_user') {
      for (const [key, max] of [['title', NOTIFICATION_MAX_TITLE_CHARS], ['body', NOTIFICATION_MAX_BODY_CHARS]]) {
        const value = typeof args?.[key] === 'string' ? args[key].trim() : ''
        if (!value || value.length > max) return { ...text(`The \`${key}\` parameter must contain 1 to ${max} characters.`), isError: true }
      }
    }
    if (name === 'install_mcp_server') {
      if (!(typeof args?.name === 'string' && args.name.trim())) return { ...text('The `name` parameter is required.'), isError: true }
      if (!args?.transport || typeof args.transport !== 'object') return { ...text('The `transport` parameter is required.'), isError: true }
    }
    if (name === 'search_skills' && !(typeof args?.query === 'string' && args.query.trim())) {
      return { ...text('The `query` parameter is required.'), isError: true }
    }
    if (name === 'install_skill' && !(typeof args?.repository === 'string' && args.repository.trim())) {
      return { ...text('The `repository` parameter is required: `owner/repo` or a git URL.'), isError: true }
    }
    if (name === 'attach_card' && !Number.isInteger(args?.number)) {
      return { ...text('The `number` parameter is required and must be an integer.'), isError: true }
    }
    if (name === 'create_card' && !(typeof args?.title === 'string' && args.title.trim())) {
      return { ...text('The `title` parameter is required.'), isError: true }
    }
    if (name === 'start_session') {
      const prompt = typeof args?.prompt === 'string' ? args.prompt.trim() : ''
      if (!prompt) return { ...text('The `prompt` parameter is required.'), isError: true }
      if (prompt.length > MAX_LAUNCH_PROMPT_CHARS) {
        return {
          ...text(`Mission too long (${prompt.length} characters, maximum ${MAX_LAUNCH_PROMPT_CHARS}). Put details in a file and cite it.`),
          isError: true,
        }
      }
    }
    if (name === 'schedule_task') {
      if (!(typeof args?.name === 'string' && args.name.trim())) {
        return { ...text('The `name` parameter is required.'), isError: true }
      }
      const prompt = typeof args?.prompt === 'string' ? args.prompt.trim() : ''
      if (!prompt) return { ...text('The `prompt` parameter is required.'), isError: true }
      if (prompt.length > MAX_SCHEDULE_PROMPT_CHARS) {
        return {
          ...text(`Instructions too long (${prompt.length} characters, maximum ${MAX_SCHEDULE_PROMPT_CHARS}). Put details in a file and cite it.`),
          isError: true,
        }
      }
      if (typeof args?.check_script === 'string' && args.check_script.length > MAX_CHECK_SCRIPT_CHARS) {
        return { ...text(`Check script too long (maximum ${MAX_CHECK_SCRIPT_CHARS} characters).`), isError: true }
      }
    }
    if (name === 'run_schedule' && !(typeof args?.task === 'string' && args.task.trim())) {
      return { ...text('The `task` parameter is required: a task id or name, from list_schedules.'), isError: true }
    }
    if (name === 'update_pull_request_watch_settings' && !actingAccountOwnsProject()) {
      return { ...text('Only the project owner may change PR watch settings.'), isError: true }
    }
    if (name === 'create_worktree' && !(typeof args?.branch === 'string' && args.branch.trim())) {
      return { ...text('The `branch` parameter is required, e.g. `fix/truncated-title`.'), isError: true }
    }
    if (name === 'remove_worktree' && !(typeof args?.worktree === 'string' && args.worktree.trim())) {
      return { ...text('The `worktree` parameter is required: a name from list_worktrees, or the tree path.'), isError: true }
    }
    // Same text as REMOVE_WORKTREE_OWNER_ONLY in sessions/agent-requests-worktrees.ts, whose check is the one that counts.
    if (name === 'remove_worktree' && !actingAccountOwnsProject()) {
      return { ...text('Refused: removing a worktree belongs to the project owner, as in Worktrees. Ask the owner to clean it up there.'), isError: true }
    }
    if (name === 'create_automation' && !(typeof args?.name === 'string' && args.name.trim())) {
      return { ...text('The `name` parameter is required.'), isError: true }
    }
    if ((name === 'remove_action' || name === 'run_action' || name === 'read_action_output') && !(typeof args?.id === 'string' && args.id.trim())) {
      return { ...text('The `id` parameter is required (see list_actions).'), isError: true }
    }
    if (name === 'read_terminal' && !(typeof args?.terminal === 'string' && args.terminal.trim())) {
      return { ...text('The `terminal` parameter is required: an id or title from list_terminals.'), isError: true }
    }
    return requestDaemon(name, args ?? {})
  }

  if (name === 'read_memory' || name === 'write_memory' || name === 'delete_memory') {
    if (!callScope().memoryDir) return { ...text('Memory is unavailable in this session.'), isError: true }
    const file = typeof args?.file === 'string' ? args.file.trim() : ''

    if (name === 'read_memory') {
      if (!file) {
        const files = memoryFiles()
        if (files.length === 0) return text(`Memory is empty (${callScope().memoryDir}).`)
        const index = readMemoryFile(MEMORY_INDEX)
        return text(
          [
            `${PERSONAL && !callScope().projectId ? 'Personal' : 'Project'} memory in ${callScope().memoryDir}:`,
            index ? `${MEMORY_INDEX}:\n\n${index.trim()}` : `No ${MEMORY_INDEX}.`,
            `Notes: ${files.filter((candidate) => candidate !== MEMORY_INDEX).join(', ') || 'none'}.`,
          ].join('\n\n'),
        )
      }
      const content = MEMORY_FILE_PATTERN.test(file) ? readMemoryFile(file) : null
      if (content === null) return { ...text(`No note “${file}”. Use read_memory without \`file\` to list notes.`), isError: true }
      return text(content)
    }

    if (!MEMORY_FILE_PATTERN.test(file)) {
      return {
        ...text('`file` must be a flat `.md` filename: letters, digits, dots, hyphens and underscores, without directories.'),
        isError: true,
      }
    }

    if (name === 'delete_memory') {
      if (readMemoryFile(file) === null) return { ...text(`No note “${file}”.`), isError: true }
      rmSync(join(callScope().memoryDir, file), { force: true })
      if (file !== MEMORY_INDEX) {
        const index = readMemoryFile(MEMORY_INDEX)
        if (index !== null) {
          const kept = index.split('\n').filter((line) => !line.includes(`](${file})`))
          writeFileSync(join(callScope().memoryDir, MEMORY_INDEX), kept.join('\n'))
        }
      }
      return text(`Note “${file}” removed from memory.`)
    }

    if (typeof args?.content !== 'string') return { ...text('The `content` parameter is required.'), isError: true }
    if (args.content.length > MAX_MEMORY_FILE_CHARS) {
      return { ...text(`Note too long (${args.content.length} characters, maximum ${MAX_MEMORY_FILE_CHARS}).`), isError: true }
    }
    mkdirSync(callScope().memoryDir, { recursive: true })
    writeFileSync(join(callScope().memoryDir, file), args.content)
    const indexed = file !== MEMORY_INDEX && indexNote(file, args.content)
    return text(
      `Note “${file}” written to project memory${indexed ? ` and added to ${MEMORY_INDEX}` : ''}. Future sessions across CLIs will see it.`,
    )
  }

  if (name === 'read_instructions') {
    const target = instructionsTarget(args, false)
    if (target.refusal) return { ...text(target.refusal), isError: true }
    const row = readInstructionsRow(target)
    if (!row?.content.trim()) return text(`SILLAGE.md, ${scopeLabel(target.scope)}: empty.`)
    return text(`SILLAGE.md, ${scopeLabel(target.scope)} (${row.content.length} characters):\n\n${row.content}`)
  }

  if (name === 'edit_instructions' || name === 'write_instructions') {
    const target = instructionsTarget(args, true)
    if (target.refusal) return { ...text(target.refusal), isError: true }

    let transform
    if (name === 'write_instructions') {
      if (typeof args?.content !== 'string') return { ...text('The `content` parameter is required.'), isError: true }
      transform = () => args.content
    } else {
      const oldText = typeof args?.old_text === 'string' ? args.old_text : null
      const newText = typeof args?.new_text === 'string' ? args.new_text : null
      if (oldText === null || newText === null) {
        return { ...text('The `old_text` and `new_text` parameters are required.'), isError: true }
      }
      transform = (current) => {
        if (oldText === '') {
          const before = current.trimEnd()
          return before ? `${before}\n${newText}` : newText
        }
        const count = current.split(oldText).length - 1
        if (count === 0) {
          return { error: '`old_text` was not found in SILLAGE.md. Read the current version with read_instructions: it may have changed since session startup.' }
        }
        if (count > 1 && args?.replace_all !== true) {
          return { error: `\`old_text\` occurs ${count} times. Supply more context to select one occurrence, or use \`replace_all: true\`.` }
        }
        return args?.replace_all === true ? current.split(oldText).join(newText) : current.replace(oldText, () => newText)
      }
    }

    const result = saveInstructions(target, transform)
    if (result.error) return { ...text(result.error), isError: true }
    return text(
      `SILLAGE.md updated (${scopeLabel(target.scope)}, ${result.content.length} characters). Applies to sessions starting afterward across CLIs (OpenCode from its next message); the user sees the change in Sillage.`,
    )
  }

  return { ...text(`Unknown tool: ${name}`), isError: true }
}

log(GLOBAL ? `ready, global mode, account=${USER.username}` : `ready, project=${callScope().projectId}`)


createInterface({ input: process.stdin }).on('line', async (line) => {
  if (!line.trim()) return

  let msg
  try {
    msg = JSON.parse(line)
  } catch {
    log('unreadable line, ignored')
    return
  }

  if (msg.method === 'initialize') {
    send({
      jsonrpc: '2.0',
      id: msg.id,
      result: {
        // Client-requested version: the CLI decides, not us.
        protocolVersion: msg.params?.protocolVersion ?? '2025-06-18',
        capabilities: { tools: {} },
        serverInfo: { name: 'sillage', version: '1' },
      },
    })
    if (ANNOUNCE) requestDaemon('mcp_started', {}).catch((err) => log(`announcing the start failed: ${err.message}`))
    return
  }

  if (msg.method === 'tools/list') {
    // Offer decision tools only to autonomous sessions whose sources allow them:
    // elsewhere they would encourage agents to ask what they should decide themselves.
    const decisions = decisionsAllowed()
    const notices = noticesAllowed()
    // Without memory directories (native project mode), memory tools have nothing
    // to act on: omit them instead of returning errors.
    const tools = REVIEW ? TOOLS.filter((tool) => REVIEW_TOOLS.has(tool.name)) : [...(PERSONAL
      ? personalTools()
      : GLOBAL
      ? globalTools()
      : [LIST_PROJECTS, ...projectTools(TOOLS.filter((tool) => !WELCOME_TOOLS.has(tool.name) && !REVIEW_TOOLS.has(tool.name) && (decisions || !DECISION_TOOLS.has(tool.name)) && (notices || !NOTICE_TOOLS.has(tool.name)) && (callScope().memoryDir || !MEMORY_TOOLS.has(tool.name))))]), ...GUIDE_TOOLS]
    send({ jsonrpc: '2.0', id: msg.id, result: { tools: withAddedAgents(tools.filter((tool) => !TOOLS_OFF.has(tool.name))) } })
    return
  }

  if (msg.method === 'tools/call') {
    // Concurrent: each call has its own project scope, so a slow call (waiting on a session or
    // on the daemon) no longer holds the others back.
    // The HTTP bridge decides this afresh for every call, including after a permissions edit.
    const hideHistory = msg.params?.hideHistory === true
    void callScopes.run({ projectId: HOME_PROJECT_ID, memoryDir: HOME_MEMORY_DIR, hideHistory }, async () => {
      const name = msg.params?.name
      const args = msg.params?.arguments ?? {}
      let result
      try {
        result = REVIEW_TOOLS.has(name) !== REVIEW
          ? { ...text(REVIEW ? `Tool ${name} is not available while writing a guided review.` : `Tool ${name} works in a guided review only.`), isError: true }
          : GUIDE_TOOL_NAMES.has(name)
          ? guideTool(name, args)
          : TOOLS_OFF.has(name)
          ? { ...text(TOOL_FAMILY_OFF), isError: true }
          : WELCOME_TOOLS.has(name) && !WELCOME
          ? { ...text(`Tool ${name} works in the welcome conversation only.`), isError: true }
          : GLOBAL && SESSION_ONLY_TOOLS.has(name) && !(PERSONAL && PERSONAL_SESSION_TOOLS.has(name))
          ? { ...text(`Tool ${name} is unavailable outside a session: no session identity or turn to receive messages.`), isError: true }
          : (GLOBAL ? selectProject(name, args) : selectCrossProject(name, args)) || (await callTool(name, args))
      } catch (err) {
        // Return tool results rather than JSON-RPC errors so models can correct requests;
        // protocol errors provide no useful guidance.
        log(`tool ${name} failed: ${err.message}`)
        result = { ...text(`Tool call failed: ${err.message}`), isError: true }
      }
      send({ jsonrpc: '2.0', id: msg.id, result })
    })
    return
  }

  if (msg.method === 'ping') {
    send({ jsonrpc: '2.0', id: msg.id, result: {} })
    return
  }

  // Notifications have no IDs and expect no responses.
  if (msg.id === undefined) return

  send({
    jsonrpc: '2.0',
    id: msg.id,
    error: { code: -32601, message: `unknown method: ${msg.method}` },
  })
})
