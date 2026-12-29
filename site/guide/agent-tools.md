# Choose the tools Sillage gives your agents

> Turn Sillage's tool families on or off for the whole instance and for each project, and know which tools are always on.

- Where: **Settings › Agent tools** (address in Sillage `/settings/outils-agents`)
- Where: **Project settings › Agents › Agent tools** (address in Sillage `/p/:project?section=agents`)
- Who: The instance defaults, an administrator. A project's choice, its owner. Members work with whatever is set, and do not see the project's Agents section.
- Editions: Desktop and Server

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
| **History and sessions** | Search past conversations, read a thread, see who works on what, time spent | On |
| **Board** | Read and update cards, leave notes, link cards and GitHub issues | On |
| **Coordination** | Start sessions, message or wait for another one, move a session to its project | On |
| **Schedules and automations** | Schedule recurring or deferred work, review, change and test-run scheduled tasks, create webhook automations and manage [GitHub PR watches](pull-requests.md) | On |
| **Worktrees** | Create, list and clean up worktrees Sillage tracks | On |
| **Actions and terminals** | List, propose and run the project's buttons (dev server, tests, scripts), and read the panel terminals | On |
| **Instructions** | Read and edit the shared instructions when you give a lasting rule | On |
| **Project setup** | Project image, attached folders, MCP servers and skills to propose | On |
| **Browser** | A headless browser agents drive, which you can watch and take over | Off |
| **Your browser** | Agents act in your own browser, through the Sillage extension, while you allow it | On |

The browser is off by default because it downloads a browser engine and runs heavy processes: an
instance should opt in. **Your browser** is on, but until you link a browser it
adds a single small tool, which lets an agent offer you the extension. See [browsers](browsers.md).
Cross-project reach is a related switch in the same project card, see
[coordinate sessions](coordinate-sessions.md).

## Set the defaults for the instance

1. Open **Settings › Agent tools** (administrators only).
2. Turn each family on or off.
3. For the browser family, the **Agents’ browser** group (**Browser tools** on a phone) shows the engine found on the
   machine, with its version, and offers **Install** to download what is missing:
   Playwright MCP, and a Chromium of about 170 MB when no browser is found. When Sillage has a more
   recent Chromium to offer, or the browser found cannot run here, a button downloads one next to it:
   browsers already open keep theirs until they close. When the engine does not start, the group says
   why and [what to change](browsers.md#when-a-browser-does-not-open).

The same choice is offered when you first set Sillage up, and these defaults apply to every project
that does not override them.

## Choose for one project

1. Open **Project settings › Agents** (the project's owner).
2. In the **Agent tools** card, each family has a menu: follow the instance default
   (shown as **Default (on)** or **Default (off)**), or force it
   **On** or **Off**.

A project's choice wins over the instance's. The **Agents** section is shown to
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
