# Plan work on the project board

> Keep a project's tasks as cards in columns, link them to GitHub issues, and start or attach agent sessions from a card.

- Where: **Project views › Board** (address in Sillage `/p/:project/board`)
- Where: **The panel › Card**
- Who: Anyone working in the project (owner or member) creates and edits cards and starts sessions from them. Linking a GitHub repository and letting agents create tags, the project owner.
- Editions: Desktop and Server

The board is a project's list of work. Each task is a card with a number, a description, notes,
attachments and the sessions that worked on it. Cards sit in columns; you drag them from one to
the next, or let an agent move them. Open it from the project's views bar, under
**Board**.

## Columns

A card is always in one of five columns: **To do**, **In progress**,
**To review**, **Done** and **Abandoned**.
**Abandoned** appears only when it holds cards. **Fold the column**, at the top of a
column, leaves a strip with its name and its count; click the strip to open it again. The columns you
fold stay folded in that project, for you alone, and **Abandoned** starts folded. A
folded column still takes a dropped card, and opens by itself when a search finds something in it. On
a phone the board shows one column at a time, with tabs.

Move a card by dragging it, or with **Move to** in its menu (right click). From the
keyboard, go to the card with the arrows, press <kbd>Space</kbd> to take it, carry it with the arrows
and press <kbd>Space</kbd> again; <kbd>Esc</kbd> puts it back. On a touch screen, hold the card, then
move. On a phone, over a column's tab, it goes to that column, which opens if you wait there, and
above the tabs it returns to its place. Held without moving, a card opens its menu.

Within a column, **Card order** chooses the order: **Manual order** (the order you drag cards into), **Latest arrivals first** or
**Oldest arrivals first**. The choice is yours alone. Reordering inside a column works in the manual
order; dragging a card to another column works in every order. Dragging is off while a search or a
filter is active. Filters go when you leave the board; the order stays.

The search box finds cards by number, title, description or tag; `#18` finds card 18, and on a board
linked to GitHub, issue 18 too.

## Create and edit a card

1. Click **New card** in the board header, or the plus sign at the top of a column to
   add one straight into it.
2. Give it a **Title**, and optionally a **Description** and a
   **Column**. On a board linked to GitHub, **Where** chooses
   between a local card and an issue.
3. Click **Create card**. Files can be added once the card exists.

Click a card to open it in the panel beside the board, which stays usable: click another card and it
takes its place. <kbd>Enter</kbd> does the same from the keyboard, and <kbd>Esc</kbd> closes the panel.
The card has three tabs: **Details**
(description, tags, relations, attachments), **Activity** (notes) and
**Sessions**. **Copy link**, in its **More** menu, gives an
address that opens the board with this card. Click **Edit card** to change the title or description,
then **Save** (or <kbd>Ctrl</kbd>+<kbd>Enter</kbd>). The description is Markdown.
Write `card:12` to reference another card: the reference becomes a link, and the target lists the
card under **Referenced by**.

To cite a card in a message, type `#` in the composer and pick it by number or title. The field
shows it as `#12`, tinted, with the card's preview on hover; the agent receives `card:12`. A `#12`
you type without picking stays plain text, as it usually means a pull request.

Notes in the **Activity** tab hold what the next session cannot rediscover alone: a
decision, a constraint, a dead end. You and the agents add them with **Add a note**.
Attachments take up to 20 MB per file and agents can read them: drop files anywhere on the card, or
paste them.

Deleting a card keeps its conversations. The project owner can delete any card; other members
delete the cards they created.

> [!NOTE]
> Cards have no priority field. Use the column, the manual order and tags to say what comes first.

## Tags

Tags classify cards. Each has a name, a colour and a description that agents read to decide when
it applies. A card carries up to eight.

1. Open a card and click **Add tags** (or **Edit tags**).
2. Pick a tag, or type a new name and create it.

To filter the board, open **Tags** beside the search and tick one or more
tags. **Board tags** in the same menu opens the catalogue: rename a tag, change its
colour, merge it into another (**Merge into**) or delete it. Deleting removes it from
its cards; the cards stay.

Agents tag the cards they create or edit. In **Board tags**, the project owner can switch
**Agents can create tags** off: agents then reuse the existing tags only.

## Relate cards to each other

Relations say how two cards depend on each other. Open a card, go to
**Relations** in **Details**, click **Add a relation**,
choose the kind, find the other card by number or title and click **Add relation**.

The kinds are: **Blocks** and **Is blocked by**,
**Is related to**, **Is a duplicate of** and
**Has duplicate**, **Contains sub-card** and
**Is a sub-card of**, **Replaces** and
**Is replaced by**. A relation shows on both cards, each with the matching
direction. Relations are informational: they stay in Sillage, even for cards that come from GitHub
issues, and they block nothing.

## Link GitHub pull requests

When the project's repository is on GitHub, a card also has a **Pull requests** line. **Link a pull request** ties an open one to the card and shows its state. See [Review GitHub pull requests](review-pull-requests.md).

## Show a repository's GitHub issues

You can link the board to one GitHub repository. Its issues then appear as cards next to your local
cards; comments arrive in each card's thread, and moving a card updates its issue.

1. Add a GitHub token under **Settings › Git access** first (see
   [Secrets and Git access](secrets-and-git.md)). Sillage reads and writes issues with it.
2. On the board, click **Link to GitHub**. Only the project owner sees the button.
3. Enter the **Repository** as `owner/name` (it is prefilled from the project's origin
   remote when there is one).
4. Choose what **New cards** do: **Local** (a card stays in
   Sillage until you publish it) or **On GitHub** (every card created
   here, by you or an agent, becomes an issue).
5. Optionally restrict to **Only issues labeled**, and set
   **Keep closed issues (days)**, how long closed issues stay on the board.
6. Click **Link**.

Under **Columns and labels**, set the labels that mark In progress and Review on GitHub, which
only knows open and closed. **Done** closes the issue, **Abandoned**
closes it as not planned.

Once linked, a filter (**Card origin**) shows **All**, 
**Local** or **GitHub** cards. Click the name of the repository
above the board to open the window again, **Sync now**, or (the owner)
**Unlink**. Unlinking changes nothing on GitHub: GitHub cards without sessions, files
or local notes leave the board, the others stay as local cards, and
**Keep every GitHub card, as local cards** keeps them all.

On a card that came from an issue, the menu **GitHub** offers a
link to the issue on GitHub and **Stop following the issue** (stop following the issue). A local card can be sent with
**Publish on GitHub**: it becomes a public issue if the repository is public. A note on an
issue-backed card can also be posted as a comment on the issue, public if the repository is.

The **Maintenance** tab of the same dialog makes new issues and comments open
sessions; it is covered in [webhooks and issues](webhooks-and-issues.md).

## Start a session from a card

1. Click the play button of a card, which shows when you point at it (or **Start a session** /
   **New session** at the foot of the open card). **Done** and
   **Abandoned** offer it on the open card only.
2. Choose the **CLI** (when several are installed), then the model and effort. The
   window reopens on your last choices.
3. In a Git project, choose the **Working directory**: **Card's worktree** (the default: one
   [worktree](worktrees.md) per card, so parallel sessions do not share a directory; a card that
   already has one resumes it) or **Project directory**.
4. Optionally write an **Extra instruction**; your recent ones are offered under
   **Recent instructions**. When the project has topics, choose the **Topic**
   too, see [topics](topics.md).
5. Click **Start**. The board stays open, and a toast links to the new session.

Choose **More options** to open the full [new conversation](conversations.md) page.
On a computer you can edit the first message, add attachments and mention a file. Check the
working folder before sending. This page proposes the card’s existing worktree or, if it has
none, the project folder. Choose **New worktree...** to create one.

A card in **To do** moves to **In progress** when a session starts
from it. Once a card has sessions, **Resume session** in its panel reopens the latest.

To start several cards at once, click **Select**, pick the cards (or
<kbd>Shift</kbd>-click them), then **Start**. Each card gets its own session; one
refusal does not stop the others, and the failures are listed.

While a session works on a card, a light goes round it; an amber dot says that one waits for you.
The card also shows how many sessions and linked cards it has, and the state
of the worktrees they use. While you edit its text, **Save** takes the place of the
launch buttons.

## Attach a session to a card

Sessions started from a card are attached to it. For any other session of the project, open the
conversation and use the card button in its header: **Link to a card**. Search by number,
title or tag, pick the card, and the board counts the session as work on it. Only the conversation's
owner can attach or detach it (**Detach**). Agents can do the same with
their board tools, and, within the project, edit cards, leave notes, create cards and close or
reopen linked issues; the project owner can turn this tool family off, see
[agent tools](agent-tools.md).

## See the card beside the conversation

An attached session shows the card's number and title in its header, and
**Card** in the side panel holds the full card: edit it, add notes, change its
column. The card button in the header shows or hides it. To swap it for another card, use
**Change the card** in the card's **More** menu (**Change** on a phone).
