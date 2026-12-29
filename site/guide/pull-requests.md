# Watch GitHub pull requests

> Have the session that opened a PR fix a failed check, resolve a conflict or respond to a review, and decide who merges.

- Where: **Project settings › Pull requests** (address in Sillage `/p/:project?section=pullRequests`)
- Where: **Automations › Watched PRs** (address in Sillage `/automations?tab=pulls`)
- Where: **Settings › Git access** (address in Sillage `/settings/git`)
- Who: You control your sessions’ watches. The project owner sets the rules for everyone in the project. Members can read them.
- Editions: Desktop and Server

Ask an agent to open a pull request. By default, a failed CI check, a merge conflict or a request for changes wakes that same session to fix the problem, run tests and push to the PR branch. You decide when to merge.

Sillage checks GitHub about every two minutes. Server keeps working with your browser closed. Desktop watches while the application is running and the machine is awake. Both pick up their watches after a restart. No webhook, public address or board link is needed.

## Start a watch

1. Open **Settings › Git access** and add a GitHub token on your account. It needs access to the repository’s pull requests, comments, checks and commit statuses. Pushing and merging require write access.
2. Open a project whose Git remote `origin` points to GitHub.com. Keep the PR branch checked out in the project or a [worktree](worktrees.md) linked to the session.
3. Ask the agent to create a PR. Sillage looks for a successful creation, for example `gh pr create` returning its URL or a GitHub tool, then checks the author and repository on GitHub. Quoting a link in chat leaves it alone.

All six CLIs can use watches. If the tool hid the URL, or for an older PR, open the session’s **Git** panel, choose **Watch a pull request**, paste the GitHub URL and click **Start watching**. Only one session per project can follow a given PR, even while paused. Use a branch of the same repository. A fork or a checkout that does not match the PR pauses the watch.

## Choose a reaction for each event

1. Open **Project settings › Pull requests**.
2. Leave **Watch new agent PRs** on to follow new PRs opened by agents. Turning it off keeps current watches running and still allows you to attach a PR yourself.
3. Under **When GitHub changes**, pick **Ignore**, **Notify me** or **Wake agent** on each line. Only a wake uses agent quota.

| Event | Initial reaction |
| --- | --- |
| Failed CI, merge conflict, changes requested | **Wake agent** |
| General comment, line comment, approval, green CI, removal from the merge queue, merge, closure | **Notify me** |

Changes apply at the next check, including to manual watches. Events already handled stay in the history. Sillage groups simultaneous reasons into one message and waits if the session is busy or needs your answer. A wake on closure or merge only asks for a report.

## Decide how far the agent can go

Choose **Agent autonomy** on the same page. This setting applies to every watched PR in the project. The CLI keeps the session’s permissions.

| Level | Instructions on a wake |
| --- | --- |
| **Analysis only** | Diagnose and report without editing. |
| **Local fixes** | Edit and test locally. Leave the changes for you to review. |
| **Fix and push** | Test, commit and push fixes to the PR branch. This is the default. |
| **Push and auto-merge** | Allow the same fixes and let Sillage submit eligible PRs to GitHub for merging. |

Automatic merging needs an open PR out of draft, a mergeable branch, all required approvals, at least one successful CI check, no failed or pending checks and no active requests for changes. Sillage checks the current commit and asks GitHub to apply its rules and default method. This uses no additional agent turn. Stacked PRs need a manual merge.

**In merge queue** means GitHub is still deciding. If a PR leaves the queue without merging, Sillage waits for a new commit before trying again.

## Review a watch or pause it

- Click the PR number above the conversation for **Last check**, the branch, checks and **Watch history**. Each wake shows the reason and a link in the thread.
- Open **Automations › Watched PRs** for your watches across projects, or the same tab in a project's automations. Filter by state or project and choose **Watch details**: the reason of a pause stands there with the way out. Alerts go to [Notifications](activity-and-notifications.md).
- Use **Pause** or **Stop watching** to stop future interventions. An agent turn or GitHub merge already submitted can still finish. Closing or merging the PR ends the watch.
- If Sillage pauses for missing access, changed branches, local edits or repeated unsuccessful attempts, check the reason, correct the problem, then click **Resume**. Sillage stops before a fourth consecutive automatic correction.
- To pause every watch on your account and prevent new ones, turn off **Pull request monitoring** in **Settings › Features**. Turn it back on and resume the watches you want to keep.
