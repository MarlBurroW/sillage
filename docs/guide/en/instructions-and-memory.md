---
title: Give agents shared instructions and a project memory
nav: Instructions and memory
summary: Write the rules every agent follows, for you, for everyone and per project, and review what agents have learned about a project.
who: Global instructions, an administrator. A project's instructions and memory, its owner; members read them. Personal instructions and memory, each account.
editions: [desktop, server]
where: ["{{ui:settings.title > settings.section.instructions}} | /settings/consignes", "{{ui:project.settings.title > project.section.instructions}} | /p/:project?section=instructions", "{{ui:project.settings.title > project.section.memory}} | /p/:project?section=memory", "{{ui:conversation.instructions}}", "{{ui:discussions.memory}} | /discussions/memory"]
keywords: [keep memory between sessions, rules, conventions, SILLAGE.md, AGENTS.md, CLAUDE.md, system prompt, notes, MEMORY.md, remember, context, preferences, profile]
features: [instructions, memory, personal-instructions]
related: [agent-tools, skills, projects, personal-discussions, mcp-servers]
---

Two things shape what every agent knows before it starts working. **Instructions** are the rules you
set: conventions, commands to run, things never to do. **Memory** is what agents write down
themselves while working: a preference, a decision and its reason, a pitfall. Both are kept by
Sillage and handed to whichever CLI a conversation runs, so Claude Code, Codex, OpenCode, Grok Build,
Antigravity and Copilot all receive the same text.

Agents see the instructions as a file named SILLAGE.md, which gives them the weight of a CLAUDE.md or
AGENTS.md. No such file exists in your repository or anywhere on disk: the text lives in Sillage's
database, and nothing is added to your repository.

Instructions come in three kinds, which agents receive in this order: {{ui:instructions.tab.global}},
{{ui:instructions.tab.personal}} and the project's. In the settings, each has its tab (a card with its
icon on a phone and in a conversation).

## Write your personal instructions

Personal instructions follow your account into every conversation you open, on every project and
with every CLI: how agents should talk to you, how you like to work. Each account has its own, and
nobody else edits yours.

1. Open {{ui:settings.title > settings.section.instructions}} and choose {{ui:instructions.tab.personal}}.
2. Write in the editor (Markdown, up to 40,000 characters), with the preview to check the result.
3. Click {{ui:instructions.save}}.

Agents receive them after the global instructions and before the project's. In a shared project, the
sessions of each member receive that member's own.

## Write the global instructions

Global instructions reach every session of every project on the instance, whoever opens it.

1. Open {{ui:settings.title > settings.section.instructions}} and choose {{ui:instructions.tab.global}}.
2. Write in the editor and click {{ui:instructions.save}}.

Only administrators can edit them; everyone else reads them
({{ui:instructions.global.readonly}}). Under the editor, Sillage shows who edited last, a person or
a session.

## Write a project's instructions

A project's instructions come on top of the global ones, for that project only.

1. Open {{ui:project.settings.title > project.section.instructions}}, or choose
   {{ui:conversation.instructions}} in the {{ui:toolbar.more}} menu of a conversation's header, which
   opens the same text in a dialog with the three cards: {{ui:instructions.tab.global}},
   {{ui:instructions.tab.personal}} and {{ui:instructions.tab.project}}. In the settings, the
   {{ui:instructions.tab.projects}} tab lists your projects, with where each keeps its text: a click on
   one leads here.
2. Write the instructions and click {{ui:instructions.save}}. Text you have not saved waits while you
   look at another page, until you reload Sillage.

Only the project's owner can edit them. Members read them.

### Keep them in Sillage or in the repository

Each project chooses where its instructions live ({{ui:instructions.mode}}):

- {{ui:instructions.mode.sillage}}: the text is kept in Sillage and injected into every CLI. The
  repository's `CLAUDE.md` and `AGENTS.md` are ignored by agents, without being changed, so nothing
  arrives twice.
- {{ui:instructions.mode.repo}}: the project's part is the repository's `AGENTS.md` (or `CLAUDE.md`),
  which you version with the code and which the CLIs read themselves. The editor edits that file
  directly, and creates it on the first save. Sillage then adds only the global and personal
  instructions.

When you create a project, the default {{ui:instructions.mode.auto}} picks the repository if it
already has one of these files, Sillage otherwise. To switch later, the owner clicks
{{ui:instructions.place.change}} on the {{ui:instructions.tab.project}} card at the top of the
section, picks the place and clicks {{ui:instructions.place.apply}}.

To move a project that reads its repository files into Sillage, use
{{ui:instructions.migrate.action}}: Sillage copies the files' text into the project's instructions and
agents stop reading the files. The files stay in the repository, untouched, and you can switch back to
repository mode at any time.

> [!NOTE]
> A few CLIs read repository files whatever Sillage does. Antigravity and Copilot load the
> repository's `AGENTS.md` (and `GEMINI.md` or `CLAUDE.md`) themselves, with no way for Sillage to mask
> them: if you keep instructions in Sillage and the repository holds such a file, both reach the model.

## Let an agent edit the instructions

Ask an agent to revise the instructions ("add that we use pnpm") and it reads and rewrites them with
its instruction tools. A project's part can be written this way when the project keeps its
instructions in Sillage; your personal part from any of your conversations ("in all my
conversations, explain the jargon"); the global part only from an administrator's conversation. In repository
mode the agent edits the repository file with its own tools. These tools can be switched off with the
{{ui:agentTools.family.instructions}} family, see [agent tools](agent-tools.md).

## When a change reaches agents

A change applies to sessions that start afterwards. A session already open keeps the version it
received: Claude Code until its next compaction, Grok Build for the life of the session. Codex and
Copilot receive the new text when their session next starts its CLI, and OpenCode with each message,
so it sees an edit on its next one.

## Review and correct a project's memory

Agents write to the project's memory when they learn something later sessions will need. It is one
folder of notes per project, shared by all CLIs and all the project's worktrees: what one learns, the
others know. An index, `MEMORY.md`, is loaded at the start of every session.

1. Open {{ui:project.settings.title > project.section.memory}}.
2. Browse the notes, or search their names and content with {{ui:memory.search}}.
3. Open a note to read or edit it, then click {{ui:instructions.save}}. Delete one with its delete button
   ({{ui:memory.delete.confirm}}): it leaves the memory along with its line in the index, and later
   sessions no longer see it.

Fix or delete a note that has gone wrong: otherwise it keeps steering later sessions with the
authority of a fact. Only the project's owner can edit or delete notes; members read them.

The first time, the memory Claude Code already kept for the project folder is copied in once; the
original stays where it was.

### Choose where memory lives

For the project owner, the {{ui:memory.options}} button at the top of the memory section offers
{{ui:memory.mode}}:

- {{ui:memory.mode.sillage}}: one memory for the project, shared by every CLI and worktree, readable
  here.
- {{ui:memory.mode.native}}: Sillage manages nothing for this project. Each CLI keeps its own memory
  its own way, and the section shows no notes.

How each CLI uses the shared memory: Claude Code treats the folder as its usual memory and writes
notes without asking. The other CLIs receive the index and read notes from the folder, and they write
through Sillage's memory tools. Memory tools stay available whatever your
[agent tools](agent-tools.md) choice.

## Personal memory

Conversations outside any project ([personal discussions](personal-discussions.md)) have a memory of
their own, shared across them and private to your account. Open {{ui:discussions.memory}} in the
Discussions space, review or edit notes, create one with {{ui:discussions.memory.add}}, and read the
{{ui:discussions.memory.history}} of recent changes, agents' included.

Personal memory only reaches personal discussions. A rule you want in all your conversations,
projects included, belongs in your personal instructions.

> [!TIP]
> Instructions or memory? Instructions are rules you set and want followed. Memory is what agents
> learn on the way. A rule you want every agent to follow belongs in the instructions, not in memory.
