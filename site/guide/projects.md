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
2. Under **Workspace origin**, choose where the folder comes from:
   - **New folder** creates an empty folder.
   - **Existing directory** points at a folder already on the host.
   - **Clone a repository** fetches a remote repository, then creates the project on it.
   - **Sample project** writes a small repository with tests that fail on purpose, to try an agent without risk.
3. Fill in the form, then click the button at its foot (**Create project** for a folder). Sillage opens a new conversation in the project; after a clone, **Open the project** takes you there.

In the Desktop app, **Browse** opens your system’s folder picker. Select the parent for a new project or clone, or the project folder itself for an existing project. You can also type a path. Cancelling leaves the field unchanged. A browser, including one connected to Desktop remotely, browses folders on the host through Sillage.

### New folder

Give the **Name**. The **Folder name** follows it until you edit it, and goes inside the **Projects folder**, which Sillage remembers for the next project. The first time, it proposes `projects` in your home folder, and creates that folder if it does not exist yet. **Folder to create** shows the final path.

> [!WARNING]
> If the projects folder is itself a project, or has the name of the new folder, Sillage warns that the folder would be nested inside it (**Add this folder as is** registers the folder as is).

### Existing folder

Type the absolute **Main folder** or browse for it. Nothing is created or changed in the folder.

### Clone a repository

Paste the repository address, or pick one from your GitHub account when a Git access for GitHub is saved. Sillage proposes the name and folder from the address. A progress bar follows the clone. Private repositories need a saved Git access: see [secrets and Git access](secrets-and-git.md).

### Options in the forms

- **Linked folders**: attach other folders from the start (see below).
- **Visibility** (Server only): **Private** or **Shared**.
- **Project instructions** (not for the sample): where the project's instructions live. See [instructions and memory](instructions-and-memory.md).

## Keep projects in the rail

The rail shows the projects you keep there. **Add to the rail** lists the others under **Other projects**: open one, or keep it in the rail. **Manage projects** lists every project you can open, yours and the shared ones. To take a project out of the rail, right-click its mark (hold a finger on it on a touch screen), or use its column's `…` menu, and choose **Remove from the rail**. Drag the marks to reorder them. This changes only your rail, never the project.

## Project settings

Open **Project settings** from the project's mark in its column, or from the **Settings** view. The page has one section per topic: **General**, **Agents**, **Instructions**, **Memory**, **Skills**, **MCP**, **Browsers** and **Worktrees** (only for a Git repository). A GitHub origin adds **Pull requests** for [pull request monitoring](pull-requests.md). The address `/p/:project?section=<name>` opens one directly.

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

1. In **General**, click the **Linked folders** button.
2. Click **Link a folder** and choose a folder on the host.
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
