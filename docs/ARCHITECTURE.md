# Sillage architecture

The map to read before the code: what to search for, and why things are shaped as they are. Features
are in [features.md](features.md), each CLI's protocol in its own document (Claude Code's in
[SPEC.md §6](SPEC.md#6-claude-code-adapter)), locked decisions in [SPEC.md](SPEC.md);
`.agents/skills/integrate-cli` guides adding a CLI. Paths are under `apps/server/src/` unless they
start with `apps/`, `packages/`, `scripts/` or `.github/`. If the code disagrees, fix this file.

## 1. Processes

```
 browser tabs (web app, PWA)                 Desktop: Electron app (apps/desktop)
        │ HTTP + WebSockets                  │ starts the server, reads fd 3, closes stdin to stop
 ┌──────▼────────────────────────────────────▼──────────────────────────────────────────┐
 │ daemon: one Node process (apps/server/src/main.ts)                                   │
 │ Fastify: /api REST, /api/v1 task API, static web app, WebSocket endpoints            │
 │ SessionManager + runners · EventLog (SQLite) · TerminalManager · BrowserManager      │
 │ PreviewService (a second port on the daemon's own interface, Server only)            │
 └───┬───────────────────────────────┬──────────────┬─────────────────┬─────────────────┘
     │ spawn, one per live session   │ node-pty     │ spawn, CDP      │ git runs it
   CLI process                     shells         Chromium          sillage-git-credential.mjs
     │ spawns stdio MCP servers
   sillage-mcp.mjs (SQLite, agent_requests) · user-browser-mcp.mjs (HTTP) · @playwright/mcp (CDP)
```

**The daemon** is one Node process. Each CLI runs as its child, not behind a Node worker, which
would cost 40 MB more (SPEC §3). Fastify serves the REST routes (`http/routes/`), the
token-authenticated task API (`http/v1/`, [api.md](api.md)), the built web app and WebSockets.
`/api/ws` (`ws/hub.ts`) is one socket per tab, multiplexed across conversations: journal events from
a cursor, statuses, titles, list changes. Each open terminal has its own socket
(`ws/terminal-hub.ts`), so build output never delays conversation events; screencasts, the CDP
relay, the extension and voice have theirs. A lagging socket stops receiving what its reader can
fetch again (`ws/backpressure.ts`) rather than grow the heap. Export scans and storage
measurements run in worker threads. The processes around it:

| Process | Started by, reached through | Why |
|---|---|---|
| CLI processes | The session's runner, one per live session, within the concurrent session limit (`sessions/runner-pool.ts`); catalog, command and usage probes start short-lived ones. Codex's app-server and `opencode serve` get SIGTERM, then SIGKILL 2 s later, and the stop returns once they have exited (`platform/process-tree.ts`); an ACP CLI first gets the end of its stdin, so it can commit its native history (`agents/acp/client.ts`). Under a user systemd each one starts through a launcher that joins a memory scope of its own (`platform/session-scopes.ts`), terminals too | A dropped WebSocket never touches them (SPEC I1). A runaway command ends alone: sharing the daemon's cgroup, it froze the daemon instead (23 Dec 2026). The scopes are out of the service's cgroup, so the daemon stops their slice at shutdown, and at its next start if it died without one |
| `mcp/sillage-mcp.mjs`: the project's history, board, memory, sessions | The CLI, over stdio with the daemon's own Node (`process.execPath`: a systemd PATH is minimal), like the other built-in ones. It reads SQLite and writes a few rows itself (session messages and watches, card notes and moves, instructions), which announce nothing (section 4). What needs the daemon's services (starting a session, creating or updating a card) becomes an `agent_requests` row, swept every 500 ms (`sessions/agent-requests.ts`) while the MCP process polls it | Plain `.mjs` the CLI runs directly: an import would bundle half the daemon into it. `apps/server/test/mcp-parity.test.ts` holds its copied constants and SQL to the protocol and the schema |
| `mcp/user-browser-mcp.mjs` | The CLI; it calls the daemon over HTTP with the conversation's token, and the daemon reaches the user's tab through the extension (`apps/browser-extension`) | The user's own Chrome, with its sign-ins |
| `@playwright/mcp` (`browser/mcp` in the data directory) | The CLI; it drives the agent's browser through a CDP WebSocket on the daemon (`BrowserManager.mcpServerFor`) | |
| MCP servers signed in with OAuth | Handed to the CLI as an HTTP address on the daemon (`mcp-oauth/`), which relays each request with the current token | No CLI can finish a sign-in whose callback lands on a remote host, so the daemon is the OAuth client; tokens never reach a CLI |
| `sillage-mcp.mjs` behind `/api/v1/mcp` (`http/v1/mcp.ts`) | The daemon: one global-mode process per MCP session, as the API token's owner and within its projects, four per token at most, closed after 30 idle minutes | MCP clients off the machine |
| Chromium (`browser/manager.ts`) | The daemon: one per agent conversation, its profile deleted when idle; one per browser profile, kept | A session never sees another's cookies; a profile's sign-ins last |
| Shells (`terminals/terminal-manager.ts`) | The daemon, through node-pty, in project folders | Out of the journal: large output, not conversation content. A headless xterm keeps each screen for lagging viewers |
| Preview listener (`previews/service.ts`, Server only) | The daemon, on the main port plus one by default, for `pv-<id>.<domain>` hosts behind a reverse proxy | A previewed app never shares Sillage's origin or cookies. Desktop opens dev servers' ports instead |
| The server under Desktop | `apps/desktop`, with its bundled Node and the `desktop` profile (`instance/profile.ts`) | Port and session come on descriptor 3, out of the network and the logs |
| `git-credential/sillage-git-credential.mjs` | git | Reads tokens from the database |
| Check scripts (`scheduler/check.ts`) | The daemon, in a process group of their own and, under a user systemd, a scope of their own | A timeout ends what they spawned; a runaway script's memory cannot freeze the daemon. Nothing ends them with the daemon, so their owner's stop does |

A Chrome profile can connect to several daemons. The extension keeps one authenticated socket,
availability switch and tab controller per origin. Controllers share a set of reserved tabs so
even identical conversation IDs on different instances cannot share a held tab. This coordinates
tab ownership within one browser profile. Cookies and signed-in accounts remain shared.

The browser panel shares one screencast per watched tab. A switch updates the selection
immediately and the panel clears the previous picture. Frames carry their Chromium `targetId`
and CSS dimensions. Page commands echo the selected tab in `watching` so the daemon can discard
input that crossed a switch. Each tab serializes its own cast changes. A fallback screenshot
runs outside that queue and yields to newer live frames.

### Transport families

Every CLI is reached through one of four families. A new one copies the closest integration's
structure, not its turn handling: every runner's turns go through `TurnLifecycle` (section 5).

| CLI | Family | What the runner talks to | Code | Types |
|---|---|---|---|---|
| Claude Code | vendor SDK | `query()` of `@anthropic-ai/claude-agent-sdk`, which runs the `claude` binary and speaks its control protocol over stdio | `agents/claude/` | the SDK's |
| Codex | JSON-RPC app server | `codex app-server`, newline-delimited JSON-RPC on stdio, one per conversation | `agents/codex/` | `packages/codex-bindings` |
| OpenCode | HTTP and SSE | `opencode serve` on a free loopback port with Basic auth, events over SSE; 1.x and 2.x have separate runners, chosen by the installed version (`agents/opencode/runner-switch.ts`) | `agents/opencode/` | `packages/opencode-bindings` |
| Grok Build | ACP | `grok agent stdio`, plus `_x.ai/…` extensions | `agents/grok/` | ACP SDK types |
| GitHub Copilot CLI | ACP | `copilot --acp` | `agents/copilot/` | ACP SDK types |
| Google Antigravity | ACP | Google's ACP server (`agy_acp_server`), installed from Google's archives pinned by SHA-256 | `agents/antigravity/` | ACP SDK types |
| Agents an administrator adds ([ACP-AGENTS.md](ACP-AGENTS.md)) | ACP | The command they gave, or an entry of the official ACP registry; only what the agent announces is offered | `agents/acp/generic/`, and `acp-agents/` for the definitions, the installer and the sign-ins | ACP SDK types |

The ACP runners share `agents/acp/client.ts`, a hand-written stdio transport (the SDK's own
connection validates messages and would reject vendor extensions), and `AcpSessionRunner`
(`agents/acp/session-runner.ts`), which a new ACP runner extends: copies of the first had drifted.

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

Imports only point up this table. Outside tests, which import some web, desktop and extension
modules, the one exception is `exports/labels.ts`: it imports the export catalogs from
`apps/web/src/lib/i18n/`, so exports and the interface share their labels. The web app reaches the
server over HTTP and WebSockets: what both sides need goes into `protocol`, which therefore uses no
Node API. Desktop runs the server as a child process, not an import, so it runs the same release as
Server. Nobody edits the generated bindings: CI regenerates them from the releases Sillage targets
(and OpenCode's supported 1.x) and fails when they differ, so no CLI bump can forget them.

`apps/server/eslint.config.js` enforces three rules in the server. Nothing outside `http/` imports a
file of `http/routes/` (route files beside their module, like `mcp-oauth/routes.ts`, are not
covered). A promise nobody awaits goes through `detach(promise, label)` or its own `.catch`; a bare
`void promise` fails, since an unhandled rejection would stop the process hosting every session.
Stored configurations are read with `parseAgentConfig`, whose defaults cover rows older than a
setting. The server's `.mjs` files (MCP servers, the git helper, workers) stay outside the
TypeScript graph; the build copies them.

## 3. Composition root and lifecycle

`main.ts` reads the configuration, makes the root logger, calls `createServices` (`composition.ts`),
`buildApp(services)` (`http/app.ts`) and `startServices`, and only then listens. Shutdown runs
`stopServices` under a 12 s deadline, below the Desktop launcher's 15 s grace and systemd's.

`createServices` builds the daemon's services once, in dependency order, into a typed `Services`
object. `buildApp` takes it whole and adds what only HTTP uses (CLI installer, quota board, release
checks, remote access), plus stateless second instances of three agent-side services. The WebSocket
hub and several routes take their fields by name (`Pick<Services, …>`), so two same-shaped arguments
cannot trade places unnoticed; services still get positional constructor arguments. Building starts
no loop or timer, so a test can build the services and leave nothing running. It does run one-off
boot work (migrations, purges, restart recovery, `browsers.recover()`), after the instance lock
(`instance/lock.ts`), since that work rewrites what a running daemon owns.

What runs once started is a `Lifecycle` entry in a `LifecycleRegistry` (`lifecycle/registry.ts`).
Entries start in registration order and stop in reverse, each stop in its own step, so one that
throws skips none of the rest; `together` groups entries that stop at once. The daemon registers
previews, terminals, sessions with browsers, account sign-ins, then every producer of work (SPEC §3
lists them, fork copies included). Producers stop first, so none can start a CLI after the sessions
listed the CLIs to stop. The HTTP application's own registry (`app.lifecycle`, server last) starts
after the daemon's and stops after it, server first. Then the database closes and the lock is
released. A pass in progress gets 2 s at most (`STOP_WAIT_MS`).

## 4. The AppEvents bus

`events/app-events.ts` is the typed bus for list, status, title and working-directory changes, built
by the composition root. It replaced an untyped status bus and `LIST_ROUTES`, a table of routes that
announced list changes for the interface only, so a change made through the v1 API or an MCP tool
went unannounced. Now the domain function announces its own change, whatever the door, except the
MCP server's direct writes and cards. The card routes, `board/` and its GitHub sync announce nothing
yet; of agents' card edits, only attaching or detaching a session and a topic change do. Other tabs
reread cards when a session's turn ends (`apps/web/src/lib/conversation-status.ts`) and every 30 s
on a GitHub-linked board. Per-account signals (toasts, chimes, decisions, notification history,
settings, highlights) go through `PresencePort` (`notifications/presence.ts`), filled by the hub.

| Event | Payload | Emitted by | Heard by |
|---|---|---|---|
| `listsChanged` | `reach`, optional `kinds` | domain functions in `conversations/`, `projects/`, `topics/`, `scheduler/`, `automations/`, [`pull-requests/`](pull-requests.md), `actions/`, agents attaching sessions to cards (`sessions/agent-requests-cards.ts`), worktree cleanup, project moves (`sessions/project-moves.ts`); the import routes (`http/routes/claude-sessions.ts`, `native-sessions.ts`) announce an adopted session themselves, once its history is in | WebSocket hub (`lists-changed`) |
| `status` | `StatusBroadcast` | `SessionManager` | WebSocket hub; `Notifications`, which settles requests on a status |
| `title` | conversation, title | `conversations/title.ts` | WebSocket hub |
| `workspace` | conversation | `sessions/project-moves.ts` | WebSocket hub (folder watches went stale) |

`reach: 'shared'` goes to every open tab, `personal` to one account's. A change that can revoke
access must be shared: each tab then drops the subscriptions and watches its account lost. `kinds`
(protocol `LIST_KINDS`) lets a tab reread only those lists, or all when absent;
`apps/web/src/lib/list-kinds.ts` maps each kind to the views it rereads, so a new kind or view adds
its entry there. Delivery is synchronous, so a listener reads the state the change just wrote.
`apps/server/test/list-changes.test.ts` drives each change through the interface, the v1 API and the
agent tools and counts what each tab receives: a new announcement gets its row there. Journal events
have their own channels on `EventLog` (section 6).

## 5. The CLI contract

Sessions, routes and the journal reach a CLI through two interfaces, implemented in each
`agents/<cli>/` by `adapter.ts` and `runner.ts` and detailed with tool rendering in
`.agents/skills/integrate-cli/references/events-and-tools.md`, plus a third for accounts. Outside
`agents/`, CLI code is imported by one-CLI routes (`http/routes/claude-sessions.ts`,
`claude-sandbox.ts`, `opencode-providers.ts`), account modules, `cli/` probes, the composition root
and a few others, such as `consumption/` and `sessions/runner-context.ts`.

- `AgentAdapter` (`agents/registry.ts`): one per CLI, built once by `createAgentRegistry` because it
  owns catalog and quota caches. The registry asks `AcpAgents` (`acp-agents/service.ts`) for those of
  the added agents, which it rebuilds when their row changes; one that is removed or turned off still
  has an adapter, which reads its journals and refuses to start. An adapter reports capabilities for
  the installed version, creates runners, cuts and forks native sessions, lists models, usage and
  slash commands, resolves `CLI_DEFAULT` settings, rebuilds file edits from native payloads and may
  offer native sessions to adopt. Its `rawFormat` is the default stamp on its runners' native
  payloads (section 6).
- `AgentRunner` (`agents/types.ts`): one per live session. `start`, `send`, `steer`, `interrupt`,
  answers to permissions, questions, elicitations and plans, `compact`, `applyConfig`, `stop`, and
  optional `importHistory` and `askSideQuestion`. What the CLI cannot do returns `false` or `null`;
  `applyConfig` returning `false` means the caller restarts the session with the settings.
- `AccountProvider` (`agents/accounts.ts`), one per CLI in `AccountKits` (`agents/account-kits.ts`):
  the account a session runs on, its catalogs, quota reads and sign-ins. It sits beside the registry
  since adapters need little beyond the configuration (OpenCode's also reads its provider stores),
  while accounts need the database, the secrets key and login services (`claude-accounts/`…).

A runner gets a `RunnerContext` (declared in `agents/types.ts`, built by `RunnerContextFactory` in
`sessions/runner-context.ts`): where it works, what to inject (instructions, memory, skills, MCP
servers), and `emit`, which journals each event the runner makes of the CLI's native messages. Every
runner's turns go through `TurnLifecycle` (`agents/turn-lifecycle.ts`): a token per turn, so a late
completion cannot close the next one, one interrupt watchdog, and declared options for what a CLI
does differently. `apps/server/test/runner-contract.ts` plays one scenario through each runner's
fake CLI and checks all of them with one verifier: the same turn bugs had been fixed one by one.

Differences between CLIs are data, not `agent === 'x'` branches:

| Table | In | Holds |
|---|---|---|
| `AGENT_CAPABILITIES` | `packages/protocol/src/capabilities.ts` | What each CLI can do at its target release. The adapter adjusts the row to the installed version (`capabilities(version)`), `/api/agents` serves it, screens read it through `useAgentCapabilities` and server checks through `installedCapabilities`. The interface hides what the CLI lacks; the runner still refuses it |
| `EFFORT_FIELD`, `PERMISSION_POSTURE` | `packages/protocol/src/config-descriptors.ts` | Where a shared notion sits in each CLI's configuration, whose vocabulary stays native (protocol `agent-config.ts`) |
| `PREFERRED_CLI_RELEASES` | `packages/protocol/src/cli-versions.ts` | Each CLI's package (npm, or Antigravity's ACP registry ID, installed from pinned archives) and the target release Sillage installs and checks an install against by npm caret rules. OpenCode 1.x, a major Sillage still speaks, is accepted but never installed |
| `CLI_SETTINGS`, `ACCOUNT_SOURCES` | `apps/web/src/components/chat/agent-settings.tsx`, `apps/web/src/lib/agent-accounts.ts` | Each CLI's settings model; how its extra accounts sign in and what they pay with |

Every table but `ACCOUNT_SOURCES`, which lists only the CLIs with extra accounts, is keyed by
`BuiltinAgent` (`builtinAgentSchema`, protocol `events.ts`) and exhaustive: a new CLI fails compilation
until it has every row. `AgentKind` is wider, since an administrator can add agents
([ACP-AGENTS.md](ACP-AGENTS.md)): `builtinRow` reads such a table for any agent, and answers nothing
for one of those. `agent-name-comparisons.test.ts` (server) fails on a new literal comparison
of CLI names outside the adapters; the ones left are listed with a reason in its allowlist.

## 6. The journal

Everything a session produces is an event in the `events` table, appended by `EventLog`
(`events/event-log.ts`) and stored before anyone is told (SPEC I2). The CLI's native message is kept
beside it for a later renderer, stamped with its format: the adapter's `rawFormat`, unless the
runner or the import names its own (`opencode-server@v2`, `claude-transcript@1`). Only an archived
session lightened by the Settings › Storage rule (`storage/retention.ts`) loses it, except on
`turn.completed`. Journals are replayed forever: a field added to an event
(`packages/protocol/src/events.ts`) must be optional or defaulted, and an adapter bumps its
`rawFormat` when the CLI's native shapes change.

- **Numbering.** `seq` starts at 1 per conversation, with no gaps in storage: each write takes
  `lastSeq + 1` onward in the transaction that inserts the rows. No code deletes a single event;
  retention deletes whole archived journals. A client can see gaps (replay pages leave out
  superseded events and merge text deltas), so readers ask for `seq > cursor`, never `cursor + 1`.
- **Same transaction.** With each event, `append` and `appendBatch` update the conversation row
  (`lastSeq`, list excerpt, journal size, last event of the `NOTABLE` types, which mark a session
  unread), project the columns that follow from it (`projectConversationRow`: model, context window,
  cost and token totals, turn count), index completed messages for search, record paths touched
  outside the working directory, and move images to `journal-media/`. So the row never describes an
  uncommitted event nor misses a committed one, whoever wrote it. The runner's `emit` does the rest
  after the append, in statements of its own: usage rows (`TurnUsageRecorder.observe`), background
  and loop counts (`SessionManager.setActivity`), then notifications, checkpoints and title
  adoption.
- **Channels.** After the commit, `append` emits on the conversation's channel (the WebSocket hub)
  and on the cross-conversation one (`subscribeAll`: webhooks, usage-limit and restart resumes, the quota board,
  message image and mockup copies, worktree status).
- **Imports stay off the cross-conversation channel.** A Claude transcript import or resync and an
  adopted native session's history (`sessions/history-import.ts`, batches bounded by `IMPORT_BATCH`)
  go through `appendBatch`. Open tabs see them live. Cross-conversation listeners react to the
  present and would report, resume or refresh for turns that happened elsewhere, days ago; leaving
  imports out, rather than flagging them, keeps that safe for listeners not written yet.
- **Fork copies.** `copyThrough` copies a journal prefix inside SQLite, raw included, renumbered
  from 1, in slices of at most 1,000 rows or 4 MB, each its own transaction: as one transaction, a
  large journal held the daemon still for seconds. The fork's row is written in the transaction that
  ends the copy, so no reader sees half a copy. A record in `app_settings` lets a failure, the
  daemon's stop or the next boot (`discardUnfinishedCopies`) remove what an unfinished copy wrote. A
  CLI without `nativeFork`, or a session that moved project (several native histories), gets a fork
  carrying the conversation as portable context instead (`conversations/fork.ts`).

**Thread projection.** Opening a long conversation does not replay its journal.
`events/thread-projection.ts` keeps a stored fold of each thread (`thread_projections`,
`thread_projection_rows`), advanced after commits in bounded batches, off the write path, and
rebuilt when `THREAD_PROJECTION_VERSION` changes: bump it with any change to the fold or the stored
format. The web app loads pages of it (`GET /api/conversations/:id/thread`), subscribes on `/api/ws`
from the page's cursor and folds live events (`apps/web/src/lib/use-chat-stream.ts`) with
`applyEvent` (`packages/protocol/src/chat-state.ts`).

The stored projection works on **partial state**. Each batch starts from the scalar fields, the live
items, the last item, the last user message, and the earlier items named by `eventItemKeys` (also in
`chat-state.ts`) of the events it folds. So an event may look up or change an earlier item only
through a key `eventItemKeys` returns for it: an item found any other way is absent there, and the
stored thread drifts from the full fold without an error. A fact that depends on the whole history
is derived at render from a scalar instead (`autoReviewDenialStale`).
`apps/server/test/replay.property.test.ts` checks that the stored projection equals the full fold,
for the journals of `apps/server/test/property-journals.ts` only: a new event type, or a new way for
an event to reach an earlier item, goes there too.

## 7. Data directory

Everything lives under `$SILLAGE_DATA_DIR`, by default `$XDG_DATA_HOME/sillage`
(`~/.local/share/sillage`), built by `resolvePaths` in `config.ts` and by each folder's module. The
Desktop app sets it to `data/` in Electron's user-data folder and keeps `config.toml` beside it.

| Path | What | Why it is there |
|---|---|---|
| `sillage.db` (`-wal`, `-shm`), `sillage.db.instance-lock` | The database, and the sidecar lock (`instance/lock.ts`) | One SQLite file in WAL mode; the lock keeps a second server off it |
| `secret.key` | Key for what the database stores encrypted: secrets, git tokens, account credentials, MCP sign-ins (`secrets/cipher.ts`) | Beside the database, not in it, so a copy of the database alone does not reveal what it encrypts |
| `attachments/` | Uploads, by year and month | Files never go into SQLite |
| `journal-media/` | Journal images, once per content hash | Base64 images in tool results once made up half of a measured journal |
| `conversation-outputs/`, `conversation-mockups/`, `conversation-exports/` | Files agents make for the user, the version of each local image or HTML mockup a message showed, exports | |
| `discussions/`, `worktrees/` | Working folders of personal discussions, benchmark runs and personal automations; git worktrees Sillage creates | Sessions outside projects still need a working directory |
| `agents/` | npm prefix of the CLIs Sillage installs, and Antigravity's unpacked archives (`agents/antigravity/<version>`) | Survives container replacement on Docker's data volume |
| `acp-agents/` | Agents installed from the ACP registry, one folder per installation, the empty folders their checks open sessions in, and the last registry read | A new version installs beside the one running sessions use |
| `codex-accounts/`, `grok-accounts/`, `copilot-accounts/`, `antigravity-accounts/` | One CLI home per extra account | Each account signs in on its own |
| `skill-library/`, `memory/`, `copilot/` | Skill library and agent memory per project, shared by every CLI; Copilot's per-conversation instructions and MCP configurations, its catalog and quota readings | `copilot/` replaces the system temporary folder, shared with other local accounts |
| `browser/` | Agent profiles (`profiles/`), browser profiles (`persistent/`), downloaded engines, `@playwright/mcp`, screenshots | Agent profiles go with their browser; browser profiles stay |
| `terminals/` | Saved terminal metadata and screens | Restored at the next start |
| `benchmarks/`, `benchmark-shares/`, `schedule-state/` | Benchmark inputs and checks, shared results, task check state | |
| `browser/key`, `user-browser/key`, `previews/key`, `vapid.json` | Keys: per-conversation tokens of the agent-browser and user-browser MCP servers; preview addresses and preview sign-ins; web push (VAPID) | On disk, so a CLI's MCP server keeps its token when the daemon restarts |
| `bin/sillage-git-credential` | The launcher git calls, rewritten at each start | Follows the installed Node and release |
| `process-origins/`, `fatal-reports/`, `storage-compaction*.json`, `claude-model-catalog.json` | Which session started each process agents left running, heap reports, a planned compaction, the Claude model catalog | Outlive the daemon |
| `app/`, `node/`, `logs/` | Releases and their `current` link, private Node, macOS log file | Written by `install.sh`; the built-in updater (`update/executor.ts`) also adds releases to `app/` and swaps `current` |

A browser keeps a little too, per account, so that a phone opens on its last screen and loses
nothing typed: the lists, settings and threads the web app last read, in IndexedDB
(`apps/web/src/lib/local-store.ts`, whose `KEPT` lists every query and what to correct in it), and
drafts, unsent messages, reading positions and list filters in localStorage (`persistedMap`). None
of it is a source: the app rereads everything as soon as the server answers, and a build whose
protocol or fold differs starts from nothing. What is decided once from it, such as a redirect, a
window that opens or the words "nothing going on", waits for that answer (`useAnswered`). Signing
out erases both, an ended session the first.

Outside it: the configuration file (`$SILLAGE_CONFIG`, else `$XDG_CONFIG_HOME/sillage/config.toml`,
optional), the CLIs' homes with the host's own sign-ins (`~/.claude`, `~/.codex`…), and skill source
clones under `$XDG_CACHE_HOME/sillage/<hash>/skill-sources`, rebuilt from their sources. `<hash>`
comes from the data directory's path, so two servers on one host never refresh the same clone.
Environment variables are in [SPEC.md §15](SPEC.md#15-deployment).

## 8. Tests and CI

| Tier | Where | Run with | Covers |
|---|---|---|---|
| Server tests | `apps/server/test/*.test.ts` | `pnpm --filter @sillage/server test` (node:test through tsx) | Services on temporary databases, runners against fake CLIs (`apps/server/test/fixtures/`), the runner contract, the composition root, fast-check properties (`*.property.test.ts`) |
| Web tests | `apps/web/test/*.test.ts` | `pnpm --filter @sillage/web test` (node:test through tsx); `pnpm test` runs both tiers | Pure modules (fold helpers, formatting, settings tables), without a DOM; and that no file goes further off the scales of the interface (below) |
| UI checks | `scripts/*-ui-check.mjs`, a few `scripts/*-check.mjs`, helpers in `scripts/checks/` | `pnpm test:<name>`, or `node scripts/ui-checks.mjs` for a sweep | Most start a server on a temporary database and drive it with Playwright's Chromium, through Vite or the built web app (`apps/web/dist`, so build first). Every `test:*` alias has a tier in `scripts/checks/manifest.mjs`: `ci` (a few per surface, needing only Node, git and Chromium), `local` (sweeps), `host` (needs something only a real host has) or `workflow` (a CI workflow runs it: packaged desktop apps, or no browser). A check script without an alias is listed there with the reason. The manifest exists because checks nobody ran broke silently |

| Workflow and job | Runs on | Does |
|---|---|---|
| `ci.yml`: `preflight` | pull requests, pushes to `main`, every night | Checks the runtime lock against the lockfile, that scripts parse, that the UI check manifest is whole, and the Codex and OpenCode bindings against the releases Sillage targets and OpenCode's supported 1.x (installed through `scripts/cli-release.mjs`). `ui-smoke`, `macos` and `desktop` wait for it, so a stale runtime lock fails before any archive is built |
| `ci.yml`: `ci` | the same, beside `preflight` | Typecheck, `pnpm test`, the macOS desktop updater's rollback check, lint, `scripts/site-guide.mjs --check`, the build, the web bundle budget |
| `ci.yml`: `ui-smoke` | pull requests that touch what it exercises, every night | The `ci` tier of UI checks |
| `ci.yml`: `macos` | all but the quick form | Installs a release-style archive with `install.sh` under launchd on Apple Silicon |
| `ci.yml`: `desktop` (`desktop.yml`) | all but the quick form | Packages and launches the Linux x64 and Windows x64 apps, with the update check when the app changed and at night |
| `release.yml` | `v*` tags | Runs `ci.yml` in its quick form (`preflight` and `ci`). The archives, the Docker image and the GitHub release wait for it; the desktop apps build in parallel and are published after the release, so nothing ships from a red commit |
| `pages.yml` | pushes to `main` that touch `site/`, its scripts or `install.sh`; a release published or edited | Publishes the website |

### The scales and the frame of the interface

On every screen but a phone's, sizes, colours and times come from `apps/web/src/styles/tokens.css`,
and a page is made of the parts of `components/ui`: `PageBar`, `PageStrip`, `PageBody`, `PageState`,
`Sheet`. `apps/web/scales/` keeps both that way. One table (`scale.js`) says what is on the scales and
what to write instead; two ESLint rules built on it are errors in the editor and in `pnpm lint`, and
`apps/web/test/scales.test.ts` counts the same hits per file, stylesheets included.

| Rule | Refuses |
|---|---|
| `scales/scale` | A text size, a line height set apart from it, a weight, letter spacing, a radius, a glyph, a shadow, a tint, a duration or a curve off the scales; a control neither 28 nor 36 high; words in an ink that is not the theme's. The test reads the stylesheets too |
| `scales/frame` | A header, a row of tabs, an empty state, a window, a foot or a width of page drawn by hand, where a part exists |

A value counts however it is written: a class, one in brackets (`[font-size:15px]`), a `style={{…}}`, the
`size` of an icon, a constant that gives it. Words that only look like a class, in a sentence or an
identifier, do not.

What a file keeps beside the scales is written twice: how many of each kind in
`apps/web/scales/baseline.json`, and why in `apps/web/scales/kept.js`, file by file (only a phone draws
it, a word in a line whose height it keeps, a movement set by eye…). **A figure only goes down, and a
file neither names starts at zero.** The lint and the test fail on a figure that rises, whatever the
file, and then show every place of that kind and what to use there; the test also fails when a reason
is missing, or left behind by a file that has nothing more to keep.

```sh
pnpm scales routes/BoardPage.tsx 'components/board/**'   # what those files still hold, line by line
pnpm scales --check components/board                     # the test, for those files only
pnpm scales --lower routes/BoardPage.tsx                 # keeps what was won, once the file is done
```

`--lower` rewrites the lines of the files it is given and never raises one. Name your own files;
`--all` is for a tree where nobody else is at work. A renamed file takes its line along by hand.
`--restart` writes every figure again, rises included: only when a rule itself changes.

A branch may meet a rise it did not write, when it takes `main` in or is merged there: work done
meanwhile did not know the scales. Whoever merges gives those lines their value on the scales, beside
the phone's when both layouts share it, in the merge itself. The baseline is not raised for them.

The phone keeps its own sizes and parts, and neither rule reads what only a phone runs: its files,
the branches of `usePhoneLayout()`, the `phone:`, `max-md:` and `pointer-coarse:` variants
(`phone.js`). So a value both layouts share is not replaced, which would move the phone: it gets its
desktop value beside it, `text-[0.8125rem] roomy:text-13`, `<Plus size={15} className="roomy:size-4" />`,
and the rule then lets go of the first.

What a page does with these parts is measured in a browser by `pnpm test:desk-frame`: where the bar
and the title stand at five sizes, what goes out of its box, Tab stops, windows, failures. Its table
`HONOURED` says what each screen keeps; whoever rebuilds a page adds to its line and never takes from it.
`pnpm test:desk-navigation-ui` looks at the rail and its column on the way: folding, answers that come late,
a name being typed, a finger held on an icon.

### From one layout to the other

A window made narrow, or a tablet splitting its screen, passes from the larger screens' layout to the
phone's with its page open. React starts afresh what the two do not draw at the same place: an open
window would close with what was typed in it. A page that frames the same content in two ways holds it
with `useKeptContent` (`components/ui/KeptContent.tsx`), rendered at the same place in both; one whose
layouts are components of their own gives what is open and what is typed to `useCarriedState`
(`lib/carried-state.ts`), under the same key in both. `pnpm test:desk-narrow-ui` crosses the limit with
windows open: add a line there for a new one.

### The keyboard in the interface

| Module | Decides |
|---|---|
| `apps/web/src/lib/shortcuts.ts` | Every shortcut: how it is written, its name, which key press it is, when it stays silent (`answers`). The list behind `?`, the tooltips and `aria-keyshortcuts` are read from the same table |
| `apps/web/src/lib/keys.ts` | Which modifier counts: ⌘ alone on a Mac, where Ctrl edits text, Ctrl elsewhere; keys by the character they write, so AZERTY and QWERTY agree |
| `apps/web/src/lib/roving-focus.ts` | One Tab stop per list, toolbar or table, and the arrows inside it. Who takes the focus when a line leaves |
| `apps/web/src/lib/frame-focus.ts` | F6 between rail, column, page and panel; the focus never left on the body after a key: a closed window, a row that went, another page |

`components/ShortcutsHost.tsx` answers what works anywhere. A page answers its own through `answers`,
and adds its line to `SHORTCUTS`: it never reads `metaKey || ctrlKey` itself. Code that moves the focus
calls `giveFocus` (`lib/focus-ring.ts`), which shows the ring only after a key. None of this is mounted
in the phone layout but the shortcuts, for a keyboard case. On both layouts, a `Button` at work, or
turned off while it has the focus, is `aria-disabled` rather than `disabled`, which would take the focus
from it (`components/ui/stand-down.ts`).
