# Connect MCP servers

> Declare an integration once, for the whole instance or one project, and every agent that should use it gets it.

- Where: **Settings › MCP servers** (address in Sillage `/settings/mcp`)
- Where: **Project settings › MCP** (address in Sillage `/p/:project?section=mcp`)
- Where: **Conversation settings › MCP servers**
- Where: **The panel › MCP**
- Who: Global servers, an administrator. A project's servers, its owner. Anyone ticks global servers in their own conversations.
- Editions: Desktop and Server

An MCP server gives agents tools of their own: an issue tracker, a database, a design tool, a
search engine. In Sillage you declare a server once, and Sillage hands it to whichever CLI a
conversation runs, Claude Code, Codex, OpenCode, Grok Build, Antigravity or Copilot, without
editing each CLI's configuration.

Servers live at two levels:

| Level | Declared in | Reaches |
| --- | --- | --- |
| Global | **Settings › MCP servers** | Offered to every conversation of the instance, ticked where needed |
| Project | **Project settings › MCP** | Every conversation of that project, always on |

A global server is off by default, because each one starts a process and takes room in the
agent's context. A project's servers are on in all its conversations.

## Declare a server

1. Open **Settings › MCP servers** for a global server, or
   **Project settings › MCP** for a project server.
2. Click **New server** (**Declare a server** on a phone).
3. Give it a **Name**: letters, digits, hyphens and underscores. The CLI prefixes
   the server's tools with it.
4. Choose the **Transport**:
   - **Local command (stdio)** runs a command on the machine, with its
     **Arguments** and **Environment variables**.
   - **HTTP** or **SSE** connects to a remote address, with its
     **URL** and an **Authentication** method.
5. Click **Declare the server**.

> [!WARNING]
> A token or key typed directly into a field is stored as plain text. Store it as a secret
> instead and write `{{secret.NAME}}` in the header or variable: Sillage substitutes it when the
> CLI starts, and the value never reaches the agent. See [Secrets and Git access](secrets-and-git.md).

## Turn a global server on

A global server reaches a conversation only where it is ticked:

- **In one conversation**: open **Conversation settings** from the composer and tick it
  under **MCP servers**.
- **In every new conversation of a project**:
  **Project settings › Agents › Project defaults**.
- **In every new conversation you start with a CLI**: **MCP servers** in the
  **Defaults** tab of that CLI's page in **Settings**.

Conversations already open keep their own choice.

## Sign in with OAuth

Hosted servers such as Linear, Notion, Sentry, Cloudflare or Atlassian sign users in through
their own page rather than with a token.

1. Declare the server with the **HTTP** transport and choose
   **OAuth sign-in** under **Authentication**.
2. In the list of servers, click **Sign in** and complete the provider's sign-in.

Each account signs in with its own provider account, even on a global or project server.
Sillage keeps the tokens, renews them, and relays the agent's requests: no CLI ever holds them.
When a sign-in expires, the server shows **Sign in again**.

> [!NOTE]
> On Server, the provider sends your browser back to the instance's public address. Some
> providers, Atlassian among them, ask an administrator of your organisation to allow that
> address first.

## Let an agent propose a server

When a task needs an integration, an agent can propose one in the conversation. You see
what it would run or call, whole: check it, correct it under **Edit the parameters**, choose the **Scope** (project or
global), type any secrets yourself, then click **Install** or
**Decline**. Nothing is written before you confirm, and the secrets you type never
reach the agent or the conversation.

Installing in a project's scope takes its owner; in the global scope, an administrator.

## Check and reconnect a server

The conversation panel's **MCP** tab lists the servers the session received, with
their state and tools. A server that was down when the session started can be brought back with
**Reconnect**, without restarting the session. Claude Code also retries failed
servers at the start of each turn.

Servers marked **From the CLI** were declared in the CLI's own configuration, outside
Sillage.

> [!TIP]
> Sillage passes its servers to the CLIs in memory at each launch and writes nothing to
> `~/.claude.json`, `~/.codex/config.toml` or `opencode.json`. A conversation resumed directly in
> a CLI, outside Sillage, does not have them.

## Use only Sillage's servers

Claude Code also reads servers from `~/.claude.json` and the claude.ai connectors. To keep a
conversation to the servers declared in Sillage, turn on
**Only use servers declared in Sillage** in **Conversation settings**. Codex always reads its own
`config.toml`.
