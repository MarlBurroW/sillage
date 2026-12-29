# Browse files, edit code and review Git changes

> The panel beside a conversation holds the file explorer, an editor that follows what agents write, Git history and review, and checkpoints to see and undo what each turn changed.

- Where: **The panel › Files**
- Where: **The panel › Git**
- Where: **The panel › History**
- Where: **Project settings › General › Turn checkpoints** (address in Sillage `/p/:project?section=general`)
- Who: Anyone who can open the project, including members of a shared project. Turn checkpoints are switched on or off by the project's owner, and only the conversation's owner reverts one.
- Editions: Desktop and Server

The panel opens beside the conversation, with the panel button in the conversation header; project views such as the board have it too. In a conversation it works in the session's own folder, a worktree included; from a project view it works in the project's folder. Its tabs for this page are **Files**, **Git** and **History**.

![The Files tab: explorer on the left, an open file in the editor, changed files marked](https://usesillage.dev/screenshots/panel-files-light.webp)

The panel can sit beside the thread or over it (**Back beside the page**, **Over the page**), take the full screen (**Full screen**), and be resized by dragging its edge: a double click on that edge switches between the standard and the large width, and the width you choose holds for every tab.

## Find and manage files

The **Files** tab shows the explorer (**Explorer**) next to the editor. **Hide the file tree** and **Show the file tree** fold the explorer.

- **Search names**: type in **Search files...**. The toggle **Search file contents** searches inside files instead and lists **Matching lines**; opening a result jumps to the line.
- **Open by name**: <kbd>Ctrl</kbd> + <kbd>P</kbd> (<kbd>⌘</kbd> + <kbd>P</kbd> on macOS) opens **Open a file**; type at least two characters.
- **Act on an entry**: the menu of a file or folder offers **New file**, **New folder**, **Upload files here...**, **Rename**, **Duplicate**, **Cut**, **Copy**, **Paste**, **Download** (a folder as **Download as .zip**), **Copy path** and **Delete**. You can also drag entries between folders.
- **Select several**: choose **Select** to act on many at once: **Reference files in prompt**, **Copy relative paths** or delete.
- **Mention in a message**: **Reference in prompt** adds the file to the composer.

> [!WARNING]
> Deleting goes straight to disk, with no trash. Only Git can bring a file back, and only if it was tracked.

Symbolic links inside the working folder open normally; one that leads outside it does not open. Very large folders show their first entries: search for a name to find the others.

### Switch folder

The folder name at the top of **Files** (under the title on a phone) opens a switcher. **Session folder** (or **Project folder** from a project view) is the default. It also lists **Project folders** (see [projects](projects.md#folders-beyond-the-repository)) and **Recently opened**, and **Open a folder…** browses the host. This changes what Files shows, not the agent's working directory. When an admin turns off **Files outside projects** in **Settings** › **Files**, only the project's folders remain: **Open a folder…** and **Recently opened** disappear.

### Find a file on your computer

In the Desktop app, right-click a file in the tree or open **More** for the file shown. Choose **Show in File Explorer** on Windows or **Show in Finder** on macOS to select it. On Linux, **Open containing folder** opens its folder. A binary file without a preview offers the same action and a download. Save any edits first if you need them in another app.

For a folder, the action opens it directly. The folder menu at the top of **Files** follows the folder on display. The project settings, linked folders, worktree list and terminal tab menu each open their own location. Search results and Git changes can also show the file on disk. A Git snapshot may differ from that file.

## Edit a file

Click a file to open it in a tab of the editor. **Open files** lists the open tabs; **Close others** and **Close all** tidy them.

- **Save** with **Save** or <kbd>Ctrl</kbd> + <kbd>S</kbd>. A dot on the tab marks unsaved changes.
- **Find and replace** with **Find in file**; **Wrap long lines** wraps long lines; **Go to line** takes you there. All are in the **More** menu, at the bottom of the editor on a computer, where the position also opens **Go to line**.
- Markdown and SVG files toggle between **Preview** and **Source**. Images, PDFs, audio, video and 3D models open in a viewer.
- Click or tap an image preview, including an SVG, to open it full screen. Zoom with the mouse wheel or by spreading two fingers, then drag to pan. On a computer, **1:1** shows the image at actual size.
- A file that is not UTF-8 text opens read-only so its characters are not altered.

### It follows the agent

While a file is shown, the editor re-reads it when it changes on disk, so you see what the agent writes during a turn. The file explorer refreshes when a turn ends.

If you have unsaved edits and the file changes on disk, the editor keeps your draft and asks:

1. Click **Compare** to see your draft against the disk version (green only in your draft, red only on disk). **Keep** or **Restore** each chunk.
2. Or click **Use disk version** to drop your draft, or **Replace with my draft** to replace the disk version.

Drafts are kept on the device until saved, and a button lists the saved drafts of closed tabs. **Discard changes** reloads the file from disk. When you rename or move a file or folder in the explorer, open tabs and drafts follow it to the new path.

## Review and use Git

The **Git** tab works on the repository of the current folder. If the folder is not a repository, it offers **Initialize a repository**.

On a computer it sorts the repository into four tabs: **Changes**, **Graph**, **Branches** and **Stashes**. The header shows the branch, what it tracks, and how many commits are to push or pull. Its buttons **Fetch**, **Pull**, **Push** (or **Publish branch** for a new branch) and the menu **More git actions** (pull with merge or rebase, stash, force push with lease) talk to the remote with the credentials described in [secrets and Git access](secrets-and-git.md).

![The Git tab: changes, branches and stashes beside the commit graph and a diff](https://usesillage.dev/screenshots/panel-git-light.webp)

### Commit changes

1. Under **Changes**, read the files: on a computer their lines follow one another under the list (beside it in a wide panel) and a click on a file takes you to its own; on a phone, a tap opens its diff. **Put in the commit** chooses a file, and the list then tells **In the commit** from **Left out**; **Take out of the commit** removes it. **Discard changes** throws a file's changes away, with confirmation.
2. Write the **Commit message**, then click the button beside it. It commits the files you chose, or all of them when you chose none. <kbd>Ctrl</kbd> + <kbd>Enter</kbd> also commits.
3. **Amend the last commit**, in **More git actions**, rewrites the last commit instead.

During a merge, rebase, cherry-pick or revert, a banner lists the files in conflict. Fix them, mark each with **Mark as resolved**, then **Continue** or **Abort**.

### Branches and stashes

**Branches** lists local and remote branches. A branch's menu switches to it, merges it into the current one, copies its name or deletes it; **New branch** creates one. A branch used by a worktree is marked **in a worktree**. **Stashes** keeps uncommitted work aside: stash, then apply, pop or drop it.

### Read the history

**Graph** (**History** on a phone) draws branches and merges, for **Current branch** or **All branches**. Search with **Find a commit…**: commits that do not match fade. Click a commit to read its changes file by file. A commit's menu can create a branch from it, revert it with a new commit, or reset the branch to it (**Soft**, **Mixed** or **Hard**, the last discarding uncommitted work for good).

### What the agent wrote

The **History** tab (conversations only) lists, turn by turn, the files this agent edited and the edits themselves, from the conversation log rather than from the repository. It answers "what did the agent do", while **Git** answers "what is the state now".

### Point the agent at lines of code

To ask about or comment on precise lines, cite them in your message instead of copying them:

- In a diff (a turn's changes, **Git** changes, a commit), click a line number, then another to extend the range, and choose **Cite in the message**.
- In the editor, select the lines and use **Cite the selection in the message** at the bottom.

Each citation waits above the composer with a field for an optional comment: several commented citations make a review sent in one message. The message carries each reference (`src/app.ts:42-60`) with the lines as you saw them, then your comment.

## Review a change step by step

A guided review has a second agent read a change and order it into steps, most important first, so that you start with what matters rather than with the first file in the list. It works for one turn and for a whole worktree, with any of the six CLIs, in project conversations inside a Git repository. For a colleague's work, see [Review GitHub pull requests](review-pull-requests.md).

1. Click **Guided review** on the turn's line in the thread, or **Start a guided review** in the conversation's header. For a worktree, the change is everything its branch adds to the default branch, uncommitted files included.
2. Choose who reads: CLI, model and account. The review uses that account's quota, so Sillage never starts one by itself.
3. The guide opens in the **Git** tab when it is ready, and you get a notification if you left the conversation.

Each step says what it does and quotes the lines that carry it. The eye marks a step as “**Needs a closer look**”. The code always comes from Git, not from the agent, and files the agent forgot are listed in a last step. **Show the file's whole diff** unfolds the rest of a file, and **Mark as read** opens the next step.

Click a line to write a remark. Remarks wait on this device until you send them, all in one message, to the conversation you are reviewing.

The reader is a new session that did not write the change. Sillage refuses its edits, and any command its CLI asks permission for. With Claude Code this holds whatever your settings or the repository's already allow, and Codex reads in its read-only sandbox. With the other CLIs, a rule you added yourself to always allow a command may still let that command run. It is archived once the guide is published; **Open the reader's session** brings you to it. If the branch moves on, the guide says so and offers **Review again**.

> [!NOTE]
> Only the conversation's owner starts a review, marks steps and sends remarks. Other members of the project can read the guide.

## Checkpoints around each turn

In a Git repository, Sillage captures the workspace before and after each agent turn, in hidden Git references: your branch, index and commits are not touched. Each turn that changed files gets a line under it in the thread, "N files changed in this turn", with the added and removed lines; its tooltip reads **Show what this turn changed in the repository**. A folder that is not a Git repository has no checkpoints.

### Turn them on or off

Open **Project settings › General** and use the **Turn checkpoints** switch. It applies to the whole project and only its owner can change it. The switch exists for repositories so large that capture slows sending a message down. Checkpoints are on by default.

### Inspect a turn

Click the turn's line to open **Changes of the turn** in the **Git** tab: each file with its diff, taken from the snapshots, so later turns do not alter it. Files brought by a pull, merge or rebase during the turn are hidden and counted separately. **Back to the repository** returns to the repository.

### Revert a turn

1. Click **Revert to before this turn** on the turn's line, or in the diff view.
2. Read the confirmation. The files go back to their state before the turn, and so does anything changed in the workspace since. Commits made during the turn stay as uncommitted changes. The current state is saved first. The agent is not told its files were reverted.
3. Optionally tick **Also fork the conversation from before this turn** to branch the conversation from an agent that never saw those changes, with the turn's message back in the composer.
4. Click **Revert**.

**Undo revert** on the same line puts the workspace back as it was just before the revert.

> [!NOTE]
> Only the conversation's owner can revert, not another member who reads it. Ignored files and untracked files over 5 MiB are neither captured nor deleted by a revert.
