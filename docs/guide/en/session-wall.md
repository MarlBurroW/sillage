---
title: Follow several sessions side by side
nav: Session wall
summary: Watch and answer many sessions on one wall, bring forward the ones that need you, and keep recurring views as saved queries.
who: Each account sees its own sessions, and the shared projects' sessions it can read. Saved views are personal and follow the account across devices.
editions: [desktop, server]
where: ["{{ui:tour.step.rail.title > shell.overview.heading}} | /wall", "{{ui:wall.title}} | /wall"]
keywords: [activity, wall, tiles, parallel, monitor, dashboard, query, filter, views, tabs, pin, multitask]
features: [activity]
related: [activity-and-notifications, conversations, projects, interface-tour, find-your-work]
---

The session wall is Activity's page. It shows several conversations as tiles, side by side, each
with its live thread and a reply box, so you can follow parallel work and answer a permission or a
question without opening each session in turn.

![The wall with two sessions side by side: one waiting on a permission, one working](screenshot:wall)

## Open the wall

Choose {{ui:shell.overview.heading}} in the rail. The page is the wall, and the column beside it
lists the same sessions by section. Clicking a section heading in the column fills the wall with
that section; clicking a row brings its tile forward. On a phone the wall cannot stand beside the
list: use {{ui:shell.activity.wall}}, or open a row to read the conversation.

The tabs at the top choose what the wall shows:

- {{ui:wall.section.live}}: sessions waiting for you or working.
- {{ui:shell.activity.awaiting}}, {{ui:shell.activity.running}}, {{ui:shell.activity.unread}} and
  {{ui:shell.favorites.heading}}: the matching lists of the column.
- Your saved views, starting with a built-in {{ui:wall.preset.recent}} view (sessions active in the
  last 30 minutes).

The wall shows 16 tiles at most. {{ui:wall.layout.label}} chooses {{ui:wall.layout.auto}}, 2, 3 or 4
columns. {{ui:wall.empty.live}} appears when nothing is waiting or running.

## Work from the tiles

Each tile shows the session's state ({{ui:wall.tile.working}}, {{ui:wall.tile.waiting}},
{{ui:wall.tile.error}}, or when it finished), its project, its worktree and its thread. A session
that waits on you shows its request in the tile, with the buttons to allow or deny, or
{{ui:wall.tile.decide}} for a decision.

- Click a tile, or press its number, to focus it: for your own sessions, a reply box
  ({{ui:wall.composer.label}}) appears under the thread. While the session works, the message is
  queued for the end of the turn; {{ui:wall.composer.stop}} stops the turn.
- {{ui:wall.tile.open}} opens the full conversation.
- In a saved view, {{ui:wall.tile.pin}} keeps a tile in the view even when it stops matching.
  {{ui:wall.tile.unpin}} releases it.
- {{ui:wall.tile.dismiss}}: the tile leaves until the session's next activity.
- A tile that stops matching while it still has something unread stays in place, marked
  {{ui:wall.tile.away}}, until you have read it. {{ui:wall.bar.tidy}} clears the ones out of view.

Keyboard: <kbd>1</kbd> to <kbd>9</kbd> focus a tile, <kbd>Esc</kbd> leaves it, and in a saved view
<kbd>/</kbd> goes to the query.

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
