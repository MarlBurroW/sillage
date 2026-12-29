# Grok Build integration

Sillage starts one `grok agent --no-leader stdio` per conversation and speaks **ACP**
(Agent Client Protocol): JSON-RPC over stdio, one line per message, like the Zed
editor. Grok Build adds `_x.ai/…` extensions to standard ACP in both directions.
Sillage installs **Grok Build 1.0.122**. Everything below was probed on 1.0.62, checked
again on 1.0.94 (same ACP methods, variants and errors; `image: true` is the only
difference in `initialize`), on 1.0.97 (identical to 1.0.94: `initialize`, `session/new`,
background sub-agent and shell, wake-ups, `_x.ai/session/usage`, unknown model error;
same SQLite schemas under `~/.grok`) and on 1.0.100 (identical to 1.0.97 without a model
turn: `initialize`, `session/new`, mode and model changes, launcher, `grok agent` options,
SQLite schemas; it also sends a `model_changed` session notification after `session/new`,
which Sillage ignores), on 1.0.104 (identical to 1.0.100 without a model turn: `initialize`,
`session/new`, plan and default modes, model changes, both `-32602` errors,
`_x.ai/session/usage`, `grok agent` options, SQLite schemas; only `postinstall.js` messages
changed in the launcher), on 1.0.106 (identical to 1.0.104 without a model turn: same
probe, `grok agent` and `grok --help` options, SQLite schemas; the launcher's `postinstall.js`
adds a `gork` alias next to `grok` and in `~/.grok/bin`, which Sillage never runs), on
1.0.112 (identical to 1.0.106 without a model turn: same probe, `grok agent` and `grok --help`
options, launcher, SQLite schemas, and every `GROK_*` variable and `_x.ai/*` method Sillage
uses; the new `--allow`/`--deny` reach `grok agent stdio` and a Linux sandbox profile that
fails to apply now stops Grok, neither of which Sillage sets), on 1.0.116 (identical to
1.0.112 without a model turn: same probe, `grok agent` options, and every `GROK_*` variable
and `_x.ai/*` method Sillage uses; a new `archived_sessions` table belongs to the terminal
dashboard's own database, which ACP does not open; the launcher's `postinstall.js` leaves
`~/.grok/bin` alone when a unified Grok is installed there, in which case the npm launcher
runs that build rather than the targeted one), on 1.0.122 (identical to 1.0.116 without a
model turn: same probe, launcher, `grok agent` and `grok --help` options, SQLite schemas,
and every `GROK_*` variable and `_x.ai/*` method Sillage uses; under always-approve, a file
rule no longer prompts for a symlink it cannot resolve, according to its embedded guide), and read
in its public source (`xai-org/grok-build`, Apache-2.0,
whose public repository contained 1.0.45 at integration time).

The ACP client (`apps/server/src/agents/acp/client.ts`) is handwritten; only the
types come from the official `@agentclientprotocol/sdk` SDK. The SDK's
`ClientSideConnection` validates every incoming message with its zod schema and
would reject Grok-specific variants instead of passing them through.

## Launch and isolation

The process receives an environment that disables what Grok reads by default
outside Sillage (`apps/server/src/agents/grok/launch.ts`):

| Variable | Why |
|---|---|
| `GROK_{CLAUDE,CURSOR}_{RULES,SKILLS,MCPS,HOOKS,AGENTS,SESSIONS}_ENABLED=0` | Grok rereads Claude Code and Cursor configuration. Otherwise, SILLAGE.md and the `sillage` server arrive twice. More critically, Grok republishes the environment of MCP servers from `~/.claude.json`, including tokens, in `_x.ai/mcp/servers_updated` (1.0.104 masks their arguments and environment values as `[redacted]`; earlier versions do not). |
| `GROK_TELEMETRY_ENABLED`, `GROK_TELEMETRY_TRACE_UPLOAD`, `GROK_ERROR_REPORTING` = `false`, `GROK_STORAGE_MODE=local` | Disabled by default, but xAI remote settings can enable them, including uploading session traces (prompts, images). |
| `GROK_FOLDER_TRUST=0` | In ACP, instruction files, MCP servers, and skills in an untrusted folder are silently ignored because no prompt is available. |
| `GROK_DISABLE_AUTOUPDATER=1` | Sillage chooses the version, as with other CLIs. |
| `GROK_DISABLE_EXPERIMENTS=1` | Remote experiments can change the update channel or the default model, and their ids travel in an `x-grok-experiments` header whatever the telemetry mode (read from 1.0.70). |

Session writeback to code.grok.com follows `GROK_STORAGE_MODE`, but xAI remote settings
can override it; only a requirements file (`features.writeback = false`) pins it off.

**npm launcher.** The package's `bin/grok` is a node launcher that runs
`$GROK_HOME/bin/grok` first when it exists. On Linux and macOS, npm's postinstall replaces
it with a link to the package's own binary (`bin/grok-native`), which is what Sillage
starts. On Windows the launcher stays, so the version actually started can be the one the
official installer or the TUI's own updates left in `%USERPROFILE%\.grok\bin`.

`--no-leader` provides a dedicated process without the shared server `grok` starts
for its clients, which would ignore `--plugin-dir`. `--disable-web-search` disables
web tools; it is a `grok` option, not a `grok agent` option, so it goes before
the subcommand.

## Launch settings and live settings

| Sillage setting | In Grok | Live |
|---|---|---|
| Model, effort | `session/new`'s `_meta.modelId` and `_meta.reasoningEffort`, then `session/set_config_option` (`model`, `reasoning_effort`) | yes |
| Ask (`default`) | `yoloMode` and `autoMode` false | yes |
| Automatic (`auto`) | `autoMode`: a classifier decides | yes |
| Allow everything (`bypassPermissions`) | `yoloMode` | yes |
| Plan (`plan`) | `session/set_mode` `plan`; Grok submits the plan through `_x.ai/exit_plan_mode` and returns to `default` | yes |
| Web search | `--disable-web-search` | restart |
| Skill library | `--plugin-dir` per root; `_x.ai/plugins/reload` after a write | restart for the toggle |
| Registry MCP servers, Sillage server | `session/new`'s `mcpServers` (stdio, http, sse) | restart |
| SILLAGE.md, memory, CLI handoff | `session/new`'s `_meta.rules`, appended to the system prompt in `<human_rules>` | creation only |
| Instructions managed in SILLAGE.md | `_meta.agentProfile` with `agentsMd: false`: otherwise repository `AGENTS.md`/`CLAUDE.md` are always read | creation and resume |

Live permissions use the `_x.ai/yolo_mode_changed` notification (`yolo_mode`,
`auto_mode`), which targets every session in the process: there is only one.

## Observed behavior

- **ACP `systemPrompt` field and `--rules` option**: ignored by `grok agent`. Only
  `_meta.rules` works, and only at creation: resume keeps the system prompt saved
  with the session (`system_prompt.txt`).
- **Resume**: `session/resume`, without history replay. `session/load` would replay
  everything through `session/update`. `session/resume` rejects
  `additionalDirectories`, and `session/new` does not read it: files outside the
  working directory require permission.
- **Early notifications**: slash commands and MCP server state arrive before the
  `session/new` response. The runner keeps and replays them.
- **Text and reasoning**: chunked, without a message ID.
- **Tools**: the reliable name is `_meta["x.ai/tool"].name` (`read_file`,
  `search_replace`, `write`, `run_terminal_command`, `grep`, `list_dir`, `todo_write`,
  `spawn_subagent`…), normalized to journal names (`Read`, `Edit`, `Write`, `Bash`…).
  ACP's `title` is a sentence that changes between updates. MCP tools are not
  exposed individually: the model searches for them (`search_tool`), then calls
  them through `use_tool`, with `server__tool` as the name.
- **Command output**: accumulated in `rawOutput.output`, in bytes.
- **Edits**: `diff` blocks (`path`, `oldText`, `newText`). For `search_replace`, these
  are replaced excerpts, not entire files: the displayed diff is partial.
- **Permission**: `session/request_permission` offers `allow-once`,
  `allow-edits-session`, `always-allow`, `reject-once`… Grok reads the response by
  kind (`allow_once`, `allow_always`, `reject_once`). **Rejection ends the entire
  turn** (`cancelled`, category `PermissionRejected`), journaled as `permission_denied`.
- **"Allow for the session"**: only `allow-edits-session` ends with the session. Grok
  saves `always-allow` in `<GROK_HOME>/sessions/<project>/permission.toml`: it then holds
  in every later conversation of the project and in the TUI, an MCP tool whatever its
  arguments, a command by its beginning (`make deploy` also runs `make deploy prod`;
  probed on 1.0.116). Sillage never sends it: it replies `allow-once`, and answers the
  same command or the same MCP tool itself (`grok/permissions.ts`), for the sub-agents
  too, as long as the conversation's Grok process lives: after an idle stop or a restart
  the user is asked again. Always shown, without "for the session": a request without
  `always-allow`, and one that carries its own `_meta`, by which Grok says it wants a
  person whatever was answered before (`personAnswers` and `hookAsk` for a `PreToolUse`
  hook that answers `ask`, `kind` for a protected file such as a Git hook). Up to 0.63.1
  Sillage did send `always-allow`: those answers stay in `permission.toml`, together with
  the ones given in the TUI, until the file is deleted (for a worktree, the main
  checkout's file counts too, says Grok's guide).
- **Questions**: `_x.ai/ask_user_question` request, answers keyed by question title.
  The tool is enabled by default.
- **MCP elicitations**: `_x.ai/mcp/elicit` request (form or URL), closed by
  `_x.ai/mcp/elicit_complete`.
- **Steering**: `_x.ai/interject`, applied at the turn's next safe point. A second
  `session/prompt` during a turn waits in Grok's queue.
- **Interruption**: `session/cancel`. The active `session/prompt` responds `cancelled`.
- **Compaction**: `_x.ai/compact_conversation`, completion announced by
  `auto_compact_completed` (before and after sizes) under `_x.ai/session_notification`.
- **Wake-up turns**: background work reporting back while the session is idle (a
  sub-agent, a background shell, a monitor, a `/loop`) makes Grok run a turn with no
  prompt (`prompt_id` `subagent-completed-…`/`task-completed-…`), ended by a
  `turn_completed` under `_x.ai/session_notification`. The runner opens a turn on its
  first content and closes it there; `session/cancel` interrupts it.
- **Fork**: `_x.ai/session/fork` with `targetPromptIndex`, the index of the last prompt
  to keep (zero-based). Each Sillage turn is one prompt, wake-up turns included: they
  take an index too.
- **Usage**: `_x.ai/session/usage` gives totals since the process started, sub-agents
  and wake-ups included; it restarts from zero after `session/resume`. The runner reads
  it when each prompt answers and at every `turn_completed` between prompts, and counts
  the difference: the prompt's own `_meta.usage` lacks its cost while a background
  sub-agent runs (`usageIsIncomplete`). Consumption between prompts becomes
  `usage.consumed`. `inputTokens` includes cache; `costUsdTicks` is one ten-billionth
  of a dollar. Context size travels in each `session/update`'s `_meta.totalTokens`.
- **Sub-agents**: `subagent_spawned` (`child_session_id`, `subagent_type`, `model`) on
  the parent's session, then the sub-agent's thread under `child_session_id`, then
  `subagent_finished` (`status`, `tokens_used`, `output`). The runner puts the thread
  under the spawning call (named by `subagent_id: <id>` in a background spawn's
  result, or still open for a foreground one) and starts a task for the agents pane.
- **Background work**: `background_tasks` under `_x.ai/session_notification` republishes
  a session's whole list (`task_id`, `kind: "bash"`, `status`, `output_file`); running
  tasks become `background.updated` (`kind: 'shell'`). The runner reads the last 8 KiB of
  `output_file`, kept under `$GROK_HOME/sessions`, for the agents pane. No client request
  stops a task: only the model can (`kill_command_or_subagent`).
- **Models**: `session/set_config_option` refuses (`-32602`) a model the account no
  longer offers or an effort the model does not list; `session/new` falls back on the
  default model without a word. The runner keeps Grok's value with a notice.
- **Images**: 1.0.94 reports `image: true` (1.0.62 reported false yet read them).
  Mentioned files are sent as `file://` links, expanded like an `@path`.
- **Catalog**: the `initialize` response contains the signed-in account's models
  (`_meta.modelState`) and built-in commands without opening a session. On a stale
  `models_cache.json` it holds the list built into the binary instead, without
  `contextWindows`; the account's follows in `_x.ai/models/update`, which the catalog
  waits for.

## Sign-in, accounts, and usage

CLI sign-in: `grok login --device-auth` on the machine running Sillage (SuperGrok
or X Premium subscription), or `XAI_API_KEY`. Credentials go in `~/.grok/auth.json`.

Extra accounts are registered in **Settings › Grok Build › Accounts**, following the
Codex account design: one `GROK_HOME` per account under `<data>/grok-accounts/<id>`,
linked to the user's home except `auth.json`, `models_cache.json`, and
`settings_cache.json`. Sign-in uses `grok login --device-auth` in that home (Sillage
reads the URL and code from its output), or the ACP `xai.api_key` method, which Grok
stores in the home's `auth.json`. Sign-out runs `grok logout`, then removes that
`auth.json`.

The gauge comes from the `_x.ai/billing` extension (`creditUsagePercent`,
`currentPeriod`, `onDemandCap`/`onDemandUsed`, `prepaidBalance`, `subscription_tier`),
read in a disposable process for both the CLI sign-in and every account. At the start of a
period xAI can omit `creditUsagePercent` (seen on 29 Dec 2026): with a `currentPeriod`, its
absence reads as 0 %, as in Grok's own TUI.

## Out of scope

Stopping background work from Sillage (no client request exists), importing sessions
started in the TUI.

## Verification

```sh
pnpm typecheck
pnpm test                 # includes test/grok-*.test.ts, using a fake Grok (test/fixtures/grok-agent.mjs)
pnpm test:grok-ui         # Grok thread rendering: tools, MCP, permission, question, plan
pnpm test:grok-accounts-ui # Grok accounts: sign-in, account choice, gauge, sign-out
```

For a real trial: use a disposable Sillage server (`SILLAGE_DATA_DIR`, a free
`SILLAGE_PORT`, `SILLAGE_CONFIG` pointing `[agents.grok] binary` to the desired
binary), then open a Grok conversation from the interface.
