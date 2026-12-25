# Agents added by the administrator (ACP)

An administrator can add any agent that speaks the **Agent Client Protocol** (ACP) over
stdio, without Sillage shipping an adapter for it: a command of the machine (executable,
arguments, environment), or an entry of the
[official ACP registry](https://cdn.agentclientprotocol.com/registry/v1/latest/registry.json).
Conversations, the board, automations, benchmarks, agent tools and the task API then use it
like any other agent.

The six built-in CLIs (Claude Code, Codex, OpenCode, Grok, Antigravity, Copilot) keep their
own integrations. Nothing in this document changes what they do, what `/api/agents` returns
for them, or any screen of an instance that has added no agent.

**Status: contract; steps A to H (lots 1 to 19) are built and reviewed, lots 20 to 22 are to do.** It
binds the lots at the end. Paths are shortened: `P/` is `packages/protocol/src/`, `D/` `packages/db/src/`,
`S/` `apps/server/src/`, `T/` `apps/server/test/`, `A/` `apps/web/src/`.

Five rules decide every point the text leaves open:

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

## What the probes established

Ten agents were driven on Linux x64 without an account and without a model turn: goose,
kimi-code, gemini, qwen-code, cline, pi-acp, glm-acp-agent, deepagents, fast-agent and
poolside. What they do differs from the specification often enough to decide several points.

| Observed | Consequence here |
| --- | --- |
| `initialize` takes 0.1 to 5.9 s; processes weigh 39 to 480 MB | 60 s for `initialize`. Listing agents never starts one: it reads a stored handshake |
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
| `session/load` accepts a session begun in another folder, and `session/list` without a filter returns every folder's (glm, kimi) | Sillage checks the folder itself before importing |
| Commands and skills of the project's folder appear in that session's list (glm, kimi) | A session's lists never become the instance's |
| Terminal sign-in comes in two forms: arguments to add (qwen, kimi, pi-acp), or a whole command (`_meta['terminal-auth']`, the only one of poolside). qwen gives the first only to a client that announces `auth.terminal`; to others, it only puts arguments in `_meta` | Both are kept, and are not launched the same way. The capability is announced in checks and sessions alike |
| Several agents accept a folder that does not exist | Sillage checks it first |
| `initialize` of kimi-code and pi-acp carries `_meta.steering.supported: true`, Copilot's convention | `_session/steering`, proved on a real turn of kimi-code: see [Steering](#steering) |

Kimi Code 2.11.0 was then driven through real turns, with kimi-k2.7-code, on Linux x64, on 25 December 2026.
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
| A wrong key opens a session, and fails the prompt with a sign-in error | As decided above: a session that opens proves no key |
| In its `default` mode it asks before Sillage's own `rename_session`, at the first message of every conversation | Asked like any other: see [What a permission shows](#what-a-permission-shows) |

Facts checked for this contract, in this repository or by experiment:

- A process started `detached` inside a systemd session scope keeps its group:
  `kill(-pid)` ended the leader and children that ignored SIGTERM, and left nothing in the scope.
- `readline` on Node 24 cuts a line at U+2028, which is legal inside JSON. The shared
  `AcpClient` therefore loses a frame that contains it (lot 2 fixes it for every ACP agent).
- `AcpClient` logs stderr and non-JSON lines itself, before any runner sees them.
- npm 10.9 ignores `--allow-scripts` and runs every install script unless `--ignore-scripts` is
  given. npm 12.2 runs none by default, **refuses that flag outside `-g`** (`EALLOWSCRIPTS`), and
  runs the packages listed in `allowScripts` of the folder's own `package.json`, which npm 10
  ignores. Both write `hasInstallScript` in `node_modules/.package-lock.json`.
- npm 10.9 runs code of a dependency in a git repository **whatever `--ignore-scripts` says**: its
  `prepare`, and the `git` its own `.npmrc` names. `--allow-git=none` only exists in npm 12, which
  refuses such a dependency by itself.
- uv 0.13 with `UV_TOOL_DIR`, `UV_TOOL_BIN_DIR`, `UV_PYTHON_INSTALL_DIR` and `UV_CACHE_DIR` inside
  one folder writes nothing in the home folder, interpreter (105 MB) included, and the tool still
  runs once the cache is deleted. Without them it leaves the interpreter in the home folder.
- `MessageDelivery` journals the user's message **before** it starts the agent. Code that reads the
  journal during a start finds the message being sent as its last item.
- `RunnerContext.projectOverview()` joins four texts: the handoff, the instructions, the memory
  index and the platform's description. The index changes with every `write_memory`, the handoff
  can weigh 64,000 tokens. Activity and cards travel in `sessionReferenceContext()`.
- An `error` event has one text for all its readers, and the event stream makes no difference
  between a member and an administrator.
- The lists of conversations, schedules, benchmarks and tokens parse each row strictly: one
  unreadable row fails the whole list today. They answer with a bare array.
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
name, vendor, description, website and mark, and **erases** its command, environment,
installation, handshake and last failure. Old conversations stay readable, edits included, and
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
than none. The context gauge is filled (`usage_update`); consumption shows "not reported by this
agent", never 0, until an agent has been measured on a real turn (lot 22).

## Types

All in `@sillage/protocol`. `P/events.ts`:

```ts
export const builtinAgentSchema = z.enum(['claude', 'codex', 'opencode', 'grok', 'antigravity', 'copilot'])
export type BuiltinAgent = z.infer<typeof builtinAgentSchema>

export const ACP_AGENT_KEY = /^acp-[a-z0-9][a-z0-9-]{0,39}$/
export type AcpAgentKey = `acp-${string}`
export type AgentKind = BuiltinAgent | AcpAgentKey

export const isAcpAgent = (agent: string): agent is AcpAgentKey => ACP_AGENT_KEY.test(agent)
/** Accepts both; an unknown value reports the built-in enum's own issue, unchanged. */
export const agentKindSchema: z.ZodType<AgentKind, z.ZodTypeDef, unknown>
```

`agentKindSchema` has no `.options`: a list of six that calls itself every agent is what must
not compile. Code that means the six uses `builtinAgentSchema.options`.

One new event, `agent_options.updated { options: AcpOption[] }`, journaled when the list or a
current value changed: it is what the composer of that conversation reads (19 KB at most in the
probes, cline's 302 models).

- Tables with one row per CLI become `Record<BuiltinAgent, …>`. Code that holds any agent asks
  a function: `staticCapabilities(agent)`, `effortFieldOf(agent)`, `effortOf`, `withEffort`,
  `permissionPosture`, `defaultConfigFor(agent)`, `agentDefaultOf(defaults, agent)`,
  `agentMarkOf(agent)`, `cliRelease(agent)` (null for an added agent). Any other table is read
  through `builtinRow(table, agent)`, `undefined` for an agent that is not one of the six: the caller
  says what holds then.
- `withPermissionChoice`, `welcomeConfig` and `reviewConfig` take the configuration of a built-in
  agent, so that each caller has to refuse the others.
- `AGENT_LABELS` and `AGENT_META` are no longer exported by the web app. JSX renders `undefined` as
  nothing, so an indexed read would fail silently. `agentLabel(agent)` and `agentMeta(agent)`
  replace them; `useAgentList()` gives the agents a person can choose.
- `T/agent-name-comparisons.test.ts` keeps the six names and also reports `isAcpAgent(`,
  `isAcpConfig(` (the same question asked of a configuration) and the literal `'acp-'` outside
  `S/agents/`, `S/acp-agents/` and `P/`, with the same allowlist.

`P/agent-config.ts`:

```ts
export const acpConfigSchema = z.object({
  agent: z.custom<AcpAgentKey>((value) => typeof value === 'string' && isAcpAgent(value)),
  /** All three: '' (`CLI_DEFAULT`) lets the agent decide. */
  model: z.string().default(''),
  effort: z.string().default(''),
  mode: z.string().default(''),
  /** The agent's other options, by option ID. */
  options: z.record(z.union([z.string(), z.boolean()])).default({}),
  additionalDirectories: z.array(z.string()).default([]),
  mcpServers: z.array(z.string()).default([]),
  sillageMcp: sillageMcpSchema,
  skillLibrary: skillLibrarySchema,
})
export type AcpAgentConfig = z.infer<typeof acpConfigSchema>
```

`agentConfigSchema` chooses the branch from `agent` and passes the discriminated union's issues
through as they are: messages for the six stay byte-identical. A plain `z.union` would replace
them with "Invalid input".

`agentRecord(builtin, added)` reads the per-agent settings (`agentDefaults`, project defaults,
`composerLayout`): the fields of the six, then an entry per added agent. A broken `acp-*` entry, or
one filed under another agent's key, is dropped alone; without added agents the stored JSON is
byte-identical. `serializeProjectDefaults` keeps a preset as soon as **any** entry is set, not one of
six named fields. `hiddenAgents` and `welcomeAgent` stay limited to the six.

`P/acp-agents.ts` holds everything specific:

```ts
/** Node refuses to start a program with a null character in its command line or its environment. */
const processText = (text: z.ZodString) => text.refine((value) => !value.includes('\0'), { message: 'Remove the null character.' })

export const acpLaunchSchema = z.object({
  /** Name looked up on the PATH, or absolute path. Empty for a registry agent, whose installation knows it. */
  command: processText(z.string().trim().max(4096)),
  /** Registry agent: added after the registry's own arguments. */
  args: z.array(processText(z.string().max(4096))).max(100).default([]),
  /** Plain text, or exactly one `{{secret.NAME}}`. */
  env: z.record(envNameSchema, envValueSchema).default({}),
  /** Names passed through from the server's environment although they look like secrets; also to the installer. */
  passEnv: z.array(envNameSchema).max(50).default([]),
  /** Lets `gh` act with the project's git access. Git itself never needs it. */
  githubToken: z.boolean().default(false),
  /** For an agent whose only sign-in is a command of its own (`goose configure`): replaces `args`. */
  signInArgs: z.array(processText(z.string().max(4096))).max(50).nullable().default(null),
}).strict()

export interface AcpInstalledVersion {
  version: string
  distribution: 'binary' | 'npx' | 'uvx'
  /** `<key>/<random ID>`, relative to `paths.acpAgents`. Never contains a string of the registry. */
  directory: string
  command: string
  /** Through this Node, or as it is: read from the installed file, not guessed from the registry. */
  run: 'node' | 'direct'
  /** Options the first line of that file gives Node; empty for a program run as it is. */
  nodeArgs: string[]
  args: string[]
  env: Record<string, string>
  /** Digest computed on the downloaded file; null for npm and uv, which verify their own. */
  sha256: string | null
  /** The registry published that digest and it matched. */
  verified: boolean
  consent: { userId: string; at: number } | null
  /** Packages that have an install script, as `name@version`; empty hides the second try. */
  scripts: { packages: string[]; ran: boolean }
}
export interface AcpInstall {
  registryId: string
  /** Null until a first installation succeeds: the entry it comes from is known all the same. */
  current: AcpInstalledVersion | null
  /** Kept for "Go back". */
  previous: AcpInstalledVersion | null
}

export interface AcpHandshake {
  /** Definition (`acp_agents.revision`) that answered. */
  revision: number
  at: number
  outcome: 'ready' | 'sign_in' | 'protocol' | 'failed'
  /** The last answer that worked, kept through a later failure. */
  agent: { name: string; title: string | null; version: string } | null
  capabilities: AcpAgentAbilities | null
  authMethods: AcpAuthMethod[]
  /** Written by a check only: the empty folder, nothing set. A session never adds to them. */
  options: AcpOption[]
  commands: SlashCommandDto[]
}
export type AcpCheckStage = 'command' | 'start' | 'initialize' | 'session'
/** The last failure before a session opened, redacted; erased by the next success. Administrators only. */
export interface AcpFailure { at: number; code: string; stage: AcpCheckStage; message: string; stderr: string }

export interface AcpAgentAbilities {
  load: boolean; resume: boolean; list: boolean; deleteSession: boolean; systemPrompt: boolean
  image: boolean; embeddedContext: boolean; additionalDirectories: boolean
  mcpHttp: boolean; mcpSse: boolean; steering: boolean
}
export interface AcpOption {
  id: string
  /** What `config` field it maps to; `other` goes in `config.options`. */
  role: 'model' | 'effort' | 'mode' | 'other'
  /** Where it was read, which decides the call that sets it and whether its answer can be read back. */
  source: 'config' | 'legacy-mode' | 'legacy-model'
  name: string
  description: string | null
  type: 'select' | 'boolean'
  current: string | boolean
  choices: { value: string; name: string; description: string | null; group: string | null }[]
}
export interface AcpAuthMethod {
  id: string; name: string; description: string | null
  kind: 'agent' | 'terminal' | 'env'
  /** `env` only: the variables to fill, and where to get them (`https:` only). */
  variables: { name: string; label: string | null; secret: boolean; optional: boolean }[]
  link: string | null
}
```

The arguments, command and environment of a `terminal` method are stored beside the handshake
(`AcpSignInForm`, server side) and never travel in a DTO.

`PermissionPosture` gains `'unknown'` and `isPermissiveConfig` is true for it.
`AgentAvailabilityDto.preferredVersion` becomes `string | null`, null only for an added agent.
`RestartResumeReason` gains `'agent_unavailable'` and `'conversation_resent'`.

`AgentMark` gets a schema, since a mark is no longer a constant: `d` limited to path letters,
digits, spaces and `.,+-`; `viewBox` four numbers; `color` hexadecimal; at most 200 paths and
64 KB. `paths` entries gain optional `strokeWidth` and `fillRule`: 6 of the registry's 46 logos are
drawn with strokes. It is validated on install and again when a row is read, and `agentMarkSvg`
escapes every attribute; the output for the six is unchanged.

## Storage

One migration, additive only, **numbered after `main`'s last one** (`0106` today: `main` has
used `0105` for `restart_resumes`). Migrations being applied by date, two rules hold until the
branch is merged: the migration is deleted and generated again after every rebase that brings one,
and no branch build opens a database that matters.

`D/schema.ts`:

```ts
export const acpAgents = sqliteTable('acp_agents', {
  key: text('key').primaryKey(),
  name: text('name').notNull(),
  source: text('source', { enum: ['command', 'registry'] }).notNull(),
  enabled: integer('enabled', { mode: 'boolean' }).notNull().default(true),
  /** JSON `AcpLaunch`; '{}' once removed. */
  launch: text('launch').notNull(),
  /** JSON `AcpInstall`; registry agents only. */
  install: text('install'),
  /** JSON `AcpHandshake` and its sign-in forms; null until the first check. */
  handshake: text('handshake'),
  /** JSON `AcpFailure`. */
  failure: text('failure'),
  vendor: text('vendor'),
  description: text('description'),
  website: text('website'),
  /** JSON `AgentMark`; null shows initials. */
  mark: text('mark'),
  /** Raised by any change of what is launched; a handshake of another revision is stale. */
  revision: integer('revision').notNull().default(1),
  createdAt: timestamp('created_at').notNull(),
  updatedAt: timestamp('updated_at').notNull(),
  removedAt: timestamp('removed_at'),
})
```

`conversations` gains `instructions_sent text`: JSON, the digest of each part this native session
received (null: nothing). It is cleared wherever `agent_session_id` is.

No foreign key links conversations to `acp_agents`: a tombstone replaces it, and an imported or
restored database must open without it. Each JSON column is parsed per row; an unreadable one
makes that agent `check_failed` and leaves the others alone.

**Going back to an older Sillage.** A release published before this work fails whole lists when it
meets an `acp-*` row (conversations, schedules, benchmarks, tokens), and nothing here can repair
it afterwards. Lots 1 to 4 make every list and every page tolerant without adding anything visible:
they should ship in a release of their own first, and the release notes must name it as the oldest
version able to reopen the database. Refusing to start on a newer schema was rejected: it turns
one unreadable conversation into an instance that does not start.

That release rewrites settings without what it cannot name, as any older version does. The first
setting an account saves on it drops its defaults, its composer layout and its answered offer for added
agents; the first preset saved in a project drops the presets of added agents. Nothing is lost for the
built-in CLIs, and an added agent then starts from its own defaults again.

## Files and directories

| Path | Content |
| --- | --- |
| `<data>/acp-agents/<key>/<random ID>/` | One installation. `.complete`, written last, makes it valid |
| `<data>/acp-agents/.check/<key>/` | Empty folder, mode 0700, in which checks open their session |
| `<data>/acp-agents/registry.json` | Last accepted registry, with its date |

`Paths` gains `acpAgents`. Every installation has a folder of its own, a second one of the same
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
  returns a tombstone adapter for a removed, disabled or unknown key. Until then, a key without an
  adapter answers `agent_not_found`.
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
- `CliBinary` gains a subclass that resolves the file and never runs `--version`: many agents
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
  start, a queued message, background work, a check, an install or a sign-in. Otherwise the idle processes
  are stopped, **their exit is awaited**, and only then the row is emptied and the folder deleted. A
  message sent during that wait, a few seconds at most, gets the refusal of a CLI being updated
  (`cli_updating`). Secrets created for this agent alone go with it: those it refers to under its own prefix
  (`ACP_GOOSE_…`, see below) that no other agent nor MCP server refers to. The agent cannot be restored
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

`isSensitiveName` is a rule of its own in `P/acp-agents.ts`, so that the MCP one does not move. A name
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

Admin routes use `requireAdmin`. Errors follow `{ error: { code, message, params } }`.

### What everyone reads

`GET /api/agents` keeps each built-in entry as it is and appends the added agents:

```ts
interface AgentAvailabilityDto {
  /* … unchanged … */
  custom?: {
    label: string; vendor: string | null; description: string | null
    mark: AgentMark | null; source: 'command' | 'registry'
    state: 'ready' | 'unchecked' | 'installing' | 'not_installed' | 'not_found'
         | 'sign_in_required' | 'check_failed' | 'disabled'
    /** From the handshake; null before the first one. */
    abilities: { image: boolean; embeddedContext: boolean; additionalDirectories: boolean } | null
  }
}
interface AgentAvailabilityListDto {
  agents: AgentAvailabilityDto[]
  /** Removed agents that conversations still name; absent when there is none. */
  retired?: { agent: AcpAgentKey; label: string; vendor: string | null; mark: AgentMark | null }[]
}
```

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
| `POST /api/acp-agents` | `CreateAcpAgentBody` | `201 { agent }`; `202 { agent }` when an install starts; `409 agent_restorable`; `409 agent_secret_exists` |
| `PATCH /api/acp-agents/:key` | `{ name?, enabled?, launch?, secrets?, replaceSecrets? }` | `{ agent }`; `409 agent_secret_exists` |
| `DELETE /api/acp-agents/:key` | | `204`; `409 agent_busy` with the number of running turns |
| `POST /api/acp-agents/:key/restore` | `CreateAcpAgentBody` | as creation, with the old key |
| `POST /api/acp-agents/test` | `{ launch, secrets? }` | `AcpCheckDto` |
| `POST /api/acp-agents/:key/check` | | `AcpCheckDto`; the handshake is stored |
| `POST /api/acp-agents/:key/install` | `{ version, unverified?, acceptDigest?, scripts? }` | `202 CliInstallStateDto` |
| `DELETE /api/acp-agents/:key/install` | | `204`; cancels a waiting or running install |
| `POST /api/acp-agents/:key/rollback` | | `{ agent }`; `409 agent_no_previous_version` |
| `GET /api/acp-registry` | `?refresh=1` | `AcpRegistryDto` |
| `GET /api/acp-registry/:id/plan` | | `AcpInstallPlanDto`: what the confirmation shows |
| `GET /api/acp-agents/:key/sign-in` | | `AcpSignInDto \| null` |
| `POST /api/acp-agents/:key/sign-in` | `{ methodId, values?, replaceSecrets?, columns?, rows? }` | `201 AcpSignInDto`; `409 agent_sign_in_running`; `409 agent_secret_exists` |
| `POST /api/acp-agents/:key/sign-in/input` | `{ data }` or `{ columns, rows }` | `204` |
| `POST /api/acp-agents/:key/sign-in/callback` | `{ url }` | `204`; `400 sign_in_callback_invalid` |
| `DELETE /api/acp-agents/:key/sign-in?startedAt=…` | | `204`. Ends the attempt that began then, which whoever asks was shown, and no other |

```ts
const createAcpAgentBodySchema = z.discriminatedUnion('source', [
  z.object({
    source: z.literal('command'), name: agentNameSchema, launch: acpLaunchSchema,
    secrets: secretValuesSchema, replaceSecrets: secretNamesSchema, asNew: z.boolean().default(false),
  }).strict(),
  z.object({
    source: z.literal('registry'), registryId: z.string(), version: z.string(),
    name: agentNameSchema.optional(), launch: acpLaunchSchema.partial().default({}),
    secrets: secretValuesSchema, replaceSecrets: secretNamesSchema,
    unverified: z.boolean().default(false), asNew: z.boolean().default(false),
  }).strict(),
])
// agentNameSchema: trimmed, 1 to 60 characters. secretValuesSchema: z.record(secretNameSchema, processText(z.string().min(1))).default({})
// secretNamesSchema: z.array(secretNameSchema).default([])

interface AcpAgentDto {
  key: AcpAgentKey; name: string; source: 'command' | 'registry'; enabled: boolean
  state: NonNullable<AgentAvailabilityDto['custom']>['state']
  /** `env` holds references, never what they resolve to. */
  launch: AcpLaunch
  /** Names of the server's variables that look like secrets and are not passed. */
  withheldEnv: string[]
  resolvedPath: string | null
  missingSecrets: string[]
  install: AcpInstall | null
  installState: CliInstallStateDto
  update: { version: string } | null
  handshake: AcpHandshake | null
  failure: AcpFailure | null
  vendor: string | null; description: string | null; website: string | null; mark: AgentMark | null
  runningTurns: number
  createdAt: number; updatedAt: number
}
interface AcpRemovedAgentDto {
  key: AcpAgentKey; name: string; source: 'command' | 'registry'; removedAt: number
  /** What restoring would make live again. Counts only: tokens belong to other people too. */
  conversations: number; tokens: number; schedules: number
}
type AcpCheckDto =
  | { outcome: 'ready'; ms: number; handshake: AcpHandshake }
  | { outcome: 'sign_in'; ms: number; handshake: AcpHandshake }
  | { outcome: 'protocol'; ms: number; offered: number | null }
  | { outcome: 'failed'; ms: number; failure: AcpFailure }
```

A check runs `initialize` then `session/new` in the empty folder, with no MCP server and **never a
prompt**, so it costs nothing. A failed check is a `200`: the request did what was asked. If the
agent announces `sessionCapabilities.delete`, the check deletes the session it opened, and only
that one. "Ready" means a session opens; the page says that the first message is the real proof.

`POST /test` stores nothing, secrets included, and refuses what a save refuses. `PATCH` replaces `launch`
as a whole. Two administrators editing the same agent: the last save wins, as elsewhere in the settings.

### Sessions begun outside Sillage

`GET /api/projects/:id/agent-sessions/:agent` and
`POST /api/projects/:id/agent-sessions/:agent/:sessionId/import`, same shapes as the built-in
routes, for `acp-*` keys only. The built-in routes keep their paths. They exist when the agent
announces both `session/list` and `loadSession`; `409 agent_sessions_unsupported` otherwise.

The guarantee is the built-in one: import **lists again** rather than trusting the ID. The project's
folder is sent as a filter, but only rows whose own `cwd` resolves to that folder are kept,
whatever the agent did with the filter; a row without one is dropped. An ID outside that list is
refused before any `session/load`, which agents accept from any folder.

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

## Runner

`S/agents/acp/generic/`: `adapter.ts`, `binary.ts`, `launch-env.ts`, `redact.ts`, `handshake.ts`,
`options.ts`, `runner.ts`, `prompt.ts`, `tools.ts`, `questions.ts`, `continuity.ts`,
`sessions.ts`. `rawFormat` is `acp@v1`; an event made from a native frame keeps it in `raw`.

### Start

1. The working folder exists. `RunnerPool` already refuses a missing one with a clear message;
   several agents would accept it and work nowhere.
2. Resolve the command, build the environment, start the process.
3. `initialize`, 60 s. An answered `protocolVersion` other than 1 stops with
   `acp_protocol_unsupported`.
4. Open the session: `session/resume` if announced, else `session/load` with its replay
   dropped, else `session/new`, 60 s per call. Updates received before the session ID is known are
   held, then applied if they carry it.
5. Apply the options, store identity and abilities, journal the options and commands of this session,
   emit `session.started`.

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
`session.notices` and `session.compaction` wait until they are handled.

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
| `tool_call`, `tool_call_update` | Tool row. Canonical name from `kind`: read `Read`, edit `Edit`, execute `Bash`, search `Grep`, fetch `WebFetch`, otherwise the agent's title. The first name shown stays: a later title is a sentence about the call. Its title, unless it is only the name of the tool, and its locations are always shown. `delete`, `move`, `think` and `switch_mode` are never given another tool's name. The end of a turn closes its calls: what comes later of one, or of a new one, goes to the debug log |
| `content` of type `diff` | `file.edited`, marked partial when it is an excerpt |
| `plan`, `plan_update`, `plan_removed` | Plan card. A status ACP does not define counts as `pending` |
| `available_commands_update` | Command list of this conversation; journaled when it changes |
| `config_option_update`, `current_mode_update` | `agent_options.updated`, and the conversation's configuration follows a change; an echo of what was just set is not one |
| `session_info_update` | Title suggestion, used only when neither a person nor an agent set one. One that repeats the start of the first or the last message sent, or holds a text of Sillage's, is ignored |
| `usage_update` | Context gauge. `cost` is not read |
| Any other update | One debug log per kind, nothing in the thread |
| `session/request_permission` | Permission card with the agent's own options, and what the call [is about](#what-a-permission-shows). "Allow once" never selects an `allow_always` option. Options without a text ID, name and kind are left out; with none left, the answer is `cancelled`. With two of a kind, a question card offers the agent's own options, since a button would choose between them for the person |
| `elicitation/create`, form | Question card when every field is a choice, form card otherwise |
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
its title, its arguments, its places. A change told earlier stays what is asked, unless the request comes with
arguments that are neither the former ones nor those the change shows: the agent then asks for something else.
What comes after the first of the three is told in the line under the title, a command repeated in a text left
out. Nothing is taken from another call, nor worked out from a title. When there is only a title, `input` is
`null` and the card says that the agent did not say anything more: the built-in CLIs never send `null`, and
their cards did not change.

Whoever approves reads it all, or reads that some is missing. Beyond 20,000 characters, 500 for the title and
the line, the text ends with the number of characters cut; a title that long also goes in the card's text when
there are no arguments. A character nobody sees, or one that turns the order of the others around, is written
as `\u{202e}`.

The question card of an agent that gives two options of a kind has the same words in one text, `subject`
(`P/events.ts`); two options of one name are told apart by their IDs. `read_session` gives that text to a
session that answers for another, and the title and line of a permission, of an added agent only. Voice mode
says the title, then what it is about and the line, cut at 160 characters with "The rest is on the screen"; a
change is only said to be there. For the built-in CLIs, the line still stands for the call.

Sillage's own `rename_session` and `set_topic` are asked for like the rest. Claude Code and Codex are told
at launch, in their own configuration, that these two need no approval, and the CLI itself knows which tool
it calls. OpenCode is given no rule that asks for an MCP tool. Grok, Antigravity and Copilot are told nothing,
and the card shows when their CLI asks. ACP has no such setting. A request names its tool in a title only,
words meant for people: glm-acp-agent puts there the command its model wrote, and an MCP server of the
agent's own configuration may be called `sillage` too. An approval given on that could be one for something
else. The agent's own "for this session" makes it one card a conversation.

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

Import removes both from replayed messages. `renderHandoffHeader` says "after this block"
for built-in CLIs; for an added agent it says where the text really is. It names an added agent as
people know it, removed ones included, since the thread and its details show that text: whoever
builds a handoff passes `addedAgents(db)` (`S/acp-agents/identities.ts`).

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
| Unknown session: `-32002`, or one of the recognised texts of the first table | A new native session receives the conversation so far |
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

`main` resumes by itself the sessions a restart cut. For an added agent, `RestartResumeService` asks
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

```ts
interface AcpSignInDto {
  methodId: string
  phase: 'running' | 'checking' | 'done' | 'failed'
  /** `done` only. False when the agent already opened sessions before, or changed meanwhile: nothing proves the key yet. */
  proven: boolean
  /** `terminal` only: the current screen as text, never journaled nor logged. */
  screen: { rows: string[]; columns: number } | null
  /** Found in the output, the address to open. */
  url: string | null
  /** A code to copy, when the output shows one. */
  code: string | null
  /** The address returns to this machine's loopback: from another device, paste it back. */
  callback: boolean
  error: string | null
  startedAt: number
  expiresAt: number
}
```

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
which the first entry wins; a name without a character nobody sees; the version exact, `1.2.3` with the
suffixes of semver, 64 characters at most, since npm and uv would choose among `latest` or `1.x`, and take
`1.0.0-a.tgz` for a file; addresses in `https:`; npm packages as `name@version` and Python ones as
`name==version` or `name@version`, with the entry's own version and a name that cannot be read as an option. The
46 entries of today pass.

```ts
interface AcpRegistryDto {
  fetchedAt: number
  /** The network failed and this is the stored copy. */
  stale: boolean
  entries: {
    id: string; name: string; version: string; description: string
    authors: string[]; license: string | null; website: string | null; repository: string | null
    mark: AgentMark | null
    /** This entry is one of the six: shown last, linked to that agent's page, not addable. */
    builtin: BuiltinAgent | null
    installed: AcpAgentKey | null
    /** What would be installed here, or why nothing can be. `verified` is false when an install needs consent. */
    distribution: { kind: 'binary' | 'npx' | 'uvx'; verified: boolean } | null
    unavailable: 'platform' | 'uv_missing' | 'bzip2_missing' | 'command_unsupported' | null
  }[]
}
interface AcpInstallPlanDto {
  version: string; kind: 'binary' | 'npx' | 'uvx'; verified: boolean
  /** Exact download address, or package name and its index, as npm answers and as uv's variables name it. */
  from: string
  authors: string[]
  /** Read from the package's own manifest. A warning, not a refusal: npm itself only warns. */
  node: { required: string; present: string } | null
}
```

Built-in duplicates are `claude-acp`, `codex-acp`, `opencode`, `opencode-v2`, `grok-build`,
`antigravity-acp` and `github-copilot-cli`.

`S/acp-agents/installer.ts` installs one agent at a time, in its own queue. The first possible
way wins:

1. **Binary whose digest the registry publishes.** The digest is checked before extraction. On a musl
   system, only a musl build is one.
2. **npm**, exact version, `--ignore-scripts`, in the installation's folder, its cache and its logs
   included. `npx` is never used, since it can download at launch. A dependency in a git repository is
   refused (`agent_package_refused`): `--git` and `--script-shell` name a folder, so that nothing of it
   can run before the refusal. npm leaves out an optional one that fails, without a word: it is then missing.
3. **Binary without a digest**: only with `unverified: true`, asked again for every version. The
   computed digest is stored and shown. When the same version is downloaded again and its digest
   differs, the install stops with `agent_digest_changed` and both values; going on takes
   `acceptDigest` with the new one. Seven entries have none, wholly or for some platforms.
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
(`hasInstallScript`); without any, nothing is offered. "Reinstall with install scripts" names them, installs
into a new folder whose `package.json` allows exactly these `name@version` in `allowScripts`, with the very
command of the first try, then runs `npm rebuild --no-ignore-scripts` there: npm 12 runs the listed ones, npm
10 all of them, which are the same. `--allow-scripts` is never passed: npm 12 refuses it there. The second try
starts from the lock file of the first, so that a dependency published since does not bring a script nobody
read the name of, and no code of a git repository runs in it either. The same second try exists for a uv agent
that needs a build: the first installs nothing and names what uv would have to build
(`agent_build_required`), the second builds whatever else turns out to need it, and records it.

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
| `agent_restorable` | 409 | Same registry ID or slug as a removed agent | |
| `agent_secret_exists` | 409 | A secret of that name is stored and `replaceSecrets` does not list it | |
| `agent_command_unsupported`, `agent_secret_in_clear`, `agent_secret_in_args` | 400 | Save, test | |
| `steer_unacknowledged` | 409 | A message sent into the running turn got no answer Sillage knows | {agent} did not say whether it took the message. It waits in the queue. |
| `agent_registry_unavailable` | 502 | No answer and no stored copy | |
| `agent_registry_entry_unknown` | 404 | ID or version no longer listed | |
| `agent_consent_required` | 409 | No digest and `unverified` false | |
| `agent_digest_mismatch`, `agent_digest_changed`, `agent_archive_refused`, `agent_package_refused`, `agent_build_required`, `agent_disk_full`, `agent_update_refused` | install state | Install | |
| `agent_no_previous_version`, `agent_sign_in_running`, `sign_in_callback_invalid`, `agent_sessions_unsupported` | 409, 400 | As named | |
| `conversation_unreadable`, `schedule_unreadable`, `benchmark_unreadable` | 409 | Lot 1 | This conversation (scheduled task, benchmark) was saved by a newer version of Sillage. |
| `token_unreadable` | 403 | Lot 1 | This token was saved by a newer version of Sillage. |

The conversation journals the code and the member's sentence, nothing else, for every failure before
the session opens: a start error thrown by the runner, the tombstone or the service is an
`AgentStartError`, which `MessageDelivery` and the queue journal as it is, instead of `send_failed`
followed by the raw text. The process's death during a turn says that the agent stopped, without its
stderr. The cause is in `AcpAgentDto.failure`: the path tried, the secret's name, the agent's message
(`message`, then the text found in `data`, `data.message`, `data.details` or `data.error`) and the
last lines of stderr. An administrator who reads the conversation gets a link to it.

A sign-in answer is `-32000` really sent by the agent (`AcpClient` gives that code to an error that has
none), or an error whose text matches a tested list of phrases. No error ever leads to another agent
being started.

Notices: `acp_option_not_applied`, `acp_mcp_not_started`, `acp_tools_not_seen`,
`acp_session_not_reopened`.

## Interface

An instance without added agents shows one new thing: an entry in the administrator's settings.

- **Settings › Agents › Other agents (ACP)** (`/settings/other-agents`, administrators): the list
  with state and update badges, "Add from the registry", "Add a command". The path avoids the
  `acp-` prefix, which belongs to agents.
- **`/settings/acp-<slug>`**, listed after the six for everyone. *General* (administrators): state,
  check and last failure, command, environment (with the withheld variables), sign-in, version, turn
  off, remove. *Defaults* (everyone). No Accounts tab.
- **Dialogs** follow `SettingsKit` and the OpenCode provider dialogs. A secret field shows "Saved"
  and "Replace", never a value; replacing a secret something else uses names what uses it. "Check"
  runs before "Save" and reports one of four sentences. A refusal is said beside what it is about: the
  command and its arguments, the environment, otherwise the end of the form.

| Place | Added agents |
| --- | --- |
| Draft tiles, new session, handoff, card launch, schedules, automations, benchmarks | After the six, by name. Tiles wrap; long names are cut with a tooltip |
| Composer | `A/components/chat/cli-settings/acp.tsx`: model, effort, mode, then one group per other option. The mode is always visible, in the simplified composer too. A saved value that is no longer listed stays, marked "saved". Above it, that the agent is turned off or was removed, and it is then asked nothing; in a draft, also that its last check failed or asked for a sign-in, with the administrator's link to the cause |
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
and `acp-errors-{en,fr}.ts`, spread into the catalogs like `export-{en,fr}.ts`. Both languages
land together.

## Editions and systems

| | |
| --- | --- |
| Server, Linux | Sessions run in their own systemd scope with its memory limit, like the others |
| Docker | `bzip2` added. No `uv`: entries that need it say so. An agent's sign-in lives in its own home folder: the guide says which volume keeps it |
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
  administrator may set, and the guide says what it changes.
- Hiding an added agent for oneself: the administrator turns it off for everyone.
- Project owners adding agents: a command run by the service account is an administrator's decision.
- Declaring an ability by hand, or classing a mode as safe.

## Not yet verified

Kimi Code 2.11.0 is the only agent that ran real turns (Linux x64, 25 December 2026). With it were observed:
streaming, `Read`, `Edit` and `Bash`, a permission allowed once, for the session and refused, a Stop during a
command, a form elicitation, an image, Sillage's MCP server started before the first prompt, a session
reopened with its history, one it had lost carried over, a wrong key, and a steered message. Not with it:
a permission for an edit, whose `diff` comes from its sources, and the other answers to a steering.

For every other agent, these rest on the specification or on the scripted agent: streaming, tools,
permissions and cancellation of a real turn; steering, which pi-acp announces too; reopening a session that
has history. For all: `usage`, which Kimi does not give; `session/delete`; a URL elicitation from a real
agent; whether cline, pi-acp and deepagents start their MCP servers at the first message; every real
sign-in; whether an option set by Sillage becomes the agent's own default. An agent that gives again, after
a restart, the start of an earlier message as a title is not recognised, unless Sillage's words are in it.

On 25 December 2026, on Linux with npm 10.9 and uv 0.13, the installer put eleven entries in place, checked
them and removed them: gemini, glm-acp-agent, pi-acp and factory-droid, this one with its script too, from npm;
fast-agent and minion-code from uv; goose (`tar.bz2`), poolside and stakpak (`tar.gz`), junie (zip) and sigit
(a bare program). pi-acp opens no session without `pi` on the machine, and minion-code does not start with
the library its package lets uv choose. gemini answers without the scripts of its native modules; what it does
without them in a turn is not known. 31 of the 46 entries were only read, and no agent was run on macOS,
Windows, Desktop or musl. A zip of each of the 18 publishers that have one was opened, those for macOS and
Windows included, and every file compared by its checksum; none of the 139 addresses of programs answered with
a `content-encoding`. The tests of the installer pass with npm 10.9.8 and 12.2.3.

The same day, on a disposable server, glm-acp-agent 1.21.0 (npm), goose 1.63.0 (`tar.bz2`) and fast-agent
0.10.65 (uv) were installed, updated to 1.21.1, 1.64.0 and 0.10.66, brought back, brought forward and removed.
An install stopped half-way, and a server killed in the middle of an update of each, or of a first install of
sigit, left neither a folder nor a process, and the version in use stayed. The former versions were written
into the stored copy of the registry, and the updates came from the registry itself.

## Left to the owner of the project

The lots do not wait for these answers: each has a safe default.

1. **Release lots 1 to 4 alone, before the rest?** They show nothing new and make the lists and pages
   survive a database that holds an added agent. Recommended: yes. Whoever goes back from a later
   version then loses sight of a few conversations instead of all of them. A version already published
   cannot be made tolerant afterwards.
2. **Seven registry entries publish no digest**, wholly or partly (cortex-code, corust-agent,
   cursor, devin, junie, stakpak, vtcode). Recommended, and the default: installable after an explicit
   confirmation for each version, the digest being kept and compared afterwards. The alternative is
   to refuse them.
3. **A few paid messages on two or three real agents before release.** Lot 22 needs them, and an
   account to charge. Recommended: yes, on goose, kimi-code and one agent of the owner's choice, with
   their smallest models. Kimi Code had its turns on 25 December 2026. Default for the others: not done;
   consumption stays off, and the guide says so.

## Implementation lots

Each lot is one agent's work and leaves `pnpm typecheck`, `pnpm lint` and `pnpm test` green (with
`NODE_ENV=development`). A lot owns the files it names, with their tests. If it must touch another
one, it first checks that no lot of the same step owns it, and says so in its report. A file that
appears in two lots is edited one after the other: such lots are never in the same step.

**Before step A**, the branch is rebased on `main` (3dbdd23f76 or later: migration `0105`, the
automatic resume), and again before step C, where the migration is generated.

Lots 1 to 11, 13 and 15 change nothing a user can see: **no added agent can exist before lot 12**,
which is why the token policy (lot 10) comes earlier.

| Step | At the same time | Waits for |
| --- | --- | --- |
| A | 1, 2, 3 | the rebase |
| B | 4 | 1, 3 |
| C | 5 | 4 |
| D | 6, 7, 13 | 5; 7 also 2 |
| E | 8, 10, 11, 15 | 6, 7, 13 |
| F | 9, 12 | 8; 12 also 10, 11 |
| G | 14, 16, 18 | 12, 13 |
| H | 17, 19 | 17: 14, 16; 19: 18 |
| I | 20 | 14, 17, 19 |
| J | 21 | 9, 15, 20 |
| K | 22 | 21 and the owner's third answer |

Steps A and B make the first release. A command agent is usable from the interface after step G, with
its sign-in after step H. The registry comes with step I. Until lot 21 adds the import route, the
draft of an agent that announces both `session/list` and `loadSession` shows "Not found." where its
sessions would be. Every web lot writes its strings in the catalog files of its own subject, so that
parallel lots never meet in `catalog-en.ts`.

### Lot 1. Lists that survive an unreadable row

- **Files:** `P/{agent-config,api-tokens,user-settings}.ts`, `S/conversations/stored-config.ts` (new),
  `S/http/routes/{conversations,schedules,benchmarks,api-tokens,mcp}.ts`, `S/http/require-user.ts`,
  `S/http/v1/{access,mcp,task-view,tasks}.ts`, `S/auth/api-tokens.ts`,
  `S/scheduler/{tasks,task-scheduler}.ts`, `S/benchmarks/runner.ts`,
  `S/sessions/{agent-requests-schedules,agent-requests-sessions,live-config,session-manager}.ts`,
  `S/{restart-resume,pull-requests,exports}/service.ts`, `S/usage-limits/resume-service.ts`,
  `S/browser/{agent-access,routes}.ts`, `S/user-browser/routes.ts`, `S/benchmarks/share.ts`,
  `S/sessions/{session-relay,project-moves}.ts`, `S/worktrees/cleanup.ts`, `P/api.ts`,
  `S/http/routes/{skill-installs,git-credentials,feature-proposals,welcome,session-messages}.ts`,
  `A/lib/{api,unreadable,conversations,schedules,benchmarks}.ts`,
  `A/components/nav/{Navigation,ProjectColumn,DiscussionsColumn,AutomationsColumn,BenchmarksColumn}.tsx`,
  `A/routes/{ApiTokensSettings,Schedule,Automation,Benchmarks,Benchmark}Page.tsx`, both catalogs,
  `T/unreadable-rows.test.ts` and the tests of the files above, the web app's `unreadable.test.ts`,
  `scripts/unreadable-ui-check.mjs`, `docs/api.md`.
- **Work:** a conversation, schedule or benchmark whose configuration does not parse is left out of
  its list. The lists being bare arrays, the number left out goes in the response header
  `x-sillage-unreadable`, absent when zero, and one line of the sidebar or page says it, in place of
  the text of an empty list or of a page not found. The line of the conversations counts those of
  every project and of the discussions, and says so. Reading or acting on such a row answers
  `conversation_unreadable`, `schedule_unreadable` or `benchmark_unreadable`, never a 500. Loops
  over rows (the scheduler, the benchmark queue, `reloadMcpServer`) skip it and go on: a schedule's
  next date advances, nothing runs, nothing is announced, and it stays enabled for the newer
  version. A one-shot schedule has no next date: it stays due. A webhook call that was queued for
  such a schedule is logged `launch_failed`, since it would otherwise launch days later. A token
  whose policy **or** default configuration does not parse is listed with `unreadable: true`, can be
  revoked, and is refused by every call, MCP included, with `token_unreadable`. `agentDefaultsOffered`,
  in the account's settings, drops the agents it does not know one by one instead of coming back empty.

  Sillage itself sends messages too (a resume after a restart or a usage limit, a watched pull
  request, a card's answer, a session's message). `prepareSend` therefore refuses an unreadable
  conversation before anything is journaled, whoever sends. What writes before it sends checks first:
  the answer to a card is refused like a message; the resumes, offered ones included, and the watches
  leave their row as it is, for the newer version to act on, and so do a pending move to another project
  and the messages of other sessions, which wait in the mailbox (a day at most, as any message). The
  bulk cleanup of worktrees leaves the tree of such a session in place, with its reason: no list could
  name the session before archiving it.

  What does not read the configuration keeps answering for such a conversation: its statistics, topic,
  review guides, files, git and browser routes, and its public exports, which must stay revocable. Only
  a new export is refused. The public links of a benchmark stay revocable too; deleting the row itself is
  refused, for a benchmark as for a conversation or a schedule.
- **Tests:** one broken row of each kind among valid ones, on every list route and on the agents'
  `list_schedules`; a due broken schedule beside a due valid one; a broken policy never means "no
  policy"; every sender leaves the journal of a broken conversation as it was; the line in each column
  and page, on a phone too, and its removal once the rows read again (`pnpm test:unreadable-ui`).
- **Accepted when** every list of a database holding a conversation, a schedule, a benchmark variant
  and a token with `agent = 'acp-x'` opens on this commit, and responses without a broken row are
  byte-identical, headers included.

### Lot 2. Shared ACP transport

- **Files:** `S/agents/acp/client.ts`, `S/platform/process-tree.ts`, `T/acp-client.test.ts`,
  `T/acp-client-stop.test.ts`.
- **Work:** split frames on `\n` only. Optional `initialize` timeout and capability set (for a
  caller that omits `fs` and `terminal`). Optional `redact(text)`, applied to whole lines of stderr
  before they are logged or kept, to the exit reason and to the non-JSON lines of the output. With it,
  `onStderr` receives whole lines, then what follows the last one when the client closes or the agent
  exits: a sign-in address printed without a line end waits until then (lot 16). The errors an agent
  answers are not redacted here but by whoever reads them (lots 7 and 8). An `AcpRpcError` says whether
  the agent really sent its code. Optional group stop, as described under
  [Interrupt and stop](#interrupt-and-stop); with it, an input the agent broke waits 1 s for its exit,
  which says why, and an exit is only told once the pipes were read again: Node can learn of it before it
  reads the last answer and the last lines of stderr. A wait for an empty group in `process-tree.ts`.
- **Tests:** U+2028 and U+2029 inside a frame, a frame cut across chunks and inside a UTF-8
  character; a secret cut between two writes of stderr, in the log, in the exit reason and on a
  non-JSON line; a last line without an end; the last line of an agent that dies while a child still
  holds its stderr; an exit told before the last words are read; an agent that breaks its input as it
  leaves; a child that ignores the end of input and SIGTERM, with a grandchild; an agent that leaves on
  the end of input keeps the child it left in its group; a stop asked for again signals nothing once the
  group is gone.
- **Accepted when** Grok, Antigravity and Copilot tests pass unchanged with the default options.

### Lot 3. Name the six (protocol and server)

- **Files:** `P/{events,capabilities,config-descriptors,agent-marks,cli-versions,session-query,quotas,api-tokens,v1}.ts`,
  `P/markup.ts` (new, the escaping it shares with `P/session-message.ts`),
  `S/agents/{account-kits,accounts,cli-binary,cli-homes,cli-install}.ts`,
  `S/conversations/{handoff,fork}.ts`, `S/exports/render.ts`, `S/benchmarks/{share-page,share-slides}.ts`,
  `S/welcome/settings.ts`, `S/sessions/agent-requests-models.ts`,
  `S/http/v1/{config,discovery,tool-operations}.ts`, `S/http/routes/agents.ts`,
  `T/builtin-agents.test.ts` and the tests that read `agentKindSchema.options`.
- **Work:** add `builtinAgentSchema` and `BuiltinAgent`, with `AgentKind` still equal to it. Per-CLI
  tables become `Record<BuiltinAgent, …>` behind the functions of [Types](#types). `agentMarkSvg` takes
  a mark and escapes its attributes. No behaviour changes.
- **Tests:** existing ones; every function equals its table for the six; the six marks print the same
  SVG as before, and a mark holding `"/><meta …>` prints none of it as markup; no built-in key starts
  with `acp-`.
- **Accepted when** no source file of the server or the protocol reads `agentKindSchema.options`.

### Lot 4. Name the six (web)

- **Files:** `A/components/AgentIcon.tsx`, `A/lib/agent-identities.ts` (new), every web file that
  imported `AGENT_LABELS` or `AGENT_META` or read `agentKindSchema.options` or `AGENT_CAPABILITIES`,
  their tests, `S/http/routes/board-link.ts`, `S/board/responder.ts`, `docs/prototypes/status-bar/`, and
  `.agents/skills/integrate-cli/references/touchpoints.md`.
- **Work:** replace the exports with `agentLabel`, `agentMeta` and `useAgentList()`, which return
  the six for now. Mechanical, in one lot because the exports disappear together. A list where a
  person chooses an agent reads `useAgentList()`; one that means the six (sign-in, settings pages,
  onboarding, guided review, status bar) reads `builtinAgentSchema.options`. The token forms keep
  their own order in `TOKEN_AGENTS` (`A/lib/api-tokens.ts`).

  The maintenance form of a board linked to GitHub reads the starting settings of its agent, and an
  agent it does not know has none: it names the agent and lets another be chosen
  (`A/components/board/BoardLinkDialog.tsx`). As long as nobody does, saving the other settings of the
  board keeps that agent and its settings, and an issue opens neither a worktree nor a session for it.
- **Tests:** existing ones; an unknown key gives itself and a neutral mark; the maintenance form of a
  board whose agent is unknown, its save, and an issue that would start that agent.
- **Accepted when** the two constants are no longer exported,
  `node scripts/ui-checks.mjs --tier ci` passes without a changed expectation, and the wall, search,
  consumption, automations, benchmarks, board and token pages open on the database of lot 1.

### Lot 5. The new agent value

- **Files:** `P/{events,agent-config,config-descriptors,capabilities,permission-choice,project-defaults,user-settings,agent-marks,restart-resume,api}.ts`,
  `P/{chat-state,cli-versions,session-query,v1}.ts`, `P/{acp-agents,chosen-schema}.ts` (new), `P/index.ts`,
  `D/schema.ts`, `packages/db/migrations/*` (next number after `main`), `S/config.ts` (path),
  `S/conversations/{fork,project-transfer}.ts` (clear the digests),
  `S/events/{superseded,thread-projection}.ts`, `S/agents/{accounts,registry}.ts`,
  `S/review-guides/{policy,service}.ts`, `S/welcome/{policy,cards}.ts`, `S/acp-agents/known.ts` (new) and
  its callers `S/http/routes/{board-link,user-settings,api-tokens}.ts`, `S/projects/update.ts` and
  `S/benchmarks/presets.ts`, the eight `acp-*-{en,fr}.ts` catalog files and their import in both catalogs,
  `T/{acp-identity,acp-unknown-agents,acp-sensitive-names,agent-name-comparisons,project-defaults,review-guides}.test.ts`,
  and the lines of server and web that no longer compile.
- **Work:** widen `AgentKind`; schemas, DTOs, `agentRecord`, `isSensitiveName`, the mark's schema, the
  `agent_options.updated` event and the version of the stored threads that fold it, posture `unknown`;
  the table and column; `NoAccountProvider` for added agents; the refusals `agent_builtin_only`, and
  `agent_not_found` for a key nobody added. All error, notice and reason codes of this document
  get their two translations here, so that later lots do not meet in the same file. Where a compile
  error needs a real answer for an added agent, give the neutral one (nothing listed, `null`), not a
  cast. What compiles without being right is read one by one from the list "Silent: no type error" of
  `.agents/skills/integrate-cli/references/touchpoints.md`.
- **Tests:** validation errors of the six identical to a stored snapshot; settings with a broken
  `acp-*` entry lose that entry only; settings without one are byte-identical; a project whose only
  preset is an added agent's keeps it; both lists of names; the migration on a copy of a database that
  already has `main`'s last one, then `main`'s tables still there; a policy absent or empty; a guided
  review and a welcome conversation refused over HTTP; a key nobody added refused by every route that
  starts or stores an agent, with nothing written.
- **Accepted when** a conversation with `agent = 'acp-x'` can be inserted, listed and exported in a
  test, and nothing changes for the six.

### Lot 6. The `AcpAgents` service

- **Files:** `S/acp-agents/{service,store,tombstone}.ts`, `S/agents/acp/generic/{adapter,binary}.ts`,
  `S/agents/registry.ts`, `S/agents/start-error.ts` (new), `S/secrets/store.ts` (listeners),
  `S/composition.ts`, `S/sessions/session-manager.ts`, `S/acp-agents/known.ts` and
  `S/http/routes/agents.ts` (the agent's own code instead of a 502), `T/composition-support.ts`,
  `T/acp-agents-service.test.ts`.
- **Work:** the only writer of the table, slugs, revisions, tombstones and restoration, adapters
  built from rows, the registry that follows them, turning off, removal through the gate, the rule on
  who writes the handshake. `AgentStartError` carries the code and the member's sentence, for the API
  as for the journal. The check itself is a function given to the service, `(launch, signal) => Promise<AcpCheckResult>` (the `AcpCheckDto` and the sign-in forms that stay
  on the server; the type is in `service.ts`): its tests use a fake one while lot 7 writes the real one,
  which `composition.ts` gives it and one test runs through it. `createRunner` throws until lot 8.
- **Tests:** collisions; rename keeps the key; removal erases command, environment, installation,
  handshake and failure; it is refused for a turn, a start, a queued message and background work, and
  waits for the exit of an idle process before it deletes anything; restoration counts; removed,
  disabled and unknown keys refuse with their codes, never a 500; the edits route answers for a
  conversation of a removed agent; a session's commands and options never reach the handshake; an edit
  or a changed secret releases idle sessions only; one unreadable row leaves the others; a check stopped
  by a turning off counts for nothing; no restoration while the folder is being deleted; no secret in
  what an agent lists.
- **Accepted when** `/api/agents` on an instance without a row is byte-identical.

### Lot 7. Scripted agent, environment, handshake and options

- **Files:** `T/fixtures/acp-agent.mjs`, `S/agents/acp/generic/{launch-env,handshake,options,redact}.ts`,
  `S/mcp/sillage-mcp.mjs` (announces its `initialize` with `SILLAGE_MCP_ANNOUNCE=1`), the request kind
  it sends, `mcp_started`, in `D/schema.ts` and `S/sessions/agent-requests.ts`,
  `S/agents/acp/{content,client}.ts` (the last lines of an agent that leaves) with the client's tests,
  `T/{acp-handshake,acp-options,acp-launch-env,acp-redact}.test.ts`.
- **Work:** pure modules that take a resolved launch and return a value, the check with the signature
  given in lot 6; no database. The fixture is
  driven by a JSON scenario: options or older lists, sign-in refusals with each code seen, slow
  start, orphan child, U+2028, updates before the session ID, wrong version, refused and ignored
  options, an older list that answers `{}`, one that reports another mode, text after an option change
  and after the opening, silence after cancel, unknown frames, MCP servers that fail each of the three
  opening calls, MCP servers accepted and never started, each unknown-session answer, a network error
  at reopening, a URL elicitation **only if it was announced**, sessions that open without a key and
  fail the first prompt, a `session/list` that ignores its filter, import history.
- **Tests:** the four outcomes and each stage; the environment order, a withheld key, `passEnv`;
  `GH_TOKEN` with the server holding one or not and the switch on or off; secrets redacted from messages
  and stderr, MCP values included, and one of several lines written line by line, and from the words of
  what it lists; the last line of stderr without an end; a duplicated mode list;
  two passes at most.
- **Accepted when** the handshake of glm-acp-agent and kimi-code, run by hand from `/var/tmp`, matches
  the probes: ready, and sign-in.

### Lot 8. The runner

- **Files:** `S/agents/acp/generic/{runner,prompt,tools,questions}.ts`,
  `S/agents/acp/generic/continuity.ts` (which answers mean an unknown session),
  `S/agents/acp/generic/adapter.ts` (`createRunner`, `ghReceivesToken`),
  `S/agents/acp/generic/handshake.ts` (`AgentStart`, one start for the check and the sessions),
  `S/agents/acp/generic/options.ts` (`mergeChoices`),
  `S/agents/{types,registry,mcp-builtin}.ts`, `S/agents/opencode/runner-switch.ts` (passes the new optional
  method on), `S/sessions/{runner-context,message-delivery,session-manager,agent-requests}.ts`,
  `S/git-credentials/access-requests.ts`, `S/acp-agents/service.ts` (`recordStart`),
  `S/conversations/{handoff,fork,project-transfer}.ts` and `S/http/routes/conversations.ts` (header and
  names), `T/runner-contract.ts`, `T/runner-contract.test.ts` (the drive and its `test(...)` line),
  `T/{acp-generic-runner,acp-sessions,acp-start-errors,handoff,conversation-fork}.test.ts`,
  `T/acp-session-support.ts`.
- **Work:** everything under [Runner](#runner) except reopening and automatic resume: a session that
  cannot be reopened fails with `acp_start_failed` until lot 9. `overviewParts()` and the digests per
  part; start errors journaled as they are by `MessageDelivery` and the queue; `ghReceivesSillageToken`
  decided by the switch; `sessionGitEnv` given to `launchEnv` as its `session` callback, on the
  environment it receives; `SILLAGE_MCP_ANNOUNCE=1` for the `sillage` server of an added agent, and the
  `mcp_started` request it sends, which the daemon refused until then. As in the check, stderr is read
  one turn of the event loop after a refused request, then the client closed, or its last lines are
  missing; `redactWords` passes over the options, commands and identity a session journals or reports.
  An added agent goes by its name in the text of a handoff.
- **Tests:** the runner contract with `'acp'` in its ten steps; each frame of the table; the exact text
  of a reply that follows a mode change and an opening banner; instructions sent once, again on a
  changed digest, never with a command, and **not** after a memory write between two messages; servers
  dropped one by one on each opening call; a server given and never started; "Allow once" with an agent
  that only offers "always"; the event stream and the export of a member hold no path, secret name or
  stderr after each kind of start failure.
- **Accepted when** the contract passes for the new entry and is unchanged for the others, and
  `projectOverview()` is byte-identical for the six.

### Lot 9. Reopening and automatic resume

- **Files:** `S/agents/acp/generic/{runner,adapter}.ts`, `S/conversations/self-handoff.ts` (new),
  `S/conversations/{handoff,fork}.ts` (no copy within a copy), `S/agents/types.ts`,
  `S/sessions/{runner-context,session-manager}.ts`, `S/agents/registry.ts` and
  `S/acp-agents/tombstone.ts` (`resumeHold`), `S/restart-resume/service.ts`,
  `A/lib/i18n/acp-errors-{en,fr}.ts` (the words of the notice), `T/{acp-continuity,restart-resume}.test.ts`,
  with the tests of the handoff, the fork, the runner and the notices.
- **Work:** [Reopening fails](#reopening-fails) and
  [Automatic resume](#automatic-resume-after-a-restart). Lot 8 fails with `acp_start_failed` where a new
  session has to open, and the test that holds it to that gives way to those below.
- **Tests:** each line of the reopening table, with each unknown-session answer seen in the probes; an
  existing session and a dead MCP server keep the native ID and show the server failed; a network error
  keeps the ID, and the next message reopens; **through `MessageDelivery`**, the text sent appears once
  in the prompt and a first message brings no notice; a cut session of an agent turned off, removed,
  signed out or unable to reopen is offered, without the "resumed" notice; what is copied once stays
  copied once after several new sessions, a fork, two project moves, and a message sent again; a server
  that answers with the words of an unknown session or of a sign-in costs only itself; a context and a
  first request at the edge of the budget.
- **Accepted when** the tests of the automatic resume pass unchanged for the six.

### Lot 10. Tokens and task API

- **Files:** `S/http/v1/{execution-policy,config,discovery,tool-operations,mcp}.ts`, `S/auth/api-tokens.ts`,
  `S/sessions/agent-requests-schedules.ts` (the policy in `update_schedule`),
  `P/{v1,api-tokens}.ts` (what a token without a policy allows, said where the policy is declared),
  `T/{api-execution-policy,api-acp-agents}.test.ts`, `docs/api.md`.
- **Work:** the policy rule for added agents, discovery, overrides, `agentName`.
- **Tests:** a token without a policy cannot see or start an added agent, except its own default; with
  a rule it can; `tasks:autonomous` is required; responses for the six are unchanged.
- **Accepted when** no v1 route gives an added agent to a token that does not name it.

### Lot 11. Agent tools

- **Files:** `S/mcp/sillage-mcp.mjs`, `S/sessions/agent-requests-{models,launch,schedules}.ts`,
  `S/sessions/agent-requests.ts`, `S/acp-agents/known.ts` (`offeredAgents`, by name),
  `T/{mcp-parity,mcp-acp-agents}.test.ts`, `docs/mcp.md`.
- **Work:** dynamic enums, name resolution, printed names, `list_models`, the sentence about
  permissions.
- **Tests:** `tools/list` before and after an agent is enabled; an ambiguous name is refused with the
  keys to use; no command, path or variable reaches a tool's answer.
- **Accepted when** the tool list without added agents is byte-identical.

### Lot 12. Administration API

- **Files:** `S/http/routes/acp-agents.ts`, `S/http/routes/{acp-sign-in,acp-registry}.ts` (new, registered
  and answering that nothing is there, so that lots 16 and 18 do not meet in `app.ts`),
  `S/http/routes/{agents,secrets}.ts`, `S/http/{app,redact}.ts`, `S/acp-agents/service.ts`,
  `S/acp-agents/launch-rules.ts` (new, what a definition may hold), `S/secrets/uses.ts` (new, what uses each
  secret), `P/acp-agents.ts` and `S/agents/acp/generic/launch-env.ts` (null characters),
  `S/{services,resources}/visible.ts` (what a member reads of its processes),
  `T/{acp-agents-routes,acp-agents-secrets,acp-agents-service,acp-launch-env,services}.test.ts`,
  `T/acp-routes-support.ts`.
- **Work:** list, create, edit, remove, restore, test and check, for `source: 'command'`; the
  `custom` and `retired` fields, agents turned off included; `?refresh=1` on their models; `failure`
  and `withheldEnv`; secrets created, refused or replaced; `usedBy`. The `registry` branch answers
  `agent_registry_unavailable` until lot 19.
- **Tests:** every route as a member (403) and anonymous (401); no response holds a secret or, for a
  member, a command, a path or a failure, the lists of processes included; `/test` stores nothing; an
  existing secret is never replaced without its name in `replaceSecrets`, an MCP server's included;
  `--api-key x`, `--api-key=x` and a known prefix refused in `command`, `args` and `signInArgs`, on each
  route that takes a definition, and absent from the validation log; a `.cmd` refused under a simulated
  `win32`.
- **Accepted when** the scripted agent, added over HTTP, completes a conversation in a disposable
  server.

### Lot 13. Identities, tiles and composer (web)

- **Files:** `A/lib/{agent-identities,agents,agent-defaults}.ts`,
  `A/components/{AgentIcon,AgentTiles}.tsx`, `A/components/chat/cli-settings/{acp,shared}.tsx`,
  `A/components/chat/{agent-settings,agent-choice,McpControl,Composer,ComposerSettings,SettingsPanel}.tsx`,
  `A/components/{mcp-server-state,panel/McpPane}.tsx`, `acp-settings-{en,fr}.ts`,
  `A/routes/{Draft,}ConversationPage.tsx`, matching tests, `scripts/added-agents-ui-check.mjs`
  (`pnpm test:added-agents-ui`), `scripts/site-guide.mjs` (reads the split catalogs).
- **Work:** the store fed by `/api/agents`, the shared list, the settings model of an added agent, fed by
  the handshake in a draft and by `agent_options.updated` in a conversation, the draft page.
- **Tests:** a snapshot of the composer model for each kind of option; a saved value no longer listed; an
  agent without any option; a conversation whose lists differ from the draft's; names of 60 characters;
  in a browser, as an administrator and as a member on a phone, the draft and the conversation of an
  agent that needs a sign-in and of a removed one.
- **Accepted when** the six composers' snapshots are unchanged, and a list with an added agent (test
  data, the server does not send one yet) fills the tiles and the composer.

### Lot 14. Settings pages (web)

- **Files:** `A/components/acp-agents/{AgentList,AgentGeneral,CommandDialog,EnvironmentFields,CheckResult,RemoveDialog}.tsx`,
  `A/lib/acp-agents.ts`, `A/routes/{SettingsPage,CliSettingsPage,OtherAgentsPage}.tsx`,
  `A/lib/cli-settings.ts`, `A/components/cli-settings/{GeneralTab,DefaultsTab}.tsx`, `A/App.tsx`,
  `acp-settings-{en,fr}.ts`, `A/lib/{api,secrets}.ts` and `A/routes/SecretsSettingsPage.tsx` (parameters of a
  refusal, what uses a secret), `A/components/CommandPalette.tsx`, `A/components/mcp/McpServerForm.tsx` (its rows,
  shared), `A/components/ui/ValueInput.tsx` (new: a value that keeps its lines, shared with the secrets page),
  `A/components/settings/SettingsKit.tsx` (a long name in a title),
  `P/{api,acp-agents}.ts` and `S/acp-agents/store.ts` (the key and the names of its secrets, computed
  the same way by the form and the server), `scripts/acp-agents-ui-check.mjs` (`pnpm test:acp-agents-ui`),
  `scripts/{cli-settings-ui-check,settings-menu-flow}.mjs` (the new entry), matching tests.
- **Work:** list, page per agent, add a command, edit, withheld variables, secrets with their
  replacement, check and last failure, turn off, remove, restore.
- **Tests:** what a member sees; the four outcomes; a secret field after save; a secret already used
  elsewhere; what a form does not show, or nobody touched, saved as it was; the place of each refusal; a double
  click; a turn that starts, a switch turned off or an agent removed meanwhile; a value of several lines.
- **Accepted when** an administrator adds the scripted agent, checks it and starts a conversation from
  the interface at 1440 and 390 pixels.

### Lot 15. Every other place that shows an agent

- **Files:** `A/components/AgentSelect.tsx`, `A/components/chat/AgentFailure.tsx` and
  `A/components/ui/CutText.tsx` (new), `A/components/ui/{ChoiceList,Menu,Segmented,Select}.tsx` (long names),
  `A/components/chat/{ReviewDialog,ChatThread,MessageBubble,SkillsControl,UsagePanel}.tsx`,
  `A/components/board/{BoardLinkDialog,CardLaunch}.tsx`, `A/components/schedule/ScheduleDialog.tsx`,
  `A/components/benchmark/*`, `A/components/wall/*`, `A/components/consumption/ConsumptionChart.tsx`,
  `A/components/{ApiTokenPermissionsEditor,ApiExecutionPolicyEditor}.tsx`,
  `A/components/AgentIcon.tsx`, `P/agent-marks.ts` (initials, for the app and for shared pages),
  `A/lib/{agent-identities,agents,api-tokens,benchmark-lineup,consumption}.ts`,
  `A/routes/{ProjectPage,AutomationPage,ApiTokensSettingsPage,ConsumptionPage,NewBenchmarkPage}.tsx`,
  `S/acp-agents/identities.ts` (new: names and marks for what the server renders),
  `S/exports/{render,service,source}.ts`, `S/benchmarks/{share,share-page,share-slides}.ts`,
  `S/consumption/report.ts`, `P/consumption.ts` (`unreported`), `acp-errors-{en,fr}.ts`, matching tests,
  `scripts/added-agents-places-ui-check.mjs`.
- **Work:** the table under [Interface](#interface); the errors of the thread, with the
  administrator's link to the cause.
- **Runs against** rows inserted in the test database, since no route creates an agent yet.
- **Tests:** an export and a shared page naming a removed agent; a filter on a removed agent; "not
  reported" instead of 0; a schedule whose agent was turned off fails with its name; the review dialog
  does not offer an added agent.
- **Accepted when** a search for the raw text `acp-` in the rendered pages finds it only where the key
  is meant to be read.

### Lot 16. Sign-in (server)

- **Files:** `S/acp-agents/{sign-in,callback-relay,service,store}.ts`, `S/antigravity-accounts/login.ts` (uses the
  shared relay), `S/http/routes/acp-sign-in.ts`, `S/terminals/screen.ts` (last rows, hyperlinks),
  `S/terminals/{pty-answers,pty-drain}.ts` (a program that asks without reading), `S/http/redact.ts`,
  `S/agents/acp/client.ts` and `S/agents/acp/generic/handshake.ts` (lines that are no frame, what a failed check
  announced), `P/acp-agents.ts`, `T/acp-sign-in.test.ts`, `T/fixtures/acp-agent.mjs`.
- **Work:** the attempt, its pty and its five methods; a removal is refused while one is open.
- **Tests:** each method on the scripted agent: the exact command line of the standard form, of
  `_meta` alone, of both together, and of a `.mjs` command under a simulated `win32`; a value typed for
  `OPENAI_API_KEY` leaves an MCP server's secret of that name alone; an agent that was already ready
  ends with `proven: false`, as one edited during the attempt does; a wrong key, then the right one; expiry; a
  second attempt; a callback with another origin, path or state, or to another machine; the address and the code
  among what resembles them; a secret cut by the end of a row or by the top of the view; a server stop ends the
  pty; nothing from the screen, the output or a question in the logs.
- **Accepted when** Antigravity's sign-in tests pass unchanged.

### Lot 17. Sign-in (web)

- **Files:** `A/components/acp-agents/{SignInDialog,SignInScreen,AgentGeneral}.tsx`, `A/lib/acp-sign-in.ts`,
  `A/components/chat/AgentFailure.tsx` (link from the error), `A/routes/DraftConversationPage.tsx` (the same link),
  `acp-sign-in-{en,fr}.ts`,
  `A/components/settings/SettingsKit.tsx` (a dialog wide enough for a terminal), `A/components/ui/ChoiceList.tsx`
  (a word longer than its row), `S/acp-agents/sign-in.ts` and `S/http/routes/acp-sign-in.ts` (an end names its attempt),
  `A/components/mcp/McpServerForm.tsx` (arguments kept as they were, shared with `CommandDialog.tsx`),
  `A/lib/acp-agents.ts`, `scripts/acp-sign-in-ui-check.mjs` (`pnpm test:acp-sign-in-ui`),
  `scripts/checks/scripted-agents.mjs` (shared with `scripts/acp-agents-ui-check.mjs`), matching tests.
- **Work:** method choice, address and code buttons, terminal view, pasted return address, resuming an
  attempt, "Saved" apart from "Signed in", and before a stored secret is replaced, the same question as in the form
  (`409 agent_secret_exists`, then `replaceSecrets`).
- **Tests:** closing and reopening the page mid-attempt; a dropped socket; 390 pixels.
- **Accepted when** the scripted agent goes from "Sign-in required" to "Ready" without the keyboard
  shortcuts of a terminal.

### Lot 18. Registry and marks (server)

- **Files:** `S/acp-agents/{registry,marks}.ts`, `S/http/routes/acp-registry.ts`, `S/http/app.ts`,
  `T/{acp-registry,acp-marks}.test.ts`, `T/fixtures/acp-registry.json`, `T/acp-routes-support.ts`.
- **Work:** the fetch, its cache and its validation, what can be installed here, the conversion of logos.
- **Tests:** the 46 entries validate; a version `..`, `../..`, with a separator or that is not exact, a package
  named like an option, an `http:` address and a second entry of an ID are skipped and leave the others; a file
  or a logo that never ends, or is too heavy; all 46 logos convert or give initials; a logo whose path holds
  markup gives initials; no network with and without a stored copy.
- **Accepted when** the request, read in the test, says nothing about the instance.

### Lot 19. Installer (server)

- **Files:** `S/acp-agents/{installer,archive,service}.ts`, `S/agents/npm-run.ts` (extracted, takes an
  environment) and `S/agents/cli-install.ts`, `S/http/routes/{acp-agents,acp-registry}.ts`, `apps/server/package.json`
  (`tar`, `semver`), the lockfile and `deploy/runtime/npm-shrinkwrap.json`, `Dockerfile`, `T/{acp-archive,acp-installer}.test.ts`,
  `T/tar-support.ts`. Changed with them: `S/acp-agents/{registry,store}.ts`, `S/composition.ts` (`start`), `S/http/app.ts`,
  `S/sessions/session-manager.ts` (`runsOutdated`), `P/acp-agents.ts`, and the strings of the new codes.
- **Work:** everything under [Registry](#registry) that writes to the disk, the install plan and
  its Node warning, the sweep at start, a removal refused during an install, and the daily reading of the
  registry that fills `update`. Lot 18 refuses an empty `cmd` or a null character in it, and no more. The mark
  to copy is `logo.mark` of the entry.
- **Tests:** a digest that differs from the registry's, then from the one accepted before; `..`,
  absolute and escaping links; a bomb; an interrupted install; no consent; a delete whose path leaves
  the agent's folder is refused; a second install of the same version while a session runs the first,
  then going back; the exact npm and uv arguments of both tries, and the `allowScripts` written; an
  install script that cannot see the server's `OPENAI_API_KEY`; the command chosen from the real `bin`
  fields of the registry's npm packages; a package whose script replaces its launcher with a program;
  an address ending in a query; a Node range that this Node does not meet; a worse update does not switch; `cmd` with mixed separators.
- **Accepted when** one npm agent, one binary and one uv agent install in a disposable server, answer a
  check, and leave nothing behind when removed, home folder included, but what the agent itself wrote there.
  The arguments of the six built-in installs are unchanged.

### Lot 20. Registry (web)

- **Files:** `A/components/acp-agents/{RegistryDialog,InstallProgress,VersionSection}.tsx`,
  `A/components/acp-agents/{AgentList,AgentGeneral,CommandDialog}.tsx`, `A/routes/OtherAgentsPage.tsx`,
  `acp-registry-{en,fr}.ts`.
- **Work:** search, entries that cannot be installed here with their reason, the plan and its Node
  warning, consent, a changed digest, progress, update, go back, reinstall with the scripts it names. Until
  this lot, the page of a registry agent says nothing of an install that failed, and its form asks for the command
  that only the installer knows: it must leave the field out, and show the arguments of the registry apart from
  those the administrator adds.
- **Tests:** each reason; a changed digest shows both values; no scripts, no second try; a registry agent edited
  without a command.
- **Accepted when** the confirmation for an unverified program names its publisher, its address and its
  version, and is never preselected.

### Lot 21. Import, checks and documentation

- **Files:** `S/agents/acp/generic/sessions.ts`, `S/http/routes/native-sessions.ts`,
  `A/lib/claude-sessions.ts`, `A/routes/DraftConversationPage.tsx`, `T/acp-import.test.ts`,
  `scripts/acp-agents-ui-check.mjs`, `scripts/checks/manifest.mjs` (tier `local`), `package.json`,
  `docs/{ACP-AGENTS,ARCHITECTURE,install,desktop,windows,features}.md`, `docs/guide/{en,fr}/*`,
  `.agents/skills/integrate-cli/**`, `README.md`.
- **Work:** import; `test:acp-agents-ui`, which lot 14 began, in both languages at 1440 and 390 pixels, on
  Server and Desktop: add, check, sign in with a dropped socket, converse, turn off, remove, read the old
  conversation; the guide page; this document turned from contract to description.
- **Tests:** an agent that lists every folder's sessions: those of another project are neither shown nor
  importable by their ID, and no `session/load` leaves for them.
- **Accepted when** the new check, `test:cli-settings-ui`, `test:composer-ui` and
  `node scripts/site-guide.mjs --check` pass.

### Lot 22. What a real turn proves

- **Files:** `S/agents/acp/generic/{runner,adapter}.ts`, `S/consumption/turn-usage.ts`,
  `P/acp-agents.ts`, their tests, this document.
- **Done with step H**, from the turns of Kimi Code: what a permission shows, titles, steering, the name of a
  call and the messages of a turn, in `S/agents/acp/generic/{runner,adapter,tools,prompt,questions}.ts`,
  `P/events.ts` (`subject`), `S/mcp/sillage-mcp.mjs`, `A/components/chat/{PermissionPrompt,QuestionPrompt}.tsx`,
  `A/lib/voice/{requests,phrases,use-voice-conversation}.ts`, `T/{acp-generic-runner,acp-sessions,mcp-acp-agents}.test.ts`,
  the web app's `voice-answers.test.ts` and `scripts/request-cards-ui-check.mjs`.
- **Work:** one announced turn on each other agent the owner accepted: tools, a permission, a cancellation, a
  restart with history, the MCP servers really started, `usage` on two turns, and steering, which is offered
  wherever it is announced: see that it works there. Record tokens only for a form that was measured.
  Correct [Not yet verified](#not-yet-verified).
- **Accepted when** each line this lot removes from that section cites the agent, its version and what
  was observed.
