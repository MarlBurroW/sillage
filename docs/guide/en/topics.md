---
title: Group sessions and cards under topics
nav: Topics
summary: Sort a project's sessions and cards by subject, with a name and a colour, and filter the board on one topic.
who: Anyone working in the project (owner or member) creates, edits and uses topics. Which topics you fold is personal.
editions: [desktop, server]
where: ["{{ui:shell.topics.new}} | /p/:project", "{{ui:shell.project.board > board.topics.filter}} | /p/:project/board"]
keywords: [group, folder, categories, subject, organise, sort, colour, filter, session list]
features: [topics]
related: [board, find-your-work, coordinate-sessions, conversations]
---

A topic is a named, coloured group inside one project. It groups the project's sessions in the
session list and its cards on the board, so work on one subject stays together. Topics belong to the
project and are shared by everyone who works in it: they organise the work and configure nothing, so
members do not need to be the owner. Sessions without a topic stay at the top of the list.

## Create a topic

1. In the project's column, click the new topic button ({{ui:shell.topics.new}}) beside the
   {{ui:shell.project.sessions}} heading.
2. Type a name and press <kbd>Enter</kbd>. Names are up to 60 characters.

You can also create one where you place something: {{ui:shell.topics.newFor}} in the
{{ui:draft.topic}} choice below the field of a new conversation, or in a session's {{ui:shell.topics.moveTo}} menu,
which files that session under the new topic.

## Put a session in a topic

- Drag the session onto a topic heading or among its sessions. To take it out of every topic, drag
  it among the sessions without a topic at the top; when there are none, a {{ui:shell.topics.none}}
  zone appears there while you drag. On a touch screen, hold the session first, then move.
  Dragging is off while the list is filtered.
- Or open the session's menu and choose {{ui:shell.topics.moveTo}}, then the topic.
- Or, when you start a session, pick the {{ui:draft.topic}}. A session started from a card begins in
  the card's topic.

## Manage a topic

Point at a topic heading: the plus at its right starts a conversation already filed under it, and the
menu beside it, which a right-click on the heading opens too, holds the rest:

- {{ui:shell.topics.newSession}} starts a conversation already filed under it.
- {{ui:shell.topics.cards}} opens the board filtered on this topic.
- {{ui:shell.rename}} changes its name.
- {{ui:shell.topics.up}} and {{ui:shell.topics.down}} reorder topics.
- {{ui:shell.topics.color}} changes its colour.
- {{ui:shell.topics.delete}} removes the topic only: its sessions and cards stay, outside every
  topic.

Click a heading to fold or unfold it; double-click its name to rename it. A folded topic still shows
the session you have open, and a dot when a session it hides is waiting for you, working or unread.
Folding is personal and does not change what other members see.

## Use topics on the board

Each card can have one topic: click the topic chip beside the column at the top of its panel
({{ui:board.card.topic}} when it has none). When topics exist, the board toolbar has a filter
({{ui:board.topics.filter}}): pick {{ui:board.topics.all}}, one topic or {{ui:shell.topics.none}}. A card created while a topic is
filtered joins that topic.

When you start a session from one or several cards, the {{ui:board.launch.topic}} choice decides where
it goes: the card's own topic, another one, or none.

## Let an agent file a session

An agent can file its own session with its `set_topic` tool: it reuses an existing topic by name
(case does not matter), creates one if the name is new, or takes the session out of topics. Agents do
it when you ask them to, not on their own. A session started by another session
(see [coordinate sessions](coordinate-sessions.md)) can also be started under a topic. The tool is always
on: it is not part of a family you can turn off in [agent tools](agent-tools.md).
