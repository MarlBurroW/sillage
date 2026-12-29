---
title: Review GitHub pull requests
nav: Review pull requests
summary: Find the pull requests that await your review across all your repositories, read them, comment on lines and send your verdict without leaving Sillage.
who: Each account reads and answers with its own GitHub token, so you see what GitHub shows you and reviews go out under your name.
editions: [desktop, server]
where: ["{{ui:pulls.title}} | /pulls", "{{ui:shell.project.views > pulls.title}} | /p/:project/pulls", "{{ui:settings.title > settings.section.git}} | /settings/git"]
keywords: [github, pull request, PR, review, code review, guided review, approve, request changes, merge, line comment, colleagues, SSO, token]
features: [pull-request-review]
related: [pull-requests, board, secrets-and-git, projects, features]
---

{{ui:pulls.title}}, in the rail, gathers what your colleagues ask you to read, in every repository at once. A repository without a project in Sillage counts too. Read the discussion and the files, write remarks on lines, then send everything as one review.

To have a session follow a pull request it opened and fix what fails, see [Watch GitHub pull requests](pull-requests.md).

## Connect GitHub

Open {{ui:settings.title > settings.section.git}} and add a github.com token. A classic token needs the `repo` scope. A fine-grained token needs, for each repository you review, write access to pull requests and read access to checks and commit statuses. Merging also needs write access to contents. If your organization uses single sign-on, authorize the token for it on GitHub: until then its pull requests are missing and the list says so.

## Find what to review

| List | What it holds |
| --- | --- |
| {{ui:pulls.tab.review}} | Pull requests that ask for your review, by name or through a team, and those that received commits since you last commented or requested changes. The rail shows how many. |
| {{ui:pulls.tab.mine}} | Your open pull requests, with what holds each one back: conflicts, failed checks, requested changes. |
| {{ui:pulls.tab.all}} | Every open pull request of your projects' repositories, and the two lists above. |

Rows are grouped by project; on a computer, the first two lists are grouped by what each pull request waits for. {{ui:pulls.search}} finds one by title, author, branch, number or repository. The lists refresh about every three minutes while Sillage is open; {{ui:pulls.refresh}} asks again now.

On a computer, the column narrows the list to one project or repository. Once a pull request is open, it keeps the list beside it, to go on to the next one.

A project whose `origin` is on GitHub also has a {{ui:pulls.title}} view under its name, limited to its repository.

## Read and send a review

1. Open a pull request. {{ui:pulls.talk}} shows its checks, its description and what was said, oldest first. Reply to a thread there, or add a general comment: both go out to GitHub at once, with their button or <kbd>Ctrl</kbd> <kbd>Enter</kbd> (<kbd>⌘</kbd> <kbd>Enter</kbd> on a Mac).
2. Open {{ui:pulls.files}} and click a line to write a remark. Remarks others left on a line show under it.
3. Your remarks stay on this device until you send them, even after a reload. The {{ui:pulls.finish}} button counts them.
4. Click {{ui:pulls.finish}}, add a message if you wish, then choose {{ui:pulls.choice.comment}}, {{ui:pulls.choice.approve}} or {{ui:pulls.choice.requestChanges}}. GitHub wants a message for the last one.

A review is attached to the commit you read. If new commits arrive meanwhile, Sillage refuses to approve them unread. A remark whose line has changed goes in the message instead.

## Have an agent order the reading

On a large pull request, {{ui:review.title}} has an agent read it first and order it into steps, most important first. You still write the review.

1. Open the {{ui:review.title}} tab and click {{ui:review.launch.action}}.
2. Choose who reads: one of the six CLIs, a model and an account. The review uses that account's quota, so Sillage never starts one by itself.
3. Read the steps, click lines to write remarks, and use {{ui:review.read.mark}} to move on. The tab counts the steps you have read.

These are the same remarks as in {{ui:pulls.files}}: they leave together when you click {{ui:pulls.finish}}. If new commits arrive, the guide says so and offers {{ui:review.again}}.

The reader needs the code, so the repository must be a project in Sillage, and a fine-grained token must be able to read its contents. Sillage fetches the commits into that project's clone, a fork's too. It changes neither your files nor your branches, creates no worktree and runs none of the code. Only you see the guide. Guides older than three months are cleared when you start another.

> [!WARNING]
> A pull request can hold text written to mislead an agent. The reader is told not to follow it, and Sillage refuses its edits and any command its CLI asks permission for. With OpenCode, Grok, Copilot and Antigravity, a rule you added yourself to always allow a command may still let it run. For a stranger's pull request, prefer Claude Code or Codex.

## Hand it over to an agent

To see the change run, or to have it corrected, click {{ui:pulls.handoff}} at the top of the pull request.

1. Choose {{ui:pulls.handoff.test}} to have the tests run and the change checked against its description, or {{ui:pulls.handoff.fix}} to have it corrected and committed on a local branch.
2. Choose the CLI, model and permissions, and add an instruction if you like. A fix can take the remarks you have not sent yet; they stay in your review.
3. Click {{ui:board.launch.submit}}. The session appears with the pull request's links ({{ui:pulls.inSillage}}, to the right of the discussion, on a computer; above the tabs on a phone) and you can go on reading.

The agent works in a worktree on the pull request's commit, on a branch named `pr-482` for number 482, a fork's too. A later launch reuses that worktree if no session is working in it and it can hold the latest commit. The agent is told to publish nothing on GitHub without your agreement. All six CLIs and any agent your administrator added can do this. The repository must be a project in Sillage.

> [!WARNING]
> Here the author's code runs on the machine that hosts Sillage, with the permissions you give the session. The panel warns you when GitHub says the author is not a member of the repository, and names the changed files a CLI obeys or runs when it opens the folder, such as `CLAUDE.md` or `.claude/settings.json`. Read those files before you launch.

## Link it to a card

{{ui:pulls.card.link}}, in the same place, ties the pull request to a card on the project's board or creates one. The card then shows the pull request with its state, and {{ui:pulls.card.add}} does the same from the card. A pull request opened by a card's own session appears there by itself while Sillage follows it. If exactly one card of the project is linked, a session you launch from the pull request joins it.

## Merge your own

On your own pull request, {{ui:pulls.merge}} asks for confirmation, then lets GitHub apply the repository's rules, method and merge queue. The button needs write access, and stays off for a draft or a conflict. When a session follows the pull request, {{ui:pr.session}} at the top leads to it.

## What it does not do

- Only github.com is supported.
- GitHub gives no diff for binary or very large files. Those link to GitHub.
- Marking a thread resolved, editing a comment and changing labels or reviewers stay on GitHub.
- To hide it all, turn off {{ui:features.pullRequests}} in {{ui:settings.title > features.title}}. Watches keep running: they have their own switch.
