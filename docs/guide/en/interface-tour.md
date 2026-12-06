---
title: Find your way around the interface
nav: The interface
summary: The rail, the column, the conversation, the panel and the palette, named one by one, so you (or an agent) can give and follow directions.
editions: [desktop, server]
where: ["{{ui:tour.step.rail.title}}", "{{ui:tour.step.column.title}}", "{{ui:tour.step.panel.title}}", "{{ui:tour.step.palette.title}}", "{{ui:settings.title > settings.section.about > about.tour.interface}} | /settings/a-propos"]
keywords: [layout, navigation, sidebar, menu, shortcuts, keyboard, phone, mobile, search, map, where is]
features: [command-palette, onboarding]
related: [getting-started, conversations, composer-and-status-line, projects, find-your-work, activity-and-notifications, files-editor-git, appearance-and-preferences]
---

Sillage's navigation has two levels. The **rail**, a narrow strip on the left, picks a space. The **column** next to it lists what that space holds. The page itself, usually a conversation, fills the rest, with an optional **panel** on its right. This page names each part, as the first-run interface tour does.

## The rail

Every rail entry does one thing: it selects a space. Hover an entry for its name and state. From top to bottom:

| Entry | What it opens |
| --- | --- |
| {{ui:shell.search}} | The command palette (see below). |
| {{ui:shell.overview.heading}} | Every session running or waiting on you, across all projects. A number badge counts what waits on an answer. On a wide screen, the page beside it becomes the session wall ([session-wall](session-wall.md)). |
| {{ui:notifications.page.title}} | Messages from Sillage and from your automations, read or not. |
| {{ui:discussions.title}} | Conversations held outside any project. |
| {{ui:benchmark.title}} | Model comparisons. |
| Your projects | One mark per project. Right-click a mark for {{ui:shell.project.settings}} and {{ui:shell.rail.remove}}. Drag marks to reorder them. |
| {{ui:shell.rail.add}} | Choose which projects the rail keeps, or create one ({{ui:projects.create.title}}). A project opened this way and not kept stays in the rail until you pick another space. |
| {{ui:radio.title}} | A switch for the radio player, not a space. |
| {{ui:settings.appearance.title}} | A panel over the page with the main appearance settings, not a space: [appearance-and-preferences](appearance-and-preferences.md#from-the-rail). |
| {{ui:services.title}}, {{ui:resources.title}}, {{ui:consumption.title}} | Full-width tool pages: [services-and-resources](services-and-resources.md) and [consumption](consumption.md). |
| {{ui:shell.settings.label}} | All settings (see below). A dot shows an available update. |
| Your initial | On Server, the account menu with {{ui:shell.logout}}. Desktop has no account to sign out of. |

On a wide screen, pressing the space you are already in folds its column; press again to show it. The shortcut is <kbd>Ctrl</kbd> <kbd>B</kbd> (<kbd>⌘</kbd> <kbd>B</kbd> on a Mac). The column can be dragged wider or narrower.

## The column

The column lists what the selected space holds. {{ui:services.title}}, {{ui:resources.title}}, {{ui:consumption.title}} and {{ui:shell.settings.label}} have none: they use the full width.

- **{{ui:shell.overview.heading}}**: what waits on you, what is running, what changed unseen, and your favorite sessions. Beside a wide page, choosing a row brings that session's tile forward on the wall ([session-wall](session-wall.md)). Waiting questions and decisions are answered here: see [activity-and-notifications](activity-and-notifications.md).
- **{{ui:notifications.page.title}}**: the messages, with buttons to mark all read, delete read ones and open the notification settings.
- **{{ui:discussions.title}}**: personal conversations, plus {{ui:discussions.memory}} and {{ui:discussions.files}}.
- **{{ui:benchmark.title}}**: your model comparisons ([benchmarks](benchmarks.md)).
- **A project**: its name and folder at the top, a menu of project actions, then the **views bar**, then the sessions.

### A project's views bar

A row of icons under the project name. Each has a tooltip, and most show a count.

| View | Opens |
| --- | --- |
| {{ui:shell.project.board}} | The project's cards: [board](board.md). The figure counts open cards, in amber when some await review. |
| {{ui:shell.project.worktrees}} | Appears once the project has extra worktrees: [worktrees](worktrees.md). |
| {{ui:schedule.sidebar.heading}} | The project's scheduled tasks and automations: [scheduled-tasks](scheduled-tasks.md). |
| {{ui:shell.project.settingsLine}} | The project's settings. Members see them read-only. |

### The sessions list

Under the bar, {{ui:shell.project.sessions}} lists the project's conversations, grouped under topics when you use them ([topics](topics.md)). Three buttons sit in its heading: {{ui:shell.sessions.filter}}, {{ui:shell.topics.new}} and {{ui:shell.project.newSession}}. Archived sessions are in a folded section below, headed by their count. How a row looks is a setting ([appearance-and-preferences](appearance-and-preferences.md)).

## The conversation

A conversation has three parts.

**The header** carries the title and, on the right, an action bar. Depending on the conversation, it holds:

- {{ui:conversation.usage.title}}, the project instructions (or {{ui:discussions.context}} in a personal conversation) and {{ui:conversation.search}}.
- {{ui:export.title}} (the conversation's owner only), {{ui:conversation.compact.action}} and {{ui:conversation.meta.details}}.
- {{ui:discussions.project.create}} in a personal conversation, {{ui:conversation.handoff.menu}} to hand it to another agent ([switch-agents](switch-agents.md)), and {{ui:conversation.move.title}} where moving is allowed.
- In a project conversation, {{ui:conversation.card.link}} (or, once a card is linked, a button that shows or hides it in the panel), and {{ui:actions.launcher.label}} for the project's actions ([terminals-and-actions](terminals-and-actions.md)).
- {{ui:concentration.enter}}, which keeps only the conversation on screen ([appearance-and-preferences](appearance-and-preferences.md)).
- At the far right corner, {{ui:conversation.panel.open}} or {{ui:conversation.panel.close}}.

**The thread** shows messages, tool calls and what the agent changed.

**The composer** is at the bottom: write your message, and use the controls around it for the model and effort, the permissions and the other conversation settings. See [composer-and-status-line](composer-and-status-line.md). On a new conversation, you choose the agent first, under {{ui:draft.cli.legend}}.

## The panel

The panel sits beside the conversation. It opens and closes with the header's panel button or <kbd>Ctrl</kbd> <kbd>.</kbd>. Its tabs run down a narrow strip on its left edge:

| Tab | Shown | Holds |
| --- | --- | --- |
| {{ui:panel.tab.files}} | Always | The project's files and editor: [files-editor-git](files-editor-git.md). |
| {{ui:panel.tab.git}} | Always | Diff, commits, branches. |
| {{ui:panel.tab.history}} | In a conversation | What the agent changed, turn by turn. |
| {{ui:panel.tab.terminals}} | In a project | Terminals: [terminals-and-actions](terminals-and-actions.md). |
| {{ui:panel.tab.actions}} | In a project | The project's actions. |
| {{ui:panel.tab.preview}} | In a project, while a dev server listens (always on Desktop) | [previews](previews.md). |
| {{ui:panel.tab.card}} | When the conversation has a card | The card, beside the thread. |
| {{ui:panel.tab.agents}} | In a conversation | Sub-agents and background work. |
| {{ui:panel.tab.browser}} | Where agents may use a browser | [browsers](browsers.md). |
| {{ui:panel.tab.mcp}} | In a conversation | The MCP servers the session received: [mcp-servers](mcp-servers.md). |

Personal conversations have no project, so they lack the project-only tabs.

## The command palette

{{ui:shell.search}} in the rail, or <kbd>Ctrl</kbd> <kbd>K</kbd> (<kbd>⌘</kbd> <kbd>K</kbd> on a Mac) from anywhere, opens a search over projects, conversations and their messages, files, cards, automations, skills, MCP servers, settings and commands, ranked and grouped by project. Type to filter, <kbd>↑</kbd> and <kbd>↓</kbd> to move, <kbd>Enter</kbd> to open, <kbd>Esc</kbd> to close. In a project, the palette starts in that project; press the shortcut again to search everywhere. See [find-your-work](find-your-work.md).

Press <kbd>?</kbd> outside a text field for the list of keyboard shortcuts ({{ui:shortcuts.title}}).

## Settings

{{ui:shell.settings.label}} is a page of its own with a list of sections on the left (a list you drill into on a phone), grouped under {{ui:settings.group.personal}}, {{ui:settings.group.agents}}, {{ui:settings.group.workspace}} and {{ui:settings.group.administration}}, plus a search field. Administrators see more sections than other accounts, and some depend on the edition: Desktop has no {{ui:settings.section.account}}, {{ui:settings.section.notifications}} or {{ui:settings.section.accounts}} section, and only Desktop has {{ui:settings.section.remoteAccess}}. Each section's address is `/settings/<section>`.

A project's settings are separate: open the project's {{ui:shell.project.settingsLine}} view, or {{ui:shell.project.settings}} from its menu.

## On a phone

There is no rail on screen. The menu button at the top left ({{ui:shell.nav.open}}) opens a drawer holding the rail and the column. Choosing a space with a list keeps the drawer open on it; choosing a session or a tool page closes it. The panel covers the page instead of sitting beside it.

## Replay the tours

{{ui:settings.title > settings.section.about > about.tour.title}} has two buttons: {{ui:about.tour.replay}} for the guided setup, and {{ui:about.tour.interface}} for the bubbles that point at the rail, the column, the agent choice, the composer, the panel and the palette. Neither undoes anything you set. The bubbles show once, the first time a conversation's composer is on screen after the setup; a step whose element is not on screen is left out.
