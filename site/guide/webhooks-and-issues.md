# Start work from outside events

> Start a session when a service calls a webhook or when a GitHub issue arrives, and let unattended agents leave you a question to answer later.

- Where: **Project views › Automations** (address in Sillage `/p/:project/schedules`)
- Where: **Board › Link to GitHub** (address in Sillage `/p/:project/board`)
- Where: **Decisions** (address in Sillage `/decisions`)
- Who: Anyone working in the project (owner or member) creates a webhook automation; it is then configured, paused or deleted by its creator or the project's owner, and other members see it. Linking a board to GitHub and its maintenance rules belong to the project's owner. Decisions go to the account that owns the task or the board link.
- Editions: Desktop and Server

Sessions do not have to start from you. A webhook automation opens a session each time a service
sends it an event: a labelled issue, a failed CI run, a new pull request. GitHub maintenance does
the same for the issues of a repository linked to a project's board, and carries later comments
into that issue's session. When such an unattended agent needs a human choice, it can leave a
decision for you and carry on once you answer.

Webhooks receive calls from the internet, so they belong to Server, with a public address set for
the instance (see [remote access](remote-access.md)). Desktop listens on `127.0.0.1` only and has no
address a service could call. GitHub maintenance and decisions work in both editions, since Sillage
polls GitHub itself.

## Create a webhook automation

1. Open the project's **Automations** and click **New automation**. From
   **Automations** in the rail you can also choose **Personal**: the automation
   then belongs to no project and only you see it (see
   [personal automations](scheduled-tasks.md#personal-automations)).
2. Under **Starts**, choose **From a webhook**.
3. Pick a **Template**: **Generic webhook**, or a preset for
   GitHub (an issue labelled "sillage", a "/sillage" comment, a new pull request, a failed CI run)
   or GitLab. Give it a **Name**, then click
   **Create and configure**.
4. On the automation page, under **Configuration**, open
   **Connection**. Give the service the **URL** and
   the **Secret** (**Show the secret**). For GitHub: repository
   Settings, Webhooks, Add webhook, with the content type `application/json` and the events your
   conditions expect.
5. Choose how calls are checked under **Verification**:
   **HMAC signature** (GitHub and most services),
   **Token in a header** (GitLab) or **None**. With none,
   anyone who gets the address can start sessions on the project: keep it for tests.

You can replace the address and the secret at any time in the same place; the old address stops working
at once, so update the calling service.

## Decide which calls start a session

Under **Configuration**, the automation page has five sections:
**Connection**, **Conditions**,
**Prompt**, **Agent** and **Safeguards**.

- **Conditions.** Rules on the call's fields, matched with **All match** or
  **At least one**: "equals", "contains", "matches the regex", "exists" and more. A
  call that fails them is ignored. For what rules cannot say, **Add a script** adds a
  sandboxed script (no network, no files, 100 ms at most) that returns `null` to ignore the call,
  `{ skip: "reason" }` to say why, or `{ subject, vars }` to launch.
- **Prompt.** What each session receives. Quote the call with `{{payload.…}}` and the script's
  values with `{{vars.name}}`. Click a field in the test bench to insert it.
- **Agent.** The CLI, model, effort and permissions of the session each call opens.
- **Safeguards.** How long a session may last, what happens when one is still running (the call is
  ignored, or waits its turn, and waiting calls about the same subject are merged),
  whether the agent may ask you a decision (see below), the **Subject** field,
  the **Delivery ID header** header (to ignore a call a service sends twice), and
  **Runs per hour before pausing** (10 by default). Past that limit the automation pauses itself and
  notifies you in Notifications, like a failing task (the **Scheduled task failing** switch
  covers both): check that it is not triggering itself, then **Resume** it.
  Sessions that mark their own GitHub or GitLab publications are recognised and counted against a
  launch-chain limit, to stop loops.

## Test before you rely on it

The **Test bench** stands beside the settings on a wide screen, and under the
****Test**** tab everywhere. It takes an example call or a received one, and shows live what your
settings would do with it: the verdict, the first message the session would get, and the script's
result. Nothing is launched. **Copy as curl** gives the command that sends the call for
real, signature included, which may start a session.

The ****Runs**** tab (**History** on a phone) keeps the last
100 calls received, each with its verdict (**Launched**,
**Filtered**, **Duplicate**,
**Rejected**, **Circuit breaker** and others) and a link
to the session it opened. **Run this call again for real** re-sends a received call, and
**Try it on the bench** loads it into the test bench.

Changes are saved together, with **Save** at the top of the page or
<kbd>Ctrl</kbd>+<kbd>S</kbd>.

## Maintain a GitHub repository's issues

Link the project's board to a GitHub repository, and its issues appear as cards. Maintenance goes
further: a new issue opens a session on its card, and later comments reach that session, so it
keeps the history. One session per issue.

1. Open the project's board and click **Link to GitHub** (the project's owner only). You
   need a GitHub token on your account under
   **Settings › Git access**; see [secrets and Git](secrets-and-git.md).
2. In the dialog, fill in the **Repository** and sync options, then open the
   **Maintenance** tab.
3. Switch on **New issue** and write **What to do with a new issue**: what the
   session does with an issue (reproduce it, fix it and open a pull request, or reply that it is
   noted).
4. Switch on **New comment** to relay later comments, with
   **What to do with a new comment**. Under **If the session is working**, a comment
   either waits for the end of the turn or steers the current one.
5. Choose **How to reply**, **Who speaks** (as you, or with a signature
   that says an AI wrote it), the session's agent and **Where it works**: one worktree
   per issue, or the main tree.
6. Keep **Sessions and comments per hour, at most** sensible (10 by default) and save.

Everything Sillage's agents publish on GitHub carries an invisible marker, so it never starts a
session itself. The limit above is the backstop if an agent forgets the marker. Maintenance is off
by default. Sillage polls GitHub every couple of minutes, so a new issue does not start a session
instantly. See [the board](board.md) for the sync options.

## Let an unattended agent ask you

A scheduled task, a webhook automation or GitHub maintenance runs with nobody watching. If you
allow it, the agent can request a decision: it asks without blocking, then resumes in its session
once you answer. This is separate from a CLI's permission requests.

1. Switch it on: **May ask you for a decision** (**The agent can ask you to decide** on a phone), in the
   **Safeguards** section of a scheduled task or of a webhook automation, or
   **The agent can ask you to decide** in the board's **Maintenance** tab. Personal
   automations do not offer it: questions wait in a project's Activity.
2. Set how long an answer is waited for (1 to 168 hours). After that, the question's default choice
   applies, or the agent is told nobody answered.

The question reaches the account that owns the task or the board link, as a toast
(**Decision to make**), a push notification on Server, and a row under
**To decide** in Activity. Click **Answer**, pick one of the
**Suggested answers** or write **Your answer**, add a note for the agent if you
want, and click **Send**. **Later** leaves it pending, and
**Open the session** shows the session.

The **Decisions** page lists what is **Pending** and, under
**All**, answered, expired and withdrawn decisions. See also
[activity and notifications](activity-and-notifications.md).
