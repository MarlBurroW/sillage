# Review GitHub pull requests

> Find the pull requests that await your review across all your repositories, read them, comment on lines and send your verdict without leaving Sillage.

- Where: **Pull requests** (address in Sillage `/pulls`)
- Where: **Project views › Pull requests** (address in Sillage `/p/:project/pulls`)
- Where: **Settings › Git access** (address in Sillage `/settings/git`)
- Who: Each account reads and answers with its own GitHub token, so you see what GitHub shows you and reviews go out under your name.
- Editions: Desktop and Server

**Pull requests**, in the rail, gathers what your colleagues ask you to read, in every repository at once. A repository without a project in Sillage counts too. Read the discussion and the files, write remarks on lines, then send everything as one review.

To have a session follow a pull request it opened and fix what fails, see [Watch GitHub pull requests](pull-requests.md).

## Connect GitHub

Open **Settings › Git access** and add a github.com token. A classic token needs the `repo` scope. A fine-grained token needs, for each repository you review, write access to pull requests and read access to checks and commit statuses. Merging also needs write access to contents. If your organization uses single sign-on, authorize the token for it on GitHub: until then its pull requests are missing and the list says so.

## Find what to review

| List | What it holds |
| --- | --- |
| **To review** | Pull requests that ask for your review, by name or through a team, and those that received commits since you last commented or requested changes. The rail shows how many. |
| **Mine** | Your open pull requests, with what holds each one back: conflicts, failed checks, requested changes. |
| **All** | Every open pull request of your projects' repositories, and the two lists above. |

Rows are grouped by project. **Search pull requests** finds one by title, author, branch, number or repository. The lists refresh about every three minutes while Sillage is open; **Refresh from GitHub** asks again now.

A project whose `origin` is on GitHub also has a **Pull requests** view under its name, limited to its repository.

## Read and send a review

1. Open a pull request. **Discussion** shows its checks, its description and what was said, oldest first. Reply to a thread there, or add a general comment: both go out at once.
2. Open **Files** and click a line to write a remark. Remarks others left on a line show under it.
3. Your remarks stay on this device until you send them, even after a reload. The bottom bar counts them.
4. Click **Finish my review**, add a message if you wish, then choose **Comment**, **Approve** or **Request changes**. GitHub wants a message for the last one.

A review is attached to the commit you read. If new commits arrive meanwhile, Sillage refuses to approve them unread. A remark whose line has changed goes in the message instead.

## Have an agent order the reading

On a large pull request, **Guided review** has an agent read it first and order it into steps, most important first. You still write the review.

1. Open the **Guided review** tab and click **Start a guided review**.
2. Choose who reads: one of the six CLIs, a model and an account. The review uses that account's quota, so Sillage never starts one by itself.
3. Read the steps, click lines to write remarks, and use **Mark as read** to move on. The tab counts the steps you have read.

These are the same remarks as in **Files**: they leave together when you click **Finish my review**. If new commits arrive, the guide says so and offers **Review again**.

The reader needs the code, so the repository must be a project in Sillage, and a fine-grained token must be able to read its contents. Sillage fetches the commits into that project's clone, a fork's too. It changes neither your files nor your branches, creates no worktree and runs none of the code. Only you see the guide. Guides older than three months are cleared when you start another.

> [!WARNING]
> A pull request can hold text written to mislead an agent. The reader is told not to follow it, and Sillage refuses its edits and any command its CLI asks permission for. With OpenCode, Grok, Copilot and Antigravity, a rule you added yourself to always allow a command may still let it run. For a stranger's pull request, prefer Claude Code or Codex.

## Merge your own

On your own pull request, **Merge** asks for confirmation, then lets GitHub apply the repository's rules, method and merge queue. The button needs write access, and stays off for a draft or a conflict. When a session follows the pull request, **Open session** at the top leads to it.

## What it does not do

- Only github.com is supported.
- GitHub gives no diff for binary or very large files. Those link to GitHub.
- Marking a thread resolved, editing a comment and changing labels or reviewers stay on GitHub.
- To hide it all, turn off **Pull requests** in **Settings › Features**. Watches keep running: they have their own switch.
