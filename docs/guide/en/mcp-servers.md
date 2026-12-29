---
title: Connect MCP servers
nav: MCP servers
summary: Declare an integration once, for the whole instance or one project, and every agent that should use it gets it.
who: Global servers, an administrator. A project's servers, its owner. Anyone ticks global servers in their own conversations.
editions: [desktop, server]
where: ["{{ui:settings.title > settings.section.mcp}} | /settings/mcp", "{{ui:project.settings.title > project.section.mcp}} | /p/:project?section=mcp", "{{ui:composer.settings.title > cliDefaults.mcp.label}}", "{{ui:tour.step.panel.title > panel.tab.mcp}}"]
keywords: [add an MCP server, integrations, tools, oauth, linear, notion, sentry, github, atlassian, connectors, model context protocol]
features: [mcp, mcp-oauth, mcp-proposals]
related: [secrets-and-git, agent-tools, skills, api-and-external-mcp]
---

An MCP server gives agents tools of their own: an issue tracker, a database, a design tool, a
search engine. In Sillage you declare a server once, and Sillage hands it to whichever CLI a
conversation runs, Claude Code, Codex, OpenCode, Grok Build, Antigravity or Copilot, without
editing each CLI's configuration.

Servers live at two levels:

| Level | Declared in | Reaches |
| --- | --- | --- |
| Global | {{ui:settings.title > settings.section.mcp}} | Offered to every conversation of the instance, ticked where needed |
| Project | {{ui:project.settings.title > project.section.mcp}} | Every conversation of that project, always on |

A global server is off by default, because each one starts a process and takes room in the
agent's context. A project's servers are on in all its conversations.

## Declare a server

1. Open {{ui:settings.title > settings.section.mcp}} for a global server, or
   {{ui:project.settings.title > project.section.mcp}} for a project server.
2. Click {{ui:mcp.create.title}} ({{ui:mcp.create.open}} on a phone).
3. Give it a {{ui:mcp.name.label}}: letters, digits, hyphens and underscores. The CLI prefixes
   the server's tools with it.
4. Choose the {{ui:mcp.transport.label}}:
   - {{ui:mcp.transport.stdio}} runs a command on the machine, with its
     {{ui:mcp.args.label}} and {{ui:mcp.env.label}}.
   - {{ui:mcp.transport.http}} or {{ui:mcp.transport.sse}} connects to a remote address, with its
     {{ui:mcp.url.label}} and an {{ui:mcp.auth.label}} method.
5. Click {{ui:mcp.create.action}}.

> [!WARNING]
> A token or key typed directly into a field is stored as plain text. Store it as a secret
> instead and write `{{secret.NAME}}` in the header or variable: Sillage substitutes it when the
> CLI starts, and the value never reaches the agent. See [Secrets and Git access](secrets-and-git.md).

## Turn a global server on

A global server reaches a conversation only where it is ticked:

- **In one conversation**: open {{ui:composer.settings.title}} from the composer and tick it
  under {{ui:cliDefaults.mcp.label}}.
- **In every new conversation of a project**:
  {{ui:project.settings.title > project.section.agents > project.defaults.title}}.
- **In every new conversation you start with a CLI**: {{ui:cliDefaults.mcp.label}} in the
  {{ui:cliSettings.tab.defaults}} tab of that CLI's page in {{ui:settings.title}}.

Conversations already open keep their own choice.

## Sign in with OAuth

Hosted servers such as Linear, Notion, Sentry, Cloudflare or Atlassian sign users in through
their own page rather than with a token.

1. Declare the server with the {{ui:mcp.transport.http}} transport and choose
   {{ui:mcp.auth.oauth}} under {{ui:mcp.auth.label}}.
2. In the list of servers, click {{ui:mcp.oauth.signIn}} and complete the provider's sign-in.

Each account signs in with its own provider account, even on a global or project server.
Sillage keeps the tokens, renews them, and relays the agent's requests: no CLI ever holds them.
When a sign-in expires, the server shows {{ui:mcp.oauth.reconnect}}.

> [!NOTE]
> On Server, the provider sends your browser back to the instance's public address. Some
> providers, Atlassian among them, ask an administrator of your organisation to allow that
> address first.

## Let an agent propose a server

When a task needs an integration, an agent can propose one in the conversation. You see
what it would run or call, whole: check it, correct it under {{ui:mcpInstall.edit}}, choose the {{ui:mcpInstall.scope.label}} (project or
global), type any secrets yourself, then click {{ui:mcpInstall.install}} or
{{ui:request.decline}}. Nothing is written before you confirm, and the secrets you type never
reach the agent or the conversation.

Installing in a project's scope takes its owner; in the global scope, an administrator.

## Check and reconnect a server

The conversation panel's {{ui:panel.tab.mcp}} tab lists the servers the session received, with
their state and tools. A server that was down when the session started can be brought back with
{{ui:panel.mcp.reconnect}}, without restarting the session. Claude Code also retries failed
servers at the start of each turn.

Servers marked {{ui:panel.mcp.external}} were declared in the CLI's own configuration, outside
Sillage.

> [!TIP]
> Sillage passes its servers to the CLIs in memory at each launch and writes nothing to
> `~/.claude.json`, `~/.codex/config.toml` or `opencode.json`. A conversation resumed directly in
> a CLI, outside Sillage, does not have them.

## Use only Sillage's servers

Claude Code also reads servers from `~/.claude.json` and the claude.ai connectors. To keep a
conversation to the servers declared in Sillage, turn on
{{ui:composer.mcp.strict}} in {{ui:composer.settings.title}}. Codex always reads its own
`config.toml`.
