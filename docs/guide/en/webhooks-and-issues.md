---
title: Start work from outside events
nav: Webhooks and issues
summary: Start a session when a service calls a webhook or when a GitHub issue arrives, and let unattended agents leave you a question to answer later.
who: Anyone working in the project (owner or member) creates a webhook automation; it is then configured, paused or deleted by its creator or the project's owner, and other members see it. Linking a board to GitHub and its maintenance rules belong to the project's owner. Decisions go to the account that owns the task or the board link.
editions: [desktop, server]
where: ["{{ui:shell.project.views > schedule.sidebar.heading}} | /p/:project/schedules", "{{ui:shell.project.board > board.github.connect}} | /p/:project/board", "{{ui:decision.page.title}} | /decisions"]
keywords: [webhook, github, gitlab, ci, issues, pull request, trigger, event, hook, circuit breaker, unattended, human in the loop, approval]
features: [webhooks, issue-maintenance, decisions]
related: [scheduled-tasks, board, activity-and-notifications, secrets-and-git, api-and-external-mcp, remote-access]
---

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

1. Open the project's {{ui:schedule.sidebar.heading}} and click {{ui:schedule.new}}. From
   {{ui:schedule.title}} in the rail you can also choose {{ui:schedule.new.personal}}: the automation
   then belongs to no project and only you see it (see
   [personal automations](scheduled-tasks.md#personal-automations)).
2. Under {{ui:automation.form.trigger}}, choose {{ui:automation.form.trigger.webhook}}.
3. Pick a {{ui:automation.form.template}}: {{ui:automation.template.generic}}, or a preset for
   GitHub (an issue labelled "sillage", a "/sillage" comment, a new pull request, a failed CI run)
   or GitLab. Give it a {{ui:schedule.form.name}}, then click
   {{ui:automation.form.createAndConfigure}}.
4. On the automation page, under {{ui:automation.navigation.configuration}}, open
   {{ui:automation.navigation.connection}}. Give the service the {{ui:automation.address.url}} and
   the {{ui:automation.address.secret}} ({{ui:automation.address.reveal}}). For GitHub: repository
   Settings, Webhooks, Add webhook, with the content type `application/json` and the events your
   conditions expect.
5. Choose how calls are checked under {{ui:automation.address.verification}}:
   {{ui:automation.verification.hmac}} (GitHub and most services),
   {{ui:automation.verification.token}} (GitLab) or {{ui:automation.verification.none}}. With none,
   anyone who gets the address can start sessions on the project: keep it for tests.

You can replace the address and the secret at any time in the same place; the old address stops working
at once, so update the calling service.

## Decide which calls start a session

Under {{ui:automation.navigation.configuration}}, the automation page has five sections:
{{ui:automation.navigation.connection}}, {{ui:automation.navigation.trigger}},
{{ui:automation.prompt.title}}, {{ui:draft.cli.legend}} and {{ui:automation.step.guards}}.

- **Conditions.** Rules on the call's fields, matched with {{ui:automation.conditions.all}} or
  {{ui:automation.conditions.any}}: "equals", "contains", "matches the regex", "exists" and more. A
  call that fails them is ignored. For what rules cannot say, {{ui:automation.script.add}} adds a
  sandboxed script (no network, no files, 100 ms at most) that returns `null` to ignore the call,
  `{ skip: "reason" }` to say why, or `{ subject, vars }` to launch.
- **Prompt.** What each session receives. Quote the call with `{{payload.…}}` and the script's
  values with `{{vars.name}}`. Click a field in the test bench to insert it.
- **Agent.** The CLI, model, effort and permissions of the session each call opens.
- **Safeguards.** How long a session may last, what happens when one is still running (the call is
  ignored, or waits its turn, and waiting calls about the same subject are merged),
  whether the agent may ask you a decision (see below), the {{ui:automation.guards.subject}} field,
  the {{ui:automation.guards.delivery}} header (to ignore a call a service sends twice), and
  {{ui:automation.guards.rate}} (10 by default). Past that limit the automation pauses itself and
  notifies you in Notifications, like a failing task (the {{ui:push.prefs.scheduleFailed}} switch
  covers both): check that it is not triggering itself, then {{ui:schedule.action.resume}} it.
  Sessions that mark their own GitHub or GitLab publications are recognised and counted against a
  launch-chain limit, to stop loops.

## Test before you rely on it

The {{ui:automation.bench.title}} stands beside the settings on a wide screen, and under the
**{{ui:automation.navigation.test}}** tab everywhere. It takes an example call or a received one, and shows live what your
settings would do with it: the verdict, the first message the session would get, and the script's
result. Nothing is launched. {{ui:automation.bench.curl}} gives the command that sends the call for
real, signature included, which may start a session.

The **{{ui:automations.task.runs}}** tab ({{ui:automation.navigation.history}} on a phone) keeps the last
100 calls received, each with its verdict ({{ui:automation.verdict.launched}},
{{ui:automation.verdict.filtered}}, {{ui:automation.verdict.duplicate}},
{{ui:automation.verdict.unauthorized}}, {{ui:automation.verdict.circuitOpen}} and others) and a link
to the session it opened. {{ui:automation.deliveries.replay}} re-sends a received call, and
{{ui:automations.hook.calls.try}} loads it into the test bench.

Changes are saved together, with {{ui:automation.save}} at the top of the page or
<kbd>Ctrl</kbd>+<kbd>S</kbd>.

## Maintain a GitHub repository's issues

Link the project's board to a GitHub repository, and its issues appear as cards. Maintenance goes
further: a new issue opens a session on its card, and later comments reach that session, so it
keeps the history. One session per issue.

1. Open the project's board and click {{ui:board.github.connect}} (the project's owner only). You
   need a GitHub token on your account under
   {{ui:settings.title > settings.section.git}}; see [secrets and Git](secrets-and-git.md).
2. In the dialog, fill in the {{ui:board.github.repo}} and sync options, then open the
   {{ui:board.github.tab.maintenance}} tab.
3. Switch on {{ui:board.github.onIssue}} and write {{ui:board.github.issueInstructions}}: what the
   session does with an issue (reproduce it, fix it and open a pull request, or reply that it is
   noted).
4. Switch on {{ui:board.github.onComment}} to relay later comments, with
   {{ui:board.github.commentInstructions}}. Under {{ui:board.github.commentDelivery}}, a comment
   either waits for the end of the turn or steers the current one.
5. Choose {{ui:board.github.replyStyle}}, {{ui:board.github.identity}} (as you, or with a signature
   that says an AI wrote it), the session's agent and {{ui:board.github.workspace}}: one worktree
   per issue, or the main tree.
6. Keep {{ui:board.github.maxSessions}} sensible (10 by default) and save.

Everything Sillage's agents publish on GitHub carries an invisible marker, so it never starts a
session itself. The limit above is the backstop if an agent forgets the marker. Maintenance is off
by default. Sillage polls GitHub every couple of minutes, so a new issue does not start a session
instantly. See [the board](board.md) for the sync options.

## Let an unattended agent ask you

A scheduled task, a webhook automation or GitHub maintenance runs with nobody watching. If you
allow it, the agent can request a decision: it asks without blocking, then resumes in its session
once you answer. This is separate from a CLI's permission requests.

1. Switch it on: {{ui:automations.form.decide}} ({{ui:decision.settings.enable}} on a phone), in the
   {{ui:schedule.form.section.safeguards}} section of a scheduled task or of a webhook automation, or
   {{ui:decision.settings.enable}} in the board's {{ui:board.github.tab.maintenance}} tab. Personal
   automations do not offer it: questions wait in a project's Activity.
2. Set how long an answer is waited for (1 to 168 hours). After that, the question's default choice
   applies, or the agent is told nobody answered.

The question reaches the account that owns the task or the board link, as a toast
({{ui:toast.decision.title}}), a push notification on Server, and a row under
{{ui:decision.sidebar.heading}} in Activity. Click {{ui:toast.decision.answer}}, pick one of the
{{ui:decision.dialog.options}} or write {{ui:decision.dialog.free}}, add a note for the agent if you
want, and click {{ui:decision.dialog.send}}. {{ui:decision.dialog.later}} leaves it pending, and
{{ui:decision.dialog.openSession}} shows the session.

The {{ui:decision.page.title}} page lists what is {{ui:decision.page.pending}} and, under
{{ui:decision.page.all}}, answered, expired and withdrawn decisions. See also
[activity and notifications](activity-and-notifications.md).
