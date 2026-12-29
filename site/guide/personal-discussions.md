# Use discussions outside any project

> Talk to an agent without choosing a project, keep its files and your personal memory, and turn an idea into a project when it is ready.

- Where: **Discussions** (address in Sillage `/discussions/new`)
- Where: **Personal memory** (address in Sillage `/discussions/memory`)
- Where: **Discussion folders** (address in Sillage `/discussions/files`)
- Who: Each account has its own discussions, folders and personal memory; nobody else sees them. Creating a project from a discussion follows the usual rule: you own the project you create.
- Editions: Desktop and Server

A discussion is a conversation that does not belong to any project. Use it to explore an idea, ask a question, or work across your projects before you know where the work lives. Everything else about a conversation works the same: agent, model, permissions, queue, attachments (see [conversations](conversations.md)). Server and Desktop behave alike.

## Start a discussion

1. Click **Discussions** in the rail (its hint reads **Outside any project**).
2. Click **New discussion** above the list of discussions.
3. Pick the agent and account, then write your first message, as in any new conversation.

The header shows **Personal discussion · no project**. A discussion has no project folder to choose and no worktree, board card or topic: those belong to projects. The list holds your discussions, with archived ones folded at the bottom.

## Where its files live

Each discussion receives its own managed folder on the host, where the agent works and writes files. Open **Folders** at the top of the column to browse them: each folder bears the name of its discussion, and stays there after you delete that discussion. Clicking a folder opens its files on a page of their own. It can be deleted separately with **Delete this folder** once no discussion uses it; this cannot be undone. Forks and CLI continuations of a discussion reuse its folder.

On Server these files live on the host; on Desktop, on your machine.

## Keep a personal memory

All your discussions share one personal memory: notes where the agent keeps lasting preferences and decisions. It is separate from every project's memory.

1. Open **Memory** at the top of the column, or choose **Memory and instructions** in the **More** menu of a discussion's header (its **Personal memory** card, next to the cards of your personal and global instructions).
2. Read and edit the notes. **Add a memory** creates one: give it a **Name of the note** and write **What to remember**.
3. **Recent changes** lists the last 100 changes, agents' included, with the text **Before** and **After**.

Deleting a discussion keeps the memory and the folder. For how agents use memory and instructions, see [instructions and memory](instructions-and-memory.md).

## Turn a discussion into a project

When an idea needs a repository, a board or several sessions, create a project from the discussion. The discussion itself stays private, even if the new project is shared.

1. In the discussion's header, click **Create a project**.
2. Write the **Brief for the new session**: the idea, decisions and next steps to carry over. This is the only conversation content that crosses.
3. Optionally tick files from the discussion's folder under **Files to copy**; type two characters or more to search subfolders. They are copied; the originals stay.
4. Fill in the new project's name, parent folder and visibility, as when you create a project (see [projects](projects.md)).
5. To launch the agent at once, tick **Start the agent after creating the project** and edit **First request in the project**; otherwise the session is prepared and waits for your message.

You land in a new session of the new project, with the brief as its transferred context. The discussion lists the sessions created from it under **Project sessions created from this discussion**. The new session uses the same agent as the discussion.

> [!NOTE]
> A discussion cannot be moved into an existing project, only used to create a new one. A session started in a project can be moved to another project (see [switch agents](switch-agents.md)).

An agent in a discussion can also list, read and steer project sessions, start one, and create a project with a brief, through its Sillage tools. It reaches only what your account can open. See [agent tools](agent-tools.md).
