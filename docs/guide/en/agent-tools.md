---
title: Choose the tools Sillage gives your agents
nav: Agent tools
summary: Turn Sillage's tool families on or off for the whole instance and for each project, and know which tools are always on.
who: The instance defaults, an administrator. A project's choice, its owner. Members work with whatever is set, and do not see the project's Agents section.
editions: [desktop, server]
where: ["{{ui:settings.title > settings.section.agentTools}} | /settings/outils-agents", "{{ui:project.settings.title > project.section.agents > agentTools.project.title}} | /p/:project?section=agents"]
keywords: [tools, mcp, families, context size, tokens, browser, board tools, coordination, disable, search_guide, read_guide]
features: [agent-tools]
related: [mcp-servers, coordinate-sessions, browsers, board, scheduled-tasks, instructions-and-memory]
---

On top of each CLI's own tools, Sillage gives every agent a set of tools of its own: search the
history, read and move board cards, start or message another session, schedule a task, create a
worktree, run a project action, edit the instructions. They are grouped in **families**, and you
decide which families a session receives.

Turning a family off removes it entirely from the session: its tools leave the list the agent sees, and
the guidance that mentions them leaves the startup context. That matters most for Codex, OpenCode,
Grok Build and Antigravity, which load the description of every tool at the start (about 12,000
tokens for the whole Sillage server), so trimming families shortens every one of their sessions.
Claude Code loads tools on demand. A family you never use is better switched off.

## The families

| Family | What it gives agents | Default |
| --- | --- | --- |
| {{ui:agentTools.family.history}} | Search past conversations, read a thread, see who works on what, time spent | On |
| {{ui:agentTools.family.board}} | Read and update cards, leave notes, link cards and GitHub issues | On |
| {{ui:agentTools.family.coordination}} | Start sessions, message or wait for another one, move a session to its project | On |
| {{ui:agentTools.family.automations}} | Schedule recurring or deferred work, review, change and test-run scheduled tasks, create webhook automations and manage [GitHub PR watches](pull-requests.md) | On |
| {{ui:agentTools.family.worktrees}} | Create, list and clean up worktrees Sillage tracks | On |
| {{ui:agentTools.family.actions}} | List, propose and run the project's buttons (dev server, tests, scripts), and read the panel terminals | On |
| {{ui:agentTools.family.instructions}} | Read and edit the shared instructions when you give a lasting rule | On |
| {{ui:agentTools.family.project}} | Project image, attached folders, MCP servers and skills to propose | On |
| {{ui:agentTools.family.browser}} | A headless browser agents drive, which you can watch and take over | Off |
| {{ui:agentTools.family.userBrowser}} | Agents act in your own browser, through the Sillage extension, while you allow it | On |

The browser is off by default because it downloads a browser engine and runs heavy processes: an
instance should opt in. {{ui:agentTools.family.userBrowser}} is on, but until you link a browser it
adds a single small tool, which lets an agent offer you the extension. See [browsers](browsers.md).
Cross-project reach is a related switch in the same project card, see
[coordinate sessions](coordinate-sessions.md).

## Set the defaults for the instance

1. Open {{ui:settings.title > settings.section.agentTools}} (administrators only).
2. Turn each family on or off.
3. For the browser family, the {{ui:agentTools.browser.own}} group ({{ui:agentTools.browser.title}} on a phone) shows the engine found on the
   machine, with its version, and offers {{ui:agentTools.browser.install}} to download what is missing:
   Playwright MCP, and a Chromium of about 170 MB when no browser is found. When Sillage has a more
   recent Chromium to offer, or the browser found cannot run here, a button downloads one next to it:
   browsers already open keep theirs until they close. When the engine does not start, the group says
   why and [what to change](browsers.md#when-a-browser-does-not-open).

The same choice is offered when you first set Sillage up, and these defaults apply to every project
that does not override them.

## Choose for one project

1. Open {{ui:project.settings.title > project.section.agents}} (the project's owner).
2. In the {{ui:agentTools.project.title}} card, each family has a menu: follow the instance default
   (shown as {{ui:agentTools.project.inherit.on}} or {{ui:agentTools.project.inherit.off}}), or force it
   {{ui:agentTools.project.on}} or {{ui:agentTools.project.off}}.

A project's choice wins over the instance's. The {{ui:project.section.agents}} section is shown to
the project's owner only: members of a shared project work with what is set.

## When a change applies

A change applies when a session next starts its CLI. A running session keeps the tools it received, so
open a new conversation, or let the current one restart, to see the difference.

## Tools that are always on

A few tools are not in any family and cannot be switched off:

- Naming the session and filing it under a topic, and presenting a dev server's preview in the
  thread.
- Listing your projects.
- Reading and writing the project memory, when the project keeps its memory in Sillage, since the
  CLIs other than Claude Code write it through these tools.
- Asking you for a decision and notifying you, only in autonomous sessions (scheduled tasks,
  automations, board maintenance) whose source allows it.
- In [personal discussions](personal-discussions.md), their own tools: creating a project,
  continuing the discussion in a new project, deleting a project and finding files in your projects.
- `search_guide` and `read_guide`, which let an agent answer from this user guide, for the installed
  version, when you ask what Sillage can do or where a setting lives: it replies with the page to open
  and who may change it.
- Asking you for a git token when a push or a fetch fails for want of one, from a card in the
  conversation ([Git access](secrets-and-git.md)).
