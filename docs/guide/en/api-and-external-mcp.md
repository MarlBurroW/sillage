---
title: Drive Sillage from your own tools
nav: API and external MCP
summary: Create API tokens, call the task API or the shared tool catalog from scripts, and connect an external CLI or app to Sillage's MCP server.
who: Each account creates and revokes its own tokens. A token acts as its owner, inside the projects the owner can see and the project restrictions chosen for the token.
editions: [desktop, server]
where: ["{{ui:settings.title > settings.section.api}} | /settings/api"]
keywords: [ChatGPT, OAuth, public API, rest, bearer, token, key, scopes, automation, script, integration, ci, endpoint, stdio, ssh, streamable http, webhook, mcp client]
features: [task-api, external-mcp, mcp-authorization]
related: [mcp-servers, agent-tools, webhooks-and-issues, scheduled-tasks, remote-access, users-and-permissions]
---

Sillage has a front door for your own tools. A script or a service can create work, follow its
events, answer an agent's question, steer or interrupt a session. An external agent, in Claude Code
or Codex on another machine, can read a project's history, board, instructions and memory through
Sillage's MCP server. Both share permissions and an action catalog. An MCP client can also sign in with OAuth on Server.

| Door | For | Address |
| --- | --- | --- |
| REST API | Scripts, CI, services | `/api/v1` |
| MCP over HTTP | An agent or app that speaks MCP | `POST /api/v1/mcp` (streamable HTTP) |
| MCP over stdio | A CLI on the Sillage machine, or through SSH | the `sillage-mcp.mjs` server |

The full reference lives in the repository: the
[API reference](https://github.com/MarlBurroW/sillage/blob/main/docs/api.md) and the
[MCP guide](https://github.com/MarlBurroW/sillage/blob/main/docs/mcp.md). On Desktop the app
listens on the loopback address only: keys connect clients on that computer and do not expose
the app.

The session list shows {{ui:sessionRows.badge.mcp}} for MCP launches over HTTP or stdio and
{{ui:sessionRows.badge.api}} for REST calls, including the REST tool catalog. One key can produce
both badges. The session keeps the connection name and badge even if you delete the key. An older
external session shows a lightning bolt if Sillage cannot determine how it started.

## Create a token

1. Open {{ui:settings.title > settings.section.api}}.
2. Click {{ui:apiTokens.new}}. The same token serves a script and an MCP client.
3. Give it a {{ui:apiTokens.label.label}}: what uses it. The name is shown on the tasks it
   launches.
4. Choose its {{ui:apiTokens.lifetime.label}}: {{ui:apiTokens.lifetime.none}}, or an expiry of 30,
   90 or 365 days.
5. Tick the {{ui:apiTokens.scopes.label}}. All but the project creation and the unattended scope
   are ticked at first:

   | Scope | Allows |
   | --- | --- |
   | {{ui:apiTokens.scopeLabel.projectsRead}} | List the projects and conversations the token can see, and the available CLIs |
   | {{ui:apiTokens.scopeLabel.projectsWrite}} | Create projects (only for a token without project restrictions) |
   | {{ui:apiTokens.scopeLabel.tasksRead}} | Read tasks, their status and their results |
   | {{ui:apiTokens.scopeLabel.tasksWrite}} | Launch, answer and stop tasks |
   | {{ui:apiTokens.scopeLabel.autonomous}} | Automatically approve extra tool permissions and allow unrestricted CLI modes |
   | {{ui:apiTokens.scopeLabel.tools}} | Project tools: history, board, memory, instructions, worktrees, scheduling, session launches, through REST and MCP |

6. Set {{ui:apiTokens.projects.access}} to
   {{ui:apiTokens.projects.all}} (every project you can see) or {{ui:apiTokens.projects.selected}}.
   A token restricted this way cannot create projects, and reaches less if it leaks.
7. Under {{ui:apiTokens.policy.title}}, set what sessions it launches may use. The
   [agents an administrator added](added-agents.md) are apart, under {{ui:acp.agents.others}}, and off
   at first.
8. When the token can launch sessions, open {{ui:apiKeys.more}} for the rest: the CLI, model, effort
   and {{ui:apiTokens.permission.label}} used when the client omits a choice, an optional budget cap per
   session (Claude only, {{ui:apiTokens.policy.budget}}) and a {{ui:apiTokens.webhook.label}}. That
   address is called when a task finishes, blocks on a request, fails or is stopped, signed with a secret shown
   at creation.
9. Click {{ui:apiKeys.create}} ({{ui:apiTokens.create.action}} on a phone) and copy the token now. Only its fingerprint is stored, so
   it cannot be shown again.

{{ui:apiTokens.edit.action}} changes a token's permissions and defaults without replacing the
secret, for the next calls, including clients already connected. Sessions already running are not
interrupted. {{ui:apiTokens.action.revoke}} stops a token at once; the tasks it launched keep their
history.

> [!WARNING]
> A token acts on your behalf. Treat it like a password, restrict it to the projects it needs, and
> give it an expiry when a script runs only for a while. Tokens cannot create other tokens: that
> stays a human action in the interface.

## Call the task API

Send the token as `Authorization: Bearer <token>`. The paths are under `/api/v1`:

| Do | Call |
| --- | --- |
| See what the token may do | `GET /access` |
| List projects and CLIs | `GET /projects`, `GET /agents` |
| Create a project | `POST /projects` (needs the project-creation scope) |
| Start work | `POST /projects/:id/tasks`, with `prompt`, and optionally `agent`, `model`, `effort` |
| List and read tasks | `GET /tasks`, `GET /tasks/:id` |
| Follow events | `GET /tasks/:id/events` |
| Send a message | `POST /tasks/:id/messages` |
| Steer a running turn | `POST /tasks/:id/steer` |
| Interrupt | `POST /tasks/:id/interrupt` |
| Answer a permission or a question | `POST /tasks/:id/replies/:requestId` |

A message or a steer writes as you, as if you typed it: the task moves to the top of its project's
list, and an archived task comes back out of the archive.

Instead of waiting in a loop, give the token a {{ui:apiTokens.webhook.label}} and receive a call
when work finishes or needs an answer.

The same actions, and the project tools, are also available as a catalog: `GET /api/v1/tools`
lists what the token may call, with JSON schemas, and `POST /api/v1/tools/:name` calls one with its
arguments as the JSON body. Check `isError` in the result even on an HTTP 200.

A request that asks for a CLI, model or effort the token does not allow is refused
(`token_agent_denied`, `token_model_denied`, `token_effort_denied`, `token_budget_denied`).
These limits also apply to inherited values.

## Connect an MCP client with OAuth

On **Server**, an administrator must [set the public HTTPS address](remote-access.md).
Your MCP client must be able to reach it and support dynamic client registration (DCR)
and PKCE with S256. On Desktop, use a local API key or stdio.

1. Open {{ui:settings.title > settings.section.api}}. On a computer choose {{ui:apiKeys.tab.client}}.
   Copy the address next to {{ui:mcpConsent.oauth}}.
2. Add an MCP server in your client. Paste the address and choose OAuth with dynamic client
   registration. In ChatGPT, for example, add a custom server and leave the client ID and secret blank.
3. Sign in to Sillage if asked. Check the recipient domain and your account. Choose at least
   one project. This connection acts as the account shown on this screen.
4. Under {{ui:mcpConsent.preset}}, choose what this connection can do.
5. If the client can start sessions, check one or more boxes under {{ui:mcpConsent.agents}}.
   When several are selected, choose the {{ui:apiTokens.agent.label}} to use when the client
   leaves the choice to Sillage. Click {{ui:mcpConsent.allow}}.

| Preset | What the client can do |
| --- | --- |
| {{ui:mcpConsent.observer}} (default) | Read the project's Sillage instructions, memory and board. No session access. |
| {{ui:mcpConsent.manager}} | Also add local cards and notes, start agents, follow and steer this connection's sessions, stop them and answer their questions. |
| {{ui:mcpConsent.developer}} | Also search project history including other members' conversations, control your other sessions, edit memory and instructions, and manage scheduled tasks. |
| {{ui:mcpConsent.custom}} | Start with the current choices and change individual permissions. Removing a prerequisite removes its dependent permissions too. |

To let the client answer pending requests, select {{ui:mcpConsent.approve}} under
{{ui:mcpConsent.custom}}. Editing existing cards or publishing to a linked GitHub repository
also requires a separate permission.
The presets keep new cards and notes local even on a board that usually publishes new issues.
Sillage checks the account's own rights on every project.

For example, to delegate work on a store, select just that project and {{ui:mcpConsent.manager}}.
The client receives guidance to consult the existing instructions and memory before proposing work.
It decides whether to follow that guidance. A session it launches runs as you and can change files
according to the selected CLI's permissions. The connection itself has no direct shell or file tools.

Under {{ui:settings.title > settings.section.api}}, open the menu for **OAuth · domain**.
Choose {{ui:apiTokens.edit.action}} to change permissions, limits or defaults without reconnecting.
Changes apply from the next call.

Choose {{ui:apiTokens.action.revoke}} to stop access. Existing connections keep their original permissions
until you change them. Access lasts up to 90 days with automatic renewal, or one hour without it.
To change the projects, revoke and reconnect. Revocation leaves running sessions and scheduled tasks
in place. OAuth credentials work only with the MCP server.

## Tool approvals in sessions started by API or MCP

Sillage allows its internal read-only tools, including reading instructions, memory,
worktrees and cards. When an agent asks for extra permission to run a command or edit
a file, Sillage answers immediately. The session can continue without waiting for you.

| {{ui:apiTokens.scopeLabel.autonomous}} | What happens when the agent needs extra permission |
| --- | --- |
| Off by default | Sillage declines that action. The agent can still do what the CLI already allows. |
| On | Sillage approves that call automatically. This also allows unrestricted CLI modes. |

For OAuth, check the box below {{ui:mcpConsent.preset}} when you connect or under
{{ui:apiTokens.edit.action}} later. It appears when the client can start agents.
No preset turns it on. For an API key, choose the scope when creating the key.
A local stdio client has no key, so it cannot grant extra permissions.

The original connection's current rights apply to each request, even during a session.
Questions, plan reviews and sign-in forms still need an answer. Manually started
sessions keep their usual approval settings.

If the client can still read progress but `steer_task` returns `config_requires_autonomous`,
check the session settings. In Codex, either `never` or `danger-full-access` requires this
permission. Restore `on-request` and `workspace-write` to resume steering without granting
more access. You can keep both settings even if you enable {{ui:apiTokens.scopeLabel.autonomous}}.

## How Sillage chooses a model

For an OAuth connection or an API key, open {{ui:apiTokens.edit.action}} and scroll to
{{ui:apiTokens.model.label}}. The client can request an allowed CLI and model explicitly.
When the client omits the CLI, Sillage uses the {{ui:apiTokens.agent.label}}. When it omits the model,
the following rules apply.

| Choice for the default CLI | Model used for a new session |
| --- | --- |
| A specific model | That model, across all projects. |
| {{ui:apiTokens.model.project}} | The target project's model for this CLI. Without a preset for this CLI, Sillage uses the connection owner's account settings, then the CLI's own default. |
| {{ui:apiTokens.model.default}} | The CLI chooses directly, skipping project and account presets. New OAuth connections start here. |

If a project preset explicitly leaves the model to the CLI, Sillage honours that choice.
{{ui:apiTokens.model.project}} follows model changes on future launches. Effort, permissions
and budget stay with the connection. For a different allowed CLI, Sillage uses its project
preset or, if absent, its account settings.

For example, set Codex as the default CLI and choose {{ui:apiTokens.model.project}}.
When the client sends only a prompt for your store, Codex uses the store's model.
If that model is forbidden, the launch fails. To enforce a single model, allow only one
CLI and select only that model under {{ui:apiTokens.policy.models}}.

You can check the setting without starting a session. Ask your MCP client to call
`inspect_access` to see whether inheritance is enabled, then `list_task_projects` to read
the starting model for each accessible project. An empty model lets the CLI choose.

## Connect an external CLI to Sillage's MCP server

This is the reverse of [connecting MCP servers](mcp-servers.md): an agent elsewhere uses Sillage as
its server. Tools are filtered by the token's scopes and restricted to its projects.

**Over HTTP**, for a client on another machine. Under {{ui:settings.title > settings.section.api}},
{{ui:apiKeys.tab.client}} ({{ui:apiTokens.mcpGuide.toggle}} on a phone) shows the three settings for an API key: the transport
(streamable HTTP, not stdio or SSE), the URL, `https://<your-address>/api/v1/mcp`, and the
authentication, an `Authorization: Bearer <token>` header. On a computer, choose your client to get its lines ready to copy. For Claude Code:

```bash
claude mcp add --transport http sillage https://<your-address>/api/v1/mcp \
  --header "Authorization: Bearer <token>"
```

For Codex, in `~/.codex/config.toml`:

```toml
[mcp_servers.sillage]
url = "https://<your-address>/api/v1/mcp"
bearer_token_env_var = "SILLAGE_TOKEN"
```

At most four MCP sessions stay open per token; the oldest closes beyond that.

**Over stdio**, for a CLI on the Sillage machine, or from another workstation through SSH. The
server, `sillage-mcp.mjs` in the installed release, runs with `node`, reads the database
directly and trusts whoever can launch it: there is no token. The environment variable
`SILLAGE_MCP_DB` points to the database, and `SILLAGE_MCP_PROJECT` limits it to one project.
Details and paths are in the MCP guide linked above.

> [!NOTE]
> Messages between sessions stay inside Sillage: an external client has no session to receive
> them. Instead it can read, steer, interrupt, reply to and message the sessions of its account.
