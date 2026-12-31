# Using Sillage's MCP server from another client

Sillage mounts a `sillage` MCP server in every conversation, giving the CLI access
to what the platform knows: history, board, active sessions, memory, and actions
that go through the daemon (starting a session, creating a card, scheduling).
The same server, `apps/server/src/mcp/sillage-mcp.mjs`, can be started manually
from a CLI outside Sillage: Codex or Claude Code in a terminal on the machine or
from a workstation connecting over SSH.

It speaks stdio and reads the SQLite database directly. Started manually, it has
neither port nor token: it trusts whoever can launch it. Over HTTP, authenticate with a personal key or an OAuth access token. Its environment determines the scope it serves.

## Project and external global scopes

| Variable | Conversation mode | Global mode |
|---|---|---|
| `SILLAGE_MCP_DB` | path to `sillage.db` | same |
| `SILLAGE_MCP_PROJECT` | ID of the project served | **absent** |
| `SILLAGE_MCP_USER` | — | account name to write as; optional if the database has only one account |
| `SILLAGE_MCP_MEMORY` | project's memory directory | memory root (`memory/` next to the database by default) |
| `SILLAGE_MCP_PROJECTS` | — | comma-separated allowlist of IDs; set by the HTTP bridge from the token |
| `SILLAGE_MCP_CONVERSATION` | current conversation, excluded from results | — |

**Conversation mode.** This is what Sillage uses for project sessions. Tools are scoped to the project,
and writes are attributed to the conversation: a card note links to the session;
a started session receives the wrapped task, identifying who assigned it.

Agents can name their own conversation with `rename_session({ title })`. The
shared startup context asks for a concrete title of three to six words in the
user's language, at most 60 characters, once the request is understood. This runs
within the existing turn; there is no separate title-generation model call.
The daemon broadcasts the change immediately. An agent's title takes precedence
over native CLI summaries, while a title set by the user is always preserved.
The tool has no target-session parameter and is unavailable in global mode.
Existing unnamed sessions receive the instruction when their runner next starts;
disabling Sillage MCP keeps the native CLI naming behavior.

Topics group a project's sessions and cards by subject in the session list.
`set_topic({ topic })` files the agent's own session under one, by name
(case-insensitive, a new name creates the topic) or `@none` to take it out; the
startup context lists the project's topics and asks agents to use it only when the
user asks. `start_session`, `create_card` and `update_card` take the same `topic`
parameter: omitted, a started session takes the card's topic, else the delegating
session's, and a new card takes the session's. Like `rename_session`, `set_topic`
has no target-session parameter, is unavailable in global mode, and needs no approval.

Likewise, `describe_preview({ port, title?, path?, show? })` presents a dev server
the session started in its thread, with a title and the page to open; the thread shows
no server the agent did not present (see [previews](previews.md)). It
acts on the calling conversation only and is unavailable in global mode.

`search_guide({ query, language? })` and `read_guide({ page?, language? })` read the user
guide (`docs/guide`, published at usesillage.dev/docs.html) as bundled with the running
version: `site/guide/index.json`, copied beside the server in a build. Results name where
each feature lives, who may change it and the editions offering it, with the instance's
addresses filled in (the current project, and the public address when one is set). They
are always on, in every mode, and read nothing of the user's.

**Global mode.** Without `SILLAGE_MCP_PROJECT`, the server serves the entire instance:

- an extra tool, `list_projects`, returns projects with their directory, working
  sessions, and latest activity;
- every other tool takes a `project` parameter: ID, exact name, or a name fragment
  if it identifies only one project (guessing between two would write to the wrong
  one); `count_active_sessions` does not need it, nor do SILLAGE.md tools with
  `scope: global`;
- `add_card_note` and `update_issue` take `card`, the card number, instead of using
  the conversation's card;
- writes are attributed to the account: the created card and note have that author;
  a started session belongs to that account and receives the unwrapped task as if
  typed in Sillage; without `agent`, it runs Claude;
- tools for inter-session communication are not offered (`send_session_message`,
  `broadcast_session_message`, `notify_when_done`, `read_session_messages`,
  decisions): an out-of-session client has neither an identity to sign with nor
  a turn to receive messages;
- instead, six tools act on an existing account session as the user would in the
  interface: `read_session` (state, activity, last message, open prompt),
  `wait_for_session` (waits for turn completion, up to 100 seconds),
  `message_session` (ordinary message, delivered at turn completion if working),
  `steer_session` (steers an active turn, otherwise an ordinary message),
  `interrupt_session`, and `reply_session` (responds to a permission, question,
  plan, or input according to the shape described by `read_session`). The last
  four go through the daemon (`agent_requests`, no migration). They refuse an
  archived session: an agent's message never brings back a conversation its owner
  filed, unlike the owner's own message in the interface or through
  `POST /api/v1/tasks/:id/messages` ([public API](api.md)).

Actions going through the daemon remain subject to its guards: launch chains
cannot exceed two levels, and the daemon must be running, otherwise the request
expires.

## Agents an administrator added

The [agents added over ACP](ACP-AGENTS.md) are used through the same tools as
the built-in CLIs. The `agent` parameters list those that can start, read at each
`tools/list`: turning one on or off changes the next list, without restarting a session.
Without any, the lists are those of the six.

- The daemon takes an agent's key (`acp-goose`), the key without its prefix (`goose`), or
  its name, in any case. A name that several agents bear, a built-in CLI included, is
  refused with the keys to use.
- Tools print `Goose (acp-goose)`, for past sessions of a removed agent too.
- `list_models` gives the models and effort levels its last check read; it starts nothing.
- An agent turned off or removed is refused with that reason, before a session, a schedule
  or an automation is written.
- Sillage does not know when such an agent asks for permission: `start_session` says that
  the session may stop to ask, and the scheduling tools that a run may wait for nobody.
- An API token sees and starts only the added agents it names, in its rules or as its
  default agent, and changes the scheduled tasks of no other. The sessions and scheduled
  tasks it may already read still say which agent they run.
- `read_session` lists the choices of a permission it asks for, in its own words, and
  `reply_session` takes one as `option`. A `scope` that no single choice has is refused:
  `session` never becomes a choice that the agent keeps for good.
- No tool returns an agent's command, paths, variables or last failure, which
  administrators read in its settings.

## GitHub pull request watches

The Automations family includes `watch_pull_request` (an existing GitHub URL),
`list_pull_request_watches` and `update_pull_request_watch` (pause, resume or
stop by ID). Each acts on the calling conversation's watches. A project session
can also read `get_pull_request_watch_settings`. Only a session belonging to
the project's owner may call `update_pull_request_watch_settings`, on request.
All five tools require a conversation in the same project. They are unavailable
in personal discussions and across projects. See [policy and delivery](pull-requests.md).

## Projects that act on the others

A project's owner can turn on **Act on my other projects** (Agents tab of the
project page, under Agent tools, `projects.cross_projects`). Its sessions stay in conversation mode,
with their own project, memory and instructions by default, but the work tools
take an optional `project` naming another project the session's account can see
(owned or shared): `search_history`, `read_conversation`, `list_sessions`,
`find_file_edits`, `work_log`, the card tools, `list_actions`, `run_action`,
`read_action_output`, `list_terminals`, `read_terminal`, `start_session`, `list_worktrees`, `schedule_task`, `list_schedules`,
`update_schedule`, `run_schedule`, `list_models`,
`send_session_message`, `notify_when_done`, `read_instructions` and
`read_memory`. Configuration edits and tools bound to the session itself
(rename, move, its own card, decisions, MCP proposals) stay in the home project.
The target project's usual rights apply: the setting widens where a session can
go, not what its account may do there. So do its agent tool switches: a tool
whose family the target project turned off is refused there, even if the home
project keeps it on.

The parameter is offered even when the setting is off, so a request about another
project gets a refusal naming the setting rather than a silent limit; the daemon
refuses the same requests. A session started or messaged from such a project
carries its name in the envelope (`project` attribute), and the recipient can
reply even if its own project keeps its sessions inside it. The setting is read on
every call, so it applies to running sessions immediately.

`work_log({ from, to, project? })` lists, per day and project, the account's
sessions with their active time, card and branch. Active time adds up the gaps
between journal events that are at most five minutes apart, an estimate meant
for timesheets. It covers every project the session can reach without `project`,
and personal discussions too when called from one.

## Personal discussions

Discussions opened from **Discussions** in the sidebar have no project. Sillage
mounts the same MCP server with `SILLAGE_MCP_PERSONAL=1`, no
`SILLAGE_MCP_PROJECT`, and the current `SILLAGE_MCP_CONVERSATION`. The account is
resolved from that conversation; `SILLAGE_MCP_USER` cannot override it.

The assistant can use `list_projects`, project tools with an explicit target,
and `create_project`, `continue_in_project`, `move_session`, `delete_project` and `find_files`.
Project deletion removes Sillage data and preserves the project's disk folder.
File discovery covers accessible project folders; native CLI tools can search
elsewhere within the user's request and CLI permissions. Global instruction
edits still require an administrator.

Use the discussion's own directory for new work. If an idea needs a project or
delegated project sessions, create a dedicated project with `continue_in_project`;
do not borrow an unrelated catch-all project merely to satisfy a tool argument.
`list_models` works without a project and then uses the account's defaults.
Personal assistants can inspect, interrupt, steer and resume this account's
project sessions with `read_session`, `interrupt_session`, `steer_session` and
`message_session`. Sessions owned by other accounts remain inaccessible.

Without a `project` argument, `schedule_task`, `list_schedules`, `update_schedule`,
`run_schedule` and `create_automation` act on the account's **personal
automations**: tasks outside every project (`scheduled_tasks.project_id` NULL),
which only their creator sees and changes, administrators included. Each one gets
its own directory among the account's discussion folders when it is created, and
every run works there, so a run finds what the previous one left. Runs open as
personal sessions, with the account's default settings, and stay out of the
Discussions list: they sit under their task in **Automations**. A personal run
reaches its owner with `notify_user` (links, no action buttons, since those run
project actions); `request_decision` stays with project tasks, whose decisions
wait in the project's Activity. The same tools with `project` act on that
project's tasks, as before.

Without a `project` argument, `search_history`, `read_conversation` and
`list_sessions` cover the account's personal discussions and accessible projects.
Memory tools default to the account's personal memory, shared across its personal
discussions. Durable preferences and decisions are retained automatically.
**Personal memory** allows reading, editing and deleting notes, and reviewing
recent changes. Native memory file edits are captured when observed as well.
Project memory stays separate.

Each discussion receives a managed directory. Forks and CLI continuations reuse
it so native sessions keep their working directory. Deleting a discussion leaves
the directory in **Discussion folders**; deletion of an unused folder is a
separate, explicit operation. Server stores these files on its host, Desktop on
the local machine.

`continue_in_project` with `mode: "move"` creates a project and moves the current
discussion into it. A name alone uses the same folder suggestion as the interface.
Override it with `workspacePath` or `parentDir` and `directory`. Use `move_session({ project })` for an existing project. Finish the
turn after requesting either move. The session keeps its ID and full history.
Before a move to a shared project, explain that members will see all past messages
and attachments and obtain explicit agreement before setting `allowShared: true`.

For a separate linked session, use `mode: "brief"` and supply a `brief`. This keeps
the discussion private. Older callers supplying a brief without a mode keep this
behavior. Both creation modes accept selected relative `files` to copy without
overwriting, and an optional `prompt` for the first action in the project.
Original files and personal memory remain in place. The interface offers both
choices under **Create a project** and existing projects under **Move to a project**.

These capabilities belong to personal sessions. External global MCP clients and
project-scoped API tokens do not gain access to personal discussions.

## The welcome conversation and feature offers

The first run ends in a welcome conversation: a personal discussion where an agent
sets Sillage up with the person. Sillage mounts the server there with
`SILLAGE_MCP_WELCOME=1` as well, which adds three tools no other session gets:

- `show_welcome_card({ card, content? })` posts one settings card (`profile`,
  `appearance`, `work`, `features`, `instructions`, `address`, `remote`,
  `projects` or `recap`) under everything the agent writes in that turn. The person
  chooses on the card, Sillage saves it, and the answer arrives as their next
  message. `content` carries the agent's draft for `instructions`.
- `apply_user_setting({ setting, value })` sets what the agent may choose for
  someone who is not technical: `profile`, `theme`, `ambience`, `permission`
  (never the mode without safeguards, which only the person picks on the `work`
  card), `project_instructions` and `project_memory`.
- `show_interface({ element, caption })` highlights the rail, the column, the
  composer, the panel, the palette or the phone menu, with a short caption, in the
  windows where the conversation is open.

Every session, personal or in a project, also has
`propose_feature({ feature, reason?, asked? })`. With `asked: true`, for a feature
the person asked for in their own words, it turns the feature on at once and says
what it still needs. Without it, it offers a feature that the person's profile left
off, on a card where they accept or decline it. A feature they switched off
themselves is never offered, and an offer is made once per conversation. Agents
learn which features they may offer from their context.

## Installing MCP servers from a session

A session can propose a registry MCP server when a task needs tools Sillage does not
provide. `list_mcp_servers` prints the servers the session may receive, instance-wide
ones and those scoped to its project, with their transport and whether the session
currently gets them; secret values appear only as `{{secret.NAME}}` references.
`install_mcp_server` takes a `name`, a `transport` (`stdio` with `command`, `args`,
`env`, or `http`/`sse` with `url`, `headers`), an optional `purpose`, a suggested
`scope` and `secret_hints`. Nothing is installed by the call: the proposal appears in
the conversation as an editable form (`mcp_install.requested`), the user checks the
parameters, types the referenced secrets, picks the scope and installs or declines.
Secrets go straight to the encrypted store; the agent only ever sees the reference,
and a proposal with a credential written in clear is refused. The tool returns at
once, like `request_decision`; the outcome comes back as a message, and the server is
enabled in the requesting session (live for Claude, after the turn for the others).

Scopes: a **project** server reaches every conversation of its project without being
ticked in the composer and no other project; a **global** server is offered to every
conversation and ticked per conversation, because each one costs a process and context.
Names are unique across what one conversation receives, global servers plus its
project's, so two projects may each have their `postgres`; same rule as library skills.

Rights follow the one rule for scoped configuration (`apps/server/src/http/scope-access.ts`):
what is global belongs to administrators, what is in a project to its owner, and members
of a shared project read its configuration without changing it. Installing therefore
takes the project owner for the project scope and an administrator for the global one;
whoever the proposal is shown to may decline it. A typed secret is stored when the store
lacks it; replacing a stored one stays with administrators. The agent tools answer the
same way for the account their session runs for: `edit_instructions` and
`write_instructions` in project scope and `set_project_image` take the project owner's
session, global instructions an administrator's (`actingAccountOwnsProject` in
`sillage-mcp.mjs`, the twin of `assertScopeWriter`). Covered by
`apps/server/test/scope-rule.test.ts`. `set_project_image` goes on to the daemon
(`agent_requests`), which checks the owner again, reads and classifies the file like an
upload and writes the image, so other tabs show it; the MCP server resolves a relative
path against the session's directory first.

Code: `apps/server/src/agents/mcp-install.ts`, the answer route in `http/routes/mcp.ts`,
the form in `apps/web/src/components/chat/McpInstallPrompt.tsx`, the project page section
in `components/mcp/ProjectMcpServers.tsx`.

## Additional project folders

From a project session, `list_project_folders` lists the extra disk directories
available in Files. A session of the project owner can use
`attach_project_folder` with an existing absolute path when a related experiment
or recurring work takes place outside the main workspace. Every member can then
browse and edit the directory in Files across project sessions. Attaching a folder
keeps the agent's working directory and its CLI permissions intact. Attaching
the same folder again reuses the existing entry. The owner can remove the entry
from the project page, and the files stay on disk.

## Referencing sessions

Use `session:<conversation UUID>` to cite a Sillage conversation. `list_sessions`,
`search_history`, and `read_conversation` return this stable reference; the latter
also accepts it as its `id` argument. Search includes archived conversations.
The reference survives renames and archiving, and does not depend on a Server
hostname or a Desktop port. It identifies a session within the current instance;
it does not transfer conversations between installations.

In messages, Sillage renders the reference with the current title, CLI logo, and
the same details as the sidebar preview. Known bare UUIDs and same-origin
conversation URLs are recognized too. Fenced code is left intact. Users can insert
references with `@@` completion or copy one from a session's ellipsis/context menu.
The composer’s **Insert** button explains the available prefixes and opens their
suggestions: `@` files, `@@` sessions, `#` cards, plus `/` commands and `$` skills
when the agent publishes them. Choosing a prefix preserves the draft and does not
send a message. Project sessions resolve references within their project; personal
discussions resolve across sessions accessible to their account.

Outgoing references add only bounded identity metadata to the model input. The
journal keeps the original user text. Agents can read the relevant history with
`read_conversation`; mentioning a session does not contact or wake its agent.
When Sillage MCP is disabled, the metadata explicitly says that history tools
are unavailable. Deleted or inaccessible references expose no session details.

## OAuth for the HTTP MCP server

On Server, set the instance's public HTTPS origin (the welcome conversation or
`[server].public_url`). Loopback HTTP is supported for local testing. Desktop
keeps its existing API keys and local access model. The MCP client must be able to
reach the configured address. Add `https://<host>/api/v1/mcp` to the client and
choose OAuth with dynamic client registration (DCR). In [ChatGPT](https://developers.openai.com/api/docs/guides/custom-mcp-server),
for example, leave the client ID and secret blank.

- A missing or expired credential returns HTTP 401 with a Bearer challenge pointing
  to `/.well-known/oauth-protected-resource/api/v1/mcp`. The root version of this
  document also works. Follow `authorization_servers` to the issuer's
  `/.well-known/oauth-authorization-server`.
- Register at `POST /oauth/register` with HTTPS or loopback redirect URIs.
  Supported token authentication methods are `none`, `client_secret_basic` and
  `client_secret_post`. Ask for both `authorization_code` and `refresh_token`
  to keep the connection. Unused registrations can expire after seven days.
- Use `/oauth/authorize` with PKCE S256 and the exact MCP URL as `resource`.
  Send the same resource, redirect URI and verifier to `POST /oauth/token`
  as form data. The browser has ten minutes to approve. The single-use code
  expires after one minute. Both steps must complete on the same daemon.
- The OAuth scope `sillage:mcp` grants only the MCP transport. The owner selects
  projects and actions in Sillage. `inspect_access` reports `mcpPermissions`, the
  project list, CLI limits and the default for calls omitting `agent`. Use the
  current `tools/list` schemas. The same allowlist applies to direct tool calls.
- New grants store the individual actions, so changing a preset cannot silently
  change an existing connection. The original read, task and project levels keep
  their old tool sets until the owner changes the action permissions.
  Every grant can inspect the selected projects and agents. No OAuth grant
  includes `projects:write`, direct shell or filesystem
  tools, task webhooks, global instructions or personal instructions.
- Observer, the default, reads project instructions, memory and board cards.
  With context access, the server recommends consulting `read_instructions` and
  `read_memory` at initialization. No project content is sent automatically.
- Project manager adds local cards and notes and can start and control its own
  sessions. Follow the ID from `create_task` or `start_session` with `read_task`.
  Only `reply_task` with `kind: "question"` is allowed unless the owner explicitly
  enables approvals. Launches use one of the selected built-in CLIs. A delegated
  session runs with that CLI's safeguards and may change the workspace.
- Developer adds project history (including shared conversations), control of
  the owner's other sessions, memory and instruction edits, and scheduling.
  `list_tasks` with `scope: "user"` lists the account's tasks when allowed.
- Custom starts from the current permissions. Approvals and full board edits
  (including GitHub synchronization) each require a separate opt-in. The owner
  can change actions and CLI rules in Settings → API and MCP. Existing MCP
  sessions see the new limits on subsequent requests, including after refresh.
- **Run without approval** (`mcp:autonomous`) requires `mcp:delegate` and is
  independent of every preset. The owner must explicitly check it at consent or
  when editing the connection. It maps to `tasks:autonomous` internally, including
  the ability to launch unrestricted configurations. It never gives the client
  permission to answer prompts in other sessions. That is a separate action,
  `mcp:approve`, subject to the connection's control and project limits.
- Access tokens last up to one hour. Serialize refreshes and save the new pair
  on every refresh. The previous access token stops working, and reuse of any
  spent refresh token revokes the grant. After 90 days reconnect. The grant
  survives a restart and keeps the same project list, API identity and MCP sessions
  across token rotation. A daemon restart requires MCP initialization again.
- Revoke in Settings → API and MCP or post either credential as `token` to
  `/oauth/revoke` using the registered client authentication method. Existing
  agent sessions and schedules continue. The separate [OAuth relay](#installing-mcp-servers-from-a-session)
  handles the opposite direction, where Sillage signs in to another provider.

## Over HTTP, with an API token

For clients off the machine without SSH, the same server is available over HTTP:
`POST /api/v1/mcp`, MCP's “streamable HTTP” transport, behind an API token
(Settings → API and MCP). Any valid token can connect. Its scopes determine the
actions listed and accepted, exactly as with `GET /api/v1/tools` and
`POST /api/v1/tools/:name` in REST. See [the shared catalog and execution policy](api.md).

The **`mcp`** scope grants the project tools (history, board, memory, instructions,
worktrees, scheduling and session tools) through either transport. Structured task
tools (`create_task`, `read_task`, replies, events, etc.) use `tasks:*` scopes;
`list_agents` and `list_task_projects` use `projects:read`. `inspect_access` explains
the token's rights and defaults without an extra scope.

The bridge (`apps/server/src/http/v1/mcp.ts`) executes project tools in a global-mode
process under the token owner, restricted to the token's projects. Task tools reuse
the native REST handlers. The same dispatcher serves the REST tool endpoint.
Allowed CLIs, models, reasoning efforts and Claude spending caps apply to both
paths, including `start_session`, schedules, automations and session resumption.
An explicit model wins within those limits. For the connection's default CLI,
an omitted model uses the saved model or the CLI's own choice. With **Inherit
from project**, it follows the target project's model for that CLI at each launch.
Without a project preset, the owner's account settings apply. Only the model
is inherited. Other allowed CLIs start from their own project or account presets.

`inspect_access` exposes `executionPolicy.inheritProjectModel`. When true, use
`list_task_projects` for the starting model in each project and `list_models` for
the available choices. A forbidden default fails the launch. The client can
request an allowed model explicitly. See the [API defaults](api.md) for details.

Editing a key's execution permissions affects the next call of connected clients.
Local stdio clients inside Sillage retain their existing session/project defaults;
API token restrictions apply only to authenticated external clients.

- `initialize` opens the session and returns a `Mcp-Session-Id` header to send on
  subsequent requests; without it, or after thirty minutes without requests, `404`:
  the client starts again with `initialize`. `DELETE` closes the session.
- Always a JSON response, never an SSE stream; `GET` returns `405`.
- At most four sessions per token; beyond that, the oldest is closed.

Codex, from any workstation:

```toml
[mcp_servers.sillage]
url = "https://sillage.marlburrow.dev/api/v1/mcp"
bearer_token_env_var = "SILLAGE_TOKEN"   # exported in the shell launching codex
```

Claude Code:

```bash
claude mcp add --transport http sillage https://sillage.marlburrow.dev/api/v1/mcp \
  --header "Authorization: Bearer sillage_pat_…"
```

The token is the boundary: it writes instructions and memory, starts sessions, and
creates cards. Restricting it to selected projects limits its reach if leaked;
revoking it closes its sessions on the next message.

## Over stdio, on the machine or through SSH

The paths below are for a Linux script installation, where the current release is
under `~/.local/share/sillage/app/current`; the `.mjs` depends on `better-sqlite3`
compiled for the daemon's Node and must run with the same `node`.

Codex, in `~/.codex/config.toml` on the Sillage machine:

```toml
# Sillage MCP server, entire instance, acting as the database's only account
[mcp_servers.sillage]
command = "node"
args = ["/home/USER/.local/share/sillage/app/current/server/mcp/sillage-mcp.mjs"]
env = { SILLAGE_MCP_DB = "/home/USER/.local/share/sillage/sillage.db" }
```

From another workstation over SSH (the noninteractive `PATH` must find `node`):

```toml
[mcp_servers.sillage]
command = "ssh"
args = ["marldev", "SILLAGE_MCP_DB=/home/USER/.local/share/sillage/sillage.db SILLAGE_MCP_USER=USER node /home/USER/.local/share/sillage/app/current/server/mcp/sillage-mcp.mjs"]
```

Claude Code, same command and environment:

```bash
claude mcp add --scope user sillage -e SILLAGE_MCP_DB=/home/USER/.local/share/sillage/sillage.db -- node /home/USER/.local/share/sillage/app/current/server/mcp/sillage-mcp.mjs
```

To restrict scope to one project, add `SILLAGE_MCP_PROJECT` with the project ID
(from its Sillage URL): the tool list becomes a conversation's list again, without
`list_projects` or `project` parameters, but also without a session, so no
inter-session messages.

## In the code

- `GLOBAL`, `selectProject`, and `globalTools` in `sillage-mcp.mjs`: the project is
  process state set at the beginning of each call, and calls run sequentially to
  prevent overlap.
- `http/v1/mcp.ts`: the HTTP bridge, one process per session, shared REST/MCP catalog and token checks.
- `agent_requests.user_id` (migration 0041): a request without a conversation carries
  the account to act for; `AgentRequests.principal` makes it a requester without a
  session, and each handler skips what only makes sense for a session.
- Tests: `apps/server/test/mcp-global.test.ts`, `mcp-http.test.ts`, `mcp-acp-agents.test.ts`
  for the added agents, and the global case in `agent-requests.test.ts`.

### Editing project cards

Any session can edit a card in its project, even without being attached to it:
`update_card` takes its `number` and new `title` or `description`. The description
replaces the entire text; read the card before editing it. `add_card_note` and
`update_issue` also accept `number`; without one, they target the conversation's
attached card. In global mode, their `card` parameter is retained.
Changes to GitHub-linked cards synchronize to their issues.

### Tagging cards

Tags are defined per project and shared by its cards; each has a name, a color and
a description saying when it applies. `list_cards` prints every card's tags and the
catalog with those descriptions, and accepts `tag` to keep only cards carrying one.
It returns up to 40 cards per page. Use `limit` for a smaller page. When more
cards match, the response gives the remaining count and a numeric `cursor` for
the next call. Keep the same filters. Moving cards between calls can shift pages.
`create_card` and `update_card` take `tags`, a list of names that replaces the
card's set (an empty list clears it). Names match regardless of case; a new name
creates a tag unless the project owner turned off “Agents can create tags” in the
board's tag window, in which case the call is refused with the existing tags.
A card has at most 8 tags. Tags stay local to Sillage, even on GitHub-linked boards.

### Attaching a session to a card

A session started from a card is attached to it. Another session attaches itself
with `attach_card(number)` when it starts work on a card, for example when the user
asks to handle `#12` in an ordinary conversation: the board then counts it as work
on the card, a todo card moves to in progress, and the interface shows the card in
the session list, the conversation header and the side panel. `detach_card` undoes
it without moving the card. A session handles one card at a time; both tools exist
only in a session, not in global mode.

### Linking tickets

`link_cards` adds an explicit relationship; `unlink_cards` removes it. Both take
`number` (source ticket), `target` (target ticket), and `kind`:

| `kind` | From the source ticket | Reverse direction |
| --- | --- | --- |
| `blocks` | Blocks | `blocked_by`: is blocked by |
| `related` | Is related to | Same |
| `duplicates` | Duplicates | `duplicated_by`: is duplicated by |
| `parent` | Contains sub-ticket | `child`: is a sub-ticket of |
| `replaces` | Replaces | `replaced_by`: is replaced by |

The reverse direction is also accepted when creating and removing links. For
example, `link_cards(number: 12, target: 4, kind: "child")` makes #12 a sub-ticket
of #4. `read_card` shows relationships with linked tickets' titles and columns.
Any project session can manage them; in global mode, also specify `project`.

Both tickets must belong to the same project. A ticket cannot link to itself,
duplicate links are ignored, cycles are rejected, and a sub-ticket has at most
one parent. Relationships stay local to Sillage: they are not published on GitHub,
close no duplicates, and move no tickets. `#12` mentions in text remain simple references.
