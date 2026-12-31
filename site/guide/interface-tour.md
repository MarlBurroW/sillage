# Find your way around the interface

> The rail, the column, the conversation, the panel and the palette, named one by one, so you (or an agent) can give and follow directions.

- Where: **The rail: your spaces**
- Where: **The column: what the space holds**
- Where: **The panel**
- Where: **The palette**
- Editions: Desktop and Server

Sillage's navigation has two levels. The **rail**, a narrow strip on the left, picks a space. The **column** next to it lists what that space holds. The page itself, usually a conversation, fills the rest, with an optional **panel** on its right. This page names each part, as the welcome conversation's agent does when it points at one.

## The rail

Every rail entry does one thing: it selects a space. Hover an entry for its name and state. From top to bottom:

| Entry | What it opens |
| --- | --- |
| The logo | **Home**: a new conversation, in the project you pick or outside any. |
| **Search** | The command palette (see below). |
| **Activity** | Every session running or waiting on you, across all projects. A number badge counts what waits on an answer. On a wide screen, the page beside it becomes the session wall ([session-wall](session-wall.md)). |
| **Notifications** | Messages from Sillage and from your automations, read or not. |
| **Discussions** | Conversations held outside any project. |
| **Pull requests** | GitHub pull requests that await your review, in every repository: [review-pull-requests](review-pull-requests.md). A number badge counts them. |
| Your projects | One mark per project. Right-click a mark for **Project settings** and **Remove from the rail**. Drag marks to reorder them, or use **Move up** and **Move down** in the same menu. |
| **Add to the rail** | Choose which projects the rail keeps, or create one (**New project**). A project opened this way and not kept stays in the rail until you pick another space. |
| **More** | The entries you keep out of view (table below). A dot shows news inside, such as the radio playing or a benchmark waiting, and the entry shows as current while one of its pages is open. |
| **Settings** | All settings (see below). A dot shows an available update. |
| Your initial | On Server, the account menu: **Account**, **Keyboard shortcuts** and **Log out**. Desktop has no account to sign out of. |

By default, **More** holds these entries:

| Entry | What it opens |
| --- | --- |
| **Benchmarks** | Model comparisons: [benchmarks](benchmarks.md). |
| **Automations** | Your personal automations and every project's in one list: [scheduled-tasks](scheduled-tasks.md#find-an-automation). A dot shows a run in progress, or a check script awaiting your approval. |
| **Radio** | A switch for the radio player, not a space. |
| **Monitoring** | One full-width page with a tab each for **Consumption**, **Resources** and **Services**: [consumption](consumption.md) and [services-and-resources](services-and-resources.md). |
| **Appearance** | A panel with the main appearance settings, not a space: [appearance-and-preferences](appearance-and-preferences.md#from-the-rail). Chosen from **More**, it opens beside the menu. |

These five, **Discussions** and **Pull requests** can be kept in view or put away ([below](#choose-what-stays-in-view)). Kept in view, **Discussions**, **Pull requests**, **Benchmarks** and **Automations** sit under **Notifications**; **Radio**, **Monitoring** and **Appearance** sit above **More**.

On a wide screen, pressing the space you are already in folds its column; press again to show it. The shortcut is <kbd>Ctrl</kbd> <kbd>B</kbd> (<kbd>⌘</kbd> <kbd>B</kbd> on a Mac). The column can be dragged wider or narrower.

## The column

The column lists what the selected space holds. **Monitoring**, **Benchmarks** and **Settings** have none: they use the full width.

- ****Activity****: what waits on you, what is running, what changed unseen, and your favorite sessions. Beside a wide page, choosing a row opens that session over the wall ([session-wall](session-wall.md)). Waiting questions and decisions are answered here: see [activity-and-notifications](activity-and-notifications.md).
- ****Notifications****: who sends you messages, Sillage then your tasks, sessions and browser profiles. The page lists their messages, with buttons to mark all read, delete read ones and open the notification settings.
- ****Discussions****: personal conversations, under two pages: **Memory** and **Folders**.
- ****Pull requests****: those to review, yours, and every open one, grouped by project ([review-pull-requests](review-pull-requests.md)).
- ****Benchmarks****: your model comparisons ([benchmarks](benchmarks.md)).
- ****Automations****: your personal automations, then those of every project, under their project ([scheduled-tasks](scheduled-tasks.md#find-an-automation)).
- **A project**: its name and folder at the top, a menu of project actions, then the **views bar**, then the sessions.

### A project's views bar

A row of icons under the project name. Each has a tooltip, and most show a count.

| View | Opens |
| --- | --- |
| **Board** | The project's cards: [board](board.md). The figure counts open cards, in amber when some await review. |
| **Worktrees** | Appears once the project has extra worktrees: [worktrees](worktrees.md). |
| **Pull requests** | Appears when the project's origin is on GitHub: [review-pull-requests](review-pull-requests.md). The figure counts those awaiting your review. |
| **Automations** | The project's scheduled tasks and automations: [scheduled-tasks](scheduled-tasks.md). |
| **Settings** | The project's settings. Members see them read-only. |

### The sessions list

Click **New conversation** just below the view bar to start a conversation in the project. In **Discussions**, **New discussion** opens a personal discussion in the same spot above the list.

The **Sessions** heading has two buttons, **Filter sessions** and **New topic**. The list groups conversations by [topic](topics.md) when you use them. Archived sessions are in a folded section below, headed by their count. How a row looks is a setting ([appearance-and-preferences](appearance-and-preferences.md)).

## The conversation

A conversation has three parts.

**The header** carries the title and, on the right, a toolbar. Which buttons it offers depends on the conversation. By default, these stay in view:

- **Search the conversation** and **Ask a side question** ([conversations](conversations.md#ask-a-side-question)).
- In a project conversation, **Link to a card** (or, once a card is linked, a button that shows or hides it in the panel), and **Actions** for the project's actions ([terminals-and-actions](terminals-and-actions.md)).
- **Create a project** in a personal conversation.
- **Enter focus mode**, which keeps only the conversation on screen ([appearance-and-preferences](appearance-and-preferences.md)).

**More**, the `…` button after them, holds the rest: **Session details**, **Account usage**, the project instructions (or **Memory and instructions** in a personal conversation), **Compact the context**, **Conversation turns** to find a message of yours and go to it, **Export and share** (the conversation's owner only), **Continue in another CLI...** to hand it to another agent ([switch-agents](switch-agents.md)), and **Move to another project** where moving is allowed. At the far right corner, **Open the panel** or **Close the panel** never moves.

**The thread** shows messages, tool calls and what the agent changed. Earlier turns load by themselves as you go up. **Back to bottom** returns to the end, with a dot when something new arrived meanwhile; on a wide enough conversation, the arrows above it go from one of your messages to the next.

**The composer** is at the bottom: write your message, and use the controls around it for the model and effort, the permissions and the other conversation settings. See [composer-and-status-line](composer-and-status-line.md). On a new conversation, it is in the middle of the page, with the agents above and the accounts below; it goes to its place with the first message.

## Choose what stays in view

The rail and the conversation's toolbar each have a **More** menu, and you choose which of their buttons stay in view. The choice belongs to your account: it follows you to every device.

- In **More**, hover a row and click its pin to bring that button into view. On a touch screen, the pin shows on every row.
- Right-click a button in view for **Move to More** or **Customize…**. Touch screens have no right-click: use the pin or **Customize…**.
- **Customize…**, at the end of **More**, opens **Conversation toolbar** or **Rail**: one switch per button keeps it in view or not; drag the handles to reorder them. **Restore defaults** brings back the defaults. Changes apply at once.

Some buttons never move: in the rail, **Search**, **Activity**, **Notifications**, your projects, **Settings** and, on Server, your account; in a conversation, the panel button. A button the conversation does not offer stays hidden wherever you put it, such as the card in a personal discussion.

A button with a state keeps showing it from inside the menu: **Actions** with an action running or awaiting review puts a dot on **More**. On a narrow conversation, as on a phone, the buttons in view that do not fit go to the top of **More** instead of scrolling. The command palette lists the conversation's actions wherever their button is.

## The panel

The panel sits beside the conversation. It opens and closes with the header's panel button or <kbd>Ctrl</kbd> <kbd>.</kbd>. Its tabs run down a narrow strip on its left edge:

| Tab | Shown | Holds |
| --- | --- | --- |
| **Files** | Always | The project's files and editor: [files-editor-git](files-editor-git.md). |
| **Git** | Always | Diff, commits, branches. |
| **History** | In a conversation | What the agent changed, turn by turn. |
| **Terminals** | In a project | Terminals: [terminals-and-actions](terminals-and-actions.md). |
| **Actions** | In a project | The project's actions. |
| **Preview** | In a project or a conversation, while one of its dev servers listens (always on Desktop) | [previews](previews.md). |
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

**Agents** starts with one page per CLI, listed by its name. Each has three tabs: **General** for its version, **Defaults** for what your new conversations with it start with, and **Accounts** for its sign-ins (on OpenCode, **Providers**, with two more tabs for administrators). The other tabs add `?section=` to the address, such as `/settings/claude?section=accounts`. See [connect-agents](connect-agents.md#find-a-cli-s-settings).

A project's settings are separate: open the project's **Settings** view, or **Project settings** from its menu.

## On a phone

There is no rail: a bar at the bottom of the screen holds **Projects**, **Activity**, **Notifications**, then the rail entries you keep in view, as many as fit, such as **Discussions** and **Pull requests**. **More** holds the others, the settings and your account, and **Edit** there chooses what the bar shows. The round button beside it starts a conversation; hold it to create a project or a personal discussion instead.

What the column lists is a page here. **Projects** shows one project at a time: the marks at the top go from one to another, its views are under them, then its sessions. What you open takes the whole screen, without the bar, and the arrow at the top left leads back to the list. The panel covers the conversation instead of sitting beside it.

- **Windows** come up from the bottom of the screen. Pull one down to close it; if you typed something in it, it asks first. The panel slides away to the right.
- **Back** (Android's button or gesture, the edge swipe on iPhone) closes what is on top, a window, the panel, an image or a menu, and leaves you on the page. With nothing on top, it goes back to the list.
- **Hold a finger** on a session, a topic, a project, a card, a file or a terminal tab to open its menu. Keep it down and move to carry a session, a card or a project's mark. Held on an icon, it shows the icon's name and presses nothing.
- **Tap the bar** at the top of a page, or the tab already open, to go back to the top.
- **Notifications** come one at a time under the bar. Swipe one up or sideways to dismiss it.
- **An image** opens full screen: pinch or double tap to zoom, drag it down to close it.

Sillage opens on the last screen you were on, even without a network, with what this device kept of it. **Connection lost** shows while the server does not answer. Signing out erases what the device kept.

## Have a part pointed out

In the welcome conversation, ask the agent where something is: it can point at the rail, the column, the composer, the panel or the palette, which then stands out with a short caption. On a phone, the bar at the bottom stands for the rail and the list of sessions for the column; from a page opened there, it points at the arrow that leads back to them. **Settings › About › Open the welcome conversation** opens a new welcome conversation; nothing you set is undone. See [getting-started](getting-started.md).
