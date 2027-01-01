# OpenCode integration

Sillage starts one `opencode serve` per conversation and communicates over HTTP,
with an SSE stream. It speaks both OpenCode majors, which ship different servers:

| | OpenCode 1 | OpenCode 2 |
|---|---|---|
| Distribution | npm `opencode-ai` | npm `@opencode/cli` |
| API | `/session/...`, stream `GET /event` | `/api/...`, stream `GET /api/event` |
| Bindings | `@sillage/opencode-bindings` (`GET /doc`, **1.19.5**) | `@sillage/opencode-bindings/v2` (`GET /openapi.json`, **2.7.0**) |
| Runner | `agents/opencode/runner.ts` | `agents/opencode/v2/runner.ts` |
| Journal `rawFormat` | `opencode-server@v1` | `opencode-server@v2` |

Both install to `~/.opencode/bin`, so a machine has one at a time. The runner
reads `opencode --version` when a conversation starts
(`version-guard.ts`, cached on the binary's size and mtime) and picks the
matching runner (`runner-switch.ts`): upgrading in place switches the next
session without restarting Sillage. Majors above 2 are rejected with
`opencode_unsupported_version` rather than running a silent conversation.
Catalog, command and fork probes follow the same detection.

Sillage installs and recommends OpenCode 2 (`PREFERRED_CLI_RELEASES`:
`@opencode/cli` 2.7.0). 1.x stays supported (`alsoSupported`: no version
warning), and Settings › OpenCode › General offers the update, with a note on the
history migration below. Both packages claim the `opencode` command, so npm
refuses to install one over the other (EEXIST): the installer first removes the
packages listed in `replaces` (`opencode-ai`) from Sillage's prefix. Removing an
absent package succeeds. Both packages ship every platform build as optional
dependencies, about 1 GB installed on Linux x64 either way.

**Moving a machine to OpenCode 2** (`opencode upgrade --major`, or
`curl -fsSL https://opencode.ai/v2/install | bash`) migrates its session
database in place on the first 2.x start. Sessions keep their IDs and history,
so Sillage conversations begun on 1.x resume on 2.x. The 1.x binary still opens
the migrated database (probed on 1.19.3 after 2.4.1). A conversation crossing
the upgrade journals both raw formats; readers (`describeEdit`, `forkCut`)
accept either.

Changes in the 1.x line that matter to Sillage:

- **1.19.1**: session sharing is gone (links, commands, URL import).
  `/session/{id}/share` routes remain in the OpenAPI but no longer work;
  Sillage never used them and keeps `share: 'disabled'` at launch, still accepted.
- **1.19.2**: 1.x no longer offers 2.x as a normal update (neither the update check
  nor the installer). Moving to OpenCode 2 remains an explicit action: `/update`
  or `opencode upgrade --major`.

## Ending OpenCode 1 support (proposal)

> **Proposal, not in force.** Written for the project owner to validate or amend
> (card:329). Until the decision is recorded here with its date, 1.x stays
> supported as described above.

**Where things stand, December 19, 2026.** Sillage installs 2.x and accepts 1.x
through `alsoSupported` (`1.19.5`; 1.19.6 passes the same caret check). Upstream,
the last 1.x release is 1.19.6 (November 17, 2026), still the `latest` tag of the
npm `opencode-ai` package; with it, OpenCode 1 Desktop offers the upgrade to
2.0. Fifteen 2.x releases followed in the next month (2.3.1 to 2.6.5) and no 1.x
one. Upstream has announced no end date for 1.x. Most OpenCode features Sillage
added since supporting 2.x (November 24) work on 2.x only: provider management in
Settings, side questions, background tasks, native session import, MCP elicitations.

**What keeping 1.x costs.** A second runner (`runner.ts`, about 1,000 lines) with
its configuration, catalog (`catalog.ts`) and tool translation, the 1.x bindings,
the `opencode-server.mjs` fixture and its tests, and a branch on the major in
`adapter.ts`, `model-catalog.ts`, `probe.ts`, `providers.ts`, `server.ts` and
`runner-switch.ts`. Every change to what runners must guarantee (the runner
contract, `test/runner-contract.ts`) is made and checked on both.

**Proposed criterion.** Drop 1.x in the first Sillage release after all three
hold:

1. **Upstream has moved on**: no 1.x release of `opencode-ai` for 90 days
   (`npm view opencode-ai time`), so not before February 15, 2027; or upstream
   announces the end of 1.x, whichever comes first.
2. **No visible use**: no `opencode-server@v1` event journaled in the last 30 days
   on the instances the maintainers run (query below), and no issue or report from
   a 1.x user in the last 60 days. Sillage sends no telemetry, so other instances
   can only show up through issues and through step 3.
3. **1.x users warned one release ahead**: a release removes `1.19.5` from
   `alsoSupported`, so Settings › OpenCode › General flags 1.x as off target and
   offers the update with its migration note, and its release notes say the next
   release drops 1.x.

A 1.x break that would need new work in the 1.x runner (a changed route or event,
a fix only shipped in 2.x) brings the decision forward without waiting for step 1.

**Who decides.** The project owner, who publishes releases. A maintainer gathers
the three signals and proposes the removal on a card with the figures; the owner
validates it, and the decision goes here with its date.

**What dropping means.** The 1.x runner, configuration and catalog, the 1.x-only
parts of `tools.ts`, the root entry of `@sillage/opencode-bindings`, the 1.x fixture
and tests, and the branches on the major go; `runner-switch.ts` goes with them once
one runner is left. `version-guard.ts` should then reject 1.x before launch with
a readable reason, as it does for majors above 2. Old journals stay readable:
`describeEdit` and `forkCut` keep accepting `opencode-server@v1` raws, and the
helpers 2.x shares in `tools.ts` stay. Conversations begun on 1.x resume on 2.x,
whose first start migrates the session database.

Step 2 on an instance (read-only; scans only OpenCode conversations):

```sh
sqlite3 -readonly ~/.local/share/sillage/sillage.db "
  SELECT count(DISTINCT conversation_id), datetime(max(ts) / 1000, 'unixepoch')
  FROM events
  WHERE conversation_id IN (SELECT id FROM conversations WHERE agent = 'opencode')
    AND raw_format = 'opencode-server@v1'
    AND ts > (strftime('%s', 'now') - 30 * 86400) * 1000"
```

## Launch settings and session settings

opencode reads permissions, MCP servers, and skill directories from its
configuration. Sillage injects them through `OPENCODE_CONFIG_CONTENT`, merged
over the machine's configuration without writing to it. Changing them therefore
restarts the conversation's server, which resumes its session (stored in
opencode's database). Each major gets its own document format; 2.x would also
translate the 1.x document, but Sillage writes the native one (`v2/config.ts`).

| Sillage setting | OpenCode 1 | OpenCode 2 |
|---|---|---|
| Edits, commands, web access | `permission.edit`, `.bash`, `.webfetch` | `permissions` rules `{action, resource: '*', effect}`, actions `edit`, `shell`, `webfetch`; `opencode_api` for calls that change something, at the stricter of edits and commands |
| Additional directories, attachments, memory, skills | `permission.external_directory`, `directory/**` → `allow` | `external_directory` rules, `directory/**` → `allow` |
| Registry MCP servers, Sillage server | `mcp.<name>`, `local` or `remote` | `mcp.servers.<name>`, with `codemode: false` |
| Skill library | `skills.paths` | `skills` |
| Self-update | `autoupdate: false` | `update: 'disable'` |
| Instructions managed in SILLAGE.md | each message's `system` | instruction entry `sillage` of the session |

`OPENCODE_DISABLE_PROJECT_CONFIG=1` hides the repository's `AGENTS.md` and
`CLAUDE.md` in both majors when SILLAGE.md carries the instructions. It also
disables the project's opencode configuration: opencode has no finer switch.

Model (`provider/model`), variant, and primary agent change without a restart. 1.x
receives them with every message. 2.x keeps them as durable session state, set
through `POST /api/session/{id}/model` and `/agent` before a message when they
changed; Sillage's instructions likewise go through
`PUT /api/experimental/session/{id}/instructions/entries/sillage`.

## Observed behavior, OpenCode 1

- **Port**: chosen by Sillage. With `--port 0`, opencode reuses 4096 while the
  previous server is still shutting down, cutting off the new one's first connection.
- **Password**: one per process (`OPENCODE_SERVER_PASSWORD`, user `opencode`).
- **Steering**: a `prompt_async` received during a turn is taken at the next model
  step, without passing through `idle`.
- **Turn completion**: `session.idle`, sent twice. On interruption it precedes
  closure of active tools, and permission requests stay in opencode's list without
  `permission.replied`: the runner closes everything itself.
- **Fork**: `POST /session/{id}/fork` copies messages before `messageID`, exclusive.
  Without `messageID`, everything is copied.
- **Slash commands**: `POST /session/{id}/command`, which responds only at turn completion.
- **Skills added during a session**: invisible until the instance is disposed
  (`POST /instance/dispose`). The open stream then goes silent without closing
  and must be reconnected. Done only while idle: an active turn would be lost
  with the instance.
- **Subagents**: one child session per `task` call, identified in the call's
  metadata (`metadata.sessionId`). Its events arrive on the same stream.
- **Command output**: accumulated in the active call's `metadata.output`.
- **Images and mentioned files**: `file` parts with a `file://` URL, read by opencode itself.

## Observed behavior, OpenCode 2

Probed on 2.4.1, data directories isolated.

- **Password**: `OPENCODE_PASSWORD` (the 1.x name is ignored). Without one, every
  route answers 401, the OpenAPI document included. Sillage sets both names.
- **Startup**: same announcement (`server listening on http://…`).
- **Lazy lists**: the first request for a directory's commands, skills or agents
  returns an empty list and starts loading it; later requests, seconds after,
  are filled, and no stream event announces it. The model list behaves the same
  for about a second on a first run. Each of these lists has built-in entries, so
  Sillage reads until non-empty within a bound (`v2/catalog.ts`).
- **`opencode run`** (not used by Sillage) records the session under `$PWD`, not
  the process working directory; `serve` uses the real working directory.
- **Sessions**: `POST /api/session {location: {directory}}`; one server can serve
  several directories, Sillage still runs one per conversation.
- **Stream**: flat typed events with a durable `seq` per session:
  `session.execution.started|succeeded|failed|interrupted` bracket a turn,
  `session.text.*` and `session.reasoning.*` stream blocks per assistant message
  and ordinal, `session.tool.input.started → called → success|failed` follow a
  call (results no longer repeat their input: Sillage journals the call with the
  result), `session.step.ended` carries tokens and cost.
- **Skills** are no longer slash commands: `GET /api/skill` lists them, and a
  prompt attaches them by ID (`skills: [{id}]`). Sillage publishes them like
  Codex's `$` skills (`skills.updated`); `/api/command` keeps only commands.
- **Shell output**: a shell call names its shell in `session.tool.progress`
  (`metadata.shellID`); the output pages by byte cursor
  (`GET /api/shell/{id}/output?cursor=`). Sillage reads it every 400 ms while the
  call runs (`tool.output_delta`).
- **Background shells** (`shell` with `background: true`) are jobs too (job ID =
  shell ID), reported to the parent's inbox as
  `<background-result kind="shell" id="sh_…">`. The Agents pane can stop them
  (`POST /api/experimental/job/{id}/cancel`) and read their last 8 KiB.
- **Tools**: renamed: `shell` (was `bash`), `subagent` (was `task`), file tools take
  `path`. Direct tools: `read`, `write`, `edit`, `glob`, `grep`, `webfetch`
  (until 2.6.7), `websearch`, `skill`, `question`, `generate_image`, `generate_video`, plus
  `execute` (Code Mode). No todo tool.
- **Code Mode**: by default MCP tools are reachable only through `execute`, which runs
  model-written JavaScript. Sillage sets `codemode: false` on its MCP servers so
  their tools are called directly (`<server>_<tool>`). Since 2.7.0 web pages are read by
  `fetch()` inside `execute`, still under the `webfetch` permission. OpenCode lists a
  script's calls in its metadata (`toolCalls`): Sillage titles the row with the pages and
  tools it reached (`scriptPresentation`), the code staying in the details.
- **OpenCode's API from a script** (2.7.0): `fetch("opencode:///api/…")` reaches a list of
  OpenCode's own routes under the `opencode_api` permission, allowed by default. With edits
  and commands on "ask", a script set a project's setup command then created a worktree,
  which ran it, without one request (probed). Sillage therefore applies the stricter of the
  two settings to every `POST`, `PUT`, `PATCH` and `DELETE`; reads stay free.
- **Sessions the agent creates** (that API, or `opencode.session.create` since 2.6.0) have no
  parent. On 2.7.0 a second session on the conversation's server sent its own execution,
  step, text and usage events (local provider fixture). Sillage opens an Agent row per execution,
  nests its output there and keeps the server alive while it works. Stop interrupts that session
  only. Spending after the parent turn goes straight to consumption, since these sessions need
  not wake their parent. After a stream gap, a missing active session is marked stopped because
  the final outcome is unknown. A fork sends only `session.forked` with its parent, followed
  by its own execution and usage counters. Track it if its source belongs to this server.
- **Side questions** still use `generate`. The 2.7.0 experimental `POST /api/experimental/session/{id}/side`
  both creates a fork and starts a turn. In a local probe with and without `experimental.side_threads`,
  the fork remained listed by the corresponding GET after completion. This does not meet the
  side panel's expectation that closing it discards the exchange.
- **Permissions**: `permission.asked {action, resources, metadata}`, edits carrying
  `metadata.files[]` with a unified patch; answered by
  `POST /api/session/{id}/permission/{req}/reply {decision: once|always|reject}`.
  Unlike 1.x, where `always` lasts for the instance, 2.x `always` saves a rule in
  opencode's database for the whole project, under the widened `save` pattern of the
  request (`echo *` for `echo one`), and it then applies to later conversations and to
  the TUI (probed on 2.4.2). Sillage never sends it: "Allow for the session" replies
  `once` and remembers the `save` patterns, then answers matching requests of the same
  conversation itself (`v2/permissions.ts`, opencode's wildcard). Rules saved by
  Sillage before this fix stay until removed: `GET /api/permission/saved`, then
  `DELETE /api/permission/saved/{id}`. Since 2.4.4, managed policies can mark a request
  `metadata.required: true` (for instance a shell command a deny policy cannot parse):
  opencode's auto-accept and `always` replies skip it, so Sillage asks it every time and
  offers only "Allow" and "Deny".
- **Forms** replace 1.x questions. The question tool opens a form with
  `metadata.kind: "question"`: one field per question, a `string` with options for
  a single choice, a `multiselect` for several, `custom` allowing free text.
  Answer with `POST …/form/{id}/reply {answer}` (option values), dismiss with
  `DELETE …/form/{id}`, which fails the tool and interrupts the turn. Other kinds
  (`mcp-elicitation`, `auth-required`) carry typed fields and become Sillage
  elicitations; a lone `external` field is a link to open.
- **Subagents always run in the background**. The parent's turn ends right after
  `subagent` returns "working in the background"; the child session (`parentID`)
  streams on the same connection, `experimental.job.updated` tracks it, and its
  report reaches the parent's inbox as a synthetic
  `<background-result kind="subagent" sessionID="…">` item, which starts a new
  parent execution without any message from Sillage. Sillage maps jobs to
  `background.updated` / `task.*` (like Claude's background tasks), opens a turn on
  that unprompted execution, counts a child's tokens in the next parent turn, and
  keeps a child's pending permission open when a parent turn ends. Since 2.6.0 a
  subagent can start its own (nesting depth 2): the runner follows the whole session
  tree. A job's `progress` (2.6.0, image and video renders: a step label and a
  fraction) becomes the task's activity (`task.progress`), such as `Rendering · 25%`.
- **Image results** (probed on 2.7.0) arrive in a synthetic inbox report.
  It can precede or follow completion. Wait at most a second for a missing report.
  Match saved file names against the image job's path
  stem and numbered suffixes, never arbitrary paths from the report. Inline up
  to 4 MiB of raster images in total, from the project, conversation outputs or
  OpenCode's temporary image folder for that session. Missing, linked or larger
  files keep their normal report.
- **Context gauge**: the window comes from the model catalog (`limit.context`; since
  2.6.0 Claude models above 432k are capped there). The auto-compaction point is read
  once per model from the experimental `GET /api/experimental/session/{id}/context/usage`
  (`window.compactionTrigger`, the window minus the output reserve) and marked on the
  gauge like Claude's; a refused route leaves the gauge as before. 2.6.0 compacts 1M
  Claude models near 367k instead of 850k.
- **Sessions begun outside Sillage**: `GET /api/session?directory=&parentID=null`
  lists them (untitled until their first answer; Sillage names those by their
  first prompt). `GET /api/session/{id}/message` keeps the history: the first
  page takes `order=asc`, later ones only the `cursor` (2.x rejects both together).
  The draft page offers them ("resume an OpenCode session"); importing replays
  the history (`v2/history.ts`) without any model request, then the
  conversation continues the same session.
- **Fork**: `POST /api/session/{id}/fork {before}`, same exclusive cut as 1.x.
  Message IDs sort chronologically and survive the 1.x migration. The message list
  answers 50 messages newest first by default, so the cut is looked up page by page,
  oldest first, like the import (probed 2.4.2).
- **Steering**: a prompt sent during an execution steers it by default.
- **Compaction**: `POST /api/session/{id}/compact` answers at once; the stream
  reports `session.compaction.*`.
- **Usage**: steps report their tokens (`session.step.ended`), and
  `session.usage.updated` carries each session's running total, children excluded
  (probed 2.4.2). Compactions and titles spend without a step: Sillage adds the part
  of the total no step explains, to the turn while it is open, otherwise as
  `usage.consumed` (a title generated just after the execution ends). A resumed
  session starts from the total `GET /api/session/{id}` gives.
- **Skills added during a session**: `POST /api/location/reload`. It cancels
  pending permissions and forms, so Sillage waits for idle like on 1.x.
- **Sub-agent mentions**: `@explore` in the text names a sub-agent, as in the TUI.
  The composer offers the catalog's sub-agents under `@`, before files, for
  OpenCode only; the 2.x runner reads the directory's agents (`GET /api/agent`,
  project agents included) and records the mentions in `agents: [{name, mention}]`.
  Only the text reaches the model, as a hint to delegate (2.4.2). A file mentioned
  under the same name stays a file. 1.x receives the text alone.
- **Images and mentioned files**, directories included: `files: [{uri, name}]` with
  `file://` URIs, read and inlined by opencode.

## Providers

On 2.x, the Providers tab of Settings › OpenCode (administrators: a connection serves
the whole machine; other accounts see a notice there instead) drives OpenCode's own
integration API, so every provider of its catalog (339 on 2.5.1) connects from Sillage
by any method OpenCode offers:

- **API key** (`POST /api/integration/{id}/connect/key`), with the form fields a
  method declares (an Azure resource name, a Cloudflare account) rendered from their
  description and sent as `answer`.
- **Sign-in** (`…/connect/oauth`): OpenCode answers with an attempt (`url`,
  `instructions`, `mode`). A device code is shown with its page and the attempt
  polled until it completes; a browser sign-in (`mode: auto`) ends on a localhost
  callback of the host, so on a remote server its landing address is pasted back
  (`POST …/connect/oauth/{attempt}/complete`), as is a code the page shows
  (`mode: code`). An attempt's `notice` (the terms a provider attaches to a plan,
  added upstream for Google AI Ultra; absent from 2.5.1) is shown under the
  instructions when OpenCode sends one.
- **External** (`…/connect/external`): credentials already on the machine (AWS
  profile, Google ADC, the Claude Code sign-in).
- **Command** (`…/connect/command`): modelled like a sign-in attempt; no provider of
  the 2.5.1 catalog uses it.

A provider holds several credentials: the first of `connections` is the one OpenCode
uses (`POST /api/credential/{id}/activate` moves one to the head), `PATCH` renames,
`DELETE` forgets. A credential whose sign-in expired carries `needsAuth`; an
environment variable counts as a read-only connection.

`OpencodeProviders` keeps one OpenCode server for these calls, closed after 20
seconds without one: an attempt lives in the process that began it, so the server
stays until the last pending attempt expires. OpenCode keeps the credentials in its
database for the machine's user. Sillage relays a key once and never reads
`GET /api/credential`, which returns keys in clear text (probed 2.4.2). A fresh
server knows no integration until its list has loaded ("Integration not found"):
the list is read first, and until it stops growing, since it fills in passes (333,
339, then 340 entries within a second on 2.5.1).

**Custom endpoints** (the Endpoints tab) live in Sillage's database (`app_settings`,
`opencodeCustomProviders`) and reach every OpenCode server Sillage starts (catalog
probes, the providers server, conversations) as `providers` in
`OPENCODE_CONFIG_CONTENT`, never in `~/.config/opencode`: an OpenAI- or
Anthropic-compatible server (`package: @opencode/ai/providers/openai-compatible` or
`anthropic-compatible`, `settings.baseURL`, the listed models), or the address of an
Ollama, LM Studio or vLLM on another machine (`providers.<runtime>.settings.baseURL`;
OpenCode discovers their models itself, and finds the local ones with no entry).
Declared providers show up as integrations with a key method, so their key connects
like any other. "Detect" reads the model list from the endpoint itself
(`/models`, or Ollama's `/api/tags`). The model list fills in passes too, in no
fixed order: the free models may come alone, then those of declared providers, and
a declared runtime's only once it has answered. Provider names (`/api/provider`, the
picker's section titles) fill the same way: empty at the first read, whole 300 ms
later on 2.5.1, so they are read after the models. The catalog probe reads until two
reads agree and each declared provider has a model, five seconds at most, and a
list one is missing from (a runtime may only be off) is read again after five
minutes instead of an hour. Saving or removing one closes the kept server
and drops the catalogs; a running conversation gets the change when it next starts
its server (the providers are part of its launch configuration, so `applyConfig`
asks for a restart instead of patching a server that lacks them).

**Models offered** (the Models tab): a provider may bring hundreds of models
(NanoGPT, OpenRouter), so an administrator chooses which of each provider's the
pickers offer. OpenCode has no list of models to keep: 2.5.1 only takes
`providers.<id>.models.<model>.disabled: true`, one model at a time, which removes
the model from `/api/model` (probed, for a declared provider and for a catalog one);
`policies` with `provider.use` deny a whole provider and ignore a `provider/model`
resource. So Sillage filters the catalog it reads instead
(`agents/opencode/model-filter.ts`): the selection lives in `app_settings`
(`opencodeShownModels`, provider ID → offered `provider/model` values, absent meaning
all, those added later included) and applies in `OpencodeAdapter.models()` and
`resolveDefaults()`, so the pickers, `list_models` and `start_session` follow it at
once, without probing or restarting OpenCode. A conversation already on a hidden model
keeps it (the picker shows it as saved); a hidden default gives way to the first
model offered. Removing a declared endpoint forgets its selection.

Not offered: per-account isolation (one set of credentials per machine user), and
DigitalOcean's browser sign-in from a remote browser (it has no paste fallback).
GitLab's sign-in needs port 8080 free on the host. 1.x keeps `opencode auth login`.

## Failures and usage limits

2.x names failures `provider.<kind>`; `errors.ts` maps them to the codes the other CLIs
use, so the thread titles them in the user's language above OpenCode's own message. The
kinds that last until a quota resets (`provider.quota`, the ChatGPT, Go, free and budget
limits) are also journaled as a rejected rate limit, reset time included when OpenCode
gives `retryAfterMs` (since 2.5.1 for a Claude plan used through the Claude Agent
provider): the usage-limit notice, notification and automatic resume then work as with
the other CLIs. The next answered step clears the limit. `provider.go-active` (2.6.0, a
free model refused because the workspace has OpenCode Go) is not one of them: waiting
changes nothing, OpenCode's message asks for a Go model. Checked with the fixture only:
no account was run out of quota.

## Outside the scope so far

Cumulative cost, on both majors. On 1.x: MCP elicitations, background tasks,
importing native sessions and side questions. The adapter describes a 1.x install
without them (`OpencodeAdapter.capabilities`), so the interface does not offer them.
On 2.x: tool titles (the stream carries none), the plan
panel (2.x has no todo tool), calls made inside Code Mode's `execute`, shown as one call
that names them, and the work of sessions an agent creates itself.

## Verification

On December 30, 2026, OpenCode **2.7.0** (Linux x64, data directories isolated) removed the
`webfetch` tool in favor of `fetch()` in scripts and opened its API to them; both are handled
as described above. A subagent now waits for its own background work before reporting, and a
shell started with `persistent: true` outlives that report: jobs keep the same shape. No new
event or error kind. New experimental routes, `/api/experimental/session/{id}/side`, open
side threads a person can follow up in, behind the `side_threads` flag Sillage leaves off.
Real turns on the free `opencode/big-pickle` covered an edit, a web page, a session created
by the agent and the API rules.

On December 23, 2026, OpenCode **2.6.7** (Linux x64, data directories isolated)
removed experiments Sillage never turned on: environment secrets (`/api/experimental/secret`,
`request_secret`, the `env_secret.updated` event), `idle_compaction` and the `wait` tool. The
runner still ignores `env_secret.*`, which 2.5.1 to 2.6.6 can send. No new event, route or
error kind. The `persistent` variant, so far limited to OpenAI's own provider, now comes with
any Responses model whose catalog entry supports it; Sillage lists variants as they come, so
it appears among the effort levels. It gives the model a 24-hour budget and tells it to use
it. A provider behind a company identity (OpenID Connect) now always reports
`experimental.status: needs_auth` on the integration until someone signs in; Sillage reads
that status on connections only and shows such a provider as not connected. A real turn on
the free `opencode/big-pickle` (edit, permission) emitted no event the runner does not know.

On December 21, 2026, OpenCode **2.6.6** (Linux x64, data directories isolated)
changed only the experimental GUI plugin route of the API (`GET /api/plugin/gui` takes
`include=files` and `revision`, and returns `files`/`filesError` for Web and remote
Desktop clients); Sillage does not use it. No new event, session route or error kind;
the rest of the release is OpenCode Desktop and Web.

On December 20, 2026, OpenCode **2.6.5** (Linux x64, data directories isolated)
served the same OpenAPI document as 2.6.4: no new event, route or error kind. Inside,
a durable "doorbell" column on `session_v2` (an OpenCode database migration run at first
start) now records that a session owes a drain; interrupting a session silences it even
when idle (read in the 2.6.5 source, not probed): a stopped session should no longer
wake on a pending subagent report. An empty stop response no longer ends the turn
early, and the first streamed delta is published at once. A real turn on the free `opencode/big-pickle` (read, edit with a
permission) emitted no event the runner does not know.

On December 19, 2026, OpenCode **2.6.4** (Linux x64, data directories isolated)
passed `opencode:types:check`: no new event, only two experimental additions
(`images` on transcription requests, `quiet` on job cancellation, which Sillage leaves
off so the agent hears that the user stopped its job). A `provider.quota` from Claude
Code's subscription now carries the refused window as JSON in `response.body`
(`{status, rateLimitType, resetsAt}`): the runner names that window (`five_hour`,
`seven_day`…) instead of a generic `quota`, and takes its exact reset time. The server
answers catalog reads with a weak `ETag` and gzips `/api/event` only when the client
asks for it (Sillage does not). A real turn on the free `opencode/big-pickle` (shell,
edit with a permission) emitted no event the runner does not know, and a wrong Basic
username still gets 401.

On December 18, 2026, OpenCode **2.6.3** (Linux x64, data directories isolated)
passed `opencode:types:check`. Its only new events are `session.asset.*` (an index of a
session's media, behind the `session_asset` flag), which the runner ignores. Other API
additions are experimental: speech and transcription (`/api/experimental/generate/*`),
scratch locations, `PATCH` on automations, job `progress`. `opencode serve` now enforces
the Basic username (`opencode`, which Sillage sends) and still announces
`listening on http://…`; a second server on a taken port fails with `ServeError`. The
LiteLLM and Kong gateways and company sign-in (`identities`) are on by default and appear
through the integration list like any provider (341 entries). A real turn on the free
`opencode/big-pickle` (read, edit) emitted no event the runner does not know, and the
context route answered with `compactionTrigger` (136,000 of a 160,000 window).

On December 10, 2026, OpenCode **2.5.1** (Linux x64, data directories isolated)
passed `opencode:types:check`. Its API additions all sit behind flags that releases
leave off: write-only environment secrets (`/api/experimental/secret`, `env_secrets`,
with the new `env_secret.updated` event, which the runner ignores), company sign-in
(`identities`), the LiteLLM provider (`litellm`), and `experimental.speed` /
`experimental.promotion` on models (`model_speeds`, `model_promotions`). The Google AI
Ultra plan sign-in (`google-ai-plan`, OAuth only) is now on by default. A real turn on
the free `opencode/big-pickle` (read, edit) emitted no event the runner does not know,
and the port-taken error still reads `Is port N in use?`.

On December 9, 2026, OpenCode **2.5.0** (Linux x64, data directories isolated)
passed `opencode:types:check`. The only API additions are the experimental MCP
Apps routes (`/api/experimental/mcp/{server}/app/resource` and `/call`, behind the
`mcp_apps` flag, off by default); the `V2Event` union is unchanged. 2.5.0 now pools
remote MCP connections across directories (`pool: false` opts out); with one
`opencode serve` per conversation, a pool never spans two conversations, so Sillage
leaves the default. A real turn on the free `opencode/big-pickle` (edit with a
permission) emitted no event the runner does not know, and the port-taken error
still reads `Is port N in use?`.

On December 8, 2026, OpenCode **2.4.6** (Linux x64, data directories isolated)
passed `opencode:types:check`. The API changes are experimental: a per-session
context breakdown (`/api/experimental/session/{id}/context/usage` and `/raw`), the
`experimental.server.pair` policy action, artifact visibility, a `model` on
subagent automations, and the removal of the `model_speeds` flag and
`Model.Speed`, which Sillage never read. The `V2Event` union is unchanged. A real
turn on the free `opencode/big-pickle` (edit with a permission) emitted no event
the runner does not know, and the port-taken error still reads
`Is port N in use?`.

On December 5, 2026, OpenCode **2.4.5** (Linux x64, data directories isolated)
passed `opencode:types:check` (additions apart from experimental routes: run an
automation now, machine file reads, a blob `mime` filter; `requireSignature` on
model compatibility; the `mcp_resilience` flag is gone, Sillage never set it). The
new `session.tool.durable` event only stores a durable tool's resume handle for
OpenCode's own restarts, so the runner ignores it. Two real turns on the free
`opencode/big-pickle` (shell, read, edit; then a declined shell permission) emitted
no other event the runner does not know. A declined permission now ends the turn
with `session.execution.interrupted` (reason `user`) after a step failed as
`aborted`: Sillage closes it as interrupted, without an error. The port-taken error
still reads `Is port N in use?`.

On December 3, 2026, OpenCode **2.4.4** (Linux x64, data directories isolated)
passed `opencode:types:check` (additions only, apart from experimental routes:
blob storage reworked, remote machine updates, `agents.title.model`, managed policy
actions `experimental.tool.auto` and `experimental.permission.save`; the
`recommended_api` flag is gone, Sillage never set it) and a real turn on the free
`opencode/big-pickle` (shell, read, edit): no event the runner does not know. The
port-taken error still reads `Is port N in use?`. The shell result's `outputPath`
became `fullOutputPath`; Sillage reads neither.

On December 1, 2026, OpenCode **2.4.3** (Linux x64, data directories isolated)
passed `opencode:types:check` (additions only: `experimental.space.*` routes and
events, a browser tunnel, an experimental flags route, `realtime`, `embedding` and
`transcription` model types; nothing Sillage reads changed) and the manual probe.
The port-taken error still reads `Is port N in use?`. `GET /api/model` reports no
`type` for configured models, as on 2.4.2, so the picker needs no type filter. The
new `experimental.space.*` events only reach streams that subscribe; they are ignored.

On November 27, 2026, OpenCode **2.4.2** (Linux x64, data directories isolated)
passed `opencode:types:check` (additions only: `experimental.push.*`, skill files,
agent `instructions`, two experimental flags; nothing Sillage reads changed), the
manual probe, and real turns through the runner: text, reasoning, a background
`explore` subagent with its report, shells and compaction. A 2.4.1 database reopens
as is. The only new event, `experimental.push.updated` (phone pairing), is ignored.

On November 24, 2026, OpenCode **2.4.1** (Linux x64, data directories isolated)
passed the manual probe below (Read, Edit, permission, injected instructions,
token reporting), a runner probe of skills, live shell output, interruption,
manual compaction and MCP reconnection, and two disposable end-to-end runs on a
fresh Sillage server driven from the interface: a background subagent whose report
woke the parent with an edit approved in the thread; and a managed 1.19.5 updated
to 2.4.1 from the CLI versions page of the time (now Settings › OpenCode › General),
then a session begun with `opencode run` adopted from the draft page and continued.
The manual probe passed again on the installed 1.19.3. Server and Desktop share this
adapter and the version settings (`pnpm test:cli-updates-ui` covers both profiles);
Windows and macOS runtime were not tested in this pass.

On November 14, 2026, the downloaded **1.19.5** Linux executable passed the
OpenAPI comparison and a real `opencode/big-pickle` turn. `/session`, `/config`
and `/doc` returned 401 without authentication and JSON 200 with the per-process
password.

```sh
pnpm typecheck
pnpm test
pnpm opencode:types:check # compare bindings with the installed binary
pnpm test:opencode-ui     # real components, mocked API, desktop and mobile
```

The manual `pnpm --filter @sillage/server opencode:probe` probe runs a real turn
on the installed opencode (or `OPENCODE_BIN`) with the free `opencode/big-pickle`
model. It leaves a session in opencode's database and prints its ID; delete it
with `opencode session delete <id>`. Run a 2.x binary under a scratch `HOME` and
`XDG_*` directories unless the machine already moved to 2.x: its first start
migrates the 1.x database.

To update an API: point `OPENCODE_BIN` at a binary of that major, run
`pnpm opencode:types`, review the diff, adjust the matching `index.ts` if a schema
changed, then rerun the probe.
