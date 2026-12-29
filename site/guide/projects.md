# Create and manage projects

> A project is a working folder with its conversations, board, files and settings; create one from a folder, a clone or a sample, then share it, link more folders or remove it.

- Where: **Add to the rail > New project** (address in Sillage `/projects/new`)
- Where: **Project settings › General** (address in Sillage `/p/:project?section=general`)
- Where: **Project settings › Agents** (address in Sillage `/p/:project?section=agents`)
- Who: A project's settings, its owner. Members of a shared project (Server) work in it and read its settings. Anyone creates their own projects.
- Editions: Desktop and Server

A project ties a folder on the host to everything Sillage keeps around it: conversations, board, scheduled tasks, files, worktrees, instructions, memory and settings. Agents work in that folder. Each project has its own space in the rail, and its column lists its views and sessions.

## Create a project

1. Click **Add to the rail** (the plus under the project marks in the rail), then **New project**. In the palette, the command is **Add a project**.
2. Choose where the folder comes from:
   - **New folder** creates an empty folder.
   - **Existing directory** points at a folder already on the host.
   - **Clone a repository** fetches a remote repository, then creates the project on it.
   - **Sample project** writes a small repository with tests that fail on purpose, to try an agent without risk.
3. Answer the one question asked (a name, a folder or a repository), then click the button in the field (**Create project** for a folder). Sillage opens the project's first conversation. On a phone, the form is a page with its button at the foot; after a clone, **Open the project** takes you there.

To use another folder than the one Sillage proposes, click the path shown, or **Browse** for an existing folder. In the Desktop app, your system’s folder picker opens. A browser, including one connected to Desktop remotely, browses the folders of the host, or takes a typed path. Cancelling changes nothing.

### New folder

Give the **Project name**. Below it, the final path writes itself as you type: the **Projects folder**, which Sillage remembers for the next project, then the **Folder name**, which follows the name until you edit it. The first time, Sillage proposes `projects` in your home folder; a projects folder that does not exist yet is created with the project. If a folder that is not empty already has that name, Sillage says so and offers to add it as is, or to open the project it already is.

> [!WARNING]
> If the projects folder is itself a project, or has the name of the new folder, Sillage warns that the folder would be nested inside it (**Add this folder as is** registers the folder as is).

### Existing folder

Type the start of the **Main folder**: matching folders show below the field. <kbd>↓</kbd> goes into the list, <kbd>→</kbd> opens a folder, <kbd>←</kbd> goes up, <kbd>Enter</kbd> chooses; a double click opens a folder too. The list points out Git repositories and folders that already are a project. Nothing is created or changed in the folder.

### Clone a repository

Paste the repository address, or pick one from your GitHub account when a Git access for GitHub is saved. Sillage proposes the name and folder from the address. How far the clone is shows in the field, then the first conversation opens by itself. Private repositories need a saved Git access: see [secrets and Git access](secrets-and-git.md).

### Other choices

They sit below the field (below the form, on a phone):

- **Linked folders**: attach other folders from the start (see below).
- **Visibility** (Server only): **Private** or **Shared**.
- **Project instructions** (not for the sample): where the project's instructions live. See [instructions and memory](instructions-and-memory.md).

## Keep projects in the rail

The rail shows the projects you keep there. **Add to the rail** lists the others under **Other projects**: open one, or keep it in the rail. **Manage projects** lists every project you can open, yours and the shared ones. To take a project out of the rail, right-click its mark (hold a finger on it on a touch screen), or use its column's `…` menu, and choose **Remove from the rail**. Drag the marks to reorder them. This changes only your rail, never the project.

## Project settings

Open **Project settings** from the project's mark in its column, or from the **Settings** view. The page has one section per topic: **General**, **Agents**, **Instructions**, **Memory**, **Skills**, **MCP** and **Browsers**. For a Git repository, [worktrees](worktrees.md) have their own page on a computer and a section here on a phone. A GitHub origin adds **Pull requests** for [pull request monitoring](pull-requests.md). The address `/p/:project?section=<name>` opens one directly.

The owner sees them all and edits them. A member of a shared project sees them without changing anything, and does not see **Agents**; **General** shows the owner's name and the folder.

### General

1. Open **General**.
2. Change the **Name**, the **Main folder** or the **Visibility**.
3. Click **Save**, or **Cancel** to drop the edits.

If conversations exist, a path change is announced: they resume in the new folder, while a running agent keeps the old one until its next start.

The **Turn checkpoints** switch applies at once. See [files, editor and Git](files-editor-git.md#checkpoints-around-each-turn).

### Image

Under **Project image**, click **Choose an image** (PNG, JPEG, GIF, WebP or SVG), then **Replace image** or **Remove** later. The image marks the project in the rail. Without one, agents are asked to find a logo in the repository or draw a placeholder; a placeholder is replaced once the project has a real image.

### Folders beyond the repository

**Linked folders** lists extra folders, such as an experiment beside the repository.

1. In **General**, click the **Linked folders** field. On a phone, then tap **Link a folder**.
2. Choose a folder on the host.
3. To remove one, click the unlink button next to its path.

Linked folders appear in the Files panel of every session in the project, on every device, and the folder switcher lists them under **Project folders**. The agent's working directory does not change. An agent working for the project's owner can also link a folder it created. Members see the list but cannot change it.

## Share a project

On Server, a project is **Private** (visible to you only) or **Shared** (visible to every account). Change it under **General**. Desktop has a single account and no such choice.

Members of a shared project start conversations, use the board, actions, terminals, files, worktrees and scheduled tasks. They read the project's settings, instructions, memory, skills and MCP servers but do not edit them. An administrator has no extra right in a project they do not own. See [users and permissions](users-and-permissions.md).

## Let a project act on your other projects

By default a project's sessions stay inside it. To let them search the history of your other projects, read and update cards, run actions and start sessions there:

1. Open **Project settings › Agents**.
2. In **Agent tools**, under **Reach**, turn on **Act on my other projects**.

Only the owner can. It takes effect in running sessions too. Each session acts with its own account's rights, and each project's own tool switches still apply there. With the setting off, an agent asked about another project tells you the setting exists.

## Remove a project

1. Open **General**.
2. At the bottom, click **Remove** and confirm.

Removing stops the project's sessions and terminals and deletes from Sillage its conversations, board, attachments, project skills and settings. The folder on disk is not touched. Only the owner can remove a project, the sample project included.
