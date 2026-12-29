---
title: Use discussions outside any project
nav: Personal discussions
summary: Talk to an agent without choosing a project, keep its files and your personal memory, and turn an idea into a project when it is ready.
who: Each account has its own discussions, folders and personal memory; nobody else sees them. Creating a project from a discussion follows the usual rule: you own the project you create.
editions: [desktop, server]
where: ["{{ui:discussions.title}} | /discussions/new", "{{ui:discussions.memory}} | /discussions/memory", "{{ui:discussions.files}} | /discussions/files"]
keywords: [personal, assistant, no project, scratch, idea, brainstorm, memory, notes, folder, create a project, continue in project]
features: [personal-discussions]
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

Ask the agent to “turn this discussion into a project called Studio” or “move this conversation into Studio”. You keep the same conversation, title, history, attachments and link. If work is running, the move waits for the turn and background tasks to finish. The next message uses the project's folder, instructions and tools. The agent gets selected past messages and can reread the full thread.

- **New project.** Click {{ui:discussions.project.create}} in the header and enter the [project](projects.md) name and folder. Under {{ui:discussions.project.files}}, select any files to copy. Type at least two characters to search subfolders. To continue work automatically, tick {{ui:discussions.project.start}} and edit {{ui:discussions.project.prompt}}.
- **Existing project.** Choose {{ui:discussions.project.move}} from the toolbar or {{ui:toolbar.more}}, select the destination and click {{ui:conversation.move.action}}. Files stay in the original folder. Other sessions in that project stay separate.

The original folder remains under {{ui:discussions.files}}. Personal memory stays separate. In a shared project, members can read **the entire conversation and its attachments**, including anything sensitive you wrote earlier.

### Keep the original discussion private

When creating a new project, tick {{ui:discussions.project.separate}} and fill in {{ui:discussions.project.brief}}. Only the brief, selected files and optional first request go to the new session. Find it again under {{ui:discussions.project.linked}} in the original discussion.

The [agent tools](agent-tools.md) for these actions are `continue_in_project` (new project, normally in `move` mode, or `brief` for a separate session) and `move_session` (existing project).
