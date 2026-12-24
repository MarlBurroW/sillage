# Claude Code feature coverage — September 17, 2026

Review of what Sillage exposes from the Claude Code CLI against what the CLI and
SDK currently offer. Based on commit `74e3391`, including uncommitted working-tree changes.

**Diagnosis.** The foundation is complete: everything making up a conversation
(model, effort, permissions, plan, questions, MCP, subagents, background tasks,
loops, compaction, steering, fork, import) is covered and current. Gaps fall into
three families: newer **session settings** (Fast mode, output style, advisor),
about ten **signals emitted by the CLI but swallowed by Sillage** (notifications,
API reconnection attempts, model refusals, automatic permission denials), and two
larger optional features (file rewind, user dialogs). None is blocking; Fast mode
is most visible, and forwarding signals offers the greatest return by explaining
currently unexplained silences.

**Scope and method.** Read the adapter (`apps/server/src/agents/claude/`),
`ClaudeConfig` schema, and composer. Compared installed SDK types (0.3.220) with
latest published (0.3.273), and CLI changelog from 2.1.224 to 2.1.273. Three probes
on installed CLI (2.1.263), using control requests without model messages and
therefore no tokens: Fast mode state, live Fast/output-style changes, subagent
list. Read instance database to count `session.started` per turn. No application
code modified.

## Versions

| | Installed on this machine | Latest published | Declared target (`cli-versions.ts`) |
|---|---|---|---|
| CLI `@anthropic-ai/claude-code` | 2.1.263 | 2.1.273 | 2.1.220 |
| SDK `@anthropic-ai/claude-agent-sdk` | 0.3.220 | 0.3.273 | — |

The SDK type diff spans 2,700 lines. Nothing Sillage depends on changed: message
`priority` (steering), Stop-hook `session_crons` (loops), `forwardSubagentText`,
`usage_EXPERIMENTAL…`, `supportsFastMode`. Two control requests disappear,
`get_plan` and `get_workspace_diff`, neither used by Sillage. The bump therefore
has no known risk and brings useful additions listed below
(`PreModelSwitch`/`PostModelSwitch` hooks, `context_usage` and `usage_report` on
`result`, `capabilities` and effective `effort` on `init`,
`permissionPrompts: 'none'`, `reloadOutputStyles()`).

CLI fixes between 2.1.263 and 2.1.273 directly affecting Sillage:

- 2.1.265: no spurious “Continue from where you left off.” turn when resuming after
  `/compact` or another local command. Sillage takes this path when settings
  require restarting.
- 2.1.265: Bash `cd` persists across turns in SDK sessions.
- 2.1.269: headless sessions no longer report “waiting” while a background subagent
  is still running.
- 2.1.273: SDK streams no longer lose final messages from a subagent moved into
  the background mid-run.

## What is covered

Verified in runner, adapter, and composer. Nothing to do here.

| Area | Coverage |
|---|---|
| Settings | model (catalog read from CLI), per-model effort `low`…`max`, six permission modes, additional directories, registry MCP servers + Sillage server + strict isolation; all apply live except `strictMcp` and entering/leaving `bypassPermissions`, which restart with resume |
| Interactions | permissions with CLI-proposed rules (`once` / session / always), choice questions (`AskUserQuestion`), plan approval with next-mode choice, MCP elicitation (form and URL) |
| Stream | text and reasoning deltas, reasoning counter, tool calls/results, subagents with full threads, `file.edited` for `Write`/`Edit`/`NotebookEdit` |
| Turn | steering through `priority: 'next'`, interruption with closure fallback, manual/automatic compaction (start, boundary, failure), turn errors, exhausted quota |
| Background | background tasks and stopping them, subagent tasks (start, progress, completion), `/loop` and `CronCreate` loops through the Stop hook |
| Account | quota windows (`/usage`), live rate limits, context occupancy after each turn, per-turn cost/tokens including cache |
| Session | native-ID resume, fork at a thread point, CLI session import/resync, CLI-derived title, project slash commands before the first turn, `@file` mentions, inline images |

## What is missing

Ranked by the cost of lacking it, not implementation cost.

### A. CLI signals Sillage ignores

The runner's `switch` has a `default` discarding unknown messages. This is
intentional and documented, but its catch-all list has grown. All following
messages have stable shapes in the installed SDK and could feed `agent.notice`
or `error`, already in the schema, without new event types.

| Native message | What users currently lose |
|---|---|
| `system/notification` | CLI notices: “Fast mode disabled · usage credits exhausted” (one per turn), “MCP server disconnected, reconnection abandoned” (2.1.273), “an MCP server requires authentication”. All discarded. |
| `system/api_retry` | Attempt n/max, delay, HTTP status. An overloaded API retrying for two minutes looks like a frozen turn. |
| `system/model_refusal_fallback`, `model_refusal_no_fallback` | Model refused and CLI fell back (or not): category, fallback model, retracted messages. Sillage says nothing; the thread stops or restarts unexplained. |
| `system/permission_denied` | Automatic denial by `auto` classifier, `dontAsk`, or a rule, with reason. Only an error tool result remains. |
| `system/informational` | Hook messages and `notice` / `suggestion` / `warning` notices, including a Stop hook blocking continuation. |
| `tool_use_summary` | CLI-written summary of a tool batch. Well suited to a collapsed mobile group header. |
| `prompt_suggestion` (with `promptSuggestions` option) | Likely next message, one per turn, nearly free (parent cache). A “suggested” phone button. |
| `conversation_reset` | `/clear` is hidden from the palette but can still be typed: CLI changes conversations without the journal knowing. |
| `tool_progress`, `task_updated`, `memory_recall`, `auth_status` | Tool duration and subagent retries; task-state patches (pause/background); recalled automatic memories; ongoing authentication. Secondary. |

One case needs verification rather than assertion: the runner ignores `user`
messages whose content is a block list without `tool_result`. This is the likely
shape of messages from another session (`SendMessage` between sessions on the
same machine, precisely what Sillage hosts) and MCP channels. If they take that
path, they do not appear in the journal.

### B. CLI session settings Sillage does not offer

**Fast mode.** Same model, responses up to 2.5× faster, $10/$50 per MTok, only
Opus 5 and Opus 4.8. On subscriptions this uses usage credits outside plan quota.
The first Fast turn pays again for the entire context at Fast rates, once per
conversation: best set initially rather than toggled. On Fast rate limits, the CLI
falls back to normal speed (`cooldown`), then reactivates.

Probe results on this machine, Claude Max account:

| Step | Result |
|---|---|
| `initializationResult()` at launch | `fast_mode_state: off`, `fast_mode_disabled_reason: sdk_opt_in_required` |
| `applyFlagSettings({ fastMode: true })` then `reinitialize()` | `fast_mode_state: on`, without restarting CLI |
| `applyFlagSettings({ fastMode: null })` | back to `off` |
| models with `supportsFastMode` | `default` (Opus) and `opus[1m]`; not Fable, Sonnet, or Haiku |

Thus the SDK must opt in: `/fast` typed in Sillage says “unavailable” (already
hidden from the palette for another reason). Live switching uses the same request
as effort; state is readable on `init` and each `result` (`fast_mode_state`,
including `cooldown`). The probe does not establish whether the API actually accepts
Fast requests for this account (usage credits enabled or not). That becomes visible
only on the first turn, and failure arrives through section A's `system/notification`.
Enabling Fast on an unsupported model switches the CLI to Opus; SDK 0.3.273's
`PostModelSwitch` hook would reveal it.

Natural shape: a `fastMode` boolean in `ClaudeConfig`, offered only when the
selected model has `supportsFastMode` (to expose in `AgentModelDto`), passed at
launch and live through `applyFlagSettings`, with state (`on` / `cooldown`) and
cost notice in the composer signal row.

**Output style.** Five styles on this machine: `default`, `Proactive`, `Concise`,
`Explanatory`, `Learning`. `Concise`, added in CLI 2.1.236, puts results first
without preamble. Probed: `applyFlagSettings({ outputStyle: 'Concise' })` changes
`output_style` live; `null` returns to default. The list comes from
`initializationResult().available_output_styles`. A simple setting like effort.

**Advisor.** `/advisor <model>` and `advisorModel`: a stronger model consulted on
demand by the main model. Available headless since 2.1.260. Extra cost per
consultation. Expose as an option, not a default.

**Budget guards.** `maxTurns`, `maxBudgetUsd` (turn closes with
`error_max_budget_usd`), alpha `taskBudget`. None is exposed. Particularly relevant
for `/api/v1` tasks, where machines start tasks without watching them.

**Named subagents.** `supportedAgents()` lists five here (`claude`, `Explore`,
`general-purpose`, `Plan`, `statusline-setup`) plus project `.claude/agents/` entries.
CLI accepts `@agent` in text and suggests while typing; Sillage does not know them.
Same mechanism as slash commands.

**Thinking.** `thinking` option (adaptive, fixed budget, disabled) and
`setMaxThinkingTokens`. Recent models use adaptive thinking controlled by effort,
already exposed: redundant for normal use.

**Sandbox, tools, fallback.** `sandbox` (Linux bubblewrap), `tools` / `allowedTools`
/ `disallowedTools`, `fallbackModel`, `planModeInstructions`. Sandbox/tool rules
come from machine `settings.json`, loaded by default by SDK (omitted
`settingSources` = all), so already apply without per-conversation settings.
Codex has a Sillage sandbox selector, Claude does not; acceptable asymmetry until
requested.

### C. Two larger features to decide

**File rewind.** CLI `/rewind`: `enableFileCheckpointing` at launch, then
`rewindFiles(userMessageId)` returns files to their state at a selected message.
Sillage can fork a thread at a point but cannot restore disk state there. This is
the most requested missing CLI feature; it affects the journal (needs user-message
`uuid`), file panel, and worktrees.

**User dialogs.** `onUserDialog` + `supportedDialogKinds`: blocking dialogs the
CLI asks the host to render (`request_user_dialog`), for example a fallback offer
after model refusal. Without a callback, CLI applies each dialog's default.
`dialogKind` is open-ended, not enumerated in types: probe before wiring anything.

### D. Out of scope or already rejected

Remote Control (rejected after measurement, SPEC §11), Teleport, cloud sessions,
self-hosted runner, terminal-specific features (fullscreen, `/diff` panel, `/focus`,
`/recap`, spellcheck, shortcuts, themes), `claude agents`, CLI dictation (Sillage
has its own), `/desktop`, `/ide`. Plugins and skills install on the CLI's disk and
load by default: Sillage handles them without dedicated UI and could at most offer
“reload” (`reloadPlugins()`, `reloadSkills()`). Ultracode, Workflow, and Monitor
are model tools visible through background tasks: nothing to do.

## Incidental findings

- **`init` arrives every turn**, not only at launch. Database count in a recent
  conversation: 13 `session.started` and 13 `commands.updated` for 13 turns. Runner
  therefore reemits `session.started` and calls `supportedCommands()` every turn.
  Not a bug, but journal noise and an unnecessary control request per turn.
  Emitting only on `session_id` or `model` changes would suffice; these `init`
  messages' `model` reveals CLI-decided model changes.
- **`file.edited` sees only file tools.** `bashEditDiffEnabled` (2.1.269) attaches
  diffs of command-modified files to Bash results, covering the `sed -i` and `rm`
  blind spots identified in SPEC.
- **`PREFERRED_CLI_RELEASES.claude` targets 2.1.220**, two months behind the machine.
  The caret does not complain, but bump it with the SDK.

## Recommendations, in order

| Priority | Work | Benefit | Scope |
|---|---|---|---|
| P1 | Bump SDK 0.3.273 and CLI target 2.1.273 | Prerequisite for model-switch hooks and `context_usage` on `result`; no used type breaks | Small |
| P1 | Forward `notification`, `api_retry`, `model_refusal_*`, `permission_denied`, `informational` to `agent.notice` / `error` | Silences become explanations; also reports “Fast disabled, credits exhausted” | Small |
| P1 | Per-conversation live Fast mode, only on supported models, with state and cost | Most visible CLI addition, probed and live switch verified | Medium |
| P2 | Output style | Verified live setting, five styles, `Concise` first | Small |
| P2 | Optional `prompt_suggestion` | One tap for the next phone message | Small |
| P2 | `session.started` only on change | Lighter journal, one fewer control request per turn | Small |
| P3 | Typed `@` subagents, `/api/v1` budget guards, advisor | Input parity, machine-task safeguards | Small to medium |
| P3 | File rewind, user dialogs | Entire features, probe before deciding | Large |

Sizes estimate scope, not delivery commitments.

## Follow-up the same day

Everything above is done except file rewind, rejected by the user, and user dialogs,
whose kinds cannot be enumerated without probing.

- SDK 0.3.273 and CLI target 2.1.273. Nothing Sillage uses changed.
- CLI signals translate to `agent.notice` in pure, tested `signals.ts`:
  notifications, API retries, model refusals, automatic denials, hook messages,
  conversation reset.
- Fast mode, output style, and advisor are conversation settings applied at launch
  through `settings` and live through `applyFlagSettings`. Fast is offered only
  on supported models and eligible accounts; its state returns in the thread as
  one replaceable notice.
- `maxBudgetUsd` and `maxTurns` are configuration fields overridable by the task
  API, without composer settings.
- Next-message suggestions are requested from CLI and offered below the thread;
  one tap places them in input. Machine setting `promptSuggestionEnabled: false`
  disables them.
- `session.started` is journaled only on session/model changes, and commands are
  requested only on first init.
- Named subagents arrive in the catalog (`agents`), without typing suggestions
  yet: another session was redesigning the composer.

Verified end to end with `pnpm --filter @sillage/server claude:probe`, three tiny
turns on CLI 2.1.263 with SDK 0.3.273: one `session.started` for three turns,
`Concise` accepted at launch, live `applyConfig({ fastMode: true })` accepted,
“Fast mode enabled” notice next turn, then message suggestion after `result`.
This account's API rejected Fast requests for lack of usage credits: CLI reported
it through `notification` (“Fast mode disabled · usage credits exhausted”),
forwarded to the thread, and the turn ran at normal speed. This is documented
behavior and why the setting is offered even when the first request may fail:
Sillage cannot know in advance; the availability check passes.

## Probes

Disposable scripts run from `apps/server` with installed SDK and binary resolved
through `readlink -f "$(which claude)"`. They open sessions with an empty input
queue, send control requests, and close: no model messages.

```js
// Fast mode: launch state, live switch, supported models.
const init = await q.initializationResult()
init.fast_mode_state              // 'off'
init.fast_mode_disabled_reason    // 'sdk_opt_in_required'
init.models.map((m) => [m.value, m.supportsFastMode])
await q.applyFlagSettings({ fastMode: true })
;(await q.reinitialize()).fast_mode_state   // 'on'

// Output style: same mechanism.
init.available_output_styles      // ['default', 'Proactive', 'Concise', 'Explanatory', 'Learning']
await q.applyFlagSettings({ outputStyle: 'Concise' })
;(await q.reinitialize()).output_style      // 'Concise'
```

Rerun at the next SDK bump: none of this is documented beyond types, and
`applyFlagSettings` is described as “streaming input only”.

## October 6, 2026 addendum: target 2.1.291

Reviewed changelog from 2.1.274 to 2.1.291 (≈1,500 lines, mostly fixes) and SDK
0.3.273 → 0.3.291 type diff, with control-request probes on machine CLI 2.1.286
and a separately downloaded 2.1.291, without touching the system binary.

| | Installed on this machine | Latest published | Declared target |
|---|---|---|---|
| CLI `@anthropic-ai/claude-code` | 2.1.286 | 2.1.291 (`stable`: 2.1.285, `next`: 2.1.292) | 2.1.273 → **2.1.291** |
| SDK `@anthropic-ai/claude-agent-sdk` | 0.3.273 | 0.3.291 | 0.3.273 → **0.3.291** |

Nothing Sillage uses changed in SDK: typecheck passes without edits. `TaskOutput`
(removed in 2.1.276) and `REPL` leave tool schemas; Sillage did not treat them separately.

### What affected Sillage, and what was done

- **Ultracode is no longer an effort level (2.1.284).** It no longer forces
  `xhigh` and works at every level; however, `effortLevel` changes without
  `ultracode` disable it. Sillage sent effort alone: changing effort in an
  Ultracode conversation disabled it in CLI while composer showed it enabled.
  Probed on 2.1.286/2.1.291 through `getSettings().applied` (present at runtime,
  absent from public types). Fixed: `liveFlagSettings` sends `ultracode: true`
  with effort changes, and composer no longer aligns effort to `xhigh` when
  enabling it. CLI still rejects models without `xhigh` (`ultracodeAvailable:
  false` on Haiku 4.5 and Sonnet 4.6), so the setting stays limited accordingly.
- **Model names leaving the catalog.** `opus[1m]` is unlisted since 2.1.282 (Opus
  has a million tokens by default), and 2.1.291 lists Fable 5.1 as `fable` instead
  of `claude-fable-5-1`. CLI still accepts old names, but exact-match composer
  lookup lost effort, speed, and Ultracode for these conversations: 94 active
  `opus[1m]` entries and about ten `claude-fable-5-1` in the database.
  `catalogModel` now finds entries without `[1m]`, then by resolved ID.
- **Two more signals.** `conversation_reset` carries `trigger` (`clear`,
  `plan_mode_exit`, `fresh_session`, `onboarding`), translated into a sentence;
  `init` carries `plugin_errors`, forwarded in a notice repeated only on change.
  Sillage loads its skill library as plugins: failures were silent.

### What affects Sillage without code

- **Background command limits (2.1.285, 2.1.288).** Commands launched with
  `run_in_background` stop after 30 minutes by default, 2 hours maximum, in
  “unattended” sessions. CLI classifies all SDK sessions not identifying as
  Desktop/VS Code this way, including Sillage. Decision pending: card #12.
- **Claude reads AGENTS.md (2.1.277)**: covered already; `claudeMdExcludes` hides
  both files in SILLAGE.md mode (probed October 5, `docs/sillage-md.md`).
- **Default permission mode is `auto`** when none supplied: Sillage always supplies one.
- **Opus 5.5 and Sonnet 5.5**: catalog is read from CLI; they appeared automatically.
- Beneficial SDK fixes: priority messages no longer interrupt active WebFetch;
  tool heartbeats arrive during blocked streams; model fallback no longer repeats
  every message after an in-flight model change; `set_model` adopts new model
  output limits; turns no longer stay open when their stream cuts off.

### Deferred and recorded

- `get_task_output`, final background-command output without a model turn: card
  #13. Present at SDK runtime but not in public types.
- Advisor consultations (`advisor_tool_result`) not rendered in thread: card #14.
- `prewarm()` / `claim()` (alpha): CLI started ahead of time, then bound to a session.
  Could improve conversation startup but requires fixing all launch inputs
  (MCP, plugins, hooks) in advance.
- MCP Apps (`readMcpResource`, `_meta.ui`, alpha): render sandboxed MCP HTML widgets.
- Permission-request `mcpServer` (server and provenance of `mcp__*` tools),
  `verbatimPrompts`, `pasted_content`, `/focus`'s `view_mode`: no identified use today.

Verified: typecheck, tests (including `claude-flag-settings.test.ts` and new
`claude-signals.test.ts` cases), lint, disposable Playwright pass on real composer
(mocked API), desktop and phone: `opus[1m]` shows “Opus 5.5” with effort,
`claude-fable-5-1` shows “Fable 5.1”, Ultracode enables without changing effort.

## October 12, 2026 addendum: target 2.1.296

Reviewed 2.1.292 → 2.1.296 changelog (≈390 lines, two-thirds fixes, much unrelated
Claude Tag/cloud/gateway content) and SDK 0.3.291 → 0.3.296 type diff. Control-request
probes used separately downloaded 2.1.296
(`npm pack @anthropic-ai/claude-code-linux-x64@2.1.296`) without touching system
binary, then a real session on a disposable server configured for that binary
(`agents.claude.binary`), driven through API v1.

| | Installed on this machine | Latest published | Declared target |
|---|---|---|---|
| CLI `@anthropic-ai/claude-code` | 2.1.292 | 2.1.296 (October 9) | 2.1.291 → **2.1.296** |
| SDK `@anthropic-ai/claude-agent-sdk` | 0.3.291 | 0.3.296 | 0.3.291 → **0.3.296** |

SDK only adds optional fields, removes none: typecheck, tests, lint pass without
code changes. Only two probe-related comments were updated.

### What changes for Sillage

- **`haiku` now means Haiku 5.5 (2.1.293).** Probed: `haiku` → `claude-haiku-5-5`,
  “Haiku 5.5”, million-token context, `low` → `max` efforts, and Ultracode available
  (`ultracodeAvailable: true` through `getSettings().applied`). Haiku 4.5 is available
  only as `claude-haiku-4-5-20251001`, without effort levels or Ultracode. Catalog
  comes from CLI, nothing hardcoded: conversations/scheduled tasks using `haiku`
  silently move to 5.5 next turn. Trial confirmed it (`session.started` announces
  `claude-haiku-5-5` for a task created as `haiku`). Composer offers Ultracode only
  on `xhigh` models, so now offers it on `haiku`: intentional. Notify about model
  changes: card #26.
- **`claude_code_version` in initialization response**: session process version,
  absent in older CLIs. Sillage does not read it yet; it would show what version
  an active conversation actually uses, while Agents knows only the current
  binary. Card #27.
- **Subagent/task attribution**: message `agent_id`, then `parent_task_id`,
  `subagent_type`, `run_id` on `background_tasks_changed` and `task_*`.
  `background.updated` keeps only ID, type, description. Card #22, opened by monitoring.
- **`overageEnabled` on `rate_limit_event` (2.1.295)**: quota warnings indicate
  whether extra usage is enabled. `usage.updated` does not forward it. Card #28.
- **New tool parameters**: Agent `effort` (2.1.292), Read `allow_large` (2.1.296).
  Tool views do not show them. Card #29.
- **529 retry delays**: `CLAUDE_CODE_OVERLOADED_RETRY_BASE_DELAY_MS` (2.1.292),
  `…_MAX_DELAY_MS` (2.1.296), `CLAUDE_CODE_RETRY_WATCHDOG_MAX_WAIT_MS` (2.1.295).
  Useful for unattended scheduled sessions. Card #30.
- **MCP tool-description and server-instruction limits raised from 2,048 to
  4,096 characters (2.1.296)**: `sillage` server instructions have headroom;
  no `sillage-mcp.mjs` change needed.
- `SDKStartupFailureReason` adds `org_config_required_unavailable` and
  `org_config_refused`; Sillage does not read `startup_failure_reason`.
- Agent-definition `autoCompactWindow` (2.1.296), hook `onFailure: "block"`
  (2.1.295): Sillage writes neither custom agents nor hooks of this kind.

### SDK-session fixes requiring no code

- 2.1.292: background commands no longer stop 5 seconds after an SDK run's final
  result (see #12 for remaining 30-minute limit); first turn no longer waits for
  HTTP/SSE MCP `resources/list`.
- 2.1.293: HTTP MCP connection memory leak; incorrect post-compaction resume.
- 2.1.295: remote MCP servers staying disconnected after outages above 15 seconds;
  rejected return to auto after removing `disableAutoMode`; messages sent during
  active turns no longer lost.
- 2.1.296: interruption during `UserPromptSubmit` hook no longer ends headless
  sessions; `/code-review` returns a numbered list instead of raw JSON array;
  Sonnet 5.5 cache cost becomes $0.10/MTok in SDK figures.

### Today's probes

```js
// Separately downloaded 2.1.296 binary, empty input queue, no model message.
const init = await q.initializationResult()
init.claude_code_version                       // '2.1.296'
await q.applyFlagSettings({ ultracode: true, effortLevel: 'high' })
;(await q.getSettings()).applied
// { model: 'claude-haiku-5-5', effort: 'high', ultracode: true, ultracodeAvailable: true }
await q.setModel('claude-haiku-4-5-20251001')
;(await q.getSettings()).applied
// { model: 'claude-haiku-4-5-20251001', effort: null, ultracode: false, ultracodeAvailable: false }
```

Verified: typecheck, tests, lint; real session (`haiku`, effort `low`, auto mode)
on disposable server using 2.1.296: `GET /api/agents` reads 2.1.296 without version
mismatch, Read runs, turn completes with `success`, context reports one million
tokens. At deployment, run `claude install 2.1.296` on marldev: machine CLI does
not self-update.

## October 17, 2026 addendum: target 2.1.301

Card #42, including monitoring cards #37/#38. CLI target **2.1.301**, SDK dependency
**^0.3.301**, lockfile resolution **0.3.301**. 2.1.302 already exists during this
work but is outside this validation. A fresh install without a lockfile may resolve
the caret to a later version.

### Compatibility and scope

The [official changelog](https://github.com/anthropics/claude-code/blob/main/CHANGELOG.md)
mentions fixes for duplicate SDK resume execution, mid-turn attachments,
post-compaction resume, and message-interrupted permissions. These fixes come
from CLI and require no adapter changes. Not all are reproduced here.

SDK 0.3.296 → 0.3.301 declarations remove no contract used by Sillage. New
parameters remain optional. Decisions for additions:

- `reloadPlugins({ addPlugins })` supports live addition, not removal: retain
  current restart when skill roots change for this bump.
- `BUILTIN_TOOL_NAMES` and `LEGACY_TOOL_NAME_ALIASES` alone do not justify a new
  screen. Available tool list still comes from the session.
- SDK MCP per-tool policies do not concern our current stdio/HTTP MCP transport.
- `CLAUDE_CODE_RETRY_WATCHDOG_MAX_USAGE_LIMIT_WAIT_MS` adds to #30: watchdog
  enablement and delays must be configured together. This bump enables no
  automatic retries.
- Idle compaction remains a possibility: this probe established no SDK benefit.
  Do not present it as available in Sillage.

### Transcripts: protecting import and synchronization

The real 2.1.301 trial transcript contains `api-request-shape`, `api-request-blob`,
and `api-request`, with `type` as first property. Even quota-rejected calls write
these lines. `readJsonl` now reads line by line, skipping these three types before
parsing in that format; a post-parse filter also covers different property order.
Anchoring the first filter avoids false positives inside message content. Subagents
use the same reader.

No dependency on internal `CLAUDE_CODE_ELEGANT_MEADOW`: CLI continues writing its
replay, so disk growth remains. This protection does not replace all of #17:
useful entries still accumulate in memory, and synchronization does not read only
the missing suffix.

### Verification and limits

Separately downloaded binary: `@anthropic-ai/claude-code-linux-x64@2.1.301`.
System CLI remains **2.1.296**; no deployment or production restart.

- `initializationResult().claude_code_version`: `2.1.301`.
- Catalog: Opus 5.5, Fable 5.1, Sonnet 5.5, Haiku 5.5, same aliases as before.
- `applyFlagSettings({ ultracode: true, effortLevel: 'high' })`, then
  `getSettings().applied`: Haiku 5.5, high effort, Ultracode active/available.
  After `setModel('claude-haiku-4-5-20251001')`: null effort, Ultracode
  inactive/unavailable. These checks need no model call.
- Probe returns `capabilities: ['mcp_call_result_not_for_model_v1']`; do not assume
  this matches the previous list. Adapter does not depend on it.
- Disposable server, new database, port 7501, binary 2.1.301: project/task creation
  through API v1, Haiku 5.5 initialization, and Sillage MCP connection succeed.
  **Real trial blocked by account quota** before Read and AskUserQuestion.
  Journal correctly receives `error: turn_failed` with quota refusal; SDK also
  sends a final result translated to `stopReason: success`, which alone therefore
  does not prove success. Rerun Read + AskUserQuestion response after quota
  recovery before declaring this path validated.
- `NODE_ENV=development pnpm typecheck`, `pnpm test` (241 tests), `pnpm lint`: OK.
  Added test: 2 MB replay, different property order, content resembling replay
  type, CRLF, truncated line, final line without newline, subagent, missing file.
- Separate memory probe: 200 MB of replay lines followed by one useful message,
  read with Node 24 `--max-old-space-size=96`; only the message retained, no OOM
  (RSS ≈180 MiB; heap limit is not an RSS limit).
- pnpm flags SDK's expected Zod 4 peer against project Zod 3; warning already
  present with 0.3.296. No SDK MCP server is created.

No interface change: no Playwright path added for this bump. During a future
authorized deployment, also install `claude install 2.1.301` through the supervised
procedure; do not install the system CLI during preparation.

## November 14, 2026 addendum: target 2.1.325

Cards #63, #68, #70, #72, #73, #76, #80 and #81 are covered by one target/SDK
bump. The installed host binary is **2.1.318**; verification uses the separately
downloaded **2.1.325**, without updating the host or copying its credentials.

| Native surface | Integration decision | Verification |
| --- | --- | --- |
| `setMcpServers` leaves omitted launch servers connected | Restart/resume when removing a launch server; keep additions and edits live | Runner regression and native control probe |
| `canUseTool.suggestions` may be empty, suppressed, or change the entire permission mode | Only offer session approval for usable updates without a mode switch | Runner regression and native permission probe |
| Permission updates can target repository settings | Rewrite session approval destinations to `session` | Two identical native Bash calls need one approval and create no settings file |
| `applyFlagSettings` rejects invalid values atomically | Keep manager restart fallback; do not claim application after rejection | Runner regression and native control probe |
| Fable alias now resolves to 5.2; fast-mode support is catalog-driven | Keep native catalog, preserve explicit model IDs | Native catalog probe |
| New optional features (`reloadPlugins`, Code Mode, subscriber batching, subagent effort) | Deferred; existing launch/restart and stream paths remain | No new controls promised |

The native SDK probes used an isolated Claude config and a local Messages fixture,
without a real Anthropic model request. `supportedModels()` resolved Fable to
`claude-fable-5-2` and advertised fast-mode support; account entitlement remains
native. Regression tests also cover idle compaction and the new lost-session-write
notice. Sillage warns when initialization reports a different permission mode.

Server and Desktop use the same runner and permission semantics. OS-specific
upstream fixes do not imply that Windows or macOS runtime was tested here.

## October 28, 2026 addendum: target 2.1.312

Cards #49, #51, #52, #55, #56 and #57 (2.1.302 → 2.1.312) in one bump. CLI target
**2.1.312**, SDK dependency **^0.3.312**, lockfile resolution **0.3.312**. 2.1.304
alone must never be targeted (tool search regression behind gateways, fixed in
2.1.305).

### Compatibility

SDK 0.3.301 → 0.3.312 declarations are additive: no field used by Sillage is
removed or renamed. Typecheck passes unchanged. Behavior changes reviewed:

- Fork subagents are on by default in SDK sessions (2.1.302). Probed: the Agent
  call carries `subagent_type: "fork"` and a `description`, and launches in the
  background. The existing subagent view and background tracking apply as is.
- `[1m]` dropped where it has no effect (2.1.311). Probed `supportedModels()`: no
  value carries the suffix. `catalogModel` already falls back to the bare name for
  conversations saved with it.
- Prompt and agent hooks capped at 24 concurrent (2.1.312): Sillage registers one
  callback `Stop` hook, unaffected.
- Sillage always passes `permissionMode`, so the third-party provider default
  change (2.1.302) does not apply.

### Adapter changes

- **Withdrawn requests close.** `canUseTool` and `onElicitation` receive an abort
  signal that the runner ignored. Since 2.1.310, an MCP tool waiting on an
  unanswered elicitation times out, the model is told not to retry, and the CLI
  aborts the elicitation. Each permission, question, plan review and elicitation
  now expires on abort, as the Codex, OpenCode and Grok runners already do.
- **Skipped questions are annotated.** When init advertises
  `ask_user_question_unanswered_v1`, “Don't answer” sends
  `annotations[question].unanswered: 'skipped'`. The model still reads “The user
  did not answer the questions”; the annotation reaches only the tool result. An
  expired question sends nothing extra. `replied_in_chat` is not used: a message
  sent while a question waits does not close it.
- **Context gauge reads `detail: 'summary'`.** Probed: same `totalTokens`,
  `maxTokens` and `percentage` as `full`. 2.1.304 also stopped making messages
  and interrupts wait behind this check.

Not adopted in this bump: `idleCompaction` setting, per-category context detail
(stable `id` since 0.3.304), `getUsage()` recommendations, auto-mode classifier
settings (card #58), `AgentOutput.toolsUsed`.

### Verification

Separately downloaded binary `@anthropic-ai/claude-code-linux-x64@2.1.312` under
`/var/tmp`. System CLI remains **2.1.301**; no deployment or production restart.

- Direct SDK probe (Haiku 5.5, low effort): init reports `2.1.312` and capabilities
  including `ask_user_question_unanswered_v1`. A stdio MCP server whose tool awaits
  an elicitation, with `MCP_TOOL_TIMEOUT=8000`: the elicitation signal aborts at
  8 s and the tool result carries the new “no answer came” message. AskUserQuestion
  answered with the annotation: accepted, echoed in `tool_use_result`.
- Disposable desktop-profile server, fresh database, same MCP server through the
  registry and API v1: `elicitation.requested` at 4.7 s, `elicitation.resolved`
  with `status: expired` at 12.7 s, then turn completed.
- `NODE_ENV=development pnpm typecheck`, `pnpm test`, `pnpm lint`: OK.

During an authorized deployment, run `claude install 2.1.312` through the
supervised procedure.

## November 26, 2026 addendum: target 2.1.332

Card #83 covers 2.1.326 to 2.1.332 in one target/SDK bump (SDK `^0.3.332`). The host
binary is still **2.1.318**; verification uses a separately downloaded **2.1.332**
under `/var/tmp`, with the host login and no copied credentials.

| Native surface | Integration decision | Verification |
| --- | --- | --- |
| `mcpServersDelivery` (0.3.326): `'argv'` puts server `env`/`headers` on the command line, readable through `ps`; the default will change to `'initialize'` | `'initialize'` when the detected CLI is at least the SDK's bundled `claudeCodeVersion`, explicit `'argv'` otherwise (`agents/claude/mcp-delivery.ts`) | Native probe: `mcp_servers_applied: true`, no secret and no `--mcp-config` in `/proc/<pid>/cmdline`, servers connected; fixture tests for both deliveries |
| `mcp_servers_applied` | Absent: the SDK itself ends the session with an explicit error, which the version check avoids. `false`: Sillage posts a `claude_mcp_servers_not_applied` notice | Fixture test |
| `setPermissionMode()` resolves with the mode in effect (2.1.332) | Live changes report a different effective mode with the same `claude_permission_mode_adjusted` notice as init | Fixture test |
| Mid-turn messages count as the user's where feature flags are not fetched unless `isSynthetic` (2.1.332) | Only GitHub issue comments steered by the board responder are marked; messages between the user's own sessions are not | Native probe below |
| `Stop` hook `decision: "block"` holds in more cases | Sillage's `Stop` hook only returns `{ continue: true }` | Read |
| `claude auth login` exits 1 when a login cannot be saved | Not used: the guided login runs `claude setup-token` | Read |
| Built-in `easel` mod (2.1.330) | Absent from a headless session's tools: nothing to render | `claude -p --output-format stream-json` init, 2.1.332 |

`isSynthetic` is not neutral. With the same Haiku turn (a `sleep` in Bash, then a
steered note asking to end with a given word), the unmarked note was followed in 5
runs out of 5; marked, the model read it but ignored it in 2 runs out of 6, calling it
a note slipped into tool output that did not come from the user. Sillage's
cross-session messages are orchestration the user set up, so marking them would
make agents drop them at random; GitHub comments can come from anyone, which is the
case the marking exists for.

Not adopted in this bump: `task_started.prompt` (card #22), `PreSkillShellCommand`,
`CLAUDE_CODE_DISABLE_SHELL_HEAD_START`, `pluginDelivery: 'initialize'` (Windows
command-line length; the skill library passes few plugins).

During an authorized deployment, run `claude install 2.1.332` through the
supervised procedure.

## December 1, 2026 addendum: target 2.1.333

Card #178 bumps the target to 2.1.333 and the SDK to `^0.3.333`. The host binary is
**2.1.332**; probes use separately downloaded 2.1.333, 2.1.326 and 2.1.325 binaries
under `/var/tmp`, with an empty `CLAUDE_CONFIG_DIR` (no login needed to initialize).

| Native surface | Integration decision | Verification |
| --- | --- | --- |
| `mcpServersDelivery` now defaults to `'initialize'`, documented as requiring "Claude Code 2.1.326 or newer" instead of the bundled version | Sillage still sets the option explicitly, and its floor is now the fixed 2.1.326 instead of the SDK's `claudeCodeVersion`: a target bump no longer sends MCP secrets back to the command line until `claude install` | SDK 0.3.333 probe: 2.1.333 and 2.1.326 report `mcp_servers_applied: true` with no `--mcp-config` on the CLI's argv; 2.1.325 has its session ended by the SDK with an explicit error |
| SDK sessions end background commands, monitors and wakeups once the host is gone; stream-json adds `keep_alive` lines | Nothing to do: closing the query already stopped the CLI, and the SDK drops `keep_alive` (a `StdoutMessage`, not an `SDKMessage`) | Read |
| `--allowedTools` / `--tools` refuse a list split over several values | Sillage only passes `allowedTools` through the SDK, which formats it | Read |
| Compaction no longer re-attaches uploaded files and saved tool results | Attachments stay on disk under the attachments root; the model reads them again when needed | Read |
| `tool_progress.description`, `gh` output `changed`, `ProjectsOutput.local_file` removed | Not read by Sillage | Type diff |

Fixes that explain behaviour seen in Sillage: SDK model switches no longer fail on the
first "overloaded" answer; `!` commands that read stdin no longer hang ten minutes in
headless sessions; the first prompt and sub-agents no longer wait up to 10 minutes on a
stalled `git status`; HTTP MCP calls no longer hang 5 minutes on a closed stream; a
sub-agent's own MCP server no longer gets another server's tool descriptions.

## December 2, 2026 addendum: target 2.1.334

Card #183 bumps the target to 2.1.334 and the SDK to `^0.3.334`. The host's native binary
is already **2.1.334**; Sillage's managed prefix is still 2.1.332. Probe: the downloaded
2.1.334 binary under `/var/tmp`, SDK 0.3.334, empty `CLAUDE_CONFIG_DIR`. `mcpServersDelivery`
still documents "Claude Code 2.1.326 or newer", so the MCP delivery floor is unchanged.

| Native surface | Integration decision | Verification |
| --- | --- | --- |
| `task_notification.duration_ms`: a background shell's run time (agent tasks keep `usage.duration_ms`) | Mapped to `task.completed.durationMs` when `usage` is absent, so a shell's card shows its duration | Unit test |
| `startup_failure_reason` adds `resume_target_not_found`, `consumer_terms_review_in_terminal`, `consumer_terms_accept_on_web` | These three become the thread error's code, titled in English and French; the CLI's text (with the claude.ai URL) stays below. Other reasons keep the subtype | Unit test |
| Auto-compact near 400K on most 1M models, SDK runs included (rolling out) | Card #184: show `autoCompactThreshold` from `getContextUsage` on the context gauge | Probe without login: Opus 5.5 still reports `autoCompactThreshold: 967000` (`model-default`), rollout not active there |
| `commands` rows no longer share a name | Nothing to do: completion lists what the CLI sends | Probe: 48 commands, no duplicate name |
| `modelPricing` gains `cacheWrite5m`, `cacheWrite1h`, `longPrompt` | Managed settings only; Sillage does not set pricing | Type diff |

Fixes that explain behaviour seen in Sillage: a session no longer fails on every request
after a tool call whose input is not an object; the SDK no longer blames the libc when
`cwd` does not exist (Sillage already checks the directory first); a `PreCompact`
callback that blocks keeps its reason; requests with thinking off are resent without that
setting on models that refuse it.

## December 3, 2026 addendum: target 2.1.335

Card #187 bumps the target to 2.1.335 and the SDK to `^0.3.335`. The host's native binary
is **2.1.334**; Sillage's managed prefix is still 2.1.332. Probe: the downloaded 2.1.335
binary under `/var/tmp`, SDK 0.3.335, empty `CLAUDE_CONFIG_DIR`. `mcpServersDelivery` still
documents "Claude Code 2.1.326 or newer", so the MCP delivery floor is unchanged.

| Native surface | Integration decision | Verification |
| --- | --- | --- |
| Plugins fetched during a headless first start may not load until a later start or an SDK reload | Nothing to do: the skill library passes local plugins (`type: 'local'`), which are not fetched | Probe: a local plugin's skill is listed in `commands` at initialize |
| `idleCompaction` now also compacts before the first message when resuming a session whose prompt cache has expired | Card #188: Sillage reaps idle runners and resumes them on the next message, so this can hit any reply after a pause; decide whether to expose the setting | Read; needs a logged-in run past the cache TTL to observe |
| `Interrupt` hook event (`source`, `reason`, `via`); bridge `onInterrupt` receives `source` | Sillage registers no hooks and knows who stopped its own turns | Type diff |
| `utilization_precise` on usage windows | Not read: Sillage shows whole percentages, and `utilization` stays the field that says a limit is reached | Type diff |
| Read's PDF page images live in a temporary directory | Sillage does not read them after the call | Type diff |

Fixes that explain behaviour seen in Sillage: a background agent no longer loses its task
when woken in a session that saves no transcript; MCP servers with five-minute OAuth tokens
no longer refresh before every request; MCP forms can be accepted again after an optional
field was filled and emptied; starting several worktree-isolated agents at once no longer
fails with "failed to read commondir"; `~/.claude.json` is no longer reset to defaults when
the drive errors at startup.

## December 4, 2026 addendum: target 2.1.336

Card #195 bumps the target to 2.1.336 and the SDK to `^0.3.336`. The host's native binary
is **2.1.334**; Sillage's managed prefix is still 2.1.332. Probe: the downloaded 2.1.336
binary under `/var/tmp`, SDK 0.3.336, empty `CLAUDE_CONFIG_DIR`: initialize answers with
the same commands and model aliases. `mcpServersDelivery` is unchanged, so the MCP delivery
floor stays 2.1.326.

| Native surface | Integration decision | Verification |
| --- | --- | --- |
| `startup_failure_reason: 'org_signin_ended'`: the organization sign-in ended and the CLI removed it; the fix is a new sign-in, and the host must not log out first | Coded `claude_host_auth_failed` / `claude_account_auth_failed`, so the thread offers the existing sign-in fix. Sillage never runs `claude auth logout` | Unit test |
| `PermissionDecisionClassification` gains `config` for answers the host decided by itself | Not set: every Sillage answer comes from a person, so the CLI's default inference stays right | Read of `requestPermission` |
| `BASH_DEFAULT_BACKGROUND_TIMEOUT_MS` lengthens the default limit of background shell commands in SDK sessions, leaving foreground timeouts alone | Policy decision added to card #12 (it removes the side effect of option 2 there) | Changelog |
| Status line `used_percentage` now counts against the auto-compact window, like `/context` | Added to card #184 (threshold on the context gauge) | Changelog |
| Artifact tool list gains `lastViewedAt` | Not rendered | Type diff |

Fixes that explain behaviour seen in Sillage: a session that stopped answering prompts
without an error (regression in 2.1.335); a message stopped right after sending lost from
SDK sessions; a command still running in the background after being reported stopped when
Stop came right after Send now; a finished tool call running again when its permission
answer was repeated in a transcript over 5 MB; typed `/mcp__server__prompt` commands sent
as plain text while the server was still connecting; HTTP MCP servers whose change stream is
never acknowledged no longer delay their tools by up to 25 seconds; lower memory use in
long SDK sessions.

## December 5, 2026 addendum: target 2.1.337

The scheduled watch bumps the target to 2.1.337 and the SDK to `^0.3.337`. The host's native
binary is still **2.1.334** and the managed prefix 2.1.332. Probe: the downloaded 2.1.337
binary under `/var/tmp`, SDK 0.3.337, empty `CLAUDE_CONFIG_DIR`, permission mode `auto`:
initialize answers with 48 commands and the same model aliases, and `getSettings().applied`
reads as before. `mcpServersDelivery` still names 2.1.326, so the MCP delivery floor is
unchanged.

| Native surface | Integration decision | Verification |
| --- | --- | --- |
| SDK runs end `is_error: true` when auto mode could not check an action; `result` is then the final reply and `permission_denials[].auto_mode_unchecked` says why (`no_check_in_session`, `no_verdict`). Opt-out: `CLAUDE_CODE_DISABLE_UNCHECKED_ACTIONS_ERROR=1` | Kept on: the turn really left actions undone. Coded `auto_mode_unchecked` and titled in the thread with the refused tool names, instead of repeating the reply as “The turn failed”. A result with `api_error_status` stays `turn_failed` | Unit tests |
| Auto mode with a permission prompt surface now asks for most actions its safety check cannot judge, instead of refusing them | Nothing to do: they arrive through `canUseTool` like any other prompt | Changelog |
| `task_notification.reason` gains `unfinished_at_resume` (with `task_type`): a resumed process closes tasks its transcript left open | Already mapped to `task.completed`, so task cards left running by an earlier process now close on resume | Read of the runner |
| `built_in` on MCP server details given to tool hooks | Not used: Sillage registers no tool hooks that read it | Type diff |
| Warnings and notices start with a `∷` mark | Terminal rendering only: the mark is a figure constant of the TUI, absent from stream messages, so no pattern over CLI text changes | Binary grep |

Fixes that explain behaviour seen in Sillage: launches stopping when `--allowedTools` or
`--tools` held an old tool name or a bare `*` (regression in 2.1.333); conversations failing
on every message when the API rejected the advisor's model (now retried without the advisor);
later messages blocked because an earlier one was flagged; fewer tool calls run on damaged
streamed input; MCP tools reloaded after compaction with feature flags off; lower memory use
of `claude -p` and SDK sessions.

## December 11, 2026 addendum: target 2.1.341

Card #257 bumps the target from 2.1.337 to 2.1.341 (2.1.339, 2.1.340 and 2.1.341 were
published; npm's `next` is 2.1.345) and the SDK to `^0.3.341`. The host's native binary is
still **2.1.334**; the managed prefix is now 2.1.337. Probe: the downloaded 2.1.341 binary
under `/var/tmp`, SDK 0.3.341, empty `CLAUDE_CONFIG_DIR`, and a local fake Messages API as
`ANTHROPIC_BASE_URL`, so whole turns run without a login or a paid request.
`mcpServersDelivery` still names 2.1.326, so the MCP delivery floor is unchanged.

Such a probe must drop every inherited `CLAUDE_*` variable: run from a scheduled session, it
otherwise inherits `CLAUDE_CODE_HOST_SCHEDULED_RUN=1` and behaves as if nobody could answer.

| Native surface | Integration decision | Verification |
| --- | --- | --- |
| `claude -p` stops before continuing a session that another account or API key started (2.1.341, rolling out); `--allow-account-switch` or `CLAUDE_CODE_DISABLE_ACCOUNT_DIALOG=1` lets it continue | The runner sets the variable: changing the account of a conversation is a Sillage setting, and the host sign-in can change too. Not the flag, which older CLIs reject | Unit test that the CLI receives it. The stop itself did not reproduce with two API keys: the rollout is not active there |
| `askWhenAutoModeCannotCheck`: where auto mode's check does not run (a gateway that drops it), send the call to `canUseTool`, marked `autoModeUnchecked`, instead of refusing it | Declared. The card offers no approval for the session, since the CLI sends `suppressAlwaysAllowRule` with it. Scheduled runs keep the refusal and the `auto_mode_unchecked` error | Probe: refused without the option, asked with it, refused again with `CLAUDE_CODE_HOST_SCHEDULED_RUN=1`; unit test |
| Sandboxed Bash no longer reads SSH, AWS, Google Cloud, Azure and similar logins (`sandbox.credentials.preset`, `standard` by default) | Default kept; the setting's hint says so. HTTPS Git access given by Sillage does not use these files | The CLI prints the warning at launch. Reading a key could not be tried: the host refuses the seccomp step of the sandbox |
| Auto mode's built-in check ends by February 16, 2027 in sessions without the server-side check | Already shown: it arrives as an `informational` message | Probe |
| Accept edits asks before every `mv`; auto mode can block browser actions of MCP servers | Nothing to do: ordinary permission requests and denials | Changelog |
| Bash and Monitor input `allowed_domains` | Visible in the call's details, like any argument | Type diff |
| `rename_session` source `model`, `resumes_deferred_tool`, `rewind_replaces_restart_v1` | Not used: Sillage keeps its own titles, defers no tool from a hook, and forks a session rather than rewinding it | Type diff |
| `customHeadersHelper`, `lockedEffortLevel` | Not exposed: gateway and managed settings, which the CLI reads by itself | Type diff |
| `ClaudeDesign` tool removed from the types | Never rendered by name | Type diff |

Also found while probing, and not new in this range (2.1.334 does it too): a foreground Bash
command still running after about three seconds gets `task_started` with
`is_backgrounded: false`, and `get_task_output` then returns what it has printed so far. Live
Bash output no longer needs a shell wrapper; see card #258.

Fixes that explain behaviour seen in Sillage: images sometimes dropped from a conversation;
resumed SDK sessions missing earlier messages or refusing edits to unchanged files; messages
missing after the CLI was killed mid-response; compaction failing with many large images;
memory growing by a gigabyte when Claude edits large files many times in one turn; OAuth MCP
servers asking to sign in again after several sessions used them at once; the first message
after a pause sent, and counted, twice; Edit rewriting the line endings of files that mix CRLF
and LF; a failed `/compact` answering with a blank line.

On Linux the binary is now compiled ahead of time: it may not start with
`vm.overcommit_memory=2` or a low `ulimit -d`.

## December 12, 2026 addendum: target 2.1.346

Card #264 bumps the target from 2.1.341 to 2.1.346 (2.1.345 and 2.1.346 were published) and
the SDK to `^0.3.346`. The host's native binary is still **2.1.334**; the managed prefix is
2.1.341. Probe: downloaded binaries 2.1.326, 2.1.327, 2.1.341 and 2.1.346 under `/var/tmp`, the
host's 2.1.334 read-only, SDK 0.3.346, empty `CLAUDE_CONFIG_DIR`, a local fake Messages API.
`mcpServersDelivery` still names 2.1.326, so the MCP delivery floor is unchanged.

| Native surface | Integration decision | Verification |
| --- | --- | --- |
| `settingsDelivery: 'argv' \| 'initialize'` (SDK 0.3.346): inline `settings` and the `sandbox` option over stdin; unset prints a `DeprecationWarning` once per process when the host sets `pathToClaudeCodeExecutable`, and a later SDK defaults to `'initialize'` | The runner sends them over stdin from 2.1.327, on the command line before or when the version is unknown, like MCP servers. The sandbox support probe names `'argv'` | Probe: settings applied over stdin and absent from `ps` on 2.1.327, 2.1.334, 2.1.341 and 2.1.346; 2.1.326 exits with "unknown option '--initialize-fields=settings'"; unit tests |
| `auto_mode_unchecked: 'nobody_to_ask'` on permission denials: the call needed a person in place of the check and nobody could be asked | Its own error code and title, which points to the task's permission mode rather than a retry. Mixed with other unchecked calls, the existing title stays | Unit test. Not reproduced against the fake API: scheduled auto mode runs there still report `no_check_in_session` or `no_verdict`, as 2.1.341 does |
| `terminal_reason: 'five_hour_line_reached'`: a turn stopped at a share of the 5-hour limit the person set for the session | Nothing to do yet: no SDK option or setting sets that line, and the binary gates it behind a server flag. The result arrives as an ordinary turn end | Binary strings, type diff |
| `can_use_tool` request `non_blocking` | Not reachable: the SDK does not pass it to `canUseTool`. Sillage's composer never waits on a permission card anyway | Type diff |
| `update_settings` source `projectConfig` (`hasClaudeMdExternalIncludesApproved`) | Not used: Sillage sessions have no prompt for external `CLAUDE.md` imports | Type diff |
| Hook input `model` and `context_window` | Not used: Sillage registers only a `Stop` hook and reads the model from the stream | Type diff |
| `sandbox.allowNewRepositories` (macOS), `allowManagedExcludedCommandsOnly`, `webFetchAllowRulesSkipAsk` (managed) | Not exposed: the first only matters on macOS Server installs with the Bash sandbox; the others are managed settings | Type diff |
| Results of background MCP tools over 50,000 characters saved to a file (`anthropic/maxResultSizeChars` raises it) | Nothing to do: Sillage's own MCP tools are not background tools | Changelog |
| 2.1.345: after `AskUserQuestion`, the other actions planned in the same reply no longer run; plan mode decides itself whether to use Explore and Plan agents | Nothing to do: the question card is answered as before | Changelog |

Fixes that explain behaviour seen in Sillage: commands with a `timeout` over 10 minutes stopped
early in Agent SDK sessions; sub-agents ending without a result after starting a Monitor, or
losing their task on resume; Claude ignoring the next message after Esc on `/compact`; MCP tool
changes unseen until a reconnect when a server does not declare `tools.listChanged`; Claude
waiting for background agents already finished after a retry; Bash commands of parallel
sub-agents waiting minutes where `git status` is slow; sub-agents of a scheduled task receiving
the whole task.

On Linux the sandbox now starts the system's `bwrap` and `socat` even when others come first on
`PATH` (breaking for setups that relied on a private copy), and keeps Claude Code's own program
read-only.

## December 15, 2026 addendum: target 2.1.347

Card #272 bumps the target from 2.1.346 to 2.1.347 and the SDK to `^0.3.347`. The host's native
binary is still **2.1.334**; the managed prefix is 2.1.341. Probe: downloaded binary 2.1.347 under
`/var/tmp` and the managed prefix's 2.1.341 read-only, SDK 0.3.347, empty `CLAUDE_CONFIG_DIR`, a
local fake Messages API. The `mcpServersDelivery` and `settingsDelivery` docs are unchanged, so
both floors (2.1.326 and 2.1.327) stay.

| Native surface | Integration decision | Verification |
| --- | --- | --- |
| Breaking: in Agent SDK sessions, read-only Bash commands with shell syntax (`$`, brackets) are no longer auto-allowed | Nothing to change in the runner: they reach `canUseTool` like any other command, so conversations in Default (or plan) mode show more approval cards. Bypass and auto modes are not affected | Probe, `permissionMode: 'default'`: `echo $HOME` reaches `canUseTool` on 2.1.347, runs without asking on 2.1.341 |
| `SDKControlGetTaskOutputResponse.task_id`: the task a `get_task_output` reply answers, so clients that share a session can drop replies meant for another | Not used: Sillage is the only client of the CLI's stdio, so request ids cannot cross | Probe: replies echo the requested `task_id`; live output still reads while the command runs |
| Rewind `skippedForFailedBackup` | Not used: Sillage does not call `rewindFiles` | Type diff |
| `SendFeedback` tool and its setting removed | Nothing to do: Sillage never rendered or set it | Type diff |
| Artifact tool: `search` in list results, `created_this_turn` | Nothing to do: the generic tool card shows them | Type diff |
| `inferenceIdpOidc`, `registryPolicyFingerprint` removed (alpha, Windows) | Not exposed: managed settings and a Windows host hook | Type diff |
| Prompt to allow an action that auto mode blocked, once or always, when Claude stops without it | Terminal only: no new stream message or control request. Follow-up card for a Sillage equivalent on the existing denial notice | Changelog, type diff |
| Breaking: with `CLAUDE_CONFIG_DIR` set, `~/.claude` instructions stop loading | Not affected: Sillage sets it only for the temporary directory of an account sign-in, never for sessions | Code search |
| Breaking: Bash allow rules no longer cover commands run through `xargs` | Nothing to change: those calls now reach `canUseTool` (approval card) | Changelog |

Fixes that explain behaviour seen in Sillage: Claude told to carry on without asking after a
compaction; MCP tools missing for a whole session when an HTTP server's first list was cut off;
`/rewind` leaving agents running; Claude overwriting `MEMORY.md` lines another session added;
subagents restarting after a stop; `SessionStart` hooks appending to `CLAUDE_ENV_FILE` at every
resume. On Linux, Claude Code no longer crashes at startup where a seccomp profile blocks
`personality` (Docker's default profile only allows a few values; `deploy/sillage-seccomp.json`
does the same).

## December 16, 2026 addendum: target 2.1.348

Card #276 bumps the target from 2.1.347 to 2.1.348 and the SDK to `^0.3.348`. The host's native
binary is still **2.1.334**; the managed prefix is 2.1.341. Probe: downloaded binary 2.1.348 under
`/var/tmp`, SDK 0.3.347 from the repository, empty `CLAUDE_CONFIG_DIR`, a local fake Messages API.
The `mcpServersDelivery` and `settingsDelivery` docs are unchanged, so both floors (2.1.326 and
2.1.327) stay.

| Native surface | Integration decision | Verification |
| --- | --- | --- |
| `SDKAPIRetryMessage.usage_limit` (`rate_limit_type`, `resets_at`): the retry waits for the account's usage limit to reset, up to six hours per wait | The `api_retry` notice says "usage limit reached (window): next attempt in 2 h 15" as a warning instead of "the API did not answer", and keeps the window and reset time in its details | Unit test (`claude-signals.test.ts`) |
| `claude -p` stops before a Claude plan's chat continues on a Console API key; `--fork-session` or `--allow-account-switch` goes on | The runner keeps `CLAUDE_CODE_DISABLE_ACCOUNT_DIALOG=1` (2.1.341), not the flag, which the host's 2.1.334 would reject. Whether the variable also lifts this new stop is unverified | Probe: a transcript given a foreign `session-owner` record and resumed on an API key continued with and without the variable, so the stop is not active there (rollout) |
| `CLAUDE_CODE_RESTORE_CONFIG_FROM_BACKUP`: restore a damaged `.claude.json` from its newest backup instead of exiting | Not set: it only acts in plain `claude -p`. Through the SDK, a damaged `.claude.json` still ends the session with `error_during_execution` and the reason on stderr, with or without the variable | Probe on 2.1.348: plain `-p` restored the file, an SDK session did not |
| `systemInit` capability `rewind_replaces_restart_v2` (rewind also ends the background commands of the removed messages) | Not used: Sillage does not send `rewind_conversation` | Type diff |
| `UserPromptSubmit` hook input `attachments` | Not used: Sillage registers no `UserPromptSubmit` hook | Type diff |
| `settingSources` doc: `project` and `local` let files in or above `cwd` run hooks without asking | Unchanged choice: Sillage loads the project's own settings on purpose, sessions run in folders the user chose | Type diff |
| Auto memory: `MEMORY.md` is no longer presented as instructions to follow exactly; strict rules go in `CLAUDE.md` | Applies to Sillage's project memory (`autoMemoryDirectory`): durable rules belong in SILLAGE.md, which Sillage already delivers as instructions | Changelog |
| Breaking for piped runs: `!` shell lines in skills and commands with piped arguments beyond one plain word are left for Claude to run | Sillage skills run through the SDK: such a line becomes a tool call that follows the permission mode instead of running at expansion | Changelog |

Fixes that explain behaviour seen in Sillage: HTTP MCP servers losing their tools after a short
network loss (regression in 2.1.347); MCP forms cancelled after a sign-in or reconnect, and HTTP
tool calls timing out after 60 s while a form is open; a stopped background command, agent or MCP
call restarting when a session is resumed; the usage-limit message repeating at each wake-up;
messages sent during a compaction becoming one turn each; Claude waiting forever on a background
subagent; `CLAUDE_CODE_MAX_TOOL_USE_CONCURRENCY` ignored; on Linux, `pkill -f` ending the Bash
command that ran it. The auto-mode prompt can now allow commands with pipes or `&&` for the session
(terminal only, see card #273).

## December 17, 2026 addendum: target 2.1.351

Card #280 bumps the target from 2.1.348 to 2.1.351 and the SDK to `^0.3.351`. 2.1.350 and 2.1.351
only list "bug fixes and reliability improvements"; the changes below come from 2.1.349. The
host's native binary is still **2.1.334**; the managed prefix is 2.1.341. Probe: downloaded
binaries 2.1.348 and 2.1.351 under `/var/tmp`, SDK 0.3.351, empty `CLAUDE_CONFIG_DIR`, a local fake
Messages API, `canUseTool` in Default mode. The `mcpServersDelivery` and `settingsDelivery` docs
keep their floors (2.1.326 and 2.1.327); they only add that a `spawnClaudeCodeProcess` wrapper does
not see servers delivered over `initialize` (Sillage has none) and that the server list is copied
when `query()` is called.

| Native surface | Integration decision | Verification |
| --- | --- | --- |
| "Claude's `git status`, `diff` and `log` ask first, except in auto mode" | Nothing to change: in Default mode, at the repository root and from a subfolder, all three still run without reaching `canUseTool` on 2.1.351, as on 2.1.348. The prompt likely needs an untrusted folder or `blockReadsOutsideWorkingDirectories`, which Sillage does not set | Probe (`git status`, `git log`) |
| MCP events (`CLAUDE_CODE_EXPERIMENTAL_MCP_EVENTS=1`): Claude subscribes to a server's events and starts working when one arrives | Not offered: the docs limit it to interactive terminal sessions on a claude.ai plan, with servers on protocol revision 2026-07-28. Card #282 keeps it in view for when SDK sessions get it | Docs (code.claude.com/docs/en/mcp) |
| `CLAUDE_CODE_WEB_SEARCH_MODEL`: the model that runs WebSearch and summarizes its results (alias, model ID or `inherit`) | Not exposed yet: it needs a picker, a user decision (card #281) | Docs |
| Sign-in prompt when an MCP server or claude.ai connector asks for authentication during a tool call | No new SDK type: Sillage's own OAuth relay signs in Sillage's servers, and URL elicitations already reach the thread | Type diff |
| `Options.managedSettingsOverride` (alpha), `liveReply` on permission-rule replies, `closeNow()` | Not used: Sillage writes no managed settings and does not edit permission rules live | Type diff |
| Peer messages: an SDK session with `CLAUDE_CONFIG_DIR` set and no user settings now refuses messages from another config directory | No effect: Sillage sessions load user settings, and accounts use `CLAUDE_CODE_OAUTH_TOKEN`, not a config directory | Type diff |
| Sandbox: a network request to a site not allowed fails at once and a card asks after the turn; startup files run in an empty folder; a Bash command that sets a variable is refused in `-p` when the shell reads a file like `.zshenv` for every command | Applies to the optional Bash sandbox (`bashSandbox`). Not probed: marldev has no `socat`, so the sandbox cannot start here | Changelog |
| Auto mode asks about a command it blocked in a subagent once the subagent has finished (Anthropic API only) | Relevant to card #273; how it reaches an SDK host is not probed | Changelog |

Fixes that explain behaviour seen in Sillage: a resumed session re-running a command or edit after
the CLI was killed mid-reply (a deploy restart), which Claude is now told may already have run;
idle compaction happening on return although it was turned off (card #188); `forkSession()` copies
losing earlier messages after a very long message (Sillage forks through it); skills with
`context: fork` returning "Skill execution completed" instead of their text in SDK sessions; a
`PreToolUse` hook deferring several tool calls losing all but one in SDK sessions; written unicode
escapes such as `é` turned into characters in files and commands; on Linux, the CLI using up
the system's file watches and stopping dev servers with "No space left on device". Background
commands that hit the two-hour limit in SDK sessions can now be waited on again or resumed.

## December 18, 2026 addendum: target 2.1.352

Card #289 bumps the target from 2.1.351 to 2.1.352 and the SDK to `^0.3.352`. The host's native
binary is still **2.1.334**; the managed prefix is 2.1.341. Probe: downloaded binary 2.1.352 under
`/var/tmp`, SDK 0.3.352, empty `CLAUDE_CONFIG_DIR`, a local fake Messages API: a full turn with a
Bash tool call (`X=1; echo probe-$X`) completes with the expected output. The `mcpServersDelivery`
and `settingsDelivery` floors are unchanged (2.1.326 and 2.1.327).

| Native surface | Integration decision | Verification |
| --- | --- | --- |
| Context usage rows gain a stable `id` (`system_prompt`, `messages`, `free_space`…) | Nothing to change: Sillage asks for `detail: 'summary'` and reads totals only | Type diff |
| Sandbox settings: path rules (`allowRead`, `askWrite`, `denyRead`… with `unless`, `reason`, `yesLasts`), `trustGitOverSsh`, network `allowLocalPorts` (macOS), request rules, a `default` per section | Not exposed: `bashSandbox` stays a single switch. Fine-grained rules would need an editor; nobody asked for one | Type diff |
| Deny and ask rules on one parameter of an MCP tool (`mcp__github__create_pull_request(repo:acme*)`) in settings files | Works through the user's own settings files, which Sillage sessions load; Sillage writes no permission rules | Changelog |
| `/code-review --stack`, `/diff` tabs | Slash commands pass through unchanged; `/diff` is terminal-only | Changelog |
| Removed `CLAUDE_CODE_ENABLE_XAA` MCP sign-in | No effect: Sillage never used it | `grep` |
| Auto mode blocks a flagged recursive delete even when an ask rule covers it | Behaviour change inside the CLI; the refusal reaches the thread as before (card #273 for "allow anyway") | Changelog |
| MCP event subscriptions no longer end after 30 min in Remote Control, VS Code and Desktop | Still no SDK option or type for them; card #282 updated | Type diff |

Fixes that explain behaviour seen in Sillage: SDK sessions losing their earlier conversation on
resume after an empty message or a background job's report; background subagents in SDK sessions
not resuming after their command or Monitor finished until the main turn ended; a stopped subagent
refusing to continue because it was told the user rejected its command; Claude told a command was
rejected when it was interrupted after it started (it could redo the work); being signed out when
another program starts the CLI and stops it right after its first answer during a login renewal;
`--input-format stream-json` failing with "does not support assistant message prefill" after a user
message with empty `content`; very long transcripts growing by gigabytes at each compaction; Bash
commands that set a variable (`X=1; ls`) briefly asking for permission early in a session
(regression in 2.1.333); removing a worktree deleting files of a mount inside it.

## December 19, 2026 addendum: target 2.1.353

Card #294 bumps the target from 2.1.352 to 2.1.353 and the SDK to `^0.3.353`. The host's native
binary is still **2.1.334**; the managed prefix is 2.1.341. Probe: downloaded binary 2.1.353 under
`/var/tmp`, SDK 0.3.353, empty `CLAUDE_CONFIG_DIR`, a local fake Messages API, `permissionMode:
'default'` with a `canUseTool` callback: `echo $HOME` reaches the callback (`decisionReasonType:
'other'`, the call's `description`, no `decisionReason`), the turn completes. The
`mcpServersDelivery` and `settingsDelivery` floors are unchanged (2.1.326 and 2.1.327).

| Native surface | Integration decision | Verification |
| --- | --- | --- |
| Sandbox settings reshaped: the per-section `default` gives way to `filesystem.allow`/`deny` lists, network `limits` (`all`/`network`) and `covers` | Nothing to change: Sillage sends only `enabled`, `autoAllowBashIfSandboxed` and `failIfUnavailable` | Type diff, `grep` |
| `TerminalReason` gains `conversation_ended` | Nothing to change: Sillage only singles out the two abort reasons | Type diff |
| Capabilities `rewind_refuse_if_open_elsewhere_v1`, `rewind_if_unanswered_v1` | Not used: Sillage sends no `rewind_conversation` request | Type diff, `grep` |
| Skills from MCP servers generally available | Already listed: the composer reads `supportedCommands()` | Changelog |
| `earlier_results` in `claude -p --output-format json` | `-p` only; SDK sessions stream every turn's result | Changelog |
| Permission prompts now say why auto mode asked about a file, Chrome or a workflow | Arrives through the `title`/`description` Sillage already shows; the auto-mode path could not be probed without a real classifier | Changelog, probe |
| `x-api-key` no longer sent with `ANTHROPIC_AUTH_TOKEN` and a custom base URL | No effect: Sillage strips `ANTHROPIC_AUTH_TOKEN` and sets no base URL | `grep` |
| MCP sign-in links now need a confirmation; sessions that cannot ask are sent to `/mcp` | No effect: Sillage signs MCP servers in through its own relay | Changelog |

Fixes that explain behaviour seen in Sillage: the SDK returning an empty result when a reply
switched to a fallback model partway through; Stop not ending a Bash command still running after a
message interrupted the turn in SDK sessions; subagents starting in an empty folder after the
session's folder was renamed or removed (regression in 2.1.348); idle compaction repeating after
every pause while freeing almost nothing (card #188); every later message failing after a tool
call with very deeply nested input; tool calls placed after a short `sleep` or Playwright's
`browser_wait_for` running before the wait ended; MCP tool calls failing with "transport dropped
mid-call" when only an HTTP server's notification stream dropped, or running twice after a
credential refusal; HTTP MCP servers not reconnecting after "Invalid session ID"; `find` with
`-prune` and `-delete` deleting pruned files (now refused); Bash never running where a login file
`exec`s another shell.

## December 22, 2026 addendum: target 2.1.355

The scheduled watch bumps the target from 2.1.353 to 2.1.355 and the SDK to `^0.3.355` (2.1.354
was published alongside; 2.1.355 only lists reliability fixes). The host's native binary is still
**2.1.334**; the managed prefix is 2.1.341. Probe: downloaded binary 2.1.355 under `/var/tmp`, SDK
0.3.355, empty `CLAUDE_CONFIG_DIR`, a local fake Messages API, `permissionMode: 'default'` with a
`canUseTool` callback: `echo $HOME` reaches the callback, the turn completes. The
`mcpServersDelivery` and `settingsDelivery` floors are unchanged (2.1.326 and 2.1.327).

| Native surface | Integration decision | Verification |
| --- | --- | --- |
| Opus 5.6 and Sonnet 5.6 (1M context), new defaults behind `opus`, `sonnet` and the default model; saved 5.5 picks move to 5.6 | Nothing to change: the model picker reads `supportedModels()` and the scheduler already reports an alias that resolves to a new model (`aliasMoves`). The models appear once the host CLI is 2.1.354 or later; prices come from the online LiteLLM list, the bundled copy only until the first refresh | Changelog, `grep` |
| Effort starts at medium on the 5.6 models; a level saved for 5.5 does not carry over | No effect on sessions whose composer sends an effort; one left on the CLI default now runs at medium on 5.6 | Changelog |
| `sandbox.filesystem.ask` (and network `yesCovers`): paths a sandboxed command may open after a prompt | Not sent: Sillage only sends `enabled`, `autoAllowBashIfSandboxed` and `failIfUnavailable`. Noted on card #64 (file confinement) | Type diff |
| `readUsageStats()` (alpha): `/stats` computed from local transcripts | Not used: the Consumption page counts Sillage's own events, and the user no longer runs the CLI outside Sillage | Type diff |
| `copyTranscriptForFork()`, `copySubagentsForFork()` (alpha); `forkSession` keeps skills and goal when cut at `/compact`'s output | Free improvement for Sillage's branch action, which calls `forkSession` | Type diff |
| Remote Control host API (`loadRemoteControlHost`, sessions watch, alpha) | Not relevant: Sillage is its own remote front-end | Type diff |
| Grep/Glob results gain `stoppedByMessage`; `ScheduleWakeup` gains `outsideLoop` | Nothing to show: tool results are rendered as text | Type diff |
| Connector file transfers (send local files, save offered files) | Terminal, VS Code and desktop only, "not `-p`": not reachable from SDK sessions | Changelog |
| `SubagentStop` hooks no longer see structured output (reverted from 2.1.353) | Sillage registers no such hook | `grep` |

Fixes that explain behaviour seen in Sillage: prompt cache misses after a restart in Agent SDK
sessions (a chart hint in the system prompt came and went); `mcp_tool` hooks skipped just after an
MCP session expired in SDK sessions; subagents limited to Read/Grep/Glob receiving recent messages
in auto mode (regression in 2.1.347); a background subagent with its own worktree editing the main
checkout when resumed after a usage limit; worktrees of finished agents left behind when several
end together; fast mode staying on for the rest of the turn after being switched off; every later
message failing after a command printed NUL bytes (`find -print0`) behind some gateways; auto mode
asking for reads through a symlink out of the working directories; `/usage` token totals counted
two to three times.

## December 23, 2026 addendum: target 2.1.357

The scheduled watch bumps the target from 2.1.355 to 2.1.357 and the SDK to `^0.3.357`. The release
notes of 2.1.356 and 2.1.357 only say "Bug fixes and reliability improvements", and `sdk.d.ts` and
`sdk-tools.d.ts` are identical between SDK 0.3.355 and 0.3.357: no new setting, control request or
stream message to map. The `mcpServersDelivery` and `settingsDelivery` floors are therefore
unchanged (2.1.326 and 2.1.327). The host's native binary and the managed prefix are both 2.1.355.

Probe: downloaded binaries 2.1.355 and 2.1.357 under `/var/tmp`, SDK 0.3.357, empty
`CLAUDE_CONFIG_DIR`, a local fake Messages API, `permissionMode: 'default'` with a `canUseTool`
callback. With both binaries `echo $HOME` reaches the callback and the turn completes, with the same
stream messages and fields.

## December 24, 2026 addendum: target 2.1.358

The scheduled watch bumps the target from 2.1.357 to 2.1.358 and the SDK to `^0.3.358`. The type
definitions are identical between SDK 0.3.357 and 0.3.358, so the `mcpServersDelivery` and
`settingsDelivery` floors stay at 2.1.326 and 2.1.327. The host's native binary and the managed
prefix are both 2.1.355.

| Native surface | Integration decision | Verification |
| --- | --- | --- |
| Windows: auto mode checks an `rm` in Git Bash whose target isn't written out (`cd out && rm -rf *`) instead of asking or refusing | Nothing to change: the CLI decides before Sillage is asked, so Sillage on Windows gets fewer permission cards in auto mode | Changelog only, not probed on Windows |

Probe: downloaded binaries 2.1.357 and 2.1.358 under `/var/tmp`, SDK 0.3.358, empty
`CLAUDE_CONFIG_DIR`, a local fake Messages API, `permissionMode: 'default'` with a `canUseTool`
callback. With both binaries `echo $HOME` reaches the callback and the turn completes, with the same
stream messages and fields.
