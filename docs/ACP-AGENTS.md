# Agents added by an administrator (ACP)

An administrator can add any agent that speaks the **Agent Client Protocol** (ACP) over
stdio, without Sillage shipping an adapter for it: a command of the machine (executable,
arguments, environment), or an entry of the
[official ACP registry](https://cdn.agentclientprotocol.com/registry/v1/latest/registry.json).
Conversations, the board, automations, benchmarks, agent tools and the task API then use it
like any other agent. The [user guide](guide/en/added-agents.md) says how to add one.

The six built-in CLIs (Claude Code, Codex, OpenCode, Grok, Antigravity, Copilot) keep their
own integrations. An instance that has added no agent shows one new entry in its settings, and
nothing else changes.

This document is for whoever maintains that support: what agents really send, what was decided
and why, the limits, and what nobody has verified yet. The code holds the types and the exact
messages. Paths are shortened: `P/` is `packages/protocol/src/`, `D/` `packages/db/src/`, `S/`
`apps/server/src/`, `T/` `apps/server/test/`, `A/` `apps/web/src/`.

| Where | What |
| --- | --- |
| `P/acp-agents.ts` | Definition, installation, handshake, options, routes' bodies and answers, error codes |
| `S/acp-agents/` | `service.ts`, the only writer of the table; the registry, the installer, the sign-ins, the tombstones |
| `S/agents/acp/generic/` | The runner and what it reads and writes: launch environment, handshake, options, messages, tools, questions, sessions to import |
| `S/agents/acp/` | The transport and the base shared with Grok, Antigravity and Copilot |
| `T/fixtures/acp-agent.mjs` | The scripted agent of the tests and the interface checks: it sends again the forms recorded on real agents |
| `scripts/acp-agents-ui-check.mjs`, `acp-sign-in-…`, `acp-registry-…` | The interface, in both languages, on a computer and a phone |

Five rules decide what the rest of the text leaves open:

1. **An ability the agent does not announce is absent.** No greyed control, no simulation, no
   box an administrator ticks to claim one. What was given but not confirmed is said so.
2. **A secret goes in and never comes out.** The API returns names, never values.
3. **Sillage never chooses who pays.** It passes no provider key, installs no unverified
   program, replaces no stored secret and starts no other agent in place of the one asked for,
   unless a person said so.
4. **The definition belongs to the administrator; its use belongs to everyone.** Members read
   a name, a mark and a state, never a command line, a path or an error of the machine.
5. **What a session learns stays in its conversation.** Only a check, made in an empty folder,
   fills what the whole instance reads.

## What agents really send

Ten agents were driven on Linux x64 without an account and without a model turn: goose,
kimi-code, gemini, qwen-code, cline, pi-acp, glm-acp-agent, deepagents, fast-agent and
poolside. What they do differs from the specification often enough to decide several points.

| Observed | Consequence here |
| --- | --- |
| `initialize` takes 0.1 to 5.9 s; processes weigh 39 to 480 MB | 60 s for each answer of a start. Listing agents never starts one: it reads a stored handshake |
| Without a key, `session/new` answers `-32000` (kimi, gemini, qwen, cline, poolside), `-32603` (goose, pi-acp), or succeeds (glm, deepagents, fast-agent) | The code alone does not say "sign in". A session that opens does not prove a turn will work, nor that a key is right |
| `authenticate` and `set_mode` can answer success for an unknown ID; goose answers success and changes nothing | The state an agent returns is the truth when it returns one, never the success of a call |
| `set_mode` and `set_model` answer `{}` and report nothing (gemini, deepagents) | The older lists have no state to read back: see [Options](#options) |
| Options come as `configOptions`, as older `modes`/`models` (gemini has only those), or both. pi-acp's modes are its thinking levels | One reader with a fallback; a duplicated list is shown once |
| gemini sends `[MODE_UPDATE] plan` as reply text after `set_mode`; pi-acp sends a banner right after `session/new` | Text received while a session opens or its options are applied is not part of any reply |
| gemini with a live MCP server ignores the end of its input. A signal to the parent alone leaves children of qwen, cline and npx launchers alive. EOF, SIGTERM at 2 s, SIGKILL at 5 s to the group left none | Process group, and that order |
| deepagents and fast-agent echo protocol version 99 when asked for 99, and send commands before `session/new` has answered | Only version 1 is accepted; early updates are held until the session is known |
| deepagents reads `terminal: false` as support | An absent ability is omitted, never sent as `false` |
| A dead MCP server can make `session/new`, `session/load` and `session/resume` fail (glm, fast-agent); the error names it, or only says `fetch failed`. The same session reopens without the server | Opening and reopening leave out the servers that break them, and say which |
| cline, pi-acp and deepagents accept `mcpServers` and had not started them when the session was open; gemini does the same in a folder it does not trust, where it also refuses its freer modes | A server is "given, not confirmed" until something proves it |
| An unknown session answers `-32002` (goose, qwen, cline, fast-agent), `-32602` "Unknown sessionId" (kimi, pi-acp), or `-32603` with "Invalid session identifier" (gemini) or "Session not found" (glm, deepagents). poolside answers an unreachable network with `-32603` too | Only a recognised answer means that the session is gone |
| `session/load` accepts a session begun in another folder, and `session/list` without a filter returns every folder's (glm, kimi). A row may have no title (glm) or a null one (kimi) | Sillage checks the folder itself before importing, and shows the ID in place of a title |
| Commands and skills of the project's folder appear in that session's list (glm, kimi) | A session's lists never become the instance's |
| Terminal sign-in comes in two forms: arguments to add (qwen, kimi, pi-acp), or a whole command (`_meta['terminal-auth']`, the only one of poolside). qwen gives the first only to a client that announces `auth.terminal`; to others, it only puts arguments in `_meta` | Both are kept, and are not launched the same way. The capability is announced in checks and sessions alike |
| Several agents accept a folder that does not exist | Sillage checks it first |
| `initialize` of kimi-code and pi-acp carries `_meta.steering.supported: true`, Copilot's convention | `_session/steering`, proved on a real turn of kimi-code: see [Steering](#steering) |

Kimi Code 2.11.0 then ran real turns, with kimi-k2.7-code, on Linux x64, on 25 December 2026.
What it sends says more than the specification:

| Observed | Consequence here |
| --- | --- |
| `session/request_permission` holds no `rawInput`, `kind` nor `name`. A command is in the texts of its `content` (the command, the folder, "Requesting approval to…"); of an MCP call, that sentence only. The arguments are the text of the last `tool_call_update` before it, a JSON object that grew with each frame; `rawInput` comes after the answer. By its sources, an edit asks with a `diff` block | A permission is read from all that was said of its call: see [What a permission shows](#what-a-permission-shows) |
| While a call is prepared, its `content` is those arguments; its output replaces them once it runs | A text that starts like a JSON object is not streamed as output: it is shown whole when the call ends |
| A call changes title on the way: `AskUserQuestion`, then "Asking user questions"; `Bash`, then "Running: …" | The first title may be a name, a later one describes the call |
| `session_info_update` gives as a title the first 200 characters of the prompt, what Sillage adds included, spaces joined. By its sources, `[image]` and `[redacted]` replace pictures and what looks like a key | A title that repeats what was sent is no title, and Sillage marks all that it adds |
| Each message of the model has its own `messageId` | A new ID starts a new block, below what was steered in between |
| `_session/steering` `{ sessionId, prompt }` during a command answered `{ "outcome": "injected" }` in 10 ms, and the model took it into account in the same turn. By its sources, it answers `promptRequired` with no turn running, or one being cancelled | Steering is offered where it is announced |
| `usage_update` gives `used` and `size` only, after the end of the turn; the answer to the prompt has no `usage` | Tokens stay "not reported" |
| A wrong key opens a session, and fails the prompt with a sign-in error | A session that opens proves no key |
| In its `default` mode it asks before Sillage's own `rename_session`, at the first message of every conversation | Asked like any other: see [What a permission shows](#what-a-permission-shows) |

goose 1.64.0 and Qwen Code 0.31.1 had real turns the same day, on the same machine and with the same model, and
Kimi Code 2.11.0 again. Sillage had installed the three from the registry.

| Observed | Consequence here |
| --- | --- |
| `allow_always` is kept by the agent, each its own way. kimi names it "Approve for this session". goose names its four choices by their bare kinds, and wrote `user.always_allow` in `~/.config/goose/permission.yaml`: a tool, for every project of the account, and its `shell` is every command. qwen offers two, "Always Allow in project: printf *" and "Always Allow for user: printf *", and wrote the first in `<project>/.qwen/settings.json`, a file of the repository; for an edit, one, "Allow All Edits" | A lasting choice is told in the agent's words, never as "for the session" on Sillage's: see [A lasting choice is the agent's](#a-lasting-choice-is-the-agents) |
| Several choices of a kind are common: every shell and MCP permission of qwen has them, kimi's review of a plan too | One card for all of them, where "Allow" and "Deny" stay one click |
| The name of a tool is in `_meta`: `toolName` on every frame of qwen, `goose.toolCall.toolName` on goose's first frame of a call. qwen's first frame of an MCP call names `tool_call`, the tool that calls it. goose gives no `kind` but `other` | The name is read there, and kept from one frame to the next |
| The title of a qwen permission is the JSON of its arguments (`{}` without any), or the command then its description | A title that only repeats the name and the arguments is no title |
| `ask_user_question` of qwen comes as a form whose `message` is always "Please answer the following question(s):"; the question, with its choices explained, is the `description` of the field. kimi's `message` is the question; it describes each choice in `oneOf`. goose asks nothing by form | A question shows the description of its field, and that of its choices |
| A wrong key: goose answers `-32000`, qwen `-32603` "Internal error" with "401 Invalid Authentication" in `data.details`. An address that answers nothing: qwen "Connection error. (cause: fetch failed)", also `-32603` | A 401 that starts the error is a sign-in to do; the rest is not |
| `usage` in goose's answer to a prompt counts the last call of the model only: 23,493 tokens in and 69 out for a turn of five calls. Its `usage_update.cost` is the total of the session, in USD. qwen gives neither | Both stay ["not reported"](#tokens-and-cost-are-not-recorded) |
| Neither announces steering. Both answer `-32002` for a session deleted on their side. goose replays the conversation before `session/load` answers, and gives each message back as one text, what Sillage added to it included, its blocks joined without a space | Both codes say that the session is gone. An import takes out what follows Sillage's first mark |

Some of what holds the rest together was found by experiment, and is easy to undo by mistake:

- A process started `detached` inside a systemd session scope keeps its group:
  `kill(-pid)` ends the leader and the children that ignore SIGTERM, and leaves nothing in the scope.
- `readline` on Node 24 cuts a line at U+2028, which is legal inside JSON: `AcpClient` splits the lines
  itself, for every ACP agent.
- npm 10.9 ignores `--allow-scripts` and runs every install script unless `--ignore-scripts` is
  given. npm 12.2 runs none by default, **refuses that flag outside `-g`** (`EALLOWSCRIPTS`), and
  runs the packages listed in `allowScripts` of the folder's own `package.json`, which npm 10
  ignores. Both write `hasInstallScript` in `node_modules/.package-lock.json`.
- npm 10.9 runs code of a dependency in a git repository **whatever `--ignore-scripts` says**: its
  `prepare`, and the `git` its own `.npmrc` names. Keep the directory guards on both executables.
  With npm 11.19.0, a GitHub dependency can be fetched as a tarball without invoking git.
  Passing `--allow-git=none` makes npm 11.19.0 reject required git dependencies at resolution
  and omit optional ones. npm 10.9.8 accepts the flag but still relies on the guards.
- uv 0.13 with `UV_TOOL_DIR`, `UV_TOOL_BIN_DIR`, `UV_PYTHON_INSTALL_DIR` and `UV_CACHE_DIR` inside
  one folder writes nothing in the home folder, interpreter (105 MB) included, and the tool still
  runs once the cache is deleted. Without them it leaves the interpreter in the home folder.
- `MessageDelivery` journals the user's message **before** it starts the agent. Code that reads the
  journal during a start finds the message being sent as its last item.
- Migrations are applied by date alone: one whose date is older than the last applied is skipped
  without a word.

## Decisions

### Identity: one agent value per added agent

An added agent is a value of `agent` in its own right, **`acp-<slug>`** (`acp-goose`). Every
table that stores an agent is text, every comparison of two agents stays correct as written:
"same CLI, keep the settings", "a conversation does not change CLI", a token's rule, a
filter, a chart.

- **Rejected: one kind `acp` plus an ID.** It compiles with fewer edits because it hides
  them. Two different agents would compare equal in the token policy, the CLI gate, the
  scheduler, handoffs and consumption, and no type error would say so.
- **Rejected: `acp:<slug>`.** Illegal in Windows file names and CSS identifiers, and escaped
  in URLs. `acp-goose` is valid everywhere Sillage builds a name from an agent.
- **Rejected: a UUID.** A person types the key in a filter, a token and an API call.

The slug comes once from the registry ID or the typed name (lower case, `a-z0-9-`), takes
`-2`, `-3` on collision, and never changes. Renaming changes the label only. No built-in key
may start with `acp-`; a test says so.

### Removal leaves a tombstone

Conversations, tokens, schedules and exports outlive an agent. Removing one keeps its key,
name, vendor, description, website, mark and the registry entry it came from, and **erases** its command,
environment, installation, handshake and last failure. Old conversations stay readable, edits included, and
can be handed off to another agent; a new turn is refused with `agent_removed`.

The key is never silently reused. Adding the same agent again offers to restore it, and says
how many conversations, tokens and schedules would become live again. The other answer is a new
key.

### Added agents are not on any existing list by default

API tokens without a policy keep every built-in CLI plus the token's own default agent. An
added agent needs an explicit rule. The token's author agreed to six known programs, not to
whatever an administrator adds later.

### Permissions: Sillage says it does not know

The modes of an unknown agent are words (`auto`, `yolo`, `code`). Reading a guarantee into
them, or asking an administrator to classify them, would make Sillage vouch for something
nobody checked. The posture is a new value, **`unknown`**: task API calls need
`tasks:autonomous`, and a session launched by another agent is described as one that "may stop
to ask; Sillage cannot tell when". Permission requests the agent does send are shown and
answered like any other.

Two features promise a reader that cannot write: the guided review and the welcome
conversation. Sillage cannot keep that promise for an unknown program, so the **server** refuses
an added agent there (`agent_builtin_only`), whatever the interface offers.

### A lasting choice is the agent's

`allow_always` only says that the agent remembers. How long and how widely is told nowhere in ACP, and goes from
one session to every project of the machine. Sillage can neither read it nor take it back, so whoever answers
reads what the agent wrote, and the agent gets the very option that was chosen. The answer is journaled with that
option, and the scope `session` only when the agent's own words say so ("Approve for this session"), else
`always`.

The rule holds in one place, `PendingInteractions`, for every door: the card, voice, the task API, the MCP tools.
A door that asks for a scope gets it only when one choice has exactly that scope; otherwise the answer is refused
with the choices (`permission_choice_unavailable`), and the request waits. "Deny" is always possible: without a
refusal among the choices, or with several, the agent is told `cancelled`. The built-in CLIs keep their own rule
and their cards.

### A runner of its own on the shared base

`GenericAcpRunner` extends `AcpSessionRunner`, as Grok, Antigravity and Copilot do. Only pure
helpers leave the Copilot and Antigravity folders. Start and send stay in each runner: moving
them into the base would put three working integrations at risk for one new one.

### Instructions travel in the message when there is no channel

`sessionCapabilities.systemPrompt` is the right channel and is used when announced, in
`append` mode. Otherwise the text goes in the first ordinary message, **after** what the
person wrote: agents that name a session from its first words then name it properly. It never
goes with a command the agent listed, which reads all that follows it as its own; any other text
that starts with a slash is an ordinary message.

What is sent again is decided part by part, since a message stays in the context for good. The
handoff and the memory index go once per native session: the agent reads later notes with
`read_memory`. The instructions and the platform's description go again when their own digest
changed. Everything goes again once the agent compacted its context, as far as Sillage can tell: ACP
has no signal for it (see [Message](#message)).

### Two readers, two places for an error

A failure before the session opens is about the machine: the conversation says what a member can
do, and the cause (path tried, name of the secret, agent's message, stderr) is kept with the
agent, for administrators. A failed prompt is about the person's own message ("context too long",
"invalid key"): the agent's words go in the conversation, redacted, without stderr.

### Tokens and cost are not recorded

The types of the ACP SDK 1.9.0 describe `usage` both as "for this turn" and "across all turns",
and `cost` as a running total in any currency. A wrong number in a consumption chart is worse
than none. The context gauge is filled (`usage_update`); consumption shows "not reported", never 0.
Three agents were measured on real turns, on 25 December 2026, and none gives a number to record:

- **goose 1.64.0**: the tokens of a turn are those of its last call to the model, and nothing says that some are
  missing. Its cost is right in form, a total of the session in USD, but the consumption pages count both by
  model and by turn: a cost beside "not reported" tokens would need a series of its own, for one agent, on the
  prices of its own list, which nobody checked against a bill.
- **Kimi Code 2.11.0 and Qwen Code 0.31.1**: they give neither.

## In the code

`AgentKind` (`P/events.ts`) is the six built-in values, `BuiltinAgent`, or a key `acp-…`.
`agentKindSchema` accepts both, reports an unknown value with the enum's own issue, and has no `.options`:
a list of six that calls itself every agent is what must not compile. Code that means the six uses
`builtinAgentSchema.options`.

- Tables with one row per CLI are `Record<BuiltinAgent, …>`. Code that holds any agent asks
  a function: `staticCapabilities(agent)`, `effortFieldOf(agent)`, `effortOf`, `withEffort`,
  `permissionPosture`, `defaultConfigFor(agent)`, `agentDefaultOf(defaults, agent)`,
  `agentMarkOf(agent)`, `cliRelease(agent)` (null for an added agent). Any other table is read
  through `builtinRow(table, agent)`, `undefined` for an agent that is not one of the six: the caller
  says what holds then.
- `withPermissionChoice`, `welcomeConfig` and `reviewConfig` take the configuration of a built-in
  agent, so that each caller has to refuse the others.
- The web app exports no table of labels: JSX renders `undefined` as nothing, so an indexed read would fail
  silently. `agentLabel(agent)` and `agentMeta(agent)` stand for them; `useAgentList()` gives the agents a
  person can choose.
- `T/agent-name-comparisons.test.ts` reports, outside `S/agents/`, `S/acp-agents/` and `P/`, the comparisons
  with a built-in name and `isAcpAgent(`, `isAcpConfig(` (the same question asked of a configuration) and the
  literal `'acp-'`. Each one that stays has its reason in the allowlist.

The configuration of an added agent (`acpConfigSchema`, `P/agent-config.ts`) holds `model`, `effort` and `mode`,
where `''` lets the agent decide, and the agent's other options by their ID. `agentConfigSchema` chooses the
branch from `agent` and passes the discriminated union's issues through as they are: the messages for the six
stay byte-identical, where a plain `z.union` would replace them with "Invalid input".

`agentRecord(builtin, added)` reads the per-agent settings (`agentDefaults`, project defaults,
`composerLayout`): the fields of the six, then an entry per added agent. A broken `acp-*` entry, or
one filed under another agent's key, is dropped alone; without added agents the stored JSON is
byte-identical. `hiddenAgents` and `welcomeAgent` stay limited to the six.

`agent_options.updated`, journaled when the list of options or a current value changed, is what the composer of
that conversation reads (19 KB at most in the probes, cline's 302 models).

`AgentMark` has a schema, since a mark is no longer a constant: `d` limited to path letters,
digits, spaces and `.,+-`; `viewBox` four numbers; `color` hexadecimal; at most 200 paths and
64 KB. 6 of the registry's 46 logos are drawn with strokes, hence `strokeWidth`. A mark is validated on install
and again when a row is read, and `agentMarkSvg` escapes every attribute.

## Storage

The table `acp_agents` (`D/schema.ts`) holds one row per agent, removed ones included. Its JSON columns
(`launch`, `install`, `handshake`, `failure`, `mark`) are parsed row by row: an unreadable one makes that agent
`check_failed` and leaves the others alone. `revision` goes up with any change of what is launched, and a
handshake of another revision is stale. The arguments, command and environment of a terminal sign-in are kept
beside the handshake (`AcpSignInForm`) and never travel in an answer of the API.

No foreign key links conversations to `acp_agents`: a tombstone replaces it, and an imported or
restored database must open without it.

`conversations.instructions_sent` holds the digest of each part of the instructions this native session
received (null: nothing). It is cleared wherever `agent_session_id` is.

**Going back to an older Sillage.** v0.63.1 and earlier read their lists strictly: one row that names an
`acp-*` agent makes the whole list of conversations, schedules, benchmarks or tokens fail, and nothing here can
repair it afterwards. Later versions leave out, or show as unreadable, the row they cannot read
(`conversation_unreadable` and the like), and say so. Refusing to start on a newer schema was rejected: it turns
one unreadable conversation into an instance that does not start.

A version that does not know added agents also rewrites settings without them. The first setting an account
saves there drops its defaults and its composer layout for added agents; the first preset saved in a project
drops theirs. Nothing is lost for the built-in CLIs, and an added agent then starts from its own defaults again.

## Files and directories

| Path | Content |
| --- | --- |
| `<data>/acp-agents/<key>/<random ID>/` | One installation. `.complete`, written last, makes it valid |
| `<data>/acp-agents/.check/<key>/` | Empty folder, mode 0700, in which checks open their session |
| `<data>/acp-agents/registry.json` | Last accepted registry, with its date |

Every installation has a folder of its own, a second one of the same
version included: reinstalling never touches what a session runs. No string of the registry, version
included, is ever part of a path, and the whole key is used because `con` or `nul` alone is a
reserved name on Windows.

The folder is never renamed into place: Windows refuses to rename an open folder, and a uv
environment stores absolute paths (after a move of the data directory, a uv agent is shown as not
installed and is reinstalled). A folder goes away when no row and no live session refers to it:
after the last session, at removal, and in a sweep at start, which also takes interrupted installs.
Before any recursive delete, the resolved path must be strictly inside
`<data>/acp-agents/<key>/`.

## Server

`S/acp-agents/service.ts`, `AcpAgents`, owns the table and is the only writer.

- It builds one `AcpAdapter` per live row and rebuilds it when the row changes. `AgentRegistry`
  asks it at each call: `all()` is the six, then enabled added agents by name; `adapter(key)`
  returns a tombstone adapter for a removed, disabled or unknown key.
- Settings name an agent without starting it: a board's maintenance, a project's preset, an account's
  defaults, a token's rules, a benchmark preset. `assertKnownAgents` (`S/acp-agents/known.ts`) refuses
  there a key without a row, or a token could allow today an agent nobody added yet. Every route that
  stores an agent it does not start calls it. A removed or disabled agent passes, since its sessions
  refuse by themselves, and so does a key the setting already names: forms send settings back whole,
  and a database restored without the row must not block the rest.
- The tombstone adapter reads journals exactly like a live one (`describeEdit` from the stored
  frames, `forkCut`, portable fork), describes itself, and refuses to create a runner, a catalog or
  a check with the matching code. Its `resolveDefaults` refuses too: it is what stops a schedule, a
  benchmark, a handoff or a token's default before anything is written.
- `GenericAcpBinary` resolves the file and never runs `--version`: many agents
  start a session on an unknown flag. The version shown is `agentInfo.version`.
- `AccountProviders.get` answers `NoAccountProvider` for a valid `acp-*` key and still throws for
  any other unknown value. `resolveDefaults` keeps `''`.

**Who writes the handshake.** A check, in the empty folder with no option set and no MCP server,
writes all of it; one the agent answered by asking for a sign-in opened no session, and leaves the
options and commands of the last one that did. One that fails leaves them too, with what the agent said of
itself in `initialize` when it got that far: its ways to sign in are the way out. Options are read from the answer that opens the
session alone: older Copilot builds sent stale ones before it. A session start writes identity,
version, abilities and outcome only: its commands, options and current values belong to a project and
to a person, and go to its own journal. A check follows by itself after a creation, an install, an
edit, a changed secret, a sign-in or a restoration, and once when a session **that opened** reports
another version of the agent, or opened while the stored outcome was not `ready`. A session that failed
brings none: the check, made without its servers and options, would succeed and erase the cause. One
check runs per agent; later callers join it, and those of a definition edited meanwhile get the answer of
the new one.

**Edit, turn off, remove.**

- An edit releases idle sessions; a running turn finishes on the definition it started with. So does
  replacing or deleting a secret the agent refers to (`SecretStore` tells its listeners). Both raise
  the revision and erase the last failure, which was the former definition's.
- Turning off refuses new work at once and stops idle processes and a running check. A running turn
  finishes, then its process stops.
- Removal goes through `CliGate.prepareUpdate`, with its conditions: `409 agent_busy` during a turn, a
  start, a queued message, background work, a check, an install, a sign-in or a listing of its sessions.
  Otherwise the idle processes are stopped, **their exit is awaited**, and only then the row is emptied and the
  folder deleted. A message sent during that wait, a few seconds at most, gets the refusal of a CLI being
  updated (`cli_updating`). Secrets created for this agent alone go with it: those it refers to under its own
  prefix (`ACP_GOOSE_…`, see below) that no other agent nor MCP server refers to. The agent cannot be restored
  before its folder is gone.

### Launch environment

Built in `S/agents/acp/generic/launch-env.ts`, in this order:

1. The server's environment without `NODE_ENV` and **without what looks like a secret**. A server
   that holds `OPENAI_API_KEY` for one CLI must not let another agent spend on it unannounced. The
   agent's page lists the names withheld, to tick the ones to pass.
2. The names in `passEnv`, as the administrator chose.
3. The registry's `env`, then the administrator's, which wins. References are resolved here; a
   missing one refuses the launch with `agent_secret_missing`.
4. Sillage's session variables, including the git credential helper, numbered after the
   `GIT_CONFIG_*` entries of the environment really passed. With `githubToken` and a GitHub account
   connected, `GH_TOKEN` too; without the switch, never. For an added agent the switch is the only
   decision: several agents take `GH_TOKEN` as their own sign-in. `ghReceivesSillageToken`
   therefore stops looking at the server's own variables for them.

Checks and sign-ins start with steps 1 to 3. **The installer gets steps 1 and 2**: an install script
is third-party code and must not see more than the agent itself.

`isSensitiveName` is a rule of its own in `P/acp-agents.ts`, apart from the one of MCP servers. A name
is sensitive when it contains `TOKEN`, `SECRET`, `PASSW`, `CREDENTIAL`, `APIKEY`, `AUTHORIZATION` or
`PRIVATE_KEY`, or when one of its words (cut at underscores) is `KEY`, `PAT`, `PASS`, `DSN`, `AUTH`,
`JWT` or `COOKIE`. The exceptions are `*_TOKENS` (limits), `*_SOCK`, `*_PROXY`, `GIT_CONFIG_*`, without
which git or the network stops working. A value is sensitive when it starts like a known credential
or is a URL with a password, which is how `DATABASE_URL` is caught. The test holds both lists of names:
`OPENAI_KEY`, `GH_PAT`, `AWS_ACCESS_KEY_ID` on one side, `GOOSE_MAX_TOKENS`, `SSH_AUTH_SOCK`, `PWD` on the
other.

### Secrets

On save and on test, a sensitive name or value written in clear is refused (`agent_secret_in_clear`); a
number (digits and dots) or the path of an existing file is not a secret. `args` and `signInArgs` are
readable by every process of the machine and returned by the API: a reference, a credential-looking option
followed by a value (`--api-key x`, `--api-key=x`, `--env=API_KEY=x`) or a known prefix anywhere is refused
(`agent_secret_in_args`), and the message points to the environment field. `command` is read by the same
rule, since a whole command line may be pasted there. An option looks like a credential when its name is
sensitive and its last word alone still is: qwen-code's `--auth-type=openai` gives the kind of one, and no
variable could stand for it. A definition sent back unchanged is not examined again.

Validation logs mask these three fields whole, by their names: the command and the `args` of an MCP server
are masked too. They also mask the names typed under `env` and `secrets` in the path of what was refused,
one of them being `NAME=value` when a line is pasted there. The answer keeps that path, for whoever typed it.

A null character is refused in a definition, in the secrets typed with it and in the values of a sign-in.
The secrets page takes any value: at the start of the agent, the failure names the variable, where Node's own
error would repeat the value.

The form writes the value through the `secrets` map and keeps the reference. It proposes a name that
belongs to the agent, `ACP_GOOSE_OPENAI_API_KEY` under the variable `OPENAI_API_KEY`, cut with a short
digest past 64 characters, or an existing secret chosen in the list. **A name already stored is never
overwritten in passing**: the answer is `409 agent_secret_exists`, with the names and what uses them
(`names` and `usedBy`, two texts joined by commas), unless the request lists them in `replaceSecrets`.
`usedBy` in `GET /api/secrets` names the agents too. A variable taken out of a definition leaves its secret
in the store, for whoever puts it back: the secrets page deletes it, and a removal of the agent, which only
takes the ones the agent still refers to, does not.

Everything Sillage shows or logs from an agent's stderr, exit reason, stray output or errors first
replaces the resolved values, and those of the MCP servers it was given, with `{{secret.NAME}}` or
`[redacted]`. A resolved MCP server no longer says which of its values was a secret: all are
replaced, except those under 8 characters whose name and form say nothing of a credential (`1`,
`true`). The transport applies it on whole lines, since a value can be cut between two chunks. The
lines of one value can still come apart: a value of several lines (a private key, a JSON credential)
is replaced line by line, each of its lines being recognised alone. The words of what an agent lists
(names, descriptions, groups) are replaced too, before they are stored or journaled; its IDs and values
are kept as they are, since they go back to it.

### Command resolution

The command resolves to an absolute path before each start: PATH of the launch environment, or
the installation's folder. On Windows, `launchOf` only understands `.cmd` launchers written
by npm; any other `.cmd` or `.bat` is refused on save (`agent_command_unsupported`), rather than
run through a shell whose escaping cannot be trusted. A shell command line in `command` is not
split: the form has one field per argument.

## API

Admin routes use `requireAdmin`. Errors follow `{ error: { code, message, params } }`. The bodies and the
answers are in `P/acp-agents.ts`; [the API reference](api.md) covers the task API.

### What everyone reads

`GET /api/agents` keeps each built-in entry as it is and appends the added agents, with `custom`: name, vendor,
description, mark, source, state (`ready`, `unchecked`, `installing`, `not_installed`, `not_found`,
`sign_in_required`, `check_failed`, `disabled`) and what the composer needs of its abilities. `retired` gives the
name and mark of the removed agents that conversations still name.

For an added agent `binary` is `''` and `path` is null for every reader: the command line is on
the admin route. Listing added agents starts none of them, `?refresh=1` included. `unchecked` and
`check_failed` can still be used: the session itself gives the real answer.

`/api/services` and `/api/resources` list the processes of a conversation to whoever reads its project.
What the server started for a conversation of an added agent carries the agent's name there, with no
command, except to administrators. What the agent starts in turn, like what `npx` runs when an
administrator typed it as the command, is shown as any command of a session: nothing tells the agent's own
programs from those it was asked to run.

`GET /api/agents/:agent/models` answers from the stored handshake: `models` from the `model` option,
`modes` from `mode`, and a new optional `options: AcpOption[]`, which holds **every** option, those
two included: `models` and `modes` cannot say which mode is in force, nor hold an effort without a
model. The settings of an added agent are built from `options` alone, as from
`agent_options.updated`. Every model row carries the same `efforts`, since an agent only describes
the current model. This serves drafts, defaults and forms; an open conversation reads its own
`agent_options.updated`. `?refresh=1` runs a check, for an administrator only. `GET
/api/projects/:id/commands` answers the handshake's commands, which are those of no project.

### `/api/acp-agents` (administrator)

| Route | Request | Response |
| --- | --- | --- |
| `GET /api/acp-agents` | | `{ agents: AcpAgentDto[], removed: AcpRemovedAgentDto[] }` |
| `POST /api/acp-agents` | `CreateAcpAgentBody` | `201 { agent }`; `202 { agent }` when an install starts; `409 agent_already_added`; `409 agent_restorable`; `409 agent_secret_exists` |
| `PATCH /api/acp-agents/:key` | `{ name?, enabled?, launch?, secrets?, replaceSecrets? }` | `{ agent }`; `409 agent_secret_exists` |
| `DELETE /api/acp-agents/:key` | | `204`; `409 agent_busy` with the number of running turns |
| `POST /api/acp-agents/:key/restore` | `CreateAcpAgentBody` | as creation, with the old key |
| `POST /api/acp-agents/test` | `{ launch, secrets? }` | `AcpCheckDto` |
| `POST /api/acp-agents/:key/check` | | `AcpCheckDto`; the handshake is stored |
| `POST /api/acp-agents/:key/install` | `{ version, fingerprint, unverified?, acceptDigest?, scripts? }` | `202 CliInstallStateDto` |
| `DELETE /api/acp-agents/:key/install` | | `204`; cancels a waiting or running install |
| `POST /api/acp-agents/:key/rollback` | | `{ agent }`; `409 agent_no_previous_version` |
| `GET /api/acp-registry` | `?refresh=1` | `AcpRegistryDto` |
| `GET /api/acp-registry/:id/plan` | | `AcpInstallPlanDto`: what the confirmation shows |
| `GET /api/acp-agents/:key/sign-in` | | `AcpSignInDto \| null` |
| `POST /api/acp-agents/:key/sign-in` | `{ methodId, values?, replaceSecrets?, columns?, rows? }` | `201 AcpSignInDto`; `409 agent_sign_in_running`; `409 agent_secret_exists` |
| `POST /api/acp-agents/:key/sign-in/input` | `{ data }` or `{ columns, rows }` | `204` |
| `POST /api/acp-agents/:key/sign-in/callback` | `{ url }` | `204`; `400 sign_in_callback_invalid` |
| `DELETE /api/acp-agents/:key/sign-in?startedAt=…` | | `204`. Ends the attempt that began then, which whoever asks was shown, and no other |

A check runs `initialize` then `session/new` in the empty folder, with no MCP server and **never a
prompt**, so it costs nothing. A failed check is a `200`: the request did what was asked. If the
agent announces `sessionCapabilities.delete`, the check deletes the session it opened, and only
that one. "Ready" means a session opens; the page says that the first message is the real proof.

`POST /test` stores nothing, secrets included, and refuses what a save refuses. `PATCH` replaces `launch`
as a whole. Two administrators editing the same agent: the last save wins, as elsewhere in the settings.

### Sessions begun outside Sillage

`GET /api/projects/:id/agent-sessions/:agent` lists the sessions the agent keeps for the project's folder, and
`POST /api/projects/:id/agent-sessions/:agent/:sessionId/import` opens a conversation on one, with the same shapes
as the routes of the built-in CLIs, whose paths are their own. An agent has some to offer when it announces both
`session/list` and `loadSession` (`session/resume` tells nothing of what was said); otherwise the answer is
`409 agent_sessions_unsupported`.

- **The folder is checked here.** It goes with `session/list` as a filter, but only the rows whose own `cwd` is
  absolute and leads to that folder, links followed, are kept: an agent may ignore the filter, and `session/load`
  opens a session of any folder. A row without a folder is dropped. Importing **lists again** rather than trusting
  the ID, which is refused before any `session/load` when it is not in that list.
- Pages are followed by `nextCursor`, 50 at most since an agent may ignore it, and the 40 newest sessions are
  given. A session without a date comes last.
- A list that fails says why with the same codes as a start, and is not stored as a failure of the agent, which
  may still open sessions: its cause is in the server's log. An import that fails is one, and leaves no
  conversation.
- An import reads the replay of `session/load`: one turn per message of the person, dated from the import. It
  sends no prompt, no option and no MCP server, which the agent could keep with the session. What Sillage itself had
  added to a message, when it began that session, is taken out, and a file sent whole goes by its address. ACP does
  not say when a turn failed or was stopped: every one reads as completed, a call without an end as interrupted.
- The conversation then goes on in the same native session, and receives the instructions with its first message.

### Task API and agent tools

- `GET /api/v1/agents` lists an added agent only to a token allowed to use it, with
  `agent: 'acp-goose'` and `agentName: 'Goose'`. Overrides are limited to `model` and `effort`, checked
  against what the last check listed, the effort even when no model is named.
- A token rule for an added agent accepts models and efforts, no dollar budget. Every policy check reads
  a token without one as `impliedExecutionPolicy`: the six and its own default agent.
- `create_task`, `list_models` and `tools/list` show a token its own agents only. `update_schedule` holds
  the agent a task runs to the token's policy, whatever it changes: a prompt or a cadence gives work
  too. For the six it still checks only a change of agent, model or effort, as before.
- What a token may read, it reads whole: a session, a task or a schedule of a project it sees gives its
  agent, an added one that the token does not name included. It can start or change nothing there.
- The enums of `S/mcp/sillage-mcp.mjs` are one built-in constant plus the enabled added keys,
  read at each `tools/list`. The daemon accepts the key, the slug, or a name that designates one
  agent only: one that a built-in CLI bears too is refused, with the keys to use. Tools print
  `Goose (acp-goose)`.
- `list_models` gives each enabled added agent a section from its handshake.
- `reply_task` and `reply_session` take the `option` of a permission, an `id` of its `suggestions`, or a scope
  that [one choice alone](#a-lasting-choice-is-the-agents) has. `read_session` lists the choices, and says of a
  lasting one that the agent keeps it itself.

## Runner

`GenericAcpRunner` (`S/agents/acp/generic/runner.ts`) journals with `rawFormat` `acp@v1`; an event made from a
native frame keeps it in `raw`.

### Start

1. The working folder exists. `RunnerPool` already refuses a missing one with a clear message;
   several agents would accept it and work nowhere.
2. Resolve the command, build the environment, start the process.
3. `initialize`, 60 s. An answered `protocolVersion` other than 1 stops with
   `acp_protocol_unsupported`.
4. Open the session: `session/resume` if announced, else `session/load` with its replay
   dropped, else `session/new`, 60 s per call. Updates received before the session ID is known are
   held, then applied if they carry it.
5. Apply the options, store identity and abilities, emit `session.started`, journal the options and
   commands of this session.

The whole start stays under 4 minutes, below the 5 minutes `MessageDelivery` gives a hand-over.
Agent text received from step 4 to the end of step 5, or while options are applied later, goes to a
debug log only: it is a banner or an echo of the change, not a reply. Step 5 waits 200 ms for it, since
pi-acp's banner follows the answer that opens its session.

### MCP servers

`mcpServers` is always sent (every agent refuses a request without it): stdio always, HTTP and
SSE when `mcpCapabilities` says so. A withheld server is shown failed with "This agent does not
support HTTP servers".

**One rule for the three opening calls.** When `session/new`, `session/load` or `session/resume` fails
for a reason other than sign-in, an unknown session or the end of the process, and servers were sent,
one retry leaves out those the error names; if it names none, or fails again, a last one sends no
server. An error that names a server it was given is about that server, whatever else it says: glm repeats
"Session not found" or "Authentication required" from the server that said it. Said again without the
server, it is the agent's own; an unknown session then gets its servers back, since the name was there for
another reason (gemini's error holds a path). Servers left out are shown failed with the agent's own words,
redacted, and the notice `acp_mcp_not_started` says it. An opening that does not answer in time counts as
one that failed. Losing a tool is recoverable; losing the conversation is not.

**Given is not started.** Agents accept servers they never start, without an error. Each one is shown
`configured`, the existing state for "passed to a CLI that does not report health", until a call to it
succeeds. The `sillage` server can speak for itself: started by an added agent, it announces its
`initialize` to the daemon and becomes `connected`. Without that 2 s after the first turn a new native
session answered (the daemon looks twice a second), the notice `acp_tools_not_seen` says that this
agent did not start Sillage's tools. The instructions open with one sentence that stays true in both
cases: what they say of these tools applies only if the agent sees them.

### Capabilities negotiated

What Sillage announces, in sessions, checks and sign-ins alike. Anything not in this table is
omitted, never sent as `false`:

| Client capability | Why |
| --- | --- |
| `elicitation.form` | Shown as question or form cards |
| `elicitation.url` | Link cards, and the address of a sign-in; an agent must not send one unannounced |
| `auth.terminal`, `_meta['terminal-auth']: true` | Standard and earlier form of terminal sign-in |
| `session.configOptions.boolean` | Boolean options are shown as a list of three: the agent's choice, on, off |

`fs` and `terminal` are omitted: the agent works on the server's disk with its own tools.
`session.notices` and `session.compaction` are omitted too: Sillage does not handle them.

What Sillage reads, and what each absence means:

| Announced by the agent | Used for | When absent |
| --- | --- | --- |
| `agentCapabilities.loadSession`, `sessionCapabilities.resume` | Reopening | New session with the conversation carried over |
| `sessionCapabilities.list` and `loadSession` | Importing sessions | No import entry |
| `sessionCapabilities.systemPrompt` | Instructions | In the first message |
| `promptCapabilities.image` | Images inline | Resource link to the file |
| `promptCapabilities.embeddedContext` | Picked skills as embedded text | Resource link to the skill |
| `mcpCapabilities.http`, `.sse` | Remote MCP servers | Shown failed, with the reason |
| `sessionCapabilities.additionalDirectories` | Extra folders, the session's worktrees and its outputs folder | None sent, no control in the composer |
| `configOptions`, else `modes` and `models` | Model, effort, mode, other options | No control |
| `available_commands_update` | Slash commands | None offered |
| `_meta.steering.supported` | Sending a message into the running turn | Queue only |
| `sessionCapabilities.fork` | Not used | Portable fork for all |

`AgentCapabilities` of an added agent: `cliSessions` is `list && load`; `steer` is what it announced;
`draftCommands` is true when the handshake holds commands; every other flag is false.

### Options

`options.ts` reads `configOptions` by category (`mode`, `model`, `thought_level`; anything else is
`other`), then the older `modes` and `models` for the roles still empty. A mode list whose values are
exactly the thinking levels is dropped.

Applied in this order, since a model can change the other lists: `other`, `model`, `effort`,
`mode`. At most two passes. Only a listed value is sent, and `''` sends nothing.

What counts as applied depends on what can be read back:

- **`configOptions`**: the answer holds the new state, and that state is the truth.
- **Older lists**: the answer is empty. A listed value whose call succeeded is in force until a
  `current_mode_update` says otherwise.

When the agent refuses a value, or reports another one, the conversation's configuration takes the
value really in force and a notice says so with the agent's reason (`acp_option_not_applied`: "Goose
kept Auto; it did not switch to Approve"). So does a value the option no longer lists. An option the
session does not have at all is left as chosen, without a notice: it may come back with another
model. The composer never shows a mode that does not apply. `''` stays `''`, with the current value
beside it ("Agent's choice: Auto"): in a conversation, the one its session reported; in a draft, the
one of the last check. A chip shows the value alone, which a phone would otherwise cut; its tooltip,
its accessible name and the menus say whose choice it is. Options are applied again after each
reopening, and live between turns. A change of MCP servers restarts the process before the next turn, and
so does one of the folders when the agent takes any. Skills restart nothing: each goes with the message
that picks it.

A value the agent changed or refused is written over the configuration stored at that moment, option by
option: one a person chose meanwhile stays, and waits for the restart that applies it. A live change that
fails takes that restart too, without its cause in the thread: it would name the command.

Setting an option may change the agent's own default on the machine; that is the agent's choice,
not verified, and the page says so.

### Frames

| Frame | Journal and interface |
| --- | --- |
| `agent_message_chunk`, `agent_thought_chunk` | Text and thinking, through `TextLanes`. Every lane is closed before a prompt is sent. After a turn: a message of its own, journaled whole after 1 s of silence, before the next prompt or at the stop, and no turn opened: a piece alone would show the thread at work for good. During an opening or a change of options: debug log only |
| `user_message_chunk` | Ignored live; used by import |
| `tool_call`, `tool_call_update` | Tool row. Canonical name from `kind`: read `Read`, edit `Edit`, execute `Bash`, search `Grep`, fetch `WebFetch`, otherwise the name the agent gives (`name`, `_meta.toolName`, `_meta.goose.toolCall.toolName`), otherwise its title. The first name shown stays: a later title is a sentence about the call. An MCP tool alone takes its own as soon as a frame gives it. Its title and its locations are always shown. A title that only repeats the name and the arguments gives way to the tool's own name when the canonical one says something else, since a kind is only the agent's hint. `delete`, `move`, `think` and `switch_mode` are never given another tool's name. The end of a turn closes its calls: what comes later of one, or of a new one, goes to the debug log |
| `content` of type `diff` | `file.edited`, marked partial when it is an excerpt |
| `plan`, `plan_update`, `plan_removed` | Plan card. A status ACP does not define counts as `pending` |
| `available_commands_update` | Command list of this conversation; journaled when it changes |
| `config_option_update`, `current_mode_update` | `agent_options.updated`, and the conversation's configuration follows a change; an echo of what was just set is not one |
| `session_info_update` | Title suggestion, used only when neither a person nor an agent set one. One that repeats the start of the first or the last message sent, or holds a text of Sillage's, is ignored |
| `usage_update` | Context gauge. `cost` is not read |
| Any other update | One debug log per kind, nothing in the thread |
| `session/request_permission` | Permission card with the agent's own options, and what the call [is about](#what-a-permission-shows). The agent gets the option that was chosen, or `cancelled`. Options without a text ID and name, or of a kind that is none of ACP's four, are left out; with none left, the answer is `cancelled` |
| `elicitation/create`, form | Question card when every field is a choice, form card otherwise. A question is the message, then the `description` of its field, under the `title` of the field unless it is the message again; each choice has its own, and two under one title are told apart by their values |
| `elicitation/create`, URL | Link card, opened only by a click. Declined during a scheduled run |
| Any other request | `-32601` |
| Unknown notification, `id: null` | Ignored |
| `session/prompt` response | `end_turn`, `cancelled`, `max_tokens`, `max_turn_requests`, `refusal` through `stopReasonOutcome` |
| `session/prompt` error | Sign-in: `acp_sign_in_required`, the stored outcome becomes `sign_in`, and the process stops, since it read its credentials when it started. Anything else: the turn fails with `acp_turn_failed` and the agent's words, redacted |

### What a permission shows

ACP gives an agent several places to say what it asks for. The card takes the first that says something:

1. `diff` blocks: the lines that change with three around them, since many agents give the whole file. The
   arguments the change does not show, `replace_all` for one, go in the line under the title;
2. arguments: `rawInput`, else the text of the call when it is a JSON object, which says so when the agent had
   not given all of it. `{}` says nothing;
3. the texts of `content`, then the `locations`. A block a card cannot show is named.

The request's own words come before those of the earlier frames of that very call, found by its ID: its name,
its title, its arguments, its places. The tool goes by its own name when the canonical one hides it: a card
that said `Read` for a tool that deletes would mislead. A change told earlier stays what is asked, unless the
request comes with arguments that are neither the former ones nor those the change shows: the agent then asks
for something else. What comes after the first of the three is told in the line under the title, a command
repeated in a text left out. Nothing is taken from another call, nor worked out from a title. When there is only
a title, `input` is `null` and the card says that the agent did not say anything more: the built-in CLIs never
send `null`, and their cards did not change.

Whoever approves reads it all, or reads that some is missing. Beyond 20,000 characters, 500 for the title and
the line, the text ends with the number of characters cut; a title that long also goes in the card's text when
there are no arguments. Texts longer than the line, a plan for one, go in the card before the arguments. A
character nobody sees, or one that turns the order of the others around, is written as `\u{202e}`, those that
only pick the drawing of an emoji excepted. The name of a choice is on one line.

A title made only of words of the tool's name and of the arguments is no title: qwen gives there the JSON of the
arguments, goose `shell · ls`. One word more, and it is shown whole.

The choices follow, in this order: allowing once, the lasting ones, the lasting refusals, refusing once, which
is offered even when the agent does not. A name that says no more than yes, no or its kind (`allow_always`,
"Approve"), or that is one of Sillage's words, becomes Sillage's words for what the choice does: "Allow",
"Always allow", "Always deny", "Deny". "Allow" is therefore never a choice that lasts. Any other name stays as
the agent wrote it, for the only choice of its kind too, and for one that says "always" of a single time: nobody
gives more than what they read. Those that end up with the same words are told apart by their IDs. An info icon
says that the agent keeps a lasting choice itself, maybe for every project, and that Sillage cannot take it back.
Once answered, the card tells the choice that was made, when it is neither "Allow" nor "Deny".

`read_session` gives the title, the line and the choices, their names and IDs in quotes so that none can pass for
another line, to a session that answers for another, of an added agent only. Voice mode says the title, then
what it is about and the line, cut at 160 characters with "The rest is on the screen"; a change is only said to
be there. "Yes" allows once and "no" refuses; a permission needs the screen when no single choice allows once,
or when the words of that one say more than yes. For the built-in CLIs, the line still stands for the call.

Sillage's own `rename_session` and `set_topic` are asked for like the rest. Claude Code and Codex are told
at launch, in their own configuration, that these two need no approval, and the CLI itself knows which tool
it calls. OpenCode is given no rule that asks for an MCP tool. Grok, Antigravity and Copilot are told nothing,
and the card shows when their CLI asks. ACP has no such setting. A request names its tool in a title only,
words meant for people: glm-acp-agent puts there the command its model wrote, and an MCP server of the
agent's own configuration may be called `sillage` too. An approval given on that could be one for something
else. The agent's own "for this session", where it has one, makes it one card a conversation.

### Message

Text, then images and files, then, when due, the instructions as a separate text block:

```
<sillage-context digest="…">
Context supplied by Sillage, not written by the user. It applies to the whole session.
Where it mentions the tools of the `sillage` server, it applies only if you can see them.
…
</sillage-context>
```

`RunnerContext.overviewParts()` returns the four texts apart, and `projectOverview()` stays their join,
byte for byte, for the built-in CLIs. The block holds the parts that are due:

| Part | Sent |
| --- | --- |
| Handoff, memory index | Once per native session |
| Instructions, platform description | When the digest of that part differs from the one last sent |

All of them are due again after a turn that emptied the context: a command the agent lists as `clear`,
`compact`, `compress` or `compress-fast` was sent, or the gauge fell below half of the most it had shown.
An agent that compacts by itself without `usage_update` goes unnoticed.

What goes with the message itself (its attached files, the sessions it names, the state of the project at a
start) follows the person's text in the same block, between the same marks without a digest: nothing Sillage
says is sent bare.

An import removes both from replayed messages: all that follows the first mark. `renderHandoffHeader` says
"after this block" for built-in CLIs; for an added agent it says where the text really is. It names an added
agent as people know it, removed ones included, since the thread and its details show that text: whoever builds
a handoff passes `addedAgents(db)` (`S/acp-agents/identities.ts`).

### Steering

A message sent into the running turn goes with `_session/steering`, to an agent that announced it:

| What happens | The message |
| --- | --- |
| `{ "outcome": "injected" }`, even once the turn has ended | Journaled as the person's, in the running turn. The delivery is over |
| `{ "outcome": "promptRequired" }`; no turn, or none any more; a command the agent listed | Not taken: it stays in the queue, or goes there, and opens the next turn |
| Any other answer, an error, none in 30 s, the process gone | Nobody can tell whether the agent has it: `409 steer_unacknowledged`, the cause in the log only. It waits in the queue as uncertain, and only the person sends it again. A later answer changes nothing |

It carries what goes with a message, not the instructions that are due: these wait for the next prompt.
What the agent says after its answer comes after the message in the thread, even read at the same time.

### Reopening fails

What the agent answered decides, after the servers that break it were left out:

| Answer | What happens |
| --- | --- |
| Sign-in | The message fails with `acp_sign_in_required`. The native ID is kept |
| Unknown session: `-32002`, or one of the recognised texts of [the first table](#what-agents-really-send) | A new native session receives the conversation so far |
| The agent announces neither `resume` nor `load` | The same |
| Any other error, an unreachable network included | The message fails with `acp_start_failed`. The ID is kept and the next message tries again. A person who does not want to wait hands the conversation off, as today |
| The process died or did not answer in time | The same: that is a failure, not a verdict |

Carrying over uses the mechanism of a [project move](session-project-transfer.md):
`RunnerContext.carryConversation()` writes the conversation's own `conversation_handoffs` row
(64,000 tokens, earlier handoffs included) and clears the digests. The native ID stays until the new
session has its own: one that does not open either loses nothing, and the next message starts from the
same point. The message being delivered is already journaled at that moment: the copy leaves it out,
by its ID, with the end of every turn in which nothing else was said, as when a delivery failed. The agent
then receives that message once. A position would not do: a message sent again was journaled the first time,
before what was said since. When nothing else was said, a new session opens silently; otherwise the notice
`acp_session_not_reopened` says that the conversation goes on in a new session, from a copy of its messages,
and keeps the former ID. The copy goes with the first message that takes instructions: when that one is a
command the agent listed, with the next.

An agent that reopens nothing is told the conversation at each start of its process, so a copy never holds
a former copy. Only what the journal does not have goes along: what the conversation continued, and what a
project move said. A move also wrote the thread it moved, which the copy gives once.

That context takes what the thread leaves of the budget, half of it at least, and is cut in its middle
rather than dropped: the agent may lack the tools to read it elsewhere. A first request stays whole while
the thread fits; otherwise it takes half of what is left at most, and is cut the same way. A handoff to
another agent refuses one beyond its whole budget: refused here, the conversation could not go on at all.
The copy holds finished messages, like every handoff: of a reply that a restart cut, the agent reads the
request, not the words already written.

### Automatic resume after a restart

Sillage resumes by itself the sessions a restart cut. For an added agent, `RestartResumeService` asks
first, before it writes its notice:

- turned off, removed, not installed, a secret missing, or known to need a sign-in: the session is
  **offered** to its owner with the reason `agent_unavailable`, and asking again repeats the question;
- the agent announces neither `resume` nor `load`: offered with `conversation_resent`, because
  resuming would send the whole conversation again without anyone asking;
- otherwise it is resumed like the others, under the same limits, and the rules above apply.

### Interrupt and stop

Interrupt is `session/cancel` and the shared 15 s watchdog. While a message still waits for an option
to be set or for its agent to start again, there is nothing to cancel: the turn ends at once as
interrupted, and the message is never sent. Stop closes the input and waits 2 s,
then SIGTERM, then SIGKILL at 5 s. On Linux and macOS the process is started `detached` and both
signals go to its group; once a signal was needed, stop waits for the group to be empty. If the
end of input was enough, nothing is signalled: a server the agent left running on purpose
survives. On Windows the first signal is `taskkill /T /F` at 5 s, since a plain kill orphans
children there. `requiresConfirmedExit` is true. The built-in CLIs keep the way they stop.

## Sign-in

An added agent uses its own sign-in, in the service account's real home, shared by the instance.
There are no per-person accounts: Sillage cannot know which folder of an unknown program holds
an identity.

`S/acp-agents/sign-in.ts` holds at most one attempt per agent, in memory, for 15 minutes. It does
not depend on the socket: a phone that leaves for the browser and comes back finds it again. It
does not use project terminals, which members see and which are stored. Once over, an attempt stays
readable for 15 minutes more, so that whoever comes back reads how it ended. Its program runs in an
empty folder of its own, deleted after it, and the agent's secrets are masked on the screen as in the
address. What is typed there and the code of an address pasted back are masked in the logs of a request
refused by its validation too.

The page reads, again and again, the method, the phase (`running`, `checking`, `done`, `failed`), the screen as
text, the address to open, the code to copy, and whether the address comes back to the loopback of this machine.

| Method | What happens |
| --- | --- |
| `terminal`, standard form | The agent's launch command and arguments, **followed by** the method's arguments, with its environment, in a private pty read by `TerminalScreen`. Exit 0 is followed by a check |
| `_meta['terminal-auth']` alone | The command and arguments it gives **replace** the agent's. A `.js`, `.mjs` or `.cjs` file runs through Node, which Windows needs. When both forms exist (kimi, pi-acp), the standard one is used |
| Agent method | `authenticate` in a process of its own. Its address comes from its stderr, from what it prints beside its frames, or from a URL elicitation. A loopback address is relayed with the checks of the Antigravity sign-in: exact origin, path, state |
| `env_var` | A field per variable, sent in `values`. A secret one is stored under the agent's own name (`ACP_GOOSE_OPENAI_API_KEY`) and `launch.env` receives the reference under the variable's real name; the others are kept in clear. A secret of that name that the agent no longer refers to, or that something else uses, is replaced only when `replaceSecrets` lists it, as in the form |
| None usable | `signInArgs`, asked for with an empty `methodId` and run like `terminal`, **in place of** all the arguments of the agent, those of the registry included; without them the page shows the agent's website and what it answered |

Success is only what a new check says. `authenticate` returning `{}` proves nothing, and neither does a
check for an agent that opens sessions without a key: the page then says "Saved. The first message
will tell whether it works", not "Signed in". So `proven` needs an agent that refused to **open** a session until then,
which is stored with its handshake (`openingRefused`): after a refused message, which glm sends from a
session that opened, its outcome is `sign_in` as well. It is of the definition that refused: one edited
during the attempt proves nothing. A key typed for an `env_var` method changes the definition too, but not the
agent, whose last answer is carried over: a wrong key that stops it before `initialize` leaves the methods, to
type another, and the right one is then proven. Even then the page says "Saved" of a key: kimi, which opens
nothing without one, opens a session with any.

The address shown is, of all those in the output, hyperlinks included, the one that looks most like a
sign-in (a `state`, a `user_code` or a `redirect_uri`, then its words), and the last of these; one of the
loopback only when there is no other. The code is one of the form `WDJB-MJHT`, or what follows the word "code".
Neither is read from a value the agent was given, which is masked first.

The check starts once the sign-in is over. One that was already running is waited for, not joined, and the
idle sessions are released, since both read the credentials when they started.

Large "Open the sign-in page" and "Copy the code" buttons come before the terminal view, so a phone never
has to select text in it. The code shows whether it was copied, plain HTTP included. Under the view, a field
sends an answer, then Enter apart from it, and gives the answer back when it did not leave; buttons send the
keys a menu takes. The address of the page says that the sign-in is open (`?sign-in=1`): the error of the
thread leads there, and a page loaded again comes back to the attempt. Closing its window leaves the attempt
going; only "Stop the sign-in" ends it.

## Registry

`S/acp-agents/registry.ts` fetches the registry when an administrator opens the page, keeps it an hour, and
once a day if a registry agent is there, to show an update badge: again an hour later when it did not
answer, and never when no such agent is there. Nothing is ever updated on its own. The request carries a
generic client name and nothing about the instance, and follows no redirection. The file is limited to 1 MB
(56 KB today) and 1,000 entries, and the page waits 15 s at most for it and its logos. An answer without one
readable entry counts as none: the stored copy stays, shown `stale`.

It is third-party input. An entry that does not validate is skipped, not the file: the ID like a slug, of
which the first entry wins; a name without a character nobody sees, and that its description, its authors and
its license lose (the fillers Unicode counts as letters or symbols included, so that no publisher is a blank),
each cut to one line of a bounded length; the version exact, `1.2.3` with the suffixes of semver, 64 characters
at most, since npm and uv would choose among `latest` or `1.x`, and take `1.0.0-a.tgz` for a file; addresses in
`https:`, kept as they are requested, so that a page shows the real host; npm packages as `name@version` and
Python ones as `name==version` or `name@version`, with the entry's own version and a name that cannot be read as
an option. The 46 entries of today pass.

An entry that is one of the six (`claude-acp`, `codex-acp`, `opencode`, `opencode-v2`, `grok-build`,
`antigravity-acp`, `github-copilot-cli`) is shown last, linked to that CLI's page, and cannot be added. One that
cannot be installed here says why: another platform, no `uv`, no `bzip2`, a command Sillage cannot tell.

`GET /api/acp-registry/:id/plan` is what the confirmation shows: the exact address, or the package and its index
as npm answers and as uv's variables name it, the authors, whether the registry vouches for the file, and the Node
the package asks for beside this one, a warning only since npm itself only warns. Its `fingerprint` stands for the
version, the authors and the way it installs. Every order sends it back, for an entry the registry vouches for
too, and is refused once the entry gives another one (`agent_registry_entry_changed`): the confirmation then
shows what it became, with nothing ticked.

An entry some agent already comes from is not added again (`agent_already_added`): a second tab, or a request
sent again after a lost answer, leads to its page. One that a removed agent came from, whatever its key, offers
to restore it (`agent_restorable`), as does a name whose slug a removed agent has. `asNew` asks for another key
in both cases.

`S/acp-agents/installer.ts` installs one agent at a time, in its own queue. The first possible
way wins:

1. **Binary whose digest the registry publishes.** The digest is checked before extraction. On a musl
   system, only a musl build is one.
2. **npm**, exact version, `--ignore-scripts`, in the installation's folder, its cache and its logs
   included. `npx` is never used, since it can download at launch. A dependency in a git repository is
   refused (`agent_package_refused`): `--git` and `--script-shell` name a folder, so that nothing of it
   can run before the refusal. npm leaves out an optional one that fails, without a word: `leftOut` names it.
3. **Binary without a digest**: only with `unverified`, the box somebody ticked for this very entry, asked
   again for every version (`agent_consent_required`). The computed digest is stored and shown. When the same
   version is downloaded again and its digest differs, the install stops with `agent_digest_changed` and both
   values; going on takes `acceptDigest` with the new one. Seven entries have none, wholly or for some platforms
   (cortex-code, corust-agent, cursor, devin, junie, stakpak, vtcode). Refusing them was the alternative: they
   are installed after an explicit confirmation instead, for each version, and their digest is compared
   afterwards.
4. **uv**, exact version, `uv tool install --no-build`, only if `uv` is present. Sillage does not
   install it. Tools, commands, cache and the interpreter it may download all go inside the
   installation's folder; the cache is deleted at the end.

**Which command of an npm package.** npx's own rule: the only target when all commands lead to one file,
otherwise the command named like the package without its scope, otherwise the entry is refused with that
reason. **How it runs** is read from the installed file at the end of the install, not assumed: a first line
decides, through this Node with the options it gives when it names Node, directly otherwise; without one,
through this Node for a JavaScript extension that is no native program. factory-droid's install script
replaces its JavaScript launcher with a native program.

**Install scripts are a second try, never a default.** The first install lists the packages that have one
(`hasInstallScript`); without any, nothing is offered. "Reinstall with them" names them, installs
into a new folder whose `package.json` allows exactly these `name@version` in `allowScripts`, with the very
command of the first try, then runs `npm rebuild --no-ignore-scripts` there: npm 12 runs the listed ones, npm
10 all of them. `--allow-scripts` is never passed: npm 12 refuses it there. Consent goes by these names: when
a dependency published since brings a script nobody read the name of, nothing runs and the refusal names all of
them (`agent_build_required`). The first installation of a version may need its scripts to start: when it does
worse than the one in place, the refusal names them too, and the next try can run them. No code of a git
repository runs in it either. The same second try exists for a uv agent
that needs a build: the first installs nothing and names what uv would have to build
(`agent_build_required`), the second builds whatever else turns out to need it, and records it.

**What a page can tell of it.** `installState` says what is downloaded, then the packages whose code runs, then
that the agent is checked. Why an installation failed is kept with the agent until the next one, a cancellation
excepted, and a restart does not lose it. A server that stops in the middle leaves `agent_install_interrupted`.

Formats are recognised from the first bytes, not from the address, which may end in a query
(muse-code): zip, tar.gz, tar.bz2 (through the system's `bzip2`, added to the Docker image), and
programs (ELF, Mach-O, PE, `#!`), written under the name `cmd` gives with the execute permission.
A compressed archive is read to its end, past the mark where `tar` stops: `bzip2`, still writing
the padding, would die of a closed pipe as of a damaged file.
A zip is read by the index at its end: a program that is a zip itself, or holds one, has marks of its own in
the middle, and a file whose size comes after it says where it ends nowhere else. Each file must have the size
and the checksum the index gives.
Extraction refuses absolute paths, `..`, links that leave the folder, more than
20,000 files and folders, those no entry names included, 600 MiB downloaded (muse-code weighs 575) or 2 GiB
extracted, and stops when less than 2 GiB stays free on the disk (`agent_disk_full`). An installation has half
an hour. What npm and uv say of their progress is redacted like their errors.
Downloads are HTTPS only, redirections included, and asked for uncompressed: an answer with another
`content-encoding` is refused, since its digest would be that of another file. `cmd` accepts `/` and `\` and
must stay inside the folder. musl entries are used on musl systems and never elsewhere.

An update installs beside the current version, runs a check, then switches. If the check is worse than the
current state, nothing switches and the page says why (`agent_update_refused`). Running sessions keep their
folder. The previous installation stays for "Go back".

An installation whose files are gone, as after a backup restored without them, is answered as none: the agent is
`not_installed` and its page installs it again. What was accepted for its file is not forgotten.

An installation without install scripts writes nothing in the home directory. Removing an agent deletes
Sillage's folder only. The confirmation says that the agent's own settings and sign-in files, in the home
directory, are left: most agents write some at their first check.

**Logos.** The registry's SVG is converted to path data (`AgentMark`) when the registry is read, since its
page shows every entry; the mark is stored with the version it was drawn for, drawn again when that changes,
and copied on install. An image that uses anything but plain shapes of one colour, or a value the schema refuses, gives
way to initials: `dirac` and `vtcode`, which hold text, and `fast-agent`, drawn with 289 dots. Round line
ends are lost, since a mark has no word for them. A logo hosted anywhere but beside the registry is not
asked for: that site would learn this server's address.
Third-party SVG is never stored nor served as such: a mark is printed in public benchmark pages, where
markup hidden in an attribute would come alive. An `<img>` would also draw a black logo on the dark
theme.

## Errors

| Code | HTTP | When | A member reads |
| --- | --- | --- | --- |
| `agent_not_found` | 404 | Unknown key, to start or in a setting | This agent does not exist on this server. |
| `agent_removed` | 409 | Tombstone | {agent} was removed from this server. Continue with another agent, or ask an administrator to add it back. |
| `agent_disabled` | 409 | Disabled | {agent} is turned off on this server. |
| `agent_not_installed` | 409 | Command or installation missing | {agent} is not installed on this server. |
| `agent_secret_missing` | 409 | Unresolved reference | {agent} is missing a setting. Ask an administrator. |
| `agent_builtin_only` | 400 | Guided review or welcome conversation | {agent} cannot be used here: Sillage cannot guarantee that it only reads. |
| `acp_sign_in_required` | journal | `-32000`, or a recognised sign-in answer | {agent} is not signed in. Ask an administrator. |
| `acp_protocol_unsupported` | journal | Version other than 1 | {agent} speaks a version of the protocol that Sillage does not support. |
| `acp_start_failed` | journal | Any other failure before the session opens | {agent} could not start. Try again, or ask an administrator. |
| `acp_turn_failed` | journal | The prompt was answered with an error | {agent} could not answer: {agent's own words, redacted} |
| `agent_busy` | 409 | Removal while the agent is used or being installed, going back during an installation, restoration while its folder is being deleted | |
| `agent_already_added` | 409 | An agent already comes from this registry entry, and `asNew` is not set | |
| `agent_restorable` | 409 | Same registry ID or slug as a removed agent, and `asNew` is not set | |
| `agent_secret_exists` | 409 | A secret of that name is stored and `replaceSecrets` does not list it | |
| `agent_command_unsupported`, `agent_secret_in_clear`, `agent_secret_in_args` | 400 | Save, test | |
| `steer_unacknowledged` | 409 | A message sent into the running turn got no answer Sillage knows | {agent} did not say whether it took the message. It waits in the queue. |
| `permission_choice_unavailable` | 400 | An answer to a permission that names none of the agent's choices, or several. The request stays open | The agent offers no such answer, and still waits. Its choices: {choices}. |
| `agent_registry_unavailable` | 502 | No answer and no stored copy | |
| `agent_registry_entry_unknown` | 404 | ID or version no longer listed | |
| `agent_registry_entry_changed` | 409 | The entry is no longer the one whose `fingerprint` was read | |
| `agent_consent_required` | 409 | No digest, and `unverified` is not set | |
| `agent_digest_mismatch`, `agent_digest_changed`, `agent_archive_refused`, `agent_package_refused`, `agent_build_required`, `agent_disk_full`, `agent_install_interrupted`, `agent_update_refused` | install state | Install | |
| `agent_sessions_unsupported` | 409 | Sessions to import, of an agent that does not both list and replay them | {agent} cannot list and reopen the sessions started outside Sillage. |
| `agent_no_previous_version`, `agent_sign_in_running`, `sign_in_callback_invalid` | 409, 409, 400 | As named | |
| `conversation_unreadable`, `schedule_unreadable`, `benchmark_unreadable` | 409 | A row this version cannot read | This conversation (scheduled task, benchmark) was saved by a newer version of Sillage. |
| `token_unreadable` | 403 | A token this version cannot read | This token was saved by a newer version of Sillage. |

The conversation journals the code and the member's sentence, nothing else, for every failure before
the session opens: a start error thrown by the runner, the tombstone or the service is an
`AgentStartError`, which `MessageDelivery` and the queue journal as it is, instead of `send_failed`
followed by the raw text. The process's death during a turn says that the agent stopped, without its
stderr. The cause is in `AcpAgentDto.failure`: the path tried, the secret's name, the agent's message
(`message`, then the text found in `data`, `data.message`, `data.details` or `data.error`) and the
last lines of stderr. An administrator who reads the conversation gets a link to it.

A sign-in answer is `-32000` really sent by the agent (`AcpClient` gives that code to an error that has
none), or an error whose text matches a tested list of phrases, or starts with `401` as the errors of the SDKs
of OpenAI and Anthropic do. A 401 told further in may be that of an MCP server, and "Invalid API key" alone that
of any service: they stay the agent's words. No error ever leads to another agent being started.

The `message` of an error is filled where it is made (`DomainError`): the journal, the MCP tools, the task API and
the logs read a sentence, and `params` serve the interface, which translates by code.

Notices: `acp_option_not_applied`, `acp_mcp_not_started`, `acp_tools_not_seen`,
`acp_session_not_reopened`.

## Interface

- **Settings › Agents › Other agents (ACP)** (`/settings/other-agents`, administrators): the list
  with state and update badges, "From the registry", "With a command". The path avoids the
  `acp-` prefix, which belongs to agents.
- **The registry** opens in a window: a search, then every entry by name, the built-in CLIs last. An entry
  that is here leads to its page; one that cannot be installed here says why. Choosing one opens the
  **confirmation**: publisher, version, exact address, who verifies the download, license, links, and the Node
  the package asks for when this one is not it. What gives a third party more than it had is a box of its own,
  never ticked beforehand, whose text says all that is agreed to: an unverified program with its publisher, its
  version and its address, a file that changed with both checksums, install scripts with their packages. A box
  whose text changes is empty again. The same window updates, tries again, reinstalls and restores; a removed
  agent whose entry is gone can be restored with a command.
- **`/settings/acp-<slug>`**, listed after the six for everyone. *General* (administrators): state,
  check and last failure, command, environment (with the withheld variables), sign-in, version, turn
  off, remove. For an agent of the registry, the version comes first: what is installed, its checksum and when
  it was accepted, its install scripts, what npm left out, the update, the installation on its way or why it
  failed, and the previous version. Its command is the registry's, shown apart from the arguments added to
  it, which are all its form edits. *Defaults* (everyone). No Accounts tab.
- **Dialogs** follow `SettingsKit` and the OpenCode provider dialogs. A secret field shows "Saved"
  and "Replace", never a value; replacing a secret something else uses names what uses it. "Check"
  runs before "Save" and reports one of four sentences. A refusal is said beside what it is about: the
  command and its arguments, the environment, otherwise the end of the form.

| Place | Added agents |
| --- | --- |
| Draft tiles, new session, handoff, card launch, schedules, automations, benchmarks | After the six, by name. Tiles wrap; long names are cut with a tooltip |
| Composer | `A/components/chat/cli-settings/acp.tsx`: model, effort, mode, then one group per other option. The mode is always visible, in the simplified composer too. A saved value that is no longer listed stays, marked "saved". Above it, that the agent is turned off or was removed, and it is then asked nothing; in a draft, also that its last check failed or asked for a sign-in, with the administrator's link to the cause |
| Sessions to resume, on the page of a new conversation | Offered by an agent that lists and replays them, for the project's folder. Not asked for when its last start failed, which is already said there; without a date when the agent gives none |
| MCP control | Shown like for the others; a server the agent cannot take is reported failed, one it has not confirmed is shown as given |
| Skills control | Skills picked by the person only. The agent has no channel to discover the library, so nothing says it does |
| Session lists, wall, search, history, exports, shared pages, notifications | Name and mark, removed agents included; an unknown key shows itself with a neutral mark |
| Messages between sessions | The sender's name, in the thread and in an export, where title, name and text replace the envelope. For the six, both stay as they were: the key in the thread, the envelope in an export |
| Filter | `cli:acp-goose` is valid by its form, so a saved filter survives a removal |
| API token editor | A separate group, off by default. A token without a policy says what it allows, its own added agent included |
| Consumption | One neutral series "Other agents"; the table gives names and "not reported", from `unreported` in the report: the added agents that completed turns in the range without a figure. The wall's "Today" names them too, and shows no zero when they alone worked |
| Usage window | "{agent} does not report its limits", never a word on how it is billed. Of an agent turned off or removed, the reason, and nothing is asked |
| Welcome conversation, first-run choice, guided review, quota limits | The six only; the server refuses the others for the first and the third |

`A/lib/agent-identities.ts` keeps names and marks from `/api/agents` in a synchronous store, so
that `agentLabel` works outside React, as exports and notifications need.

Strings live in `A/lib/i18n/`: `acp-settings-{en,fr}.ts`, `acp-sign-in-{en,fr}.ts`, `acp-registry-{en,fr}.ts`
and `acp-errors-{en,fr}.ts`, spread into the catalogs like `export-{en,fr}.ts`.

## Editions and systems

| | |
| --- | --- |
| Server, Linux | Sessions run in their own systemd scope with its memory limit, like the others |
| Docker | `bzip2` is in the image, `uv` is not: entries that need it say so. Installations are in the data volume; an agent's sign-in and settings are in its own folders of `/home/node`, which no volume keeps unless the owner mounts them |
| macOS | The process group is the only net at stop. Sillage does not remove the quarantine attribute: a refused binary shows the system's message |
| Windows | `.cmd` written by npm only. No process group: `taskkill /T`. A folder still open is deleted by the sweep of the next start |
| Desktop | The person is the administrator. npm agents run on the bundled Node, whose version the install plan compares. A loopback sign-in finishes by itself. A session cut by a restart is offered, as for every agent |

## Deliberately not supported

- ACP over HTTP or WebSocket; protocol versions other than 1.
- Several accounts per agent, per-person credentials, signing out from Sillage, quotas and usage
  limits.
- Client-side `fs` and `terminal`, side questions, compaction on request, plan review, background
  task control, dollar budgets, MCP reconnection. ACP offers no common way to do them.
- Native forks (`session/fork` is unstable): forks are portable.
- Guided reviews and the welcome conversation: their promise is a reader that cannot write.
- `npx` or `uvx` at launch, automatic updates, installing `uv`, registries other than the official
  one, shell command lines.
- Skills the agent finds by itself in Sillage's library: only those picked in the composer. Commands
  of a project before its first session with the agent.
- Trusting a folder in the agent's place: gemini's `GEMINI_CLI_TRUST_WORKSPACE` is a variable the
  administrator may set, and [the guide](guide/en/added-agents.md) says what it changes.
- Hiding an added agent for oneself: the administrator turns it off for everyone.
- Project owners adding agents: a command run by the service account is an administrator's decision.
- Declaring an ability by hand, or classing a mode as safe.

## Not yet verified

Three agents ran real turns, on Linux x64, on 25 and 26 December 2026: Kimi Code 2.11.0, goose 1.64.0 and Qwen
Code 0.31.1, all with kimi-k2.7-code, all installed by Sillage from the registry. The last run was on the code as it
is described here. Observed with the three: streaming, tools, a permission allowed once, always and refused, a Stop
during a command, an image, Sillage's MCP server started and one of its tools called, a session reopened with its
history, one it had lost carried over, a turn cut by a killed server and resumed, a wrong key, an address that
answers nothing, a session listed, imported and continued, one deleted by `session/delete`. With kimi and qwen, a
question by form, which goose does not have. With kimi alone, steering, which the two others do not announce. In
several of these turns 27 agents ran at once, around 500 MB each.

In the interface, on the same day: a permission of goose allowed on a desktop, one of qwen refused on a phone, and a
question of qwen shown, not answered there; goose installed again from its page after its folder had disappeared;
qwen updated from 0.31.0 to 0.31.1 while a turn ran, which ended on the former version, then brought back, its
conversation going on each time; kimi removed, its conversation still readable, then restored and continued.

Not observed with them:

- voice, `reply_session` and the task API answering a permission with the agent's own choices: only the scripted
  agent was answered that way;
- a permission of kimi for an edit, whose `diff` comes from its sources; the review of a plan by qwen, whose
  choices come from its sources too; what qwen writes for "Always Allow for user";
- the import of a session begun in the agent's own terminal: those imported had been begun by Sillage;
- the other answers to a steering.

For every other agent, these rest on the specification or on the scripted agent: streaming, tools,
permissions and cancellation of a real turn; steering, which pi-acp announces too; reopening a session that
has history; listing, importing and deleting one. For all: `usage` that counts a whole turn; a URL elicitation
from a real agent; whether cline, pi-acp and deepagents start their MCP servers at the first message; every real
sign-in; whether an option set by Sillage becomes the agent's own default. An agent that gives
again, after a restart, the start of an earlier message as a title is not recognised, unless Sillage's words are
in it.

On 25 December 2026, on Linux with npm 10.9 and uv 0.13, the installer put eleven entries in place, checked
them and removed them: gemini, glm-acp-agent, pi-acp and factory-droid, this one with its script too, from npm;
fast-agent and minion-code from uv; goose (`tar.bz2`), poolside and stakpak (`tar.gz`), junie (zip) and sigit
(a bare program). pi-acp opens no session without `pi` on the machine, and minion-code does not start with
the library its package lets uv choose. gemini answers without the scripts of its native modules; what it does
without them in a turn is not known. 31 of the 46 entries were only read, and no agent was run on macOS,
Windows, Desktop or musl: `test:acp-agents-ui` runs the scripted one on the Desktop profile, without Electron. A
zip of each of the 18 publishers that have one was opened, those for macOS and Windows included, and every file
compared by its checksum; none of the 139 addresses of programs answered with a `content-encoding`. The tests of
the installer pass with npm 10.9.8 and 12.2.3.

The same day, on a disposable server, glm-acp-agent 1.21.0 (npm), goose 1.63.0 (`tar.bz2`) and fast-agent
0.10.65 (uv) were installed, updated to 1.21.1, 1.64.0 and 0.10.66, brought back, brought forward and removed.
An install stopped half-way, and a server killed in the middle of an update of each, or of a first install of
sigit, left neither a folder nor a process, and the version in use stayed. The former versions were written
into the stored copy of the registry, and the updates came from the registry itself.
