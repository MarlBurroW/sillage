# Public API

The `/api/v1` API authenticates with `Authorization: Bearer <key>`.
Keys are created in Sillage's API settings.

[Linked machines](remote-access.md#linked-machines) use a separate, private protocol.
API keys cannot pair computers or impersonate a linked machine. The signed-in
client uses `PUT /api/machines/links/:id/pins` with an array of remote project
identifiers to save its selection. This changes only the current account's rail.
The host still decides which projects that account may see. The signed-in
client uses `POST /api/machines/links/:id` for [session settings](remote-access.md#session-settings-on-a-linked-machine)
on a writable link. A host advertising `draft: 1` also accepts `draft` for the
new-session choices, `usage` for each subscription and `launchIn` for a worktree
or topic. On a writable link covering all projects, `personalDraft: 1` also
allows a new personal discussion with `projectId`, `worktreeId` and `topicId`
all set to `null`. With a separate `worktrees` grant, `draft.treeBase` enables
`worktree` to make and select a working copy on the host. The host checks the target, revision and selected CLI options.
The private protocol also exposes `commands` on demand, a turn-bound
`compact` control and `aside` for cancellable side questions when the
session and its CLI support them. A writable timeline advertising
`subagents: 1` accepts a `parent` call ID and journal position for the
[child thread](remote-access.md#live-turns). Only the host can supply a
`stopAgent` target for a detached task. The control echoes that target.

A writable timeline with `continuations: 1` accepts `fork` before a projected user
message and `targets` to list other installed CLIs. The `handoff` request
selects a CLI, its settings revision, edits and a context budget. These requests
create no new turn. Continue explicitly in the newly created thread.

The authenticated UI can also adjust the projects and permissions of a grant
with `PUT /api/machines/grants/:id/access`. With `organize`, the `topics`
request lists or creates project topics. Session organization can assign,
create or remove a topic association on the host. Verify a new LAN address with
`PUT /api/machines/links/:id/address`. The [activity stream](remote-access.md#activity-across-machines)
at `/api/machines/links/:id/watch` only signals changes. The same private
transport fetches summaries, searches messages, updates read markers and
favorites, and runs [permitted project actions](remote-access.md#workspace-tools-on-a-linked-machine).

REST and [MCP](mcp.md) share keys, permissions and an action catalog. Any valid key
can connect to either transport. Scopes decide which actions it can perform.
[OAuth access tokens](mcp.md#oauth-for-the-http-mcp-server) are specific to
`/api/v1/mcp`. They cannot call REST endpoints directly or administer keys.

## Discover and call actions

- `GET /api/v1/access`: this key's scopes, project restrictions, execution policy
  and session defaults. Always available to the authenticated key.
- `GET /api/v1/tools`: exactly the tool catalog returned by MCP `tools/list`, with
  names, descriptions and JSON input schemas, filtered by scopes.
- `POST /api/v1/tools/:name`: the same action as MCP `tools/call`; send the tool's
  arguments directly as the JSON body. The result contains `content`, optional
  `structuredContent` and `isError` for tool failures. Check `isError` even on HTTP 200.

The existing project/task endpoints remain available. Their tool counterparts
call those same handlers, including authorization, validation and idempotency:

| REST endpoint | Shared tool |
| --- | --- |
| `GET /access` | `inspect_access` |
| `GET /projects` | `list_task_projects` |
| `GET /agents` | `list_agents` |
| `POST /projects` | `create_project` |
| `POST /projects/:id/tasks` | `create_task` |
| `GET /tasks` or `GET /projects/:id/tasks` | `list_tasks` (optional `projectId`) |
| `GET /tasks/:id` | `read_task` |
| `GET /tasks/:id/events` | `read_task_events` |
| `POST /tasks/:id/messages` | `message_task` |
| `POST /tasks/:id/steer` | `steer_task` |
| `POST /tasks/:id/interrupt` | `interrupt_task` |
| `POST /tasks/:id/replies/:requestId` | `reply_task` |

Paths above are relative to `/api/v1`. Project tools such as `start_session`,
`list_models`, board, memory, instructions, worktrees and scheduling are also
available at `/tools/:name` with the `mcp` scope. The scope name is retained for
compatibility; it grants those actions through **both** transports. It includes
session launches, even without `tasks:write`. `tasks:*` scopes cover the structured
task endpoints/tools; `projects:read` covers project and CLI discovery.

A key writes as its user, the task's owner. `POST /tasks/:id/messages` and a
delivered `POST /tasks/:id/steer` (steered, or sent with `onMissedTurn: "queue"`)
therefore act like a message typed in the interface: the task moves to the top of
its project's list and, if archived, leaves the "Archived" section. A steer
refused with `onMissedTurn: "fail"` wrote nothing and leaves the task in place.
The MCP session tools (`message_session`, `steer_session`) and messages between
sessions never reach an archived session: unarchive it, or use the task endpoints.

## Session choices and key permissions

In **Settings → API and MCP**, each key defines:

- allowed CLIs;
- allowed model identifiers per CLI, or all models;
- allowed reasoning effort values per CLI, or all levels;
- an optional Claude budget cap in USD per session (not a monthly quota);
- separate default CLI/model/effort settings, used when a caller omits them.

Changing the default model does not lock clients to it. For example:

```json
{
  "prompt": "Review the changes",
  "agent": "codex",
  "model": "<an allowed model from list_agents>",
  "effort": "high"
}
```

Send this to `POST /api/v1/projects/:id/tasks`, or add `projectId` and call
`create_task` through either tool transport. Existing `config` overrides remain
supported (`effort` for Claude, `reasoningEffort` for Codex/Grok/Antigravity/Copilot,
`variant` for OpenCode). Top-level `model`/`effort` take precedence. Exact model IDs
and unambiguous display names are accepted. `effort: "max"` selects the model's
highest supported level, then checks that level against the key's permissions.

An explicit request wins within the key's limits. Without a CLI, Sillage uses
the key's default CLI. Without a model, the following rules apply.

- For the default CLI, use the model saved on the key. An OAuth connection starts
  with the CLI's own default, which skips the project and account presets.
- Set `executionPolicy.inheritProjectModel` to `true` with an empty `config.model`
  when creating or editing a key to follow the target project's model instead.
  At each new launch Sillage reads the preset for that CLI, falling back to the
  key owner's account settings when no preset exists. An empty model in the
  chosen preset leaves the choice to the CLI. Only the model is inherited.
  The key keeps its own effort, credentials, permissions and budget.
- For another allowed CLI, use its project preset or, when absent, its account
  settings. The default CLI's configuration does not apply to another CLI.

`GET /access` reports the saved policy. `GET /projects` reports the starting
model for each project, before resolving any remaining CLI defaults. An omitted
`inheritProjectModel` keeps existing keys and OAuth connections unchanged.

Restrictions apply **after** resolution, including to inherited defaults. A client
may need to select an allowed value explicitly if a project's default is denied.
`GET /agents` and `list_models` filter their catalogs to the key's permissions.
If a CLI's catalog is unavailable, configured restrictions still apply.

### Session origin

The session list marks launches through `POST /api/v1/projects/:id/tasks` and
`POST /api/v1/tools/:name` as **API**. The same tools called through `/api/v1/mcp`
and external stdio launches show **MCP**. Sillage records the transport and
connection label at creation. Reusing the key on another transport, renaming
or deleting it, and sending follow-up messages leave that snapshot unchanged.
Old MCP OAuth identities and local stdio launches can be identified on upgrade.
An older external launch of unknown transport shows a lightning bolt.

### Tool approvals in external sessions

Sessions started by the task API, `create_task` or `start_session` answer CLI tool
permission requests immediately. Sillage advertises its read-only MCP tools with
`readOnlyHint` and allows those reads. An action the CLI already permits can run
normally. When the CLI asks for extra permission, Sillage declines the action unless
the originating API key has `tasks:autonomous` or the originating OAuth connection
has `mcp:autonomous`. A global stdio launch has no key and cannot grant extra rights.

Sillage takes a fresh decision for each request and uses the narrowest native scope
(one call, or the current turn for a Codex permissions profile). It checks the
original grant again, including its expiry, project and execution limits. A different
key cannot lend the session its authority or steer a session with automatic approvals
unless it also has `tasks:autonomous`. Removing autonomy stops subsequent approvals.
It does not undo work or permissions the CLI has already applied. Questions, plan reviews, sign-in URLs
and requests for form input still reach the person. A manually started session
retains its normal approval flow even when a client sends it a message.

### Execution policy

Policy representation (`null` lists allow all values; empty lists are invalid):

```json
{
  "agents": [
    { "agent": "claude", "models": ["sonnet", "opus"], "efforts": ["low", "medium"], "maxBudgetUsd": 2 },
    { "agent": "codex", "models": null, "efforts": ["high"], "maxBudgetUsd": null }
  ]
}
```

Owners can edit execution permissions and defaults without replacing the secret.
Changes apply to subsequent requests, including established MCP connections and
session resumption; already running sessions are not interrupted. Previously
issued keys have a null policy: until the owner edits them, they allow every
built-in CLI and the key's own default agent, with any model and effort. This
migration does not expand their scopes.

Failures use `token_agent_denied`, `token_model_denied`, `token_effort_denied` or
`token_budget_denied`. Permission/sandbox settings remain fixed; model choice
cannot enable unattended execution without `tasks:autonomous`. Claude budget and
turn caps may be lowered by a request but cannot be raised or erased. Messages,
steering and replies check the task's stored settings the same way: a Claude task
saved before budgets existed has none, so a key with a budget cap refuses it with
`token_budget_denied`.

Changing the session to a permissive mode can leave reads available while messages,
steering and replies fail with `config_requires_autonomous`. For example, either
Codex `askForApproval: "never"` or `sandbox: "danger-full-access"` requires
`tasks:autonomous`. Restore `on-request` and `workspace-write` to keep steering
with the same restricted key.

After a return to an older version of Sillage, a task or a key may hold settings that
version does not know. Such a task is left out of the task lists, whose
`x-sillage-unreadable` response header then gives the number left out, and its own
routes answer `409` `conversation_unreadable`. Such a key answers `403`
`token_unreadable` everywhere, until Sillage is updated again.

Server and Desktop use the same checks. Desktop still listens only on loopback;
its keys connect clients on that computer and do not expose the app remotely.

## Agents added by an administrator

An agent an administrator added goes by its key, such as `acp-goose`, wherever these
endpoints take or return an `agent`. A key lists and starts it only when one of its
rules names it, or when it is the key's own default agent and the key has no policy:
adding an agent to the server opens it to no existing key. The tasks a key may already
read still give the agent they run.

- `GET /agents` lists it with its name in `agentName`. Its models and efforts are those
  Sillage read when it last checked it, none before the first check. `available` is
  false when its program is not on the server.
- A request may choose its model and effort, nothing else. A value that check did not
  list is refused with `model_unknown` or `effort_unknown`. When neither the request nor
  the defaults name one, the agent decides; nobody knows its choice in advance, so a
  rule that lists models or efforts then refuses the launch.
- Launches, messages, steering and replies need `tasks:autonomous`: Sillage cannot
  tell which of its modes asks before acting.
- A permission it asks for is `exact`: its `suggestions` are the agent's own choices. Reply
  with `decision` and the `option` you chose, the `id` of a suggestion, or with a `scope` that
  a single one has. Any other reply answers `400` `permission_choice_unavailable`, names the
  choices and leaves the request open: `session` never becomes `always`, which the agent
  keeps itself, maybe for every project, and Sillage cannot take back.
- A rule for it accepts no dollar budget.
- A launch answers `409` `agent_disabled` once an administrator turned it off, and
  `agent_removed` once they removed it. `GET /agents` lists neither.

## Create a project

`POST /api/v1/projects` requires the `projects:write` permission and a key with no
project restriction. Existing keys do not receive this permission automatically:
create a new key with the permission selected.

To attach an existing directory on the server:

```json
{
  "name": "Mon projet",
  "workspacePath": "/home/marlburrow/projects/mon-projet"
}
```

To create a directory in an existing parent:

```json
{
  "name": "Mon projet",
  "parentDir": "/home/marlburrow/projects",
  "directory": "mon-projet"
}
```

Paths are absolute and refer to the server's file system.
`directory` must be a simple directory name; an existing destination must be
empty. This route does not clone a Git repository.

Common options: `visibility` (`private` by default or `shared`), `color`
(`#RRGGBB` or `null`), and `instructionsMode` (`repo` or `sillage`). Without an
explicit mode, the presence of an instruction file in the directory determines
the mode, as in the interface. The key's user owns the project.

The `201` response has the same format as an entry in `GET /api/v1/projects`:
`id`, `name`, `workspacePath`, `git` (boolean), `worktrees`, and `defaults`.
The ID can immediately be used with `POST /api/v1/projects/:id/tasks`
with the `tasks:write` permission. Discovery requires `projects:read`.

Errors: `401` for a missing or invalid key, `403` for a missing permission
(`scope_missing`) or restricted key (`project_creation_restricted`), `400`
for an invalid body or path, `409` for a nonempty destination directory.
Creation is not idempotent: repeating a successful request creates another
project entry.
