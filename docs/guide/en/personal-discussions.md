---
title: Use discussions outside any project
nav: Personal discussions
summary: Talk to an agent without choosing a project, keep its files and your personal memory, and turn an idea into a project when it is ready.
who: Each account has its own discussions, folders and personal memory; nobody else sees them. Creating a project from a discussion follows the usual rule: you own the project you create.
editions: [desktop, server]
where: ["{{ui:discussions.title}} | /discussions/new", "{{ui:discussions.memory}} | /discussions/memory", "{{ui:discussions.files}} | /discussions/files"]
keywords: [personal, assistant, no project, scratch, idea, brainstorm, memory, notes, folder, create a project, continue in project]
features: []
related: [conversations, projects, instructions-and-memory, switch-agents, export-and-share]
---

A discussion is a conversation that does not belong to any project. Use it to explore an idea, ask a question, or work across your projects before you know where the work lives. Everything else about a conversation works the same: agent, model, permissions, queue, attachments (see [conversations](conversations.md)). Server and Desktop behave alike.

## Start a discussion

1. Click {{ui:discussions.title}} in the rail (its hint reads {{ui:shell.rail.discussionsHint}}).
2. Click {{ui:discussions.new}} above the list of discussions.
3. Pick the agent and account, then write your first message, as in any new conversation.

The header shows {{ui:discussions.personal}}. A discussion has no project folder to choose and no worktree, board card or topic: those belong to projects. The list holds your discussions, with archived ones folded at the bottom.

## Where its files live

Each discussion receives its own managed folder on the host, where the agent works and writes files. Open {{ui:discussions.files.short}} at the top of the column to browse them: each folder bears the name of its discussion, and stays there after you delete that discussion. Clicking a folder opens its files on a page of their own. It can be deleted separately with {{ui:discussions.files.delete}} once no discussion uses it; this cannot be undone. Forks and CLI continuations of a discussion reuse its folder.

On Server these files live on the host; on Desktop, on your machine.

## Keep a personal memory

All your discussions share one personal memory: notes where the agent keeps lasting preferences and decisions. It is separate from every project's memory.

1. Open {{ui:project.section.memory}} at the top of the column, or choose {{ui:discussions.context}} in the {{ui:toolbar.more}} menu of a discussion's header (its {{ui:discussions.memory}} card, next to the cards of your personal and global instructions).
2. Read and edit the notes. {{ui:discussions.memory.add}} creates one: give it a {{ui:memory.add.name}} and write {{ui:discussions.memory.content}}.
3. {{ui:discussions.memory.history}} lists the last 100 changes, agents' included, with the text {{ui:discussions.memory.before}} and {{ui:discussions.memory.after}}.

Deleting a discussion keeps the memory and the folder. For how agents use memory and instructions, see [instructions and memory](instructions-and-memory.md).

## Turn a discussion into a project

When an idea needs a repository, a board or several sessions, create a project from the discussion. The discussion itself stays private, even if the new project is shared.

1. In the discussion's header, click {{ui:discussions.project.create}}.
2. Write the {{ui:discussions.project.brief}}: the idea, decisions and next steps to carry over. This is the only conversation content that crosses.
3. Optionally tick files from the discussion's folder under {{ui:discussions.project.files}}; type two characters or more to search subfolders. They are copied; the originals stay.
4. Fill in the new project's name, parent folder and visibility, as when you create a project (see [projects](projects.md)).
5. To launch the agent at once, tick {{ui:discussions.project.start}} and edit {{ui:discussions.project.prompt}}; otherwise the session is prepared and waits for your message.

You land in a new session of the new project, with the brief as its transferred context. The discussion lists the sessions created from it under {{ui:discussions.project.linked}}. The new session uses the same agent as the discussion.

> [!NOTE]
> A discussion cannot be moved into an existing project, only used to create a new one. A session started in a project can be moved to another project (see [switch agents](switch-agents.md)).

An agent in a discussion can also list, read and steer project sessions, start one, and create a project with a brief, through its Sillage tools. It reaches only what your account can open. See [agent tools](agent-tools.md).
