# Group sessions and cards under topics

> Sort a project's sessions and cards by subject, with a name and a colour, and filter the board on one topic.

- Where: **New topic** (address in Sillage `/p/:project`)
- Where: **Board › Filter by topic** (address in Sillage `/p/:project/board`)
- Who: Anyone working in the project (owner or member) creates, edits and uses topics. Which topics you fold is personal.
- Editions: Desktop and Server

A topic is a named, coloured group inside one project. It groups the project's sessions in the
session list and its cards on the board, so work on one subject stays together. Topics belong to the
project and are shared by everyone who works in it: they organise the work and configure nothing, so
members do not need to be the owner. Sessions without a topic stay at the top of the list.

## Create a topic

1. In the project's column, click the new topic button (**New topic**) beside the
   **Sessions** heading.
2. Type a name and press <kbd>Enter</kbd>. Names are up to 60 characters.

You can also create one where you place something: **New topic…** in the
**Topic** choice below the field of a new conversation, or in a session's **Move to** menu,
which files that session under the new topic.

## Put a session in a topic

- Drag the session onto a topic heading or among its sessions. To take it out of every topic, drag
  it among the sessions without a topic at the top; when there are none, a **No topic**
  zone appears there while you drag. On a touch screen, hold the session first, then move.
  Dragging is off while the list is filtered.
- Or open the session's menu and choose **Move to**, then the topic.
- Or, when you start a session, pick the **Topic**. A session started from a card begins in
  the card's topic.

## Manage a topic

Point at a topic heading: the plus at its right starts a conversation already filed under it, and the
menu beside it, which a right-click on the heading opens too, holds the rest:

- **New session here** starts a conversation already filed under it.
- **See its cards** opens the board filtered on this topic.
- **Rename** changes its name.
- **Move up** and **Move down** reorder topics.
- **Colour** changes its colour.
- **Delete topic** removes the topic only: its sessions and cards stay, outside every
  topic.

Click a heading to fold or unfold it; double-click its name to rename it. A folded topic still shows
the session you have open, and a dot when a session it hides is waiting for you, working or unread.
Folding is personal and does not change what other members see.

## Use topics on the board

Each card can have one topic: click the topic chip beside the column at the top of its panel
(**Topic** when it has none). When topics exist, the board toolbar has a filter
(**Filter by topic**): pick **All topics**, one topic or **No topic**. A card created while a topic is
filtered joins that topic.

When you start a session from one or several cards, the **Topic** choice decides where
it goes: the card's own topic, another one, or none.

## Let an agent file a session

An agent can file its own session with its `set_topic` tool: it reuses an existing topic by name
(case does not matter), creates one if the name is new, or takes the session out of topics. Agents do
it when you ask them to, not on their own. A session started by another session
(see [coordinate sessions](coordinate-sessions.md)) can also be started under a topic. The tool is always
on: it is not part of a family you can turn off in [agent tools](agent-tools.md).
