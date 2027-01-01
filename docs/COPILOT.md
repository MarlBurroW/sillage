# GitHub Copilot CLI integration

Sillage installs `@github/copilot` from npm (pinned to **1.0.129**), starts one
`copilot --acp` per conversation and speaks **ACP** (Agent Client Protocol) over stdio,
through the same handwritten client as Grok and Antigravity
(`apps/server/src/agents/acp/client.ts`). Plain ACP is completed by Copilot's own
**session events**, subscribed at `initialize`. The code lives in
`apps/server/src/agents/copilot/`.

Everything below was observed on the real **1.0.116** binary, in two ways that do not
cover the same ground; **1.0.117** to **1.0.129** were then compared with it on the
scripted provider only (see [1.0.117](#10117), [1.0.118](#10118), [1.0.119](#10119),
[1.0.120](#10120), [1.0.121](#10121), [1.0.122](#10122), [1.0.123](#10123),
[1.0.124](#10124), [1.0.125](#10125), [1.0.126](#10126), [1.0.127](#10127),
[1.0.128](#10128) and [1.0.129](#10129)):

- **A scripted model provider.** Copilot accepts a model provider of your own
  (`COPILOT_PROVIDER_BASE_URL`), which needs no GitHub sign-in. A local server that
  answers with the tool calls a script names drove the real binary through every tool,
  permission, question, sub-agent, background shell, error and resume, without an
  account and without spending anything. This is what the tables call **scripted**.
- **Signed-in accounts**, model Auto, on two plans that only list Auto. A handful of
  real turns: an edit behind a permission, the instruction channel, a question, tokens
  per turn, the quota, Auto's routing, a resume, and one turn through a disposable
  Sillage server and its interface. This is what the tables call **signed in**.

What only a larger plan shows (a catalog with several models, efforts, premium
requests) is listed under [Not yet verified](#not-yet-verified).

## Coverage inventory

| Area | Implementation | Limits / verification |
| --- | --- | --- |
| Installation | npm package `@github/copilot`, a loader that pulls the binary of the platform as an optional dependency (about 220 MB). The version probe reads `copilot --version` under the sessions' environment: without `COPILOT_AUTO_UPDATE=false` the binary reports, and runs, the newest build unpacked in its package cache, so Settings once showed 1.0.120 while sessions ran the installed 1.0.116. | Installed through npm on Linux x64. On first run the binary unpacks itself into `~/.cache/copilot` (about 320 MB more); `COPILOT_CACHE_HOME` moves it. Windows and macOS not tried. |
| Updates | Sillage chooses the version (Settings › GitHub Copilot › General): `--no-auto-update` and `COPILOT_AUTO_UPDATE=false` stop both the download and the launch of a newer cached build. | Read from `copilot help environment`. |
| Sign-in | The machine's own: `copilot login` (device code on a server), or `COPILOT_GITHUB_TOKEN`, `GH_TOKEN`, `GITHUB_TOKEN` in the server's environment, which win over a stored login. | Signed in. Without a sign-in, `session/new` answers `Authentication required` and the conversation says how to sign in. Classic tokens (`ghp_…`) are refused by Copilot, a GitHub CLI login made with one included. A server without a keychain needs `storeTokenPlaintext`; see [Sign-in](#sign-in-accounts-and-usage). |
| Conversation | Streamed text and thinking, title, context meter, per-turn tokens. | Scripted and signed in. |
| Interrupt | `session/cancel`, then a 15 s watchdog. Calls left open are closed as interrupted. | Scripted. |
| Steering | `_session/steering` (1.0.125) adds a message to the running turn, which goes on; a foreground shell is moved to the background for it. An install that does not announce it in `initialize` leaves the message queued, and Sillage offers no steering below 1.0.125 (`CopilotAdapter.capabilities`). | Scripted through the runner on 1.0.125 and 1.0.124. |
| Resume | `session/load`. Copilot replays the whole history before answering; the runner drops it, already journaled. | Scripted and signed in. |
| Native history | Sessions started in a terminal are listed for the project folder (`session/list`, no sign-in needed) and adopted from the history `session/load` replays: prompts, calls, replies, a sub-agent's included. | Scripted. Thoughts and to-do lists are not replayed by Copilot. Turns made in a terminal after the adoption are not resynced. |
| Tools | Named after the native tool and mapped to canonical names and arguments; see [Tools](#tools). A command that exits non-zero shows as failed, a failed call shows its reason. | Scripted, every tool of the table. `apply_patch` (GPT models) signed in. |
| MCP tools | Named `server/tool` from the call's own metadata. | Scripted with a stdio server. |
| Sub-agents | `task` is an `Agent` row; its calls, thoughts and replies nest under it, in the foreground and in the background. | Scripted. On the signed-in plan the call itself failed (`400 The requested model is not supported.`), shown as a failed row with that reason. `/fleet` and `/delegate` not tried. |
| Background work | A shell left running (`mode: async`) is listed as background work until Copilot reads its exit. When it finishes after the turn, Copilot reads it by itself: that is journaled as a turn of its own. | Scripted, attached and detached shells; an attached `sleep 12` through the runner on 1.0.116 and 1.0.117 (turn closed at 0.8 s, Copilot's own turn at 12.8 s). Copilot has no client call to stop a shell: only the model can (`stop_bash`). |
| To-do list | Copilot keeps it in a session database; changes arrive as an ACP `plan` and show as the plan card. | Scripted. |
| Permissions | Allow once, allow for the session, deny, from `session/request_permission`: tools, paths outside the allowed folders, URLs. A refusal ends Copilot's whole turn, which closes as `permission_denied`. Read-only shell commands never ask (`approveReadOnlyShellCommands`, 1.0.127); a prompt that an approval for the session settled closes by itself. | Scripted. |
| Questions | `ask_user` arrives as an `elicitation/create` form. A form made only of choices is a question card (a free answer is allowed); anything else is a form. The call itself is not shown as a tool row. | Scripted and signed in. Copilot only offers `ask_user` to a client that announces forms, which Sillage does. |
| Plan review | Not offered over ACP: plan mode exposes no `exit_plan_mode` tool to an ACP client. Plan mode itself works. | Scripted (tool list of plan mode). |
| Composer | Model, effort when the model has one, Auto profile, mode (Agent, Plan, Autopilot), permissions (Manual, Assisted, Allow all), skill library, MCP servers. With Auto, a notice names the model that answered. | Scripted and signed in. Efforts and a multi-model catalog only with the fixture. |
| Attachments | Images inline, other files and `@` mentions as resource links, picked skills as embedded Markdown. | Scripted: the image reaches the model, the linked file is named in the prompt, the embedded resource is attached. |
| Commands | Published live and for drafts. `/model` and `/clear` are hidden like for the other CLIs; `/cwd`, `/add-dir`, `/remove-dir` and `/session` too, which would move the session out of what Sillage tracks. | Scripted: `/usage`, `/context`, `/env`, `/compact` and a skill's own command answer as replies. |
| Compaction | The compact action sends `/compact`; Copilot's events say when it starts and what it saved. Automatic compaction is reported the same way. | Scripted (manual). |
| Skills | One `--plugin-dir` per library skill; each is also a slash command. The skills Copilot finds by itself (the repository's, the user's) are offered too, from `session.skills_loaded`. Reload is a restart before the next turn. | Scripted: listed in the model's skills, command expands the skill. |
| MCP | Servers go in a private `--additional-mcp-config` file (stdio, HTTP, SSE), so a server of the same name in Copilot's own files cannot replace them. Health follows Copilot's events: pending, connected, failed with its reason. Servers from Copilot's own files and its built-in GitHub server show as external. | Scripted with one working and one broken stdio server, and with a same-named broken server in `mcp-config.json` (1.0.116, 1.0.117). No per-server reconnect call. |
| Instructions | SILLAGE.md and the overview go to an instruction file in a private folder named by `COPILOT_CUSTOM_INSTRUCTIONS_DIRS`, reread on every launch. | Scripted (the text reaches the system prompt) and signed in. Repository `AGENTS.md`, `CLAUDE.md` and `.github/copilot-instructions.md` are **not masked**. |
| Memory | Reachable through Copilot's file tools (`--add-dir`). | Not tried on a real turn. |
| Errors | Copilot's errors, warnings and retries are journaled as such, with shared codes for rejected sign-in, rate limit, exhausted quota and context overflow. A refused request for quota or rate limit also marks the account as stopped, which is what lets Sillage offer to resume later. | Scripted: provider 401 and 429. Real quota and rate-limit refusals not seen. |
| Accounts | Extra accounts, one `COPILOT_HOME` each, signed in by device code from Settings › GitHub Copilot › Accounts. | Scripted: device-code output, sign-in written to `config.json`, a session resumed from another home through links. A real sign-in of a second GitHub account not tried yet. See [Sign-in, accounts and usage](#sign-in-accounts-and-usage). |
| Usage | Per-turn tokens, charged to the model each call names: Auto's routed model rather than `auto`, and any other model of the turn (a sub-agent's) apart as `usage.consumed`. On a plan billed in AI credits, each call's `copilotUsage.totalNanoAiu` is summed into `aiCredits` on those events. The consumption report stores the amounts by model and counts the reported AI credits separately from the API cost estimate. A missing charge stays unknown. The first run after migration 0111 reads retained journal entries for earlier Copilot usage rows, preserving the original owner and project. `GET /api/consumption?rankBy=credits` ranks the top 50 conversations by reported credits. The plan gauge shows the quota the last model call reported, the monthly budget in AI credits or premium requests, and keeps it across server restarts (`<data>/copilot/quota.json`). | Tokens and the AI-credit budget signed in. Premium requests read from Copilot's schema only. |
| Forks / transfers | No fork call: a fork starts a new Copilot session with the conversation up to the chosen turn as portable context. Transfers to and from the other CLIs go through the instruction channel. | UI check, both directions. |
| Editions | Server and Desktop behave alike: one sign-in for the machine, nothing to configure. | UI check on both profiles, 1440×900 and 390×844, with the fixture; one signed-in turn through a Server on Linux. Windows and macOS launches not tried. |

## Launch and isolation

| Choice | Why |
|---|---|
| `--acp` | The protocol. Naming the client at `initialize` marks the session as driven by a person. |
| `--no-auto-update`, `COPILOT_AUTO_UPDATE=false` | Sillage chooses the version. The flag alone still lets plugin updates run and a previously downloaded build start. |
| `--disable-client-telemetry` | Copilot-owned telemetry off; server-side telemetry is GitHub's. |
| `COPILOT_PLUGIN_DIR_ONLY=true` | The user's installed plugins would bring MCP servers and hooks Sillage does not show. |
| `COPILOT_DISABLE_DESKTOP_NOTIFICATIONS=1` | Nobody sits at the server. |
| `--plugin-dir <skill>` per library skill | It accepts a folder holding a `SKILL.md` and names the command after the skill. A library root would need a `plugin.json` and prefix every command. |
| `--add-dir` for additional directories, worktrees, memory and attachments | Copilot asks for every path outside the working directory otherwise. |
| `--auto-tier` | The Auto profile, only when the model is Auto. |
| `COPILOT_CUSTOM_INSTRUCTIONS_DIRS` | The instruction channel, see below. |
| `--additional-mcp-config @<file>` | Sillage's MCP servers. Copilot puts every source in one namespace and the later wins: `mcp-config.json`, workspace `.mcp.json`, plugins, then this flag. Servers passed in `session/new` lose to a same-named one in `mcp-config.json` without a word. `--disable-mcp-server <name>` would turn off both. Copilot expands `$NAME` and `${NAME}` in that file, with no escape: every dollar sign is written as an unset variable's default (`${…:-$}`), so values arrive as typed. |
| Announced at `initialize`: `elicitation.form`, and the session events of `COPILOT_SESSION_EVENTS` | See [Session events](#session-events). |

What Sillage writes for Copilot lives under `<data>/copilot`: one instruction folder
and one MCP file (mode 0600, it holds the servers' secrets) per conversation, removed
when its session stops, and the empty folder the catalog
probe runs in. Not in the system temporary directory, which other local accounts can
write to first.

The catalog probe opens a session to read the models, and Copilot keeps a folder for
it in its own home (`session-state/<id>`) even though it never receives a prompt and
is not listed. The probe removes that folder, and only a folder without an event log.

## Launch settings and live settings

| Sillage setting | In Copilot | Live |
|---|---|---|
| Model | `session/set_config_option` `model` | yes |
| Effort | the option of category `thought_level`, when the model has one | yes |
| Permissions: Manual, Assisted, Allow all | `allow_all` option `off`, `auto`, `on` | yes |
| Mode: Agent, Plan, Autopilot | `mode` option (`https://agentclientprotocol.com/protocol/session-modes#agent`…) | yes |
| Auto profile: Balance, Intelligence | `--auto-tier` (ACP answers `Unknown config option 'auto_tier'`) | restart |
| Skills, MCP servers, directories, instructions | launch | restart |

Copilot's own names are kept. What Copilot changes itself (`config_option_update`,
`current_mode_update`) is written back to the conversation's settings. Autopilot and
anything other than Manual count as permissive for API tokens (`tasks:autonomous`).

## Session events

`copilot help acp` documents three events a client can subscribe to through
`clientCapabilities._meta["github.com/copilot"].events`. The same subscription accepts
the other event types of the CLI's `session-events.schema.json`; they arrive as
`github.com/copilot/sessionEvent` notifications. Sillage subscribes to the ones that
say what plain ACP leaves out:

| Event | Used for |
|---|---|
| `assistant.message` | `toolRequests`: the native name of each call, and the server and tool of an MCP call. The ACP frame only has a kind and a prose title. |
| `assistant.turn_start` | With an `agentId`: `parentToolCallId`, the only link between a sub-agent and the call that spawned it. |
| `assistant.usage` | Tokens of each model call, the account's quota, the model Auto routed to (`isAuto`, `modelDisplayName`). |
| `assistant.turn_retry` | A retry notice. |
| `assistant.idle` | The end of the reply while an attached shell keeps the prompt pending: the turn closes there. |
| `session.idle` | The end of a turn Copilot started by itself. |
| `session.schedule_created`, `session.schedule_cancelled`, `session.schedule_rearmed` | Prompts scheduled with `/every` and `/after`, published as loops: the conversation shows them, and the pool keeps the process that will fire them. |
| `user.message` | With a `schedule-<id>` source: the prompt a schedule sends, journaled as the user message of the turn it opens. |
| `session.info`, `session.warning`, `session.error` | Notices and errors as data. |
| `session.compaction_start`, `session.compaction_complete` | Compaction, with tokens before and after. |
| `session.mcp_server_status_changed`, `session.mcp_servers_loaded` | MCP server health. |
| `permission.requested` | `commandSummary` (1.0.128, Assisted): what a long or compound shell command does, shown on its permission card. The ACP request lacks it. |

`tool.execution_*`, `subagent.*`, `session.skills_loaded` and `hook.*` are relayed
when asked for (1.0.116 and 1.0.117; an earlier note here said otherwise). Sillage uses
`subagent.started` (the spawning call outright, and the model the sub-agent runs, shown
on the Agent row), `session.skills_loaded` (the repository's and the user's skills,
offered and sent like the library's; built-in ones are not user-invocable) and
`hook.end`. `tool.execution_*` adds nothing `assistant.message` does not say.

Hooks from `$COPILOT_HOME/hooks/` and a repository's `.github/hooks/` run under ACP
without any trust prompt. The thread says once per process which hook types ran, and
reports each failure; a `preToolUse` refusal closes the call as failed with Copilot's
"Denied by preToolUse hook: …" as its output.
`session.auto_mode_resolved` is relayed and says why Auto chose a model; the notice
only needs the name, which every model call carries.

## Tools

| Copilot | Sillage | Notes |
|---|---|---|
| `view` | `Read` | `view_range` becomes `offset` and `limit`. |
| `create` | `Write` | |
| `edit` | `Edit` | `old_str` / `new_str` become `old_string` / `new_string`. |
| `apply_patch` (GPT models) | `Edit`, or `Write` for `*** Add File` | The path comes from the patch header. |
| `bash` | `Bash`, labelled with its `description` | `mode: async` is a background command. |
| `grep`, `glob` | `Grep`, `Glob` | |
| `web_fetch` | `WebFetch` | |
| `task` | `Agent` | Sub-agent; `mode: background` runs it in the background. |
| `skill` | `Skill` | |
| `ask_user` | a question card, no tool row | |
| `sql`, `read_bash`, `stop_bash`, `read_agent`, `write_agent`, `session_artifacts`… | their own name, with Copilot's title | |
| MCP tools | `server/tool` | |

Edits close with ACP `diff` blocks: `file.edited` and the diff view come from them.
The full output of a call is `rawOutput.content`; Copilot's own status line at the end
of a shell's output (`<shellId: 0 completed with exit code 0>`) is removed, the exit
code decides whether the row failed.

## Observed behavior

Quirks of 1.0.116 the next maintainer must know, still true of 1.0.117 unless said.

- **The prompt response counts tokens since the process started**, sub-agents
  included, not the turn's. The counter restarts with the process. A turn's tokens are
  the model calls reported as `assistant.usage` during it, or the difference with the
  previous response when no event arrived. Copilot's input includes cache reads and
  writes, and its output includes reasoning (`copilot help billing`).
- **Copilot writes its own lines into the reply**: "Info: …" (a created file, a
  cancellation, a retry), "Warning: …" and "Error: …" arrive as message chunks. Only
  the model's chunks carry a `messageId`. The runner drops a line that repeats an
  event it received, and keeps the rest: the output of `/usage` or `/context` has no
  message ID either, and is the reply.
- **Most `session.info` events are never shown by Copilot itself**: every signed-in
  session starts with one about its search guidance. An information event becomes a
  notice only when Copilot also writes its line into the reply.
- **A failing command closes as `completed`.** Its exit code is in
  `rawOutput.contents`.
- **A second `session/prompt` cancels the turn in progress** rather than steering it, on
  1.0.125 too. Steering is a separate call, `_session/steering`; see [1.0.125](#10125).
- **A refused permission ends the whole turn**, with `stopReason: "end_turn"`.
- **A model error ends the turn with `end_turn` and no usage**, after an "Error: …"
  line.
- **The prompt response waits for attached background work.** A shell started with
  `mode: "async"` and no `detach` keeps the request pending until it ends, long after
  the reply has streamed. Sillage closes the turn on `assistant.idle` instead, as
  long as a shell is listed in the background; the late response is ignored. A
  message sent meanwhile goes straight in: Copilot answers the pending request
  `cancelled` without stopping the shell (1.0.117). A detached shell outlives the
  request anyway. Either way, when the shell finishes, Copilot reads its output and
  answers without a prompt, and nothing but `session.idle` says that turn is over.
- **Schedules live in the process.** `/every` and `/after` (10 s at least) fire
  only while the process runs: after `session/load` they are neither announced nor
  fired (1.0.117). Stopping the conversation's CLI ends them, as for Claude's loops.
- **Entering Autopilot turns `allow_all` on, leaving it turns it back to Manual**,
  whatever it was before. The mode is therefore applied after the permissions.
- **`config_option_update` follows every model change, a sub-agent's included.**
- **`session/load` replays without session events**: a sub-agent of the history is
  attached to the spawning call still open, or to the last one started.
- **The command list is announced three times at startup.**
- Not found: `session/fork`, `session/resume`, `account.getQuota`, `models.list`.
  `session/close` and `logout` exist. `session/close` keeps the session's folder.
- **A quota snapshot describes the account before the call that carries it**, and its
  `usedRequests` is a whole number: on a budget of 200 AI credits a turn only shows in
  `remainingPercentage`.
- `/usage` over ACP prints the session's spend ("0.28 AI Credits") and nothing of the
  plan; a prompt answered by a slash command carries no `usage`.
- Unknown slash commands go to the model as text.

## Deliberate differences

- **`/cwd`, `/add-dir`, `/remove-dir`, `/session`** are not offered.
- **Repository instructions are not masked**: `--no-custom-instructions` is ignored
  under `--acp`, so a repository that holds `AGENTS.md` or `CLAUDE.md` reaches the
  model twice when SILLAGE.md repeats it.
- **The instruction file keeps its frontmatter in the prompt.** Only a
  `*.instructions.md` file with `applyTo: "**"` is read from the extra folder; an
  `AGENTS.md` or a `copilot-instructions.md` placed there is ignored.
- **Information lines Copilot repeats** (created file, cancellation, retry) are not
  shown: the journal already says it.

## Sign-in, accounts and usage

By default Copilot uses the sign-in of the machine: `copilot login`, or a token in the
server's environment. That sign-in and the machine's sessions live in `COPILOT_HOME`
(`~/.copilot`), which the Docker image, the compose example and the Helm chart keep on a
volume like the other CLIs' homes. A token in `COPILOT_GITHUB_TOKEN`, `GH_TOKEN` or `GITHUB_TOKEN`
wins over a stored login without saying so: a `GH_TOKEN` exported for the GitHub CLI
also decides which plan pays. Without either, Copilot falls back to the GitHub CLI's
login (`gh auth login`); its error message lists that method.

**Extra accounts** follow Grok's design (see [accounts](accounts.md#github-copilot-cli)):

- Each gets a `COPILOT_HOME` under `<data>/copilot-accounts/<id>`. Its `config.json`
  (sign-in plus state Copilot manages), `settings.json` and `logs/` are its own; every
  other entry of the user's home is linked, `session-state/` and `session-store.db`
  included. A session started in one home resumed from another through those links
  (probed on 1.0.116 with the scripted provider), SQLite's side files landing next to
  the real database.
- `settings.json` is rewritten at each launch from the user's, plus
  `"storeTokenPlaintext": true`, so a sign-in without a terminal is stored on a server
  without a keychain. Where a keychain exists, Copilot still prefers it.
- Sign-in runs `copilot login --device-code` in the home with `BROWSER=true`. Without
  a terminal it prints `To authenticate, visit https://github.com/login/device and
  enter code XXXX-XXXX`; Sillage shows them and reads the login from
  `lastLoggedInUser` in `config.json` once the command exits.
- Copilot has no logout command outside its interactive `/logout`: signing out
  removes the home's `config.json`. A token Copilot put in a keychain stays there,
  unreachable from that home.
- A process on an account's home gets none of the three token variables, so neither
  the server's token nor a `GH_TOKEN` meant for the GitHub CLI answers in the
  account's place. The agent's shell commands lose them too in that session. A home
  whose `config.json` names no login starts on the machine's sign-in with a notice
  instead, so the GitHub CLI's login never answers for it.
- Models and the usage gauge are read per home: the catalog probe runs in the
  account's home, and the gauge keeps the last quota each home's turns reported.

`copilot login` stores its token in the system keychain. A server usually has none:
Copilot then only writes the token to `config.json` in its home when
`"storeTokenPlaintext": true` is set in its `settings.json`, or when the prompt it
shows in a terminal is accepted. Run without a terminal and without that setting, the
login succeeds on GitHub and then fails with "the token was not saved".

Copilot's ACP has no quota call. Each model call reports the account's quota
(`quotaSnapshots`): the gauge shows the last reading, dated by its turn, and nothing
before the first turn after a server start. Three snapshots arrive:

- `chat` is the plan's monthly budget. On an account billed in AI credits it counts
  those credits (200 a month on the plan observed) and goes down with every model
  call of a turn; the gauge labels it **AI credits**.
- `premium_interactions` is what a prompt spends on a plan billed in premium
  requests. The observed plans had none.
- `completions` counts the editor's inline completions. CLI turns do not move it, and
  it is left out.

A full quota is a warning, because Copilot may go on with included models or paid
overage; only a refused request marks the account as stopped.

## Verification

- `apps/server/test/copilot.test.ts`, 18 tests on
  `test/fixtures/copilot-agent.mjs`, which speaks the wire shapes captured from the
  real binary: catalog, launch, tool mapping, events, tokens per turn, options,
  sub-agents, questions, MCP, errors, shells and the turn Copilot opens itself,
  compaction, resume, adoption, listing, interrupt, quota.
- `pnpm test:copilot-ui` (`scripts/copilot-ui-check.mjs`): both editions, 1440×900
  and 390×844, with the fixture: defaults, adoption of a native session, a turn with
  tools and a sub-agent, a question, a permission, compaction, fork, transfers both
  ways, the consumption color.
- The real binary against a scripted provider: the same journeys through
  `CopilotRunner`, plus MCP servers, errors, interrupt, Autopilot and adoption.
- Signed in: the runner on two real turns (a question answered through the card, the
  instruction channel, Auto's notice, tokens per turn, the built-in GitHub MCP
  server), and one turn through a disposable server and the interface (model list, a
  file created behind the permission card, the gauge before and after).
- `npx tsx src/cli/copilot-probe.ts` in `apps/server`: two real turns on the
  signed-in account. It spends requests.

### Not yet verified

- A plan that lists models other than Auto: the catalog, efforts per model, the
  context-size option.
- A plan billed in premium requests: the `premium_interactions` gauge.
- A real quota or rate-limit refusal.
- A sub-agent on a plan whose models allow it.
- A sign-in made from Sillage: none is offered.
- Images and documents on a signed-in turn (the scripted provider received the image).
- The Sillage MCP server and a registry server over HTTP in a real conversation.
- A same-named server in a workspace `.mcp.json` or a plugin: `copilot help mcp` puts
  them before `--additional-mcp-config` too.
- Windows and macOS, Desktop included: the npm `copilot` shim follows the generic
  npm launch path.
- `/fleet`, `/delegate`, workflows (`run_dynamic_workflow`), `/remote`.

## 1.0.117

Compared with 1.0.116 on the scripted provider (27 Nov 2026); the host's signed-in
account was not used with it. The `initialize` answer, `copilot help acp` and
`copilot help environment`, the three session options, the 29 commands and every launch
option Sillage uses are unchanged. What differs:

- **A `config_option_update` arrives before the `session/new` answer**, with the
  defaults and an empty mode. Sillage drops option updates received while the session
  opens: the answer and `applyOptions` are newer, and replaying it flipped the
  permissions to Manual for a moment.
- Session approvals ("for the session") and background sub-agents survive a resume;
  `subagent.started.resumable` means it now.
- `assistant.turn_start` gains `toolTurnBudget` and `maxToolTurns`.

Re-checked on 1.0.117 through the runner: MCP servers in `--additional-mcp-config`
(and the dollar-sign escape), `assistant.idle` with an attached shell, `/after`
schedules, hooks, repository skills and sub-agent models.

## 1.0.118

Compared with 1.0.117 on the scripted provider (2 Dec 2026), with a fresh
`COPILOT_HOME`; no signed-in turn. The `initialize` answer, the `session/new` answer
(models, the three session options), the command list, the session events of a turn with
a shell call, `copilot --help` and `copilot help acp | environment | config` are
identical. The release notes bring nothing Sillage must adapt to:

- ACP turns keep running when the client answers a permission request with an error.
  Sillage never does: it answers `selected` or `cancelled`.
- `/after`, `/every` and `/loop` accept natural-language schedules with Auto. ACP lists
  only `after` and `every`, whose schedule events Sillage already follows.
- `COPILOT_ALLOW_PROCESS_SPAWN=0` stops the runtime from launching shells and Git. It is
  absent from `copilot help environment`, and Sillage has no use for it.
- New ACP sessions honor `customAgents.defaultLocalOnly`.

## 1.0.119

Compared with 1.0.118 on the scripted provider (3 Dec 2026), with a fresh
`COPILOT_HOME`; no signed-in turn. The `initialize` answer, the `session/new` answer, the
command list, the frames of a turn with a shell call, `copilot --help` and
`copilot help acp | environment | config | permissions` are identical. What differs:

- **Option state while a session opens.** On `session/new` the `config_option_update`
  now follows the answer instead of preceding it, and carries the real state (mode
  `#agent`, not empty). On `session/load` the empty-mode update before the replay is
  gone: a `current_mode_update` opens it and one `config_option_update` with the saved
  state follows the answer. The release notes: "In ACP mode, Copilot CLI reports the
  current session mode before sending control updates when a session starts or resumes."
  Sillage still drops option updates that arrive while the session opens; the answer
  already holds the same state, so nothing is lost. Checked through the runner on both
  versions: a new session and its resume keep Plan mode and allow-all set by Sillage.
- **`--max-ai-credits` now applies in ACP**: Copilot stops sending model requests once
  the session reaches the cap. Not exposed yet (card #149); a scripted provider bills no
  credits, so the cap could not be probed.
- A session waiting on a background agent resumes on its own when that agent fails.
  Sillage opens a turn for any unprompted main-thread reply (`wakeUp`), so it should
  show it; not probed.
- `sessionDirectoryTool` (`change_session_directory`, off by default) already existed in
  1.0.118's help. Sillage does not turn it on.

## 1.0.120

Compared with 1.0.119 on the scripted provider (4 Dec 2026), with a fresh
`COPILOT_HOME`; no signed-in turn. The `initialize` answer, the `session/new` answer
(models, modes, the three session options), the command list, the frames of a turn with a
shell call in Plan mode, and a `session/load` followed by a turn are identical; only the
system prompt grew by a few tokens. A session written by 1.0.119 resumes under 1.0.120
with its Plan mode, so accounts keep their history across the upgrade. What differs:

- `copilot --help` gains `--blind` (hide the model during blind evaluations) and the
  repeatable `--extension-preload <file>`, and `copilot help` lists an `agents` topic.
  Neither concerns an ACP client.
- `session-events.schema.json` adds only optional fields: `routedAutoTier` on usage
  (marked internal), `rememberedConsent` on extension events, `choiceRevision` on session
  options and an experimental `sensitivityLabel` on tool results. Sillage reads none of
  them; the routed model it bills comes from `assistant.usage`, unchanged.
- The release notes say Copilot now recovers by itself from authorization errors caused
  by a plan change, which should spare a re-sign-in in Sillage after a plan switch; not
  probed (it needs a signed-in account changing plans).

## 1.0.121

Compared with 1.0.120 on the scripted provider (5 Dec 2026), with fresh `COPILOT_HOME`
and `COPILOT_CACHE_HOME` folders; no signed-in turn. The help topics, the `initialize`
and `session/new` answers (models, modes, the three session options), the command list,
the frames of a turn with a shell call in Plan mode, and a `session/load` followed by a
turn are identical. Sessions written by 1.0.120 and by 1.0.116 both resume under 1.0.121
with their Plan mode and history. What differs:

- The model is offered one more tool, `lexical_code_search` (`query`, `limit`): a search of
  code indexed on GitHub, next to the existing `semantic_code_search`. Sillage shows both
  under their own name with Copilot's title, as for any tool without a canonical one.
- `session-events.schema.json` adds only optional `hostInstructionsBefore` and
  `hostInstructionsAfter` arrays on `user.message`, filled by the SDK's
  `session.sendMessages`, which ACP does not expose. `api.schema.json` adds only
  experimental, internal SDK methods.
- The release notes' permission changes (Git branch and tag commands follow normal shell
  approval rules; saved MCP tool approvals no longer approve sampling) reach Sillage as
  ordinary permission requests; nothing to adapt.

## 1.0.122

Compared with 1.0.121 on the scripted provider (8 Dec 2026), with fresh `COPILOT_HOME`
and `COPILOT_CACHE_HOME` folders; no signed-in turn. The help, the `initialize` and
`session/new` answers, the command list, the tools and system prompt sent to the model,
and the frames of a turn with a shell call in Plan mode are identical, and so is
`session-events.schema.json`, byte for byte. Sessions written by 1.0.116, 1.0.121 and
1.0.122 resume under 1.0.122 with their Plan mode and history, which covers the host's
real jump from 1.0.116. What differs:

- `api.schema.json` adds experimental, internal SDK methods (agent metadata generation,
  cloud tasks, model policy) that ACP does not expose, and an optional
  `workspaceIndependent` flag on stdio MCP servers, which lets Copilot share an eligible
  server's tools across workspaces. Sillage does not set it: its own `sillage` server is
  bound to one conversation, and the user's servers are passed per session.
- The release notes say new prompts no longer wait for background sub-agents' shell
  commands or permission requests. Sillage already ends the reply on `assistant.idle`, so
  this only shortens what Copilot itself kept pending; nothing to adapt.

## 1.0.123

Compared with 1.0.122 on the scripted provider (9 Dec 2026), with fresh `COPILOT_HOME`
and `COPILOT_CACHE_HOME` folders; no signed-in turn. The `initialize` and `session/new`
answers, the command list, the tools and system prompt sent to the model, and the frames
of a turn with a shell call in Plan mode are identical. `CopilotRunner` itself drove both
binaries, and resumed under 1.0.123 sessions written by 1.0.116 (the host's real
version) and by 1.0.122, with their history. What differs:

- **Skill budget warning.** When the skills offered to the model exceed
  `SKILL_CHAR_BUDGET` (15,000 characters by default), 1.0.123 sends a `session.warning`
  of type `skill_budget` during `session/new` ("30 of 43 skills exceeded the 15,000-character
  skill prompt budget and were partially or completely redacted…") and repeats it as an
  agent message chunk without a message ID. The runner already turns it into one
  `copilot_warning_skill_budget` notice and drops the echo. The redaction itself is not
  new: 1.0.122 redacted silently. The 25 skills of the host's global library stay under
  the budget; a library about twice that size crosses it.
- `session.skills_loaded` gains optional `truncation` and per-skill `truncated` fields.
  They never reach an ACP client in that case: a `session.skills_loaded` notification over
  32 KB is replaced by `{omitted: "too-large", bytes, limit}` (also on 1.0.122). The
  runner then gets no `skills` array: the library's skills are still offered (Sillage
  lists them itself), but skills Copilot found on its own (the repository's, the user's)
  are reachable only as slash commands.
- `copilot help config` lists `programmaticToolCalling` (off by default, read at start):
  the model may call tools from a short program through `run_program`. Sillage does not
  turn it on. `tool.execution_*` already carried `programToolCallId` before.
- `session-events.schema.json` adds two experimental events for a "flex" service tier,
  `assistant.service_tier_wait` and `session.service_tier_changed`, and `retryAfterSeconds`
  on errors (`flex_capacity_unavailable`). The tier is set only through the SDK's
  `session.model.setServiceTier`, which ACP does not expose, so Sillage never sees them.
  `api.schema.json` adds other internal SDK methods.
- `copilot help environment` documents Session Memory rollover, which replaces compaction
  for some models (`mai-code-2`); not probed, since no such model is in the scripted
  catalog.
- The release notes say the "Disabled tools" notice no longer lands in assistant replies
  under `copilot --acp`. Sillage passes no tool filter, so it never received it.

## 1.0.124

Compared with 1.0.123 on the scripted provider (10 Dec 2026), with fresh `COPILOT_HOME`
and `COPILOT_CACHE_HOME` folders; no signed-in turn. The `initialize` and `session/new`
answers, the command list, the tools sent to the model and the frames of a turn with a
shell call in Plan mode are identical; the system prompt only gains a rule keeping the
search for instruction files inside the working directory. What differs:

- **`--auto-tier efficiency` ends the process at launch**, with or without a sign-in: "The
  `efficiency` Auto profile is no longer available. Set --auto-tier to balance or
  intelligence." Sillage offered that profile and passed it. It no longer does, and reads a
  saved one as "Copilot setting", which is what Copilot does with an `autoTier` of
  `efficiency` in its own `settings.json` (that still starts). Any other value, even an
  unknown one, gets as far as ACP and is only checked against the account's catalog.
- **`--auto-tier` now selects Auto by itself**, over a fixed `COPILOT_MODEL`; 1.0.123
  ignored the profile then (a fixed model saved in Copilot's settings was not tried).
  Sillage passes it only when the conversation's model is Auto or Copilot's default.
- **Copilot Fusion tiers under ACP.** `--fusion-tier standard|high|max` is accepted with
  `--acp` (1.0.123 exits: "the argument '--acp' cannot be used with '--fusion-tier'"), and
  excludes `--auto-tier`. The schema describes Standard as Auto's Balance, High as
  HydraFusion (several models, with review and repair passes) falling back to Intelligence,
  and Max as HydraFusion Max. Sillage does not offer it yet: what a Fusion turn sends over
  ACP needs an account that has access to it.
- `api.schema.json` and `session-events.schema.json` add next-message suggestions
  (`session.nextActionPrediction.*`, `next_action_prediction.changed`), enabled by an SDK
  session option that ACP does not expose, and an internal controller that drives a pull
  request to green or merged (`session.prAuto.*`).
- The release notes say trusted project extensions now launch without a prompt. Under
  `--acp` a project's `.github/extensions` loads only with `--experimental`, then without
  asking, on 1.0.123 as on 1.0.124. Sillage does not pass that flag.

## 1.0.125

Compared with 1.0.124 on the scripted provider (12 Dec 2026), with fresh `COPILOT_HOME`
and `COPILOT_CACHE_HOME` folders; no signed-in turn. The `session/new` answer, the tools sent
to the model and the frames of a turn with a shell call in Plan mode are identical, the
command list too (1.0.124's first announcement also listed `rubber-duck`). What differs:

- **Steering over ACP** ("Let ACP clients send follow-up messages to Copilot during an
  active turn without cancelling or restarting it"). `initialize` answers
  `_meta: {steering: {supported: true}}`, and the call is the extension method
  `_session/steering` with `{sessionId, prompt}`, the same content blocks as a prompt.
  During a turn it answers `{outcome: "injected"}`: the text reaches the model at its next
  call, as a user message after the results so far, and the prompt in progress answers
  `end_turn` as usual; Copilot then sends a `user.message` event with
  `delivery: "steering"`, no `user_message_chunk`. Outside a turn it answers
  `{outcome: "promptRequired", reason: "noRunningTurn"}`. A foreground shell still running
  is moved to the background for the message: its call completes with "<command with
  shellId: 0 moved to background for a new user message. It is still running. …>", and
  Copilot reads it when it ends, as for a shell started in async mode. The parameters also
  take an `idleBehavior`; only the default was tried. Neither `session/steer` nor a `_meta`
  on `session/prompt` steers: a plain second prompt still cancels the first. Sillage now
  steers through this call and lists the moved shell as background work; 1.0.124 answers
  "Method not found" and does not announce the capability, so the runner does not try.
- `user.message` events gain `clientTurnId`.
- `api.schema.json` adds an `account.authenticate.*` flow (GitHub, GitHub Enterprise Cloud,
  Microsoft Entra) that ACP does not expose; `session-events.schema.json` adds an internal
  HydraFusion timing event; image-generation options become stable in
  `runtime-contracts.schema.json`.
- The release notes also add `copilot sessions list --json` (Sillage already lists native
  sessions through `session/list`), fix a premature compaction when the model catalog omits
  token limits, and stop MCP tool calls from waiting forever on a server that is starting or
  reauthorizing.

## 1.0.126

Compared with 1.0.125 on the scripted provider (15 Dec 2026), with fresh `COPILOT_HOME`
and `COPILOT_CACHE_HOME` folders; no signed-in turn. `initialize` (steering still announced),
the `session/new` answer, the frames of a turn with a shell call in Plan mode, and launches
with every flag Sillage passes (`--auto-tier balance|intelligence`, `--add-dir`,
`--plugin-dir`, `--additional-mcp-config`) are identical; the adapter did not change. What
differs:

- `session-events.schema.json` only adds optional fields (`routerArm` on the Fusion
  resolution event, `websocket*` details on model call failures). `api.schema.json` adds
  internal pull-request target binding and MCP registry filtering that ACP does not expose.
- A `reasoningSummary` setting in Copilot's `settings.json` (`auto`, `none`, `concise`,
  `detailed`; read at launch). `auto` keeps Copilot's own experiments, which may hide
  reasoning summaries; an explicit value opts out of them. Neither ACP call takes it, so
  before each launch Sillage adds `"reasoningSummary": "concise"` to the `settings.json` of the
  process's `COPILOT_HOME` (an extra account's, or the machine's own) when the key is absent,
  and never changes a value that is there; a file it cannot parse is left alone and
  reported in the journal. It already appeared in 1.0.125's schemas. Not probed against a
  model that reasons: the host's CLI is 1.0.123, which predates the setting, and the
  scripted provider does not reason.
- The first command announcement still lists `rubber-duck` (an independent critique by a
  second agent), dropped from the next one, as on 1.0.124.
- The release notes also reuse MCP OAuth sign-ins across processes that share a
  `COPILOT_HOME` in headless server mode, time out stalled MCP tool calls and MCP sign-ins,
  ask to wait on an account-wide request limit instead of switching to Auto, and add
  GPT-6.3 Astra to the catalog (Sillage reads models from the account's catalog).

## 1.0.127

Compared with 1.0.126 on the scripted provider (16 Dec 2026), with fresh `COPILOT_HOME`
and `COPILOT_CACHE_HOME` folders; no signed-in turn. `session-events.schema.json`,
`--help` and `copilot help config | environment | permissions` are identical;
`api.schema.json` only adds SDK-internal MCP installation from the catalog and delegated
user messages, which ACP does not expose. Two permission changes needed adapter work:

- **Manual asks before read-only shell commands.** In Agent mode with Manual permissions,
  `ls -la` or `echo` ran without a prompt on 1.0.126 and ask on 1.0.127: the request keeps
  `kind: "execute"`, offers only `allow_once` and `reject_once`, and carries
  `_meta["github.com/copilot"].readOnly: true`. Sillage opts out with
  `clientCapabilities._meta["github.com/copilot"].approveReadOnlyShellCommands: true`,
  which `initialize` echoes at the same place; Manual behaves as before (Claude and Codex
  do not ask for read-only commands either), and writes such as `touch` still ask. Checked
  through the real `CopilotRunner`. 1.0.126 ignores the key.
- **A session approval settles the prompts it covers without answering them.** With two
  parallel `touch` calls both asking, allowing the first "for the session" runs the second
  too: Copilot never answers or cancels its request, only its `tool_call_update` says it
  ran. The runner now expires a prompt whose call leaves `pending`, and returns the
  conversation to working. The resulting late `cancelled` answer is ignored by Copilot: the
  turn still ends with `end_turn`.
- `help acp` states that every client other than GitHub's own plugins counts as automation
  unless it sends `_meta["github.com/copilot"].interactive`. Sending `interactive: true`
  changed nothing observable on the scripted provider (tools, system prompt, prompts), so
  Sillage does not send it.
- The release notes also fix inflated context estimates once GPT's hosted tool search
  loads MCP tools (the context gauge), keep the cached context when the reasoning effort of
  newer GPT models changes (Sillage changes it live), and make Autopilot stop stalling on
  plugin launch prompts with Assisted permissions.

## 1.0.128

Compared with 1.0.127 on the scripted provider (17 Dec 2026), with fresh `COPILOT_HOME`
and `COPILOT_CACHE_HOME` folders; no signed-in turn. `initialize`, the `session/new`
answer, the frames of a turn with a shell call, and launches with every flag Sillage passes
(`--auto-tier balance|intelligence`, `--add-dir`, `--plugin-dir`, `--additional-mcp-config`)
are identical; a skill passed by `--plugin-dir` still loads under its own name. What
differs:

- **Assisted permissions summarize shell commands.** Before asking about a long or compound
  shell command, Copilot asks the model what it does and puts the answer in the
  `commandSummary` of the `permission.requested` session event (experimental, "display-only
  and heuristic"). The ACP `session/request_permission` that follows carries only the
  command. Sillage now subscribes to `permission.requested` and shows the summary as the
  permission card's description; the event came right before the request in every capture.
  Checked through the real `CopilotRunner`. Manual permissions send no summary.
- `session-events.schema.json` also adds `predicted` to `human_response.recorded`: Next
  Action Prediction answered a question for the user in Autopilot. Sillage does not
  subscribe to it; nothing on the scripted provider produces it.
- Audio: the release notes accept WAV, MP3, M4A, WebM and Ogg recordings with GPT-6.3 Astra,
  and `--attach` now takes audio in non-interactive mode. Over ACP, `initialize` still
  announces `promptCapabilities.audio: false`, and an inline `audio` block reaches gpt-4.1
  (BYOK) as text only, without its audio. Sillage keeps sending audio files as links, which
  Astra was not available to check.
- `api.schema.json` adds SDK-only authority grants for the Assisted judge and a flex
  `fallbackTier`; `runtime-contracts.schema.json` adds `maxImagesRetained`. ACP exposes
  neither.
- The release notes also add Agent Plugins 1.1 (portable hooks and skills, MCP profiles;
  hooks get `PLUGIN_ROOT` and `PLUGIN_DATA`), switch to an available model when the
  current one is retired or disabled (Sillage follows `config_option_update`), stop a
  recurring `/every` schedule after eight consecutive access denials with a warning
  (`session.schedule_cancelled` and `session.warning`, both shown), and stop repeated
  automatic compaction that frees nothing.

## 1.0.129

Compared with 1.0.128 on the scripted provider (19 Dec 2026), with fresh `COPILOT_HOME`
and `COPILOT_CACHE_HOME` folders; no signed-in turn. `initialize`, the `session/new`
answer, the frames of a turn with a shell call, the permission options (a path outside the
allowed folders still offers Allow once, Always allow, Deny) and launches with every flag
Sillage passes (`--auto-tier balance|intelligence`, `--add-dir`, `--plugin-dir`,
`--additional-mcp-config`) are identical. What differs:

- **A malformed `settings.json` stops the launch.** "Non-interactive runs now exit with an
  error instead of silently ignoring malformed JSON", and `--acp` counts: the process
  writes `Error: User settings file … could not be parsed … Fix … and try again.` on stderr
  and exits 1 before `initialize`. 1.0.128 started normally. Sillage leaves a settings file
  it cannot read alone (`reasoning-summary.ts`); the start error now carries the last lines
  of stderr, so the conversation names the file to fix instead of an exit code alone. The
  keys Sillage writes (`reasoningSummary`, `storeTokenPlaintext`) raise no warning.
- **Saved folders.** `/add-dir <dir> --save` keeps file access for the repository in
  `permissions-config.json`, `/list-dirs` shows it, `/remove-dir` revokes it. Sillage
  already hides `/add-dir` (a conversation's folders come from its settings), so
  `/remove-dir` is hidden too. "Always allow" on a path prompt stays a session grant over
  ACP: nothing is saved. `/list-dirs` does not show `--add-dir` folders, on 1.0.128 either.
- **Project `.copilot/` files.** Skills in `.copilot/skills/` load in a trusted folder
  (`trustedFolders` in the home's `config.json`) and arrive in `session.skills_loaded`
  like the repository's other skills; nothing loads in an untrusted one, which is what a
  fresh home is. The `sillage` server of `--additional-mcp-config` stayed in place with a
  same-named server in `.copilot/mcp-config.json`.
- **`/escalate`** ("continue the current task with a stronger model or workflow", Escalate
  & Fix) is announced but answers "disabled; enable the ESCALATE_COMMAND feature flag". It
  stays in the command list, as GitHub may enable it per account; the model it switches to
  should then show through the Auto notice (not verified: the command is off here). `session.escalated` / `session.escalation_reset`
  (experimental) record it; Sillage does not subscribe.
- `session-events.schema.json` also adds Fusion rating events (only sent to a client that
  opts in through the SDK), an `approvalPolicy` on `permission.requested` and sandbox
  counts on `tool.execution_complete`; `api.schema.json` adds `includeAdditionalDirectories`
  (SDK only) and an experimental `parkOnAutopilotBlock`. ACP exposes none of them.
- `copilot help config` drops `claude-fable-5`, `claude-opus-4.8-fast`, `gemini-4-argon`,
  `gemini-3.8-flash` and `grok-4.6` from its model examples; Sillage reads the catalog from
  `session/new`. The release notes also add a `sandbox.computerUseBypass` setting, OAuth
  `auth.redirectPath` for remote MCP servers, and a clearer state for MCP tools waiting for
  sign-in.

## Sources

- `copilot --help` and `copilot help acp | environment | billing | sessions |
  skills | mcp | limits` of 1.0.116.
- `schemas/session-events.schema.json` in the package the binary unpacks.
- Wire captures of the real binary.
