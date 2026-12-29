# Work in parallel with worktrees

> Give each conversation its own folder and branch so several agents can work on one repository at once, see what remains to merge, and clean up what is delivered.

- Where: **New conversation › Working directory** (address in Sillage `/p/:project/c/new`)
- Where: **Worktrees** (address in Sillage `/p/:project/worktrees`)
- Who: Anyone who can open the project starts a conversation on a worktree. Cleaning up worktrees is for the project's owner.
- Editions: Desktop and Server

A worktree is a copy of the repository on its own branch, in its own folder. A conversation that works there cannot disturb the others, so several agents can edit the same project at once. Sillage creates and tracks worktrees, tells you what each still holds that the default branch lacks, and cleans up the ones that are delivered. Worktrees exist only for Git repositories.

## Start a conversation on a worktree

1. Open a new conversation in the project.
2. Below the field, in **Working directory**, choose:
   - **Project folder**: work in the project's own folder, with the other sessions that use it. The current branch is shown.
   - An existing worktree, marked **Worktree** (or **Uncommitted changes** when it holds uncommitted work).
   - **New worktree...**: type a **Branch name** (for example `feat/my-project`) and optionally the branch it starts **From** (the current branch by default), then click **Create**. An existing branch of that name is reused as is.
3. Write your message and send it.

Letters, digits and `. _ - /` only are accepted in a branch name. The conversation's panel, terminals and actions then work in that folder.

From the [board](board.md), a card works in its own worktree by default, created with the first message, and a card that already has one resumes it; under **Working directory**, the launch panel offers **Project directory** instead.

## Read the state of a worktree

Each state has a colour and an icon, the same everywhere:

| Icon | State | Meaning |
| --- | --- | --- |
| Warning triangle | **Missing** | The folder disappeared outside Sillage |
| Pencil | **Uncommitted** | Uncommitted work the default branch does not have |
| Blue branch | **To merge** | Commits the default branch does not have yet |
| Dashed square | **Untouched** | Nothing was ever done there |
| File with a check | **Merged, files left** | Branch delivered, but files were never committed |
| Cloud with an arrow | **Merged, to push** | Merged into the local default branch, which has not been pushed yet: also safe to clean up |
| Check | **Merged** | Nothing the default branch lacks: safe to clean up |

You see them:

- **In the session list**: a session that works in a worktree shows the state icon on its details button, in place of the information icon; hover or click it for **Worktree state**, with the branch and files. The **Git** and **Complete** row presets also show the branch with the same icon, commits ahead and behind, and the pull request. See [find your work](find-your-work.md#choose-what-each-row-shows).
- **In the conversation's header**: the branch with its state, which opens the Worktrees view, **Changes** with their number, which opens the **Git** tab, and the clean-up buttons for the project's owner.
- **On board cards**, and in the session wall.
- **In the Worktrees view**.

### The Worktrees view

Open **Worktrees** in the project's column (on a phone, **Worktrees** in the project settings). The page lists every tree Git knows for the project, including trees created from a shell outside Sillage (**Created outside Sillage**), in two tabs:

- **In progress**: trees still at work, including untouched ones.
- **Done**: delivered trees, trees whose files were left behind, and missing ones.

Each row gives the branch, the latest session working there (with the others behind a count), the changes (files to commit, commits ahead and behind, a warning when merging would conflict with the base) and the age of the last activity. Click the changes to read them in the Git panel, beside the list. Click the branch name for the details: counts of modified and untracked files, last edit or commit, the folder path, every linked session and its card, the pull request, **Copy the branch** and **Copy the folder's path**.

## Follow delivery

Sillage compares each worktree's content with the project's default branch, not just its history, so squash merges, cherry-picks and manual copies count as delivered. It checks the local default branch and the fetched copy of the remote one. A tree that was created and never changed reads **Untouched**, not merged.

Other facts to know:

- **Merged, to push** appears only when the work was merged locally and `origin` does not have it. It turns to **Merged** once the default branch is pushed. Work merged through a pull request, or a repository without a remote, never shows it.
- When the project's repository is linked to GitHub, a pull request shows its number, its state (**In review**, **Draft**, **Merged**, **Closed without merging**) and its checks, and a merged pull request turns a tree to merged only if the merged commit is the branch's current tip. New commits and remaining files stay visible after a merge.
- To have the agent react to a failing check, see [watch GitHub pull requests](pull-requests.md). Open the PR number in the conversation bar to see its watch, pause it or resume it.
- The Worktrees view refreshes in the background and shows **Refreshing…** while it does.

## Clean up what is delivered

Only the project's owner cleans up worktrees, here or through an agent in one of their conversations: an agent in a member's conversation is refused, like the member.

### One tree

1. Click **Clean up** on the row in the Worktrees view (an icon on trees that are not yet done), or in the conversation's bar when the tree is merged or missing.
2. Read the confirmation. It lists what is lost for good (**Lost for good**, such as commits the base lacks), the branch it deletes, the sessions it archives, services it stops, terminals it closes, and the board card it moves to Done.
3. Click **Clean up**.

### Everything finished at once

1. In the **Done** tab, click Clean up all, which shows the number of trees and appears when two or more qualify.
2. Untick the trees to keep. Choose what comes with them: deleting branches, archiving the sessions that worked there, stopping services started from them.
3. Click the confirm button, which names the number of trees.

The bulk clean-up skips trees where a session is working (**Left out: a session is working there**) and checks each tree again right before removing it; those left in place are listed afterwards under **Left in place**. Trees with files left behind are never part of it.

### Merged, files left

When the branch is merged but some files were never committed, the tree is **Merged, files left**.

1. Click **Review files**.
2. Commit what belongs in the project.
3. Click **Keep these files** for the rest, when it is only test or demo material. The tree then counts as merged while those files stay unchanged; any change brings it back.

**Stop keeping** cancels the keeping.
