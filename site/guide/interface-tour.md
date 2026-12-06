# Find your way around the interface

> The rail, the column, the conversation, the panel and the palette, named one by one, so you (or an agent) can give and follow directions.

- Where: **The rail: your spaces**
- Where: **The column: what the space holds**
- Where: **The panel**
- Where: **The palette**
- Where: **Settings › About › Replay the interface tour** (address in Sillage `/settings/a-propos`)
- Editions: Desktop and Server

Sillage's navigation has two levels. The **rail**, a narrow strip on the left, picks a space. The **column** next to it lists what that space holds. The page itself, usually a conversation, fills the rest, with an optional **panel** on its right. This page names each part, as the first-run interface tour does.

## The rail

Every rail entry does one thing: it selects a space. Hover an entry for its name and state. From top to bottom:

| Entry | What it opens |
| --- | --- |
| **Search** | The command palette (see below). |
| **Activity** | Every session running or waiting on you, across all projects. A number badge counts what waits on an answer. On a wide screen, the page beside it becomes the session wall ([session-wall](session-wall.md)). |
| **Notifications** | Messages from Sillage and from your automations, read or not. |
| **Discussions** | Conversations held outside any project. |
| **Benchmarks** | Model comparisons. |
| Your projects | One mark per project. Right-click a mark for **Project settings** and **Remove from the rail**. Drag marks to reorder them. |
| **Add to the rail** | Choose which projects the rail keeps, or create one (**New project**). A project opened this way and not kept stays in the rail until you pick another space. |
| **Radio** | A switch for the radio player, not a space. |
| **Appearance** | A panel over the page with the main appearance settings, not a space: [appearance-and-preferences](appearance-and-preferences.md#from-the-rail). |
| **Services**, **Resources**, **Consumption** | Full-width tool pages: [services-and-resources](services-and-resources.md) and [consumption](consumption.md). |
| **Settings** | All settings (see below). A dot shows an available update. |
| Your initial | On Server, the account menu with **Log out**. Desktop has no account to sign out of. |

On a wide screen, pressing the space you are already in folds its column; press again to show it. The shortcut is <kbd>Ctrl</kbd> <kbd>B</kbd> (<kbd>⌘</kbd> <kbd>B</kbd> on a Mac). The column can be dragged wider or narrower.

## The column

The column lists what the selected space holds. **Services**, **Resources**, **Consumption** and **Settings** have none: they use the full width.

- ****Activity****: what waits on you, what is running, what changed unseen, and your favorite sessions. Beside a wide page, choosing a row brings that session's tile forward on the wall ([session-wall](session-wall.md)). Waiting questions and decisions are answered here: see [activity-and-notifications](activity-and-notifications.md).
- ****Notifications****: the messages, with buttons to mark all read, delete read ones and open the notification settings.
- ****Discussions****: personal conversations, plus **Personal memory** and **Discussion folders**.
- ****Benchmarks****: your model comparisons ([benchmarks](benchmarks.md)).
- **A project**: its name and folder at the top, a menu of project actions, then the **views bar**, then the sessions.

### A project's views bar

A row of icons under the project name. Each has a tooltip, and most show a count.

| View | Opens |
| --- | --- |
| **Board** | The project's cards: [board](board.md). The figure counts open cards, in amber when some await review. |
| **Worktrees** | Appears once the project has extra worktrees: [worktrees](worktrees.md). |
| **Automations** | The project's scheduled tasks and automations: [scheduled-tasks](scheduled-tasks.md). |
| **Settings** | The project's settings. Members see them read-only. |

### The sessions list

Under the bar, **Sessions** lists the project's conversations, grouped under topics when you use them ([topics](topics.md)). Three buttons sit in its heading: **Filter sessions**, **New topic** and **New session**. Archived sessions are in a folded section below, headed by their count. How a row looks is a setting ([appearance-and-preferences](appearance-and-preferences.md)).

## The conversation

A conversation has three parts.

**The header** carries the title and, on the right, an action bar. Depending on the conversation, it holds:

- **Account usage**, the project instructions (or **Memory and instructions** in a personal conversation) and **Search the conversation**.
- **Export and share** (the conversation's owner only), **Compact the context** and **Session details**.
- **Create a project** in a personal conversation, **Continue in another CLI...** to hand it to another agent ([switch-agents](switch-agents.md)), and **Move to another project** where moving is allowed.
- In a project conversation, **Link to a card** (or, once a card is linked, a button that shows or hides it in the panel), and **Actions** for the project's actions ([terminals-and-actions](terminals-and-actions.md)).
- **Enter focus mode**, which keeps only the conversation on screen ([appearance-and-preferences](appearance-and-preferences.md)).
- At the far right corner, **Open the panel** or **Close the panel**.

**The thread** shows messages, tool calls and what the agent changed.

**The composer** is at the bottom: write your message, and use the controls around it for the model and effort, the permissions and the other conversation settings. See [composer-and-status-line](composer-and-status-line.md). On a new conversation, you choose the agent first, under **Agent**.

## The panel

The panel sits beside the conversation. It opens and closes with the header's panel button or <kbd>Ctrl</kbd> <kbd>.</kbd>. Its tabs run down a narrow strip on its left edge:

| Tab | Shown | Holds |
| --- | --- | --- |
| **Files** | Always | The project's files and editor: [files-editor-git](files-editor-git.md). |
| **Git** | Always | Diff, commits, branches. |
| **History** | In a conversation | What the agent changed, turn by turn. |
| **Terminals** | In a project | Terminals: [terminals-and-actions](terminals-and-actions.md). |
| **Actions** | In a project | The project's actions. |
| **Preview** | In a project, while a dev server listens (always on Desktop) | [previews](previews.md). |
| **Card** | When the conversation has a card | The card, beside the thread. |
| **Agents and background work** | In a conversation | Sub-agents and background work. |
| **Browser** | Where agents may use a browser | [browsers](browsers.md). |
| **MCP** | In a conversation | The MCP servers the session received: [mcp-servers](mcp-servers.md). |

Personal conversations have no project, so they lack the project-only tabs.

## The command palette

**Search** in the rail, or <kbd>Ctrl</kbd> <kbd>K</kbd> (<kbd>⌘</kbd> <kbd>K</kbd> on a Mac) from anywhere, opens a search over projects, conversations and their messages, files, cards, automations, skills, MCP servers, settings and commands, ranked and grouped by project. Type to filter, <kbd>↑</kbd> and <kbd>↓</kbd> to move, <kbd>Enter</kbd> to open, <kbd>Esc</kbd> to close. In a project, the palette starts in that project; press the shortcut again to search everywhere. See [find-your-work](find-your-work.md).

Press <kbd>?</kbd> outside a text field for the list of keyboard shortcuts (**Keyboard shortcuts**).

## Settings

**Settings** is a page of its own with a list of sections on the left (a list you drill into on a phone), grouped under **Personal**, **Agents**, **Projects and tools** and **Administration**, plus a search field. Administrators see more sections than other accounts, and some depend on the edition: Desktop has no **Account**, **Notifications** or **Accounts** section, and only Desktop has **Remote access**. Each section's address is `/settings/<section>`.

A project's settings are separate: open the project's **Settings** view, or **Project settings** from its menu.

## On a phone

There is no rail on screen. The menu button at the top left (**Open navigation**) opens a drawer holding the rail and the column. Choosing a space with a list keeps the drawer open on it; choosing a session or a tool page closes it. The panel covers the page instead of sitting beside it.

## Replay the tours

**Settings › About › First-run tour** has two buttons: **Replay the tour** for the guided setup, and **Replay the interface tour** for the bubbles that point at the rail, the column, the agent choice, the composer, the panel and the palette. Neither undoes anything you set. The bubbles show once, the first time a conversation's composer is on screen after the setup; a step whose element is not on screen is left out.
