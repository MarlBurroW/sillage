---
title: Follow several sessions side by side
nav: Session wall
summary: Watch many sessions on one wall with your subscription quotas above them, open the ones that need you over it, and keep recurring views as saved queries.
who: Each account sees its own sessions, and the shared projects' sessions it can read. Saved views, the indicator band and what tiles show are personal and follow the account across devices.
editions: [desktop, server]
where: ["{{ui:tour.step.rail.title > shell.overview.heading}} | /wall", "{{ui:wall.title}} | /wall"]
keywords: [activity, wall, tiles, parallel, monitor, dashboard, query, filter, views, tabs, pin, multitask, quota, subscription, indicators, memory, disk, model, cost, tokens, account, logo]
features: [activity]
related: [activity-and-notifications, conversations, projects, interface-tour, find-your-work, usage-limits]
---

The session wall is Activity's page. It shows several conversations as tiles, side by side, each
with its live thread. Click one and the whole session comes to the foreground, composer included:
you follow parallel work and answer a permission or a question without leaving the wall.

![The wall with two sessions side by side: one waiting on a permission, one working](screenshot:wall)

## Open the wall

Choose {{ui:shell.overview.heading}} in the rail. The page is the wall, and the column beside it
lists the same sessions by section. Clicking a section heading in the column fills the wall with
that section; clicking a row opens its session over the wall.

On a phone Activity starts as a list: what waits for you, with the request and its answers, then what
works and what has just finished. {{ui:activityList.wall}}, at the top, shows the wall instead, and
{{ui:activityList.list}} brings the list back. The phone keeps your choice.

The tabs at the top choose what the wall shows:

- {{ui:wall.section.live}}: sessions waiting for you or working.
- {{ui:shell.activity.awaiting}}, {{ui:shell.activity.running}}, {{ui:shell.activity.unread}} and
  {{ui:shell.favorites.heading}}: the matching lists of the column.
- Your saved views, starting with a built-in {{ui:wall.preset.recent}} view (sessions active in the
  last 30 minutes).

The wall shows 16 tiles at most. The {{ui:wall.display.label}} button, at the end of the tabs' row,
offers under {{ui:wall.layout.label}} {{ui:wall.layout.auto}}, 2, 3 or 4 columns. {{ui:wall.empty.live}} appears when nothing is
waiting or running.

A [linked machine](remote-access.md) adds its active sessions to the same wall. Look for the monitor and computer name. A preview keeps the session unread. Open the tile to work on that machine. With write access, you also see the host account's unread and favorite sessions. You can pin a remote session in a saved view.

Activity shows sessions without waiting for Git to check every project. If you filter by worktree state, Sillage fetches the status it needs. For a linked project, the computer that hosts it supplies that status.

## Keep an eye on your quotas

A band under the tabs shows your subscription quotas while the sessions work: one gauge per
subscription you can use, each CLI's own sign-in ({{ui:composer.account.cli}}) and your extra
accounts.
Each gauge shows the most used window. Hover it for every window, when each one starts over and
where the figure comes from; click it to open the account's usage panel.
{{ui:wall.indicator.today.name}} adds the tokens used today on the instance and their cost at API
prices, and leads to {{ui:consumption.title}}.

Keeping the figures current costs nothing. Claude Code and Codex sessions report the quota of their
account as they work, and the wall reads the CLIs' sign-ins and the Codex, Grok, Copilot and
Antigravity accounts by itself, at most every few minutes while it is open. A Claude subscription
added with a token is the exception: reading it takes a short model turn on that same quota, so the
wall never reads it unasked. It says {{ui:wall.quota.short.unread}} (a dash on a phone) until a
session runs on it, or until you click it.

{{ui:wall.display.label > wall.indicators.label}} chooses what the band shows and in which order:
{{ui:wall.indicator.quota.name}}, {{ui:wall.indicator.today.name}}, and the machine's
{{ui:wall.indicator.memory.name}} and {{ui:wall.indicator.disk.name}}, which lead to
{{ui:resources.title}}. Gauges take the {{ui:statusBar.format.bar}}, {{ui:statusBar.format.ring}}
or {{ui:statusBar.format.text}} format, and quotas show the {{ui:statusBar.windows.busiest}} window
or {{ui:statusBar.windows.all}}. The band shows what fits on its line: click the figure at its end
(tap the band on a phone) for the rest. With everything switched off, the band goes away.

## Read a tile

A tile is a small conversation: its project with its logo, its worktree, its CLI and title, the last
thing you asked, the end of the answer and, at the bottom, what the session is doing and since when. A session that waits on
you shows its request ({{ui:signal.awaiting}}). A decision it asked for shows its answers too: click
one, and its window opens with that answer chosen; nothing is sent before
{{ui:decision.dialog.send}}. On a phone, {{ui:wall.tile.decide}} opens it.

A line under the tile adds what you want to know of every session: at first its
{{ui:wall.card.model}}, {{ui:wall.card.account}}, {{ui:wall.card.cost}} and
{{ui:wall.card.tokens}}. {{ui:wall.display.label > wall.cards.settings.title}} chooses what it
shows and in which order, among others {{ui:wall.card.effort}}, {{ui:wall.card.context}},
{{ui:wall.card.turns}}, {{ui:wall.card.gitStats}}, {{ui:wall.card.pr}} and
{{ui:wall.card.cardTitle}}. The choice follows your account on every device. What a session does not
have stays hidden: the account, for instance, when its CLI has only one.

- In a saved view, {{ui:wall.tile.pin}} keeps a tile in the view even when it stops matching.
  {{ui:wall.tile.unpin}} releases it.
- {{ui:wall.tile.dismiss}}: the tile leaves until the session's next activity.
- A tile that stops matching keeps its place, marked {{ui:wall.tile.away}}, until you have read it
  and opened another session. {{ui:wall.bar.tidy}} clears the ones out of view.

## Open a session over the wall

Click a tile, or press its number, to bring its session to the foreground. It is the whole
conversation, with its composer, its buttons and its side panel: allow or deny a request, answer a
question, write, change the model.

- To return to the wall, press <kbd>Esc</kbd>, click beside the session, or go back in your browser.
  A message you were writing stays in the composer.
- Another row of the column, or the shortcuts to the previous and next session, changes the session
  in front. Going back still returns to the wall in one step.
- {{ui:wall.session.page}} leaves the wall for the session's own page.
- On a phone the session opens as a page of its own, and the arrow at the top left returns to the wall.

Keyboard: <kbd>1</kbd> to <kbd>9</kbd> open a session, <kbd>Esc</kbd> closes it, <kbd>Ctrl</kbd>
<kbd>J</kbd> (<kbd>Cmd</kbd> <kbd>J</kbd> on a Mac) goes to the next one waiting for you, and in a
saved view <kbd>/</kbd> goes to the query.

## Filter with a query

In a saved view, a query field chooses which sessions the wall shows. Write it by hand or let the
{{ui:wall.filter.label}} buttons write it: {{ui:wall.filter.running}}, {{ui:wall.filter.attention}},
{{ui:wall.filter.error}}, {{ui:wall.filter.unread}}, {{ui:wall.filter.project}},
{{ui:wall.filter.cli}}, {{ui:wall.filter.worktree}}, {{ui:wall.filter.active}},
{{ui:wall.filter.limit}} and {{ui:wall.filter.sort}}. The query is the only source of truth, and
{{ui:wall.query.help}} lists the syntax:

| Token | Meaning |
| --- | --- |
| `is:running`, `is:attention`, `is:error`, `is:idle`, `is:unread`, `is:favorite` | Session state |
| `project:sillage` | A project, by name without accents or spaces |
| `cli:claude,codex` | One or more CLIs |
| `worktree:dirty` | Worktree state (dirty, unmerged, leftovers, unpushed, merged, missing, any, none) |
| `active:30m` | Activity in the last 30 minutes (m, h, d), a window that slides with time |
| `limit:4` | The first four, in the chosen order |
| `sort:activity`, `sort:created`, `sort:title` | The order new tiles arrive in |
| a bare word | Searches titles |

A comma means "or", a leading dash excludes. An invalid token is underlined and ignored.

## Save a view

1. Click the plus button at the end of the tabs ({{ui:wall.views.newTitle}}). From a section, the
   new view starts from that section's query; from a view, from its current query
   ({{ui:wall.views.new}}).
2. Give the view a {{ui:wall.views.name}} and write or build the query you use often, for example
   `is:attention,running project:sillage`.
3. Click {{ui:wall.views.create}}.

A view is a personal tab, found on all your devices; sessions enter and leave it on their own as
they match. You can have up to 30. If you change a view's query, {{ui:wall.views.save}} keeps the
change and {{ui:wall.views.revert}} drops it. The view's menu offers {{ui:wall.views.rename}} and
{{ui:wall.views.delete}}, which removes only the view, not its sessions. A saved view that holds
sessions waiting for you is marked, and views are reachable by name from the command palette.
