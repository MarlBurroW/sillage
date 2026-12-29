---
title: Browse files, edit code and review Git changes
nav: Files, editor and Git
summary: The panel beside a conversation holds the file explorer, an editor that follows what agents write, Git history and review, and checkpoints to see and undo what each turn changed.
who: Anyone who can open the project, including members of a shared project. Turn checkpoints are switched on or off by the project's owner, and only the conversation's owner reverts one.
editions: [desktop, server]
where: ["{{ui:tour.step.panel.title > panel.tab.files}}", "{{ui:tour.step.panel.title > panel.tab.git}}", "{{ui:tour.step.panel.title > panel.tab.history}}", "{{ui:project.settings.title > project.section.general > project.settings.checkpoints}} | /p/:project?section=general"]
keywords: [explorer, editor, diff, commit, branch, stash, push, pull, history, revert, undo, rollback, quick open, upload, download, symlink, code review, guided review]
features: [file-explorer, editor, git, checkpoints, guided-review]
related: [conversations, worktrees, projects, terminals-and-actions, secrets-and-git]
---

The panel opens beside the conversation, with the panel button in the conversation header; project views such as the board have it too. In a conversation it works in the session's own folder, a worktree included; from a project view it works in the project's folder. Its tabs for this page are {{ui:panel.tab.files}}, {{ui:panel.tab.git}} and {{ui:panel.tab.history}}.

![The Files tab: explorer on the left, an open file in the editor, changed files marked](screenshot:panel-files)

The panel can sit beside the thread or over it ({{ui:panel.dock}}, {{ui:panel.expand}}), take the full screen ({{ui:panel.fullscreen.enter}}), and be resized by dragging its edge: a double click on that edge switches between the standard and the large width, and the width you choose holds for every tab.

## Find and manage files

The {{ui:panel.tab.files}} tab shows the explorer ({{ui:filetree.title}}) next to the editor. {{ui:panel.tree.hide}} and {{ui:panel.tree.show}} fold the explorer.

- **Search names**: type in {{ui:filetree.search.placeholder}}. The toggle {{ui:filetree.content.toggle}} searches inside files instead and lists {{ui:filetree.content.results}}; opening a result jumps to the line.
- **Open by name**: <kbd>Ctrl</kbd> + <kbd>P</kbd> (<kbd>⌘</kbd> + <kbd>P</kbd> on macOS) opens {{ui:editor.quickOpen.title}}; type at least two characters.
- **Act on an entry**: the menu of a file or folder offers {{ui:filetree.entry.newFile}}, {{ui:filetree.entry.newFolder}}, {{ui:filetree.entry.upload}}, {{ui:filetree.entry.rename}}, {{ui:filetree.entry.duplicate}}, {{ui:filetree.entry.cut}}, {{ui:filetree.entry.copy}}, {{ui:filetree.entry.paste}}, {{ui:filetree.entry.download}} (a folder as {{ui:filetree.entry.downloadZip}}), {{ui:filetree.entry.copyPath}} and {{ui:filetree.entry.delete}}. You can also drag entries between folders.
- **Select several**: choose {{ui:filetree.entry.select}} to act on many at once: {{ui:filetree.selection.reference}}, {{ui:filetree.selection.copyPaths}} or delete.
- **Mention in a message**: {{ui:filetree.entry.reference}} adds the file to the composer.

> [!WARNING]
> Deleting goes straight to disk, with no trash. Only Git can bring a file back, and only if it was tracked.

Symbolic links inside the working folder open normally; one that leads outside it does not open. Very large folders show their first entries: search for a name to find the others.

### Switch folder

The folder name at the top of {{ui:panel.tab.files}} (under the title on a phone) opens a switcher. {{ui:panel.folder.session}} (or {{ui:panel.folder.project}} from a project view) is the default. It also lists {{ui:panel.folder.attached}} (see [projects](projects.md#folders-beyond-the-repository)) and {{ui:panel.folder.recent}}, and {{ui:panel.folder.open}} browses the host. This changes what Files shows, not the agent's working directory. When an admin turns off {{ui:files.outside.title}} in {{ui:settings.title}} › {{ui:settings.section.files}}, only the project's folders remain: {{ui:panel.folder.open}} and {{ui:panel.folder.recent}} disappear.

### Find a file on your computer

In the Desktop app, right-click a file in the tree or open {{ui:toolbar.more}} for the file shown. Choose {{ui:native.revealExplorer}} on Windows or {{ui:openWith.revealFinder}} on macOS to select it. On Linux, {{ui:native.parent}} opens its folder. A binary file without a preview offers the same action and a download. Save any edits first if you need them in another app.

For a folder, the action opens it directly. The folder menu at the top of {{ui:panel.tab.files}} follows the folder on display. The project settings, linked folders, worktree list and terminal tab menu each open their own location. Search results and Git changes can also show the file on disk. A Git snapshot may differ from that file.

## Edit a file

Click a file to open it in a tab of the editor. {{ui:editor.tabs.open}} lists the open tabs; {{ui:editor.tabs.closeOthers}} and {{ui:editor.tabs.closeAll}} tidy them.

- **Save** with {{ui:editor.save}} or <kbd>Ctrl</kbd> + <kbd>S</kbd>. A dot on the tab marks unsaved changes.
- **Find and replace** with {{ui:editor.find}}; {{ui:editor.wrap}} wraps long lines; {{ui:editor.goToLine}} takes you there. All are in the {{ui:toolbar.more}} menu, at the bottom of the editor on a computer, where the position also opens {{ui:editor.goToLine}}.
- Markdown and SVG files toggle between {{ui:editor.view.preview}} and {{ui:editor.view.source}}. Images, PDFs, audio, video and 3D models open in a viewer.
- Click or tap an image preview, including an SVG, to open it full screen. Zoom with the mouse wheel or by spreading two fingers, then drag to pan. On a computer, **1:1** shows the image at actual size.
- A file that is not UTF-8 text opens read-only so its characters are not altered.

### It follows the agent

While a file is shown, the editor re-reads it when it changes on disk, so you see what the agent writes during a turn. The file explorer refreshes when a turn ends.

If you have unsaved edits and the file changes on disk, the editor keeps your draft and asks:

1. Click {{ui:editor.conflict.compare}} to see your draft against the disk version (green only in your draft, red only on disk). {{ui:editor.compare.keep}} or {{ui:editor.compare.restore}} each chunk.
2. Or click {{ui:editor.conflict.reload}} to drop your draft, or {{ui:editor.conflict.overwrite}} to replace the disk version.

Drafts are kept on the device until saved, and a button lists the saved drafts of closed tabs. {{ui:editor.discard}} reloads the file from disk. When you rename or move a file or folder in the explorer, open tabs and drafts follow it to the new path.

## Review and use Git

The {{ui:panel.tab.git}} tab works on the repository of the current folder. If the folder is not a repository, it offers {{ui:git.init.action}}.

On a computer it sorts the repository into four tabs: {{ui:git.changes.title}}, {{ui:git.graph.title}}, {{ui:git.branches.title}} and {{ui:git.stash.title}}. The header shows the branch, what it tracks, and how many commits are to push or pull. Its buttons {{ui:git.action.fetch}}, {{ui:git.action.pull}}, {{ui:git.action.push}} (or {{ui:git.action.publish}} for a new branch) and the menu {{ui:git.action.more}} (pull with merge or rebase, stash, force push with lease) talk to the remote with the credentials described in [secrets and Git access](secrets-and-git.md).

![The Git tab: changes, branches and stashes beside the commit graph and a diff](screenshot:panel-git)

### Commit changes

1. Under {{ui:git.changes.title}}, read the files: on a computer their lines follow one another under the list (beside it in a wide panel) and a click on a file takes you to its own; on a phone, a tap opens its diff. {{ui:git.changes.putIn}} chooses a file, and the list then tells {{ui:git.changes.in}} from {{ui:git.changes.out}}; {{ui:git.changes.takeOut}} removes it. {{ui:git.changes.discard}} throws a file's changes away, with confirmation.
2. Write the {{ui:git.commit.message}}, then click the button beside it. It commits the files you chose, or all of them when you chose none. <kbd>Ctrl</kbd> + <kbd>Enter</kbd> also commits.
3. {{ui:git.commit.amend}}, in {{ui:git.action.more}}, rewrites the last commit instead.

During a merge, rebase, cherry-pick or revert, a banner lists the files in conflict. Fix them, mark each with {{ui:git.changes.resolve}}, then {{ui:git.operation.continue}} or {{ui:git.operation.abort}}.

### Branches and stashes

{{ui:git.branches.title}} lists local and remote branches. A branch's menu switches to it, merges it into the current one, copies its name or deletes it; {{ui:git.action.newBranch}} creates one. A branch used by a worktree is marked {{ui:git.branches.inWorktree}}. {{ui:git.stash.title}} keeps uncommitted work aside: stash, then apply, pop or drop it.

### Read the history

{{ui:git.graph.title}} ({{ui:panel.tab.history}} on a phone) draws branches and merges, for {{ui:git.graph.current}} or {{ui:git.graph.all}}. Search with {{ui:git.graph.search}}: commits that do not match fade. Click a commit to read its changes file by file. A commit's menu can create a branch from it, revert it with a new commit, or reset the branch to it ({{ui:git.commits.reset.soft}}, {{ui:git.commits.reset.mixed}} or {{ui:git.commits.reset.hard}}, the last discarding uncommitted work for good).

### What the agent wrote

The {{ui:panel.tab.history}} tab (conversations only) lists, turn by turn, the files this agent edited and the edits themselves, from the conversation log rather than from the repository. It answers "what did the agent do", while {{ui:panel.tab.git}} answers "what is the state now".

### Point the agent at lines of code

To ask about or comment on precise lines, cite them in your message instead of copying them:

- In a diff (a turn's changes, {{ui:panel.tab.git}} changes, a commit), click a line number, then another to extend the range, and choose {{ui:citations.cite}}.
- In the editor, select the lines and use {{ui:citations.citeSelection}} at the bottom.

Each citation waits above the composer with a field for an optional comment: several commented citations make a review sent in one message. The message carries each reference (`src/app.ts:42-60`) with the lines as you saw them, then your comment.

## Review a change step by step

A guided review has a second agent read a change and order it into steps, most important first, so that you start with what matters rather than with the first file in the list. It works for one turn and for a whole worktree, with any of the six CLIs, in project conversations inside a Git repository. For a colleague's work, see [Review GitHub pull requests](review-pull-requests.md).

1. Click {{ui:review.title}} on the turn's line in the thread, or {{ui:review.launch.action}} in the conversation's header. For a worktree, the change is everything its branch adds to the default branch, uncommitted files included.
2. Choose who reads: CLI, model and account. The review uses that account's quota, so Sillage never starts one by itself.
3. The guide opens in the {{ui:panel.tab.git}} tab when it is ready, and you get a notification if you left the conversation.

Each step says what it does and quotes the lines that carry it. The eye marks a step as “{{ui:review.attention}}”. The code always comes from Git, not from the agent, and files the agent forgot are listed in a last step. {{ui:review.file.whole}} unfolds the rest of a file, and {{ui:review.read.mark}} opens the next step.

Click a line to write a remark. Remarks wait on this device until you send them, all in one message, to the conversation you are reviewing.

The reader is a new session that did not write the change. Sillage refuses its edits, and any command its CLI asks permission for. With Claude Code this holds whatever your settings or the repository's already allow, and Codex reads in its read-only sandbox. With the other CLIs, a rule you added yourself to always allow a command may still let that command run. It is archived once the guide is published; {{ui:review.session.open}} brings you to it. If the branch moves on, the guide says so and offers {{ui:review.again}}.

> [!NOTE]
> Only the conversation's owner starts a review, marks steps and sends remarks. Other members of the project can read the guide.

## Checkpoints around each turn

In a Git repository, Sillage captures the workspace before and after each agent turn, in hidden Git references: your branch, index and commits are not touched. Each turn that changed files gets a line under it in the thread, "N files changed in this turn", with the added and removed lines; its tooltip reads {{ui:checkpoint.show.title}}. A folder that is not a Git repository has no checkpoints.

### Turn them on or off

Open {{ui:project.settings.title > project.section.general}} and use the {{ui:project.settings.checkpoints}} switch. It applies to the whole project and only its owner can change it. The switch exists for repositories so large that capture slows sending a message down. Checkpoints are on by default.

### Inspect a turn

Click the turn's line to open {{ui:checkpoint.view.title}} in the {{ui:panel.tab.git}} tab: each file with its diff, taken from the snapshots, so later turns do not alter it. Files brought by a pull, merge or rebase during the turn are hidden and counted separately. {{ui:checkpoint.view.close}} returns to the repository.

### Revert a turn

1. Click {{ui:checkpoint.restore.action}} on the turn's line, or in the diff view.
2. Read the confirmation. The files go back to their state before the turn, and so does anything changed in the workspace since. Commits made during the turn stay as uncommitted changes. The current state is saved first. The agent is not told its files were reverted.
3. Optionally tick {{ui:checkpoint.restore.fork.label}} to branch the conversation from an agent that never saw those changes, with the turn's message back in the composer.
4. Click {{ui:checkpoint.restore.confirm.action}}.

{{ui:checkpoint.undo.action}} on the same line puts the workspace back as it was just before the revert.

> [!NOTE]
> Only the conversation's owner can revert, not another member who reads it. Ignored files and untracked files over 5 MiB are neither captured nor deleted by a revert.
