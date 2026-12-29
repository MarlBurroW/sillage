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

Ask the agent to “turn this discussion into a project called Studio” or “move this conversation into Studio”. You keep the same conversation, title, history, attachments and link. If work is running, the move waits for the turn and background tasks to finish. The next message uses the project's folder, instructions and tools. The agent gets selected past messages and can reread the full thread.

- **New project.** Click **Create a project** in the header and enter the [project](projects.md) name and folder. Under **Files to copy**, select any files to copy. Type at least two characters to search subfolders. To continue work automatically, tick **Start the agent after creating the project** and edit **First request in the project**.
- **Existing project.** Choose **Move to a project** from the toolbar or **More**, select the destination and click **Move session**. Files stay in the original folder. Other sessions in that project stay separate.

The original folder remains under **Discussion folders**. Personal memory stays separate. In a shared project, members can read **the entire conversation and its attachments**, including anything sensitive you wrote earlier.

### Keep the original discussion private

When creating a new project, tick **Keep this discussion private and start a separate session with a brief** and fill in **Brief for the new session**. Only the brief, selected files and optional first request go to the new session. Find it again under **Project sessions created from this discussion** in the original discussion.

The [agent tools](agent-tools.md) for these actions are `continue_in_project` (new project, normally in `move` mode, or `brief` for a separate session) and `move_session` (existing project).
