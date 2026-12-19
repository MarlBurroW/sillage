# Sillage architecture

The map to read before the code. It names files and symbols to search for, and says why things are
shaped the way they are. Features are in [features.md](features.md). Each CLI's protocol has its own
document: [CODEX.md](CODEX.md), [OPENCODE.md](OPENCODE.md), [GROK.md](GROK.md), [COPILOT.md](COPILOT.md),
[antigravity-integration.md](antigravity-integration.md), and [SPEC.md §6](SPEC.md#6-claude-code-adapter)
for Claude Code. [SPEC.md](SPEC.md) keeps the locked decisions; `.agents/skills/integrate-cli`
guides adding a CLI. Paths are relative to `apps/server/src/` unless they start with `apps/`,
`packages/` or `scripts/`. When this file and the code disagree, fix this file.

## 1. Processes

```
 browser tabs (web app, PWA)                 Desktop: Electron app (apps/desktop)
        │ HTTP + WebSockets                  │ starts the server, reads fd 3, closes stdin to stop
 ┌──────▼────────────────────────────────────▼──────────────────────────────────────────┐
 │ daemon: one Node process (apps/server/src/main.ts)                                   │
 │ Fastify: /api REST, /api/v1 task API, static web app, WebSocket endpoints            │
 │ SessionManager + runners · EventLog (SQLite) · TerminalManager · BrowserManager      │
 │ PreviewService (second loopback port, Server only)                                   │
 └───┬───────────────────────────────┬──────────────┬─────────────────┬─────────────────┘
     │ spawn, one per live session   │ node-pty     │ spawn, CDP      │ git runs it
   CLI process                     shells         Chromium          sillage-git-credential.mjs
     │ spawns stdio MCP servers
   sillage-mcp.mjs (SQLite, agent_requests) · user-browser-mcp.mjs (HTTP) · @playwright/mcp (CDP)
```

**The daemon** is one Node process. Each CLI runs as its child, not behind a Node worker, which
would cost 40 MB more (SPEC §3). Fastify serves the REST routes (`http/routes/`), the
token-authenticated task API (`http/v1/`, [api.md](api.md)), the built web app and WebSockets.
`/api/ws` (`ws/hub.ts`) is one socket per tab, multiplexed across conversations: journal events
from a cursor, statuses, titles, list changes. Each open terminal has its own socket
(`ws/terminal-hub.ts`), so build output never delays conversation events. Others carry browser
screencasts, the CDP relay, the extension's link and voice listening. A lagging socket stops
receiving what its reader can fetch again (`ws/backpressure.ts`) rather than grow the heap.

**CLI processes.** Each live session has one CLI child process, started by its runner, within the
concurrent session limit (`sessions/runner-pool.ts`). Catalog, command and usage probes start
short-lived ones. A CLI server closes with SIGTERM, then SIGKILL, and a stop returns once it has
exited (`platform/process-tree.ts`). A dropped WebSocket never touches them (SPEC I1). Around them:

- **MCP servers.** The daemon declares them in each session's configuration; the CLI launches them
  over stdio with the daemon's own Node (`process.execPath`: a systemd PATH is minimal).
  `mcp/sillage-mcp.mjs` gives agents the project's history, board, memory and sessions. It is
  plain `.mjs` outside the module graph: CLIs run the file directly, and an accidental import
  would bundle half the daemon into it. It reads the database itself and writes a few rows of its
  own (session messages, card notes, instructions). What needs the daemon's services (starting a
  session, card edits that share the interface's validation) becomes a row in `agent_requests`,
  which the daemon sweeps every 500 ms (`sessions/agent-requests.ts`) while the MCP process polls
  the row for its result. `apps/server/test/mcp-parity.test.ts` holds its copies of protocol
  constants and its SQL to the protocol and the schema. `mcp/user-browser-mcp.mjs` calls the
  daemon over HTTP with the conversation's token, and the daemon reaches the user's tab through
  the extension. `@playwright/mcp`, installed under `browser/mcp` in the data directory, drives
  the agent's browser through a CDP WebSocket on the daemon (`BrowserManager.mcpServerFor`).
- **Browsers.** `browser/manager.ts` launches Chromium: one per conversation for agents, so a
  session never sees another's cookies, deleted with its profile when idle; one per browser
  profile, whose directory persists so its sign-ins last. `apps/browser-extension` runs in the
  user's own Chrome instead and links to the daemon over a WebSocket.
- **Terminals.** `terminals/terminal-manager.ts` runs node-pty shells attached to project folders,
  out of the journal: their output is large and not conversation content. A headless xterm keeps
  each screen, so a lagging viewer redraws from a snapshot.
- **Previews.** On Server, `previews/service.ts` listens on a second loopback port (the main port
  plus one by default) for `pv-<id>.<domain>` hosts behind a reverse proxy, so a previewed app
  never shares Sillage's origin or cookies. Desktop has no proxy: it opens dev servers' ports.
- **Desktop launcher.** `apps/desktop` (Electron) starts the release server with its bundled Node
  and the `desktop` profile (`instance/profile.ts`). The server announces its port and session on
  descriptor 3, out of the network and the logs. Closing its stdin stops it, on Windows too.
- **Others.** Git runs `git-credential/sillage-git-credential.mjs`, which reads tokens from the
  database. Export scans and storage measurements use worker threads. Check scripts run in their own
  process group (and systemd scope), so only their owner's stop ends them, not the daemon's.

### Transport families

Every CLI is reached through one of four families. Copy the closest integration when adding one.

| CLI | Family | What the runner talks to | Code | Types |
|---|---|---|---|---|
| Claude Code | vendor SDK | `query()` of `@anthropic-ai/claude-agent-sdk`, which runs the `claude` binary and speaks its control protocol over stdio | `agents/claude/` | the SDK's |
| Codex | JSON-RPC app server | `codex app-server`, newline-delimited JSON-RPC on stdio, one per conversation | `agents/codex/` | `packages/codex-bindings` |
| OpenCode | HTTP and SSE | `opencode serve` on a free loopback port with Basic auth, events over SSE; 1.x and 2.x have separate runners, chosen by the installed version (`opencode/runner-switch.ts`) | `agents/opencode/` | `packages/opencode-bindings` |
| Grok Build | ACP | `grok agent stdio`, plus `_x.ai/…` extensions | `agents/grok/` | ACP SDK types |
| GitHub Copilot CLI | ACP | `copilot --acp` | `agents/copilot/` | ACP SDK types |
| Google Antigravity | ACP | Google's ACP server (`agy_acp_server`), installed from Google's archives pinned by SHA-256 | `agents/antigravity/` | ACP SDK types |

The ACP runners share `acp/client.ts`, a hand-written stdio transport (the SDK's own connection
validates messages and would reject vendor extensions), and `AcpSessionRunner`
(`acp/session-runner.ts`), because copies of the first ACP runner had drifted apart.

## 2. Packages

| Package | Imports | Holds |
|---|---|---|
| `packages/codex-bindings` | nothing | Types generated by `codex app-server generate-ts` (`pnpm codex:types`) |
| `packages/opencode-bindings` | nothing | `openapi.d.ts` (1.x) and `v2/openapi.d.ts` (2.x), generated from the OpenCode server's OpenAPI document (`pnpm opencode:types`); `index.ts` names by hand the schemas Sillage relies on, so a renamed one breaks compilation there |
| `packages/protocol` | `codex-bindings` (types only), zod, croner | What server and clients share: event schema (`events.ts`), CLI configurations (`agent-config.ts`), capabilities and descriptors, CLI targets, WebSocket messages (`ws.ts`), DTOs, the chat fold (`chat-state.ts`) |
| `packages/db` | `protocol` | Drizzle schema (`schema.ts`), SQL migrations (`migrations/`, from `pnpm db:generate`), `openDatabase` and its WAL pragmas |
| `apps/server` | all four | The daemon |
| `apps/web` | `protocol` | React app and PWA |
| `apps/desktop` | `protocol` | Electron launcher |
| `apps/browser-extension` | nothing | Chrome extension (Manifest V3) |

Imports only point up this table; only tests cross it, when some server tests import web modules
or the extension's protocol. The web app reaches the server over HTTP and WebSockets: what both
sides need goes into `protocol`, which therefore uses no Node API. Desktop runs the server as a
child process instead of importing it, so the app runs the same release as Server. Nobody edits the
generated bindings: CI regenerates them from the releases Sillage targets and fails when they
differ, so a CLI bump that forgets them cannot pass.

`apps/server/eslint.config.js` enforces three rules in the server. Nothing outside `src/http`
imports a route file. A promise nobody awaits goes through `detach(promise, label)`: an unhandled
rejection would stop the process that hosts every session. Stored configurations are read with
`parseAgentConfig`, whose defaults cover rows older than a setting. The `.mjs` files under `src/`
(MCP servers, the git helper, workers) stay outside the TypeScript graph; the build copies them.

## 3. Composition root and lifecycle

`main.ts` reads the configuration, makes the root logger, then calls `createServices`
(`composition.ts`), `buildApp(services)` (`http/app.ts`) and `startServices`, and only then
listens. Shutdown runs `stopServices` under a 12 s deadline, below the Desktop launcher's 15 s
grace and systemd's stop timeout.

`createServices` builds every service once, in dependency order, into a typed `Services` object.
Routes and services take what they use by name (`Pick<Services, …>`), so two objects of the same
shape cannot trade places unnoticed. Building starts nothing, so a test can build the services and
leave no loop running. The instance lock (`instance/lock.ts`) comes before anything touches the
database, since migrations, purges and restart recovery rewrite what a running daemon owns.

What runs once started is a `Lifecycle` entry in a `LifecycleRegistry` (`lifecycle/registry.ts`).
Entries start in registration order and stop in reverse, each stop in its own step, so one that
throws no longer skips the rest; `together` groups entries that stop at the same time. The daemon
registers previews, terminals, sessions with browsers, account sign-ins, then every producer of
work (webhooks, scheduler, relay, agent requests, tasks, benchmarks, board, decisions, usage-limit
resumes, prices, storage, background jobs, fork copies). Producers stop first, so none can start a
CLI after the sessions have listed the CLIs to stop. The HTTP application has its own registry
(`app.lifecycle`) for what only HTTP uses, with the server last: it starts after the daemon's
entries and stops after them, server first. Then the database closes and the lock is released. A
pass in progress is waited for 2 s at most (`STOP_WAIT_MS`). SPEC §3 has the details.

## 4. The AppEvents bus

`events/app-events.ts` is the one typed bus for "this changed, tell whoever shows it", built by the
composition root. It replaced an untyped status bus and a table of routes that announced list
changes for the interface only (`LIST_ROUTES`), so a change made through the v1 API or an agent's
MCP tool went unannounced. Now the domain function announces its own change, whatever the door.

| Event | Payload | Emitted by | Heard by |
|---|---|---|---|
| `listsChanged` | `reach`, optional `kinds` | domain functions in `conversations/`, `projects/`, `topics/`, `scheduler/`, `automations/`, `actions/`, agents' card edits, worktree cleanup, session imports | WebSocket hub (`lists-changed`) |
| `status` | `StatusBroadcast` | `SessionManager` | WebSocket hub; `Notifications`, which settles requests on a status |
| `title` | conversation, title | `conversations/title.ts` | WebSocket hub |
| `workspace` | conversation | `sessions/project-moves.ts` | WebSocket hub (folder watches went stale) |

`reach: 'shared'` goes to every open tab, `personal` to one account's tabs. A change that can
revoke access must be shared: each tab then drops the subscriptions and watches its account lost.
`kinds` (protocol `LIST_KINDS`: conversations, projects, folders, cards, topics, schedules,
actions) lets a tab reread only those lists; without it, the tab rereads all of them. Delivery is
synchronous, so a listener reads the state the change just wrote. Journal events have their own
channels on `EventLog` (section 6).

## 5. The CLI contract

Server code outside `agents/` knows a CLI only through two interfaces.

- `AgentAdapter` (`agents/registry.ts`): one per CLI, built once by `createAgentRegistry` because
  it owns catalog and quota caches. It reports capabilities for the installed version, creates
  runners, cuts and forks native sessions, lists models, usage and slash commands, resolves
  `CLI_DEFAULT` settings, rebuilds file edits from native payloads and may offer native sessions
  to adopt. Its `rawFormat` stamps each native payload it journals, so an old row finds its reader.
- `AgentRunner` (`agents/types.ts`): one per live session. `start`, `send`, `steer`, `interrupt`,
  answers to permissions, questions, elicitations and plans, `compact`, `applyConfig`, `stop`,
  and optional `importHistory` and `askSideQuestion`. What the CLI cannot do returns `false` or
  `null`; `applyConfig` returning `false` means the caller restarts the session with the settings.

A runner gets a `RunnerContext` (`sessions/runner-context.ts`): where it works, what to inject
(instructions, memory, skills, MCP servers), and `emit`, which journals an event. Every runner's
turns go through `TurnLifecycle` (`agents/turn-lifecycle.ts`): a token per turn, so a late
completion cannot close the next one, one interrupt watchdog, and declared options for what a CLI
does differently. `apps/server/test/runner-contract.ts` plays one scenario through each runner's
fake CLI and checks all of them with one verifier: the same turn bugs had been fixed one by one.

Differences between CLIs are data, not `agent === 'x'` branches:

- `AGENT_CAPABILITIES` (`packages/protocol/src/capabilities.ts`): what each CLI can do at its
  target release. The adapter adjusts the row to the installed version (`capabilities(version)`),
  `/api/agents` serves it, screens read it through `useAgentCapabilities` and server checks through
  `installedCapabilities`. The interface hides what the CLI lacks; the runner still refuses it.
- `config-descriptors.ts` (`EFFORT_FIELD`, `PERMISSION_POSTURE`): where a shared notion sits in
  each CLI's configuration, whose vocabulary stays native (`agent-config.ts`).
- `PREFERRED_CLI_RELEASES` (`cli-versions.ts`): each CLI's package and target release, which
  Sillage installs and compares installs against with npm caret rules.
- In the web app, `CLI_SETTINGS` (`components/chat/agent-settings.tsx`) builds each CLI's settings
  and `ACCOUNT_SOURCES` (`lib/agent-accounts.ts`) describes its accounts.

Every table but `ACCOUNT_SOURCES`, which lists only the CLIs with extra accounts, is keyed by
`AgentKind` (`agentKindSchema`, protocol `events.ts`) and exhaustive: a new CLI fails compilation
until it has every row. `agent-name-comparisons.test.ts` (server) fails on a new literal comparison
of CLI names outside the adapters; the ones left are listed with a reason in its allowlist.

## 6. The journal

Everything a session produces is an event in the `events` table, appended by `EventLog`
(`events/event-log.ts`) and stored before anyone is told (SPEC I2). The CLI's native message is kept
beside it, stamped with the adapter's `rawFormat`, so a later renderer can use it without
renormalizing.

- **Numbering.** `seq` starts at 1 per conversation and has no gaps in storage: each write takes
  `lastSeq + 1` onward inside the transaction that inserts the rows. No code deletes a single
  event; retention deletes whole archived journals. What a client receives can skip numbers
  (replay pages leave out superseded events and merge text deltas), so readers ask for
  `seq > cursor` and never expect `cursor + 1`.
- **Same transaction.** With each event, `append` and `appendBatch` update the conversation row
  (`lastSeq`, last notable event, list excerpt, journal size), project the row columns that follow
  from it (`projectConversationRow`: model, context window, cost and token totals, turn count),
  index completed messages for search, record paths touched outside the working directory, and
  move images to `journal-media/`. The row thus never describes an uncommitted event nor misses a
  committed one, whoever wrote it. The runner's `emit` keeps only effects outside the database.
- **Channels.** After the commit, `append` emits on the conversation's channel (the WebSocket hub)
  and on the cross-conversation one (`subscribeAll`: webhooks, usage-limit resumes, the quota
  board, mockups, worktree status).
- **Imports stay off the cross-conversation channel.** A Claude transcript import or resync, and
  the history of an adopted native session (`sessions/history-import.ts`, batches bounded by
  `IMPORT_BATCH`), go through `appendBatch`. Open tabs see them live; cross-conversation listeners
  never do, and get no "historical" flag to check either. Each of them reacts to the present and
  would report, resume or refresh for turns that happened elsewhere, days ago. Leaving imports out
  keeps the safe answer the default for listeners not written yet.
- **Fork copies.** `copyThrough` copies a journal prefix inside SQLite, raw included, renumbered
  from 1, in slices of at most 1,000 rows or 4 MB, each its own transaction: as one transaction, a
  large journal held the daemon still for seconds. The fork's conversation row is written in the
  transaction that ends the copy, so no reader sees half a copy. A record in `app_settings` lets a
  failure, the daemon's stop or the next boot (`discardUnfinishedCopies`) remove what an unfinished
  copy wrote. A CLI without `nativeFork` gets a fork that carries the conversation as portable
  context instead (`conversations/fork.ts`).

**Thread projection.** Opening a long conversation does not replay its journal.
`events/thread-projection.ts` keeps a stored fold of each thread (`thread_projections`,
`thread_projection_rows`), advanced after commits in bounded batches, off the write path, and
rebuilt when `THREAD_PROJECTION_VERSION` changes. The web app loads pages of it
(`GET /api/conversations/:id/thread`), subscribes on `/api/ws` from the page's cursor and folds
live events with the same `applyEvent` (`apps/web/src/lib/use-chat-stream.ts`). The fold lives in
`packages/protocol/src/chat-state.ts`; `apps/web/src/lib/chat-fold.ts` re-exports it.

The stored projection works on **partial state**. Each batch starts from the scalar fields, the
live items, the last item, the last user message, and the earlier items named by `eventItemKeys`
of the events it folds. So an event may look up or change an earlier item only through a key
`eventItemKeys` returns for it. An item found any other way is absent there, and the stored thread
drifts from the full fold without an error. A fact that depends on the whole history is derived at
render from a scalar instead (`autoReviewDenialStale`). `apps/server/test/replay.property.test.ts`
checks that the stored projection equals the full fold, but only for events its journals contain.

## 7. Data directory

Everything lives under `$SILLAGE_DATA_DIR`, by default `$XDG_DATA_HOME/sillage`
(`~/.local/share/sillage`), built by `resolvePaths` in `config.ts` and by each folder's module.

| Path | What | Why it is there |
|---|---|---|
| `sillage.db` (`-wal`, `-shm`), `sillage.db.instance-lock` | The database, and the sidecar lock (`instance/lock.ts`) | One SQLite file in WAL mode; the lock keeps a second server off it |
| `secret.key` | Key for secrets and git tokens (`secrets/cipher.ts`) | Beside the database, not in it, so a copy of the database alone reveals nothing |
| `attachments/` | Uploads, by year and month | Files never go into SQLite |
| `journal-media/` | Journal images, once per content hash | Base64 images in tool results once made up half of a measured journal |
| `conversation-outputs/`, `conversation-mockups/`, `conversation-exports/` | Files agents make for the user, the version of each HTML mockup a message showed, exports | |
| `discussions/`, `worktrees/` | Working folders of personal discussions, benchmark runs and personal automations; git worktrees Sillage creates | Sessions outside projects still need a working directory |
| `agents/` | npm prefix of the CLIs Sillage installs | Survives container replacement on Docker's data volume |
| `codex-accounts/`, `grok-accounts/`, `copilot-accounts/`, `antigravity-accounts/` | One CLI home per extra account | Each account signs in on its own |
| `skill-library/`, `memory/`, `copilot/` | Skill library and agent memory per project, shared by every CLI; instruction folders Copilot reads | `copilot/` replaces the system temporary folder, shared with other local accounts |
| `browser/` | Agent profiles (`profiles/`), browser profiles (`persistent/`), downloaded engines, `@playwright/mcp`, screenshots | Agent profiles go with their browser; browser profiles stay |
| `terminals/` | Saved terminal metadata and screens | Restored at the next start |
| `benchmarks/`, `benchmark-shares/`, `schedule-state/`; `browser/key`, `previews/key`, `user-browser/key`, `vapid.json` | Benchmark inputs and checks, shared results, task check state; keys signing browser tool tokens, preview addresses and sign-ins, web push (VAPID) | |
| `bin/sillage-git-credential` | The launcher git calls, rewritten at each start | Follows the installed Node and release |
| `process-origins/`, `fatal-reports/`, `storage-compaction*.json`, `claude-model-catalog.json` | Which session started each process agents left running, heap reports, a planned compaction, the Claude model catalog | Outlive the daemon |
| `app/`, `node/`, `logs/` | Releases and their `current` link, private Node, macOS log file | Written by `install.sh`, not by the server |

Outside it: the configuration file (`$SILLAGE_CONFIG`, else `$XDG_CONFIG_HOME/sillage/config.toml`,
optional), skill source clones under `$XDG_CACHE_HOME/sillage/<hash>/skill-sources` (rebuilt on
refresh, so backups skip them), and the CLIs' homes holding the host's own sign-ins (`~/.claude`,
`~/.codex`…). Environment variables are listed in [SPEC.md §15](SPEC.md#15-deployment).

## 8. Tests and CI

| Tier | Where | Run with | Covers |
|---|---|---|---|
| Server tests | `apps/server/test/*.test.ts` | `pnpm --filter @sillage/server test` (node:test through tsx) | Services on temporary databases, runners against fake CLIs (`test/fixtures/`), the runner contract, the composition root, fast-check properties (`*.property.test.ts`) |
| Web tests | `apps/web/test/*.test.ts` | `pnpm --filter @sillage/web test` (node:test through tsx) | Pure modules (fold helpers, formatting, settings tables), without a DOM |
| UI checks | `scripts/*-ui-check.mjs`, a few `scripts/*-check.mjs`, helpers in `scripts/checks/` | `pnpm test:<name>`, or `node scripts/ui-checks.mjs` for a sweep | Each starts a server on a temporary database, Vite and Chromium (Playwright) |

`pnpm test` runs the first two. Every UI check has a tier in `scripts/checks/manifest.mjs`: `ci`
(a few per surface, needing only Node, git and Chromium), `local` (sweeps), `host` (needs
something only a real host has) or `workflow` (a CI workflow runs it). The manifest exists because
checks nobody ran broke silently.

`.github/workflows/ci.yml` runs on pull requests, pushes to `main` and every night. `preflight`
checks that the runtime lock matches the lockfile, that scripts parse, that the UI check manifest
is whole, and that the Codex and OpenCode bindings match the targeted releases (installed through
`scripts/cli-release.mjs`). `ci` runs typecheck, `pnpm test`, the macOS desktop updater's rollback
check, lint, `scripts/site-guide.mjs --check`, the build and the web bundle budget. `ui-smoke` runs
the `ci` tier on pull requests that touch what it exercises, and at night. `macos` installs a
release-style archive with `install.sh` under launchd on Apple Silicon. `desktop` (`desktop.yml`)
packages and launches the Linux x64 and Windows x64 apps, with the update check when the app
changed and at night. `release.yml`, on `v*` tags, runs `ci.yml` in its quick form (preflight and
the main job) before building anything, so nothing ships from a red commit.
