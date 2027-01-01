# Find your conversations, files and commands

> Search messages, projects, cards and files from the palette, search inside a thread, filter the session list, and move around with the keyboard.

- Where: **Search**
- Where: **Keyboard shortcuts**
- Where: **Settings › Appearance › Interface** (address in Sillage `/settings/apparence`)
- Who: Everyone, within the projects they can open. Appearance of the session list is personal to each account.
- Editions: Desktop and Server

![The search palette finding a card, a conversation and message excerpts](https://usesillage.dev/screenshots/search-light.webp)

## Open the palette

Press <kbd>Ctrl</kbd> <kbd>K</kbd> (<kbd>Cmd</kbd> <kbd>K</kbd> on a Mac), or click **Search** at the top of the rail. **Type to search projects, conversations, files, cards, skills and settings.**

Before you type, the palette puts first what waits on you (**Waiting on you**): sessions asking for input, sessions that failed and you have not seen, and open decisions. Then your recent conversations, the commands of the open conversation, the project's actions and pages, and your other projects. On a computer, each group shows a few lines; click "Show … more", or press <kbd>→</kbd> on its last line, for the rest.

Type to filter; Sillage's pages also answer to everyday words, such as "options" or "tasks". Results are ranked by kind: named things (projects, conversations, cards, automations, skills, MCP servers, settings, actions, commands) first, then files, then excerpts of messages.

- **Messages**: from three characters, the palette searches the text of your conversations, with the last word matched as a prefix. Excerpts show the match; open one to jump into the thread. Search covers what you and the agents wrote, not conversation titles (those are filtered as you type), and leaves out archived conversations.
- **Scope**: inside a project, the palette searches that project first and shows a token with its name. Press <kbd>Tab</kbd> when the typed text names a project to scope to it; otherwise <kbd>Tab</kbd> jumps from one group of results to the next. Press <kbd>Backspace</kbd> at the start of the field, or <kbd>Ctrl</kbd> <kbd>K</kbd> again, to search everywhere; **Search everywhere** lists results from the other projects when nothing matches here.
- **Prefixes**: start with `>` for commands, `#` for cards and `/` for files, or click these buttons at the foot of the palette. The foot also says what the keys do with the chosen line.
- **Open aside**: <kbd>Ctrl</kbd> <kbd>Enter</kbd> opens the result in a new tab (a new window on Desktop).
- **Create**: inside a project, typed text of three characters or more offers **New session** and **New card** from it. When nothing is found, no line is chosen: <kbd>Enter</kbd> creates nothing by surprise.
- **Actions on the open conversation**: with a conversation open, the palette lists its actions: rename it, archive it, link it to a card, move it to a topic, export it, open a panel tab, and more. It also runs project actions and applies a theme. <kbd>Escape</kbd> goes back one thing at a time: the step under way, then the text, then the palette.

Message search sees only what you may open: your personal discussions, and the conversations of your own projects and of shared projects.

With [linked machines](remote-access.md), remove the project token to search across computers. Session titles appear as you type. To include remote messages, type at least three characters and choose **Search remote messages**. Select one computer or **All listed machines** to send that query. Editing it does not send the next one.

## Search inside one conversation

Click **Search the conversation** in the header, or press <kbd>Ctrl</kbd> <kbd>F</kbd>. Type in **Search in the conversation...**, then use **Next match** and **Previous match**; the field shows which match you are on.

## Use the keyboard

Press <kbd>?</kbd>, or search "**Keyboard shortcuts**" in the palette, for the whole list; <kbd>?</kbd> closes it too. On a Mac, <kbd>Ctrl</kbd> becomes <kbd>Cmd</kbd> and <kbd>Alt</kbd> becomes <kbd>Option</kbd>.

| Keys | Does |
| --- | --- |
| <kbd>Ctrl</kbd> <kbd>K</kbd> | **Search** |
| <kbd>Ctrl</kbd> <kbd>F</kbd> | **Search the thread** |
| <kbd>Ctrl</kbd> <kbd>Shift</kbd> <kbd>O</kbd> | **New conversation** |
| <kbd>Alt</kbd> <kbd>↑</kbd> / <kbd>↓</kbd> | **Previous or next session** |
| <kbd>Ctrl</kbd> <kbd>J</kbd> | **Session that waits for you** |
| <kbd>Ctrl</kbd> <kbd>.</kbd> | **Open or close the panel** |
| <kbd>Ctrl</kbd> <kbd>B</kbd> | **Fold or unfold the column** |
| <kbd>F6</kbd> | **Rail, column, page, panel** |
| <kbd>Shift</kbd> <kbd>F10</kbd> | **Menu of the focused item** |
| <kbd>Ctrl</kbd> <kbd>,</kbd> | **Settings** |
| <kbd>/</kbd> | **Write a message** |
| <kbd>Ctrl</kbd> <kbd>Enter</kbd> | **Open in a new tab** (on a line of a list) |
| <kbd>?</kbd> | **Show shortcuts** |

<kbd>/</kbd> and <kbd>?</kbd> do nothing while you are typing in a field. Terminals and the code editor keep these keys for themselves, and nothing answers behind an open window. Changing session follows the column's order and filter.

- **Where <kbd>Ctrl</kbd> <kbd>J</kbd> goes**: to the next session that waits for you, then to those with something new, in any project.
- **Moving without the mouse**: <kbd>F6</kbd> goes from the rail to the column, the page and the panel, <kbd>Shift</kbd> <kbd>F6</kbd> back. <kbd>Tab</kbd> stops once per list; the arrows, <kbd>Home</kbd> and <kbd>End</kbd> move inside it and <kbd>Enter</kbd> opens. The first <kbd>Tab</kbd> of a page offers **Skip to content**.

## Browse and filter the session list

Selecting a project in the rail lists its sessions in the column. Activity gathers, across projects, the sessions that need an answer (**Needs input**), those that run (**Running**), those with news (**Unread**) and your **Favorites**. See [activity and notifications](activity-and-notifications.md) and the [session wall](session-wall.md).

In a project's column:

1. Click **Filter sessions** (the magnifier next to the heading), then type in the field that takes the heading's place. It matches titles, topics, and worktree or branch names. <kbd>Esc</kbd> or **Clear the filter** puts the whole list back.
2. Sessions grouped under topics fold and unfold; the filter opens the groups that match. See [topics](topics.md).
3. Archived sessions sit at the bottom under "Archived", folded. Open it to read them, and use **Unarchive** on a row to bring one back.
4. **Refresh the list** reloads the list from the column's `…` menu.

Point at a row to see a preview of the session's details, or open its `…` menu for rename, favorite, topic and archive actions (see [conversations](conversations.md)). On a touch screen, hold a finger on the row to open that menu; its first entry, **Details**, shows the preview.

### Choose what each row shows

Every preset, including **Minimal**, shows a badge at the right of sessions started
by an external client. **MCP** means the Sillage MCP server started it and
**API** means a REST call did. A lightning bolt marks an older external session
whose launch method is unknown. The same badges appear on phones and in remote projects.
To see the connection name, open the session details on the machine that hosts it.

1. Open **Settings › Appearance** and the **Interface** category.
2. Under **Session list**, pick a preset. A preview below shows your latest sessions drawn with it.

The presets run from **Minimal** (title, state and worktree) to **Complete**: **Standard** (the default) adds age, card and favorite; **Status in words** says what a session does and for how long; **Model and account** shows model, effort and account; **Git** shows branch, commits, files and pull request; **Usage** shows cost, tokens, context and turns; **Organization** shows the card, origin, owner and creation; **Last message** shows the start of the last message. The choice follows your account on every device.
