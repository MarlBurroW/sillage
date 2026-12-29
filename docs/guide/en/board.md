---
title: Plan work on the project board
nav: Board
summary: Keep a project's tasks as cards in columns, link them to GitHub issues, and start or attach agent sessions from a card.
who: Anyone working in the project (owner or member) creates and edits cards and starts sessions from them. Linking a GitHub repository and letting agents create tags, the project owner.
editions: [desktop, server]
where: ["{{ui:shell.project.views > shell.project.board}} | /p/:project/board", "{{ui:tour.step.panel.title > panel.tab.card}}"]
keywords: [kanban, tickets, tasks, issues, github, tags, relations, blockers, play, worktree, to do, review]
features: [board, board-launch, card-relations, card-sessions]
related: [topics, worktrees, coordinate-sessions, webhooks-and-issues, secrets-and-git, agent-tools]
---

The board is a project's list of work. Each task is a card with a number, a description, notes,
attachments and the sessions that worked on it. Cards sit in columns; you drag them from one to
the next, or let an agent move them. Open it from the project's views bar, under
{{ui:shell.project.board}}.

## Columns

A card is always in one of five columns: {{ui:board.column.todo}}, {{ui:board.column.inProgress}},
{{ui:board.column.review}}, {{ui:board.column.done}} and {{ui:board.column.abandoned}}.
{{ui:board.column.abandoned}} appears only when it holds cards. {{ui:board.lane.fold}}, at the top of a
column, leaves a strip with its name and its count; click the strip to open it again. The columns you
fold stay folded in that project, for you alone, and {{ui:board.column.abandoned}} starts folded. A
folded column still takes a dropped card, and opens by itself when a search finds something in it. On
a phone the board shows one column at a time, with tabs.

Move a card by dragging it, or with {{ui:board.card.moveTo}} in its menu (right click). From the
keyboard, go to the card with the arrows, press <kbd>Space</kbd> to take it, carry it with the arrows
and press <kbd>Space</kbd> again; <kbd>Esc</kbd> puts it back. On a touch screen, hold the card, then
move. On a phone, over a column's tab, it goes to that column, which opens if you wait there, and
above the tabs it returns to its place. Held without moving, a card opens its menu.

Within a column, {{ui:board.order.label}} chooses the order: {{ui:board.order.manual}} (the order you drag cards into), {{ui:board.order.recent}} or
{{ui:board.order.oldest}}. The choice is yours alone. Reordering inside a column works in the manual
order; dragging a card to another column works in every order. Dragging is off while a search or a
filter is active. Filters go when you leave the board; the order stays.

The search box finds cards by number, title, description or tag; `#18` finds card 18, and on a board
linked to GitHub, issue 18 too.

## Create and edit a card

1. Click {{ui:board.create.title}} in the board header, or the plus sign at the top of a column to
   add one straight into it.
2. Give it a {{ui:board.card.title}}, and optionally a {{ui:board.card.description}} and a
   {{ui:board.card.column}}. On a board linked to GitHub, {{ui:board.github.create.where}} chooses
   between a local card and an issue.
3. Click {{ui:board.create.submit}}. Files can be added once the card exists.

Click a card to open it in the panel beside the board, which stays usable: click another card and it
takes its place. <kbd>Enter</kbd> does the same from the keyboard, and <kbd>Esc</kbd> closes the panel.
The card has three tabs: {{ui:board.card.details}}
(description, tags, relations, attachments), {{ui:board.card.activity}} (notes) and
{{ui:board.card.sessions.title}}. {{ui:board.card.copyLink}}, in its {{ui:actions.more}} menu, gives an
address that opens the board with this card. Click {{ui:board.card.edit}} to change the title or description,
then {{ui:board.card.save}} (or <kbd>Ctrl</kbd>+<kbd>Enter</kbd>). The description is Markdown.
Write `card:12` to reference another card: the reference becomes a link, and the target lists the
card under {{ui:board.card.referencedBy}}.

To cite a card in a message, type `#` in the composer and pick it by number or title. The field
shows it as `#12`, tinted, with the card's preview on hover; the agent receives `card:12`. A `#12`
you type without picking stays plain text, as it usually means a pull request.

Notes in the {{ui:board.card.activity}} tab hold what the next session cannot rediscover alone: a
decision, a constraint, a dead end. You and the agents add them with {{ui:board.card.notes.add}}.
Attachments take up to 20 MB per file and agents can read them: drop files anywhere on the card, or
paste them.

Deleting a card keeps its conversations. The project owner can delete any card; other members
delete the cards they created.

> [!NOTE]
> Cards have no priority field. Use the column, the manual order and tags to say what comes first.

## Tags

Tags classify cards. Each has a name, a colour and a description that agents read to decide when
it applies. A card carries up to eight.

1. Open a card and click {{ui:board.tags.add}} (or {{ui:board.tags.edit}}).
2. Pick a tag, or type a new name and create it.

To filter the board, open {{ui:board.tags.title}} beside the search and tick one or more
tags. {{ui:board.tags.manage}} in the same menu opens the catalogue: rename a tag, change its
colour, merge it into another ({{ui:board.tags.mergeInto}}) or delete it. Deleting removes it from
its cards; the cards stay.

Agents tag the cards they create or edit. In {{ui:board.tags.manage}}, the project owner can switch
{{ui:board.tags.agents}} off: agents then reuse the existing tags only.

## Relate cards to each other

Relations say how two cards depend on each other. Open a card, go to
{{ui:board.relations.title}} in {{ui:board.card.details}}, click {{ui:board.relations.add}},
choose the kind, find the other card by number or title and click {{ui:board.relations.save}}.

The kinds are: {{ui:board.relations.blocks}} and {{ui:board.relations.blocked_by}},
{{ui:board.relations.related}}, {{ui:board.relations.duplicates}} and
{{ui:board.relations.duplicated_by}}, {{ui:board.relations.parent}} and
{{ui:board.relations.child}}, {{ui:board.relations.replaces}} and
{{ui:board.relations.replaced_by}}. A relation shows on both cards, each with the matching
direction. Relations are informational: they stay in Sillage, even for cards that come from GitHub
issues, and they block nothing.

## Link GitHub pull requests

When the project's repository is on GitHub, a card also has a {{ui:pulls.title}} line. {{ui:pulls.card.add}} ties an open one to the card and shows its state. See [Review GitHub pull requests](review-pull-requests.md).

## Show a repository's GitHub issues

You can link the board to one GitHub repository. Its issues then appear as cards next to your local
cards; comments arrive in each card's thread, and moving a card updates its issue.

1. Add a GitHub token under {{ui:settings.title > settings.section.git}} first (see
   [Secrets and Git access](secrets-and-git.md)). Sillage reads and writes issues with it.
2. On the board, click {{ui:board.github.connect}}. Only the project owner sees the button.
3. Enter the {{ui:board.github.repo}} as `owner/name` (it is prefilled from the project's origin
   remote when there is one).
4. Choose what {{ui:board.github.newCards}} do: {{ui:board.github.newCards.local}} (a card stays in
   Sillage until you publish it) or {{ui:board.github.newCards.github}} (every card created
   here, by you or an agent, becomes an issue).
5. Optionally restrict to {{ui:board.github.labelFilter}}, and set
   {{ui:board.github.closedDays}}, how long closed issues stay on the board.
6. Click {{ui:board.github.link}}.

Under {{ui:board.github.advanced}}, set the labels that mark In progress and Review on GitHub, which
only knows open and closed. {{ui:board.column.done}} closes the issue, {{ui:board.column.abandoned}}
closes it as not planned.

Once linked, a filter ({{ui:board.github.filter}}) shows {{ui:board.github.filter.all}}, 
{{ui:board.github.filter.local}} or {{ui:board.github.filter.github}} cards. Click the name of the repository
above the board to open the window again, {{ui:board.github.syncNow}}, or (the owner)
{{ui:board.github.unlink}}. Unlinking changes nothing on GitHub: GitHub cards without sessions, files
or local notes leave the board, the others stay as local cards, and
{{ui:board.github.unlink.keep}} keeps them all.

On a card that came from an issue, the menu {{ui:board.github.menu}} offers a
link to the issue on GitHub and {{ui:board.github.detach}} (stop following the issue). A local card can be sent with
{{ui:board.github.publish}}: it becomes a public issue if the repository is public. A note on an
issue-backed card can also be posted as a comment on the issue, public if the repository is.

The {{ui:board.github.tab.maintenance}} tab of the same dialog makes new issues and comments open
sessions; it is covered in [webhooks and issues](webhooks-and-issues.md).

## Start a session from a card

1. Click the play button of a card, which shows when you point at it (or {{ui:board.card.launch}} /
   {{ui:board.card.newSession}} at the foot of the open card). {{ui:board.column.done}} and
   {{ui:board.column.abandoned}} offer it on the open card only.
2. Choose the {{ui:board.launch.agent}} (when several are installed), then the model and effort. The
   window reopens on your last choices.
3. In a Git project, choose the {{ui:board.launch.place}}: {{ui:board.launch.place.worktree}} (the default: one
   [worktree](worktrees.md) per card, so parallel sessions do not share a directory; a card that
   already has one resumes it) or {{ui:board.launch.place.root}}.
4. Optionally write an {{ui:board.launch.instruction}}; your recent ones are offered under
   {{ui:board.launch.recent}}. When the project has topics, choose the {{ui:board.launch.topic}}
   too, see [topics](topics.md).
5. Click {{ui:board.launch.submit}}. The board stays open, and a toast links to the new session.

Choose {{ui:board.launch.more}} to open the full [new conversation](conversations.md) page.
On a computer you can edit the first message, add attachments and mention a file. Check the
working folder before sending. This page proposes the card’s existing worktree or, if it has
none, the project folder. Choose {{ui:worktree.new}} to create one.

A card in {{ui:board.column.todo}} moves to {{ui:board.column.inProgress}} when a session starts
from it. Once a card has sessions, {{ui:board.card.resume}} in its panel reopens the latest.

To start several cards at once, click {{ui:board.select.toggle}}, pick the cards (or
<kbd>Shift</kbd>-click them), then {{ui:board.select.launch}}. Each card gets its own session; one
refusal does not stop the others, and the failures are listed.

While a session works on a card, a light goes round it; an amber dot says that one waits for you.
The card also shows how many sessions and linked cards it has, and the state
of the worktrees they use. While you edit its text, {{ui:board.card.save}} takes the place of the
launch buttons.

## Attach a session to a card

Sessions started from a card are attached to it. For any other session of the project, open the
conversation and use the card button in its header: {{ui:conversation.card.link}}. Search by number,
title or tag, pick the card, and the board counts the session as work on it. Only the conversation's
owner can attach or detach it ({{ui:conversation.card.detach}}). Agents can do the same with
their board tools, and, within the project, edit cards, leave notes, create cards and close or
reopen linked issues; the project owner can turn this tool family off, see
[agent tools](agent-tools.md).

## See the card beside the conversation

An attached session shows the card's number and title in its header, and
{{ui:panel.tab.card}} in the side panel holds the full card: edit it, add notes, change its
column. The card button in the header shows or hides it. To swap it for another card, use
{{ui:board.card.rebind}} in the card's {{ui:actions.more}} menu ({{ui:panel.card.change}} on a phone).
