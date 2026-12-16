# The user guide

The guide explains what Sillage can do and where each thing lives in its interface. It is
written for people using Sillage, and for their agents: an agent asked "can Sillage do X?" or
"where do I set Y?" reads the same pages. Contributor documentation stays in `docs/*.md`.

One source per page and language, `docs/guide/<lang>/<page>.md`, feeds:

| Output | Reader |
| --- | --- |
| `site/guide/<page>.html`, `site/fr/guide/<page>.html` | people, on usesillage.dev |
| `site/guide/search.json`, `site/fr/guide/search.json` | the website's search, loaded on demand in the reader's language |
| `site/guide/<page>.md`, `site/llms.txt`, `site/llms-full.txt` | agents on the web |
| `site/guide/index.json`, bundled with the server | agents inside Sillage (`search_guide`, `read_guide` on the `sillage` MCP server), for the installed version |
| the index region of `site/docs.html` and `site/fr/docs.html`, `site/sitemap.xml` | the docs page, search engines |

Build everything with `node scripts/site-guide.mjs` (after `node scripts/site-i18n.mjs`, which
rebuilds the French docs page the guide reuses). `--check` fails when a source is invalid, a
French page is stale or an output is out of date. Never edit the generated files.

## When to update it

Before each commit that ships something a user can see or do (a feature, a renamed or moved
screen, a changed default, a removed option), check whether a guide page describes it, and
update that page in the same commit, in both languages. A new feature with no page goes into
the closest page, or into a new one listed in `sections.json`. The build catches renamed i18n
keys; it cannot catch a page that describes a behaviour that changed.

## Pages and sections

`sections.json` lists the sections, with a one-line summary each for the docs page, and the
order of their pages. A page that exists but is not
listed fails the build, and so does a listed page without an English source.

## Front matter

```yaml
---
title: Connect MCP servers
nav: MCP servers
summary: Declare an integration once and choose which agents and projects receive it.
who: Global servers, an administrator. A project's servers, its owner. Anyone ticks a global server in their own conversations.
editions: [desktop, server]
where: ["{{ui:settings.title > settings.section.mcp}} | /settings/mcp", "{{ui:project.section.mcp}} | /p/:project?section=mcp"]
keywords: [integrations, tools, oauth, linear, notion, github]
features: [mcp, mcp-oauth, mcp-proposals]
related: [secrets-and-git, agent-tools]
---
```

A strict subset of YAML: one `key: value` per line, values as plain or quoted strings or inline
lists. Fields:

- `title`: what the reader wants to do or know, in a few words ("Connect MCP servers", "Run work
  in parallel with worktrees"), not a component name.
- `nav`: the page's short name in the guide's list, two or three words ("MCP servers").
- `summary`: one sentence, shown under the title, in the index and in search results for agents.
- `who`: who can use or change it, by the scope rule: what is global belongs to administrators,
  what is in a project to its owner, what is personal to each account; project members read a
  project's configuration and work in it. Leave it out when anyone can.
- `editions`: `[desktop, server]`, or one of them when the feature exists only there.
- `where`: the places in the app, each `"<interface path> | <app path>"`. The interface path is
  written with label references; the app path is the address inside an instance, with
  `:project` for the current project (agents replace it with the real one).
- `keywords`: words a user might search with that the page does not already use often.
- `features`: ids of the matching rows in `site/features.html`, checked by the build.
- `related`: other guide pages, by file name.
- `source` (French only): written by `--stamp`, see Translation.

## Interface labels

Write every label a reader looks for on screen as a reference to the app's catalog,
`apps/web/src/lib/i18n/catalog-en.ts`: `{{ui:settings.section.mcp}}`. A path joins keys with
`>`: `{{ui:settings.title > settings.section.mcp}}`. The build renders the label of the page's
language, looking like a control on the website and in bold for agents, and fails on a key that
no longer exists or whose label carries `{parameters}`. For a label the catalog does not have
(a CLI's own button, a key name), quote it inside the reference: `{{ui:"Esc"}}`, or write it in
plain text. Find keys by searching the catalog for the English label.

## Body

Markdown, with these conventions:

- No `#` heading: the title comes from the front matter. Sections are `##`, subsections `###`.
- Keep headings in the same order and at the same levels in both languages. The site's
  language switch pairs their anchors by position and falls back to the article when
  the two outlines differ.
- Start with two or three sentences: what it is and when it is useful. Then the tasks, as
  `##` sections named by what the reader does ("Declare a server", "Sign in with OAuth").
- Procedures are numbered lists, one action per step, naming the exact labels.
- Callouts use GitHub's syntax, sparingly: `> [!TIP]`, `> [!NOTE]`, `> [!WARNING]`.
- Link another page by its file name: `[worktrees](worktrees.md)`, with an optional `#section`.
  Link the website with absolute addresses (`https://usesillage.dev/features.html#mcp`); the
  build makes them relative on the site.
- Screenshots: only real captures from `site/screenshots/`, as
  `![What the capture shows](screenshot:settings-mcp)` on a line of its own. Never draw or
  describe a fake interface.
- Keyboard keys as `<kbd>Ctrl</kbd>`.
- Say what differs between Desktop and Server where it does, in the body as well as in
  `editions`.

## Tone

Plain and direct, second person, present tense. Short sentences. Describe what Sillage does
today, checked against the code and the interface: no promises, no marketing, no "simply" or
"just". Prefer one precise sentence to a paragraph of caveats. A page that needs a long
explanation probably covers two subjects.

## Translation

The French page mirrors the English one, in "tu", with the app's French labels: the references
resolve to them on their own. `editions`, `features`, `related` and the number of `where`
entries must match the English page. After translating or updating a French page, run
`node scripts/site-guide.mjs --stamp <page>`: it records which English source the translation
matches, and `--check` reports the page as stale when the English changes again. A page without
a translation shows the English one on the French site, with a notice.
