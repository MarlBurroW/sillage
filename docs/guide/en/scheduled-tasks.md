---
title: Run agent tasks on a schedule
nav: Scheduled tasks
summary: Start an agent on an interval, in time windows at varying times, on a cron pattern or a date, let a check script decide whether it is worth waking it, and follow each run.
who: Anyone working in the project (owner or member) creates tasks. A task is edited, run, paused or deleted by its creator or the project's owner; other members see it and its run history. A personal task, outside every project, is its creator's alone, administrators included. Agents can create tasks themselves when the schedules tool family is on.
editions: [desktop, server]
where: ["{{ui:shell.project.views > schedule.sidebar.heading}} | /p/:project/schedules", "{{ui:tour.step.rail.title > toolbar.more > schedule.title}} | /automations"]
keywords: [every morning, automate, schedule a task, cron, recurring, interval, time window, random, any time, times a day, jitter, unattended, watch, routine, timer, once, check script, token savings, personal, without a project, outside projects]
features: [schedules, check-scripts, automations-space, personal-automations]
related: [webhooks-and-issues, agent-tools, activity-and-notifications, usage-limits, projects]
---

A scheduled task runs a prompt at times you choose, with nobody at the keyboard: a daily look at
new CLI releases, a weekly report, a one-off reminder for Friday. Each run opens a fresh session
with the CLI, model, effort and permissions you set, and Sillage adds context from the previous
run. A check script can decide beforehand whether the run is needed at all.

The host must be awake and Sillage running when a task is due. On Desktop, quitting the app or
putting the computer to sleep means no runs.

![The automations view of a project, with a weekly task and its run history](screenshot:schedule)

## Find an automation

Open the project and choose {{ui:schedule.sidebar.heading}} in its views bar. The page lists the
project's tasks, with when each runs, its next and last run, and its limits. The sessions that
runs open stay out of the project's session list: they are grouped under their task, in its run
history.

To see all your automations at once, open {{ui:schedule.title}} in the rail: it waits in
{{ui:toolbar.more}} until you pin it ([interface-tour](interface-tour.md#choose-what-stays-in-view)),
and {{ui:schedule.all}} on a project's page leads there too. Its column lists your
[personal automations](#personal-automations) under {{ui:schedule.personal}}, then every project's
tasks under their project, with a dot for their state and when they run next; the page beside it
shows their cards grouped the same way. A group's name, in the column or on the page, shows only
its tasks, and the {{ui:schedule.filter.all}} filter brings the others back.

Each task has its own page, with its run history open: choose it in the column, or search for its
name in the command palette. Notifications about a task lead there as well.

## Create a task

1. In {{ui:schedule.sidebar.heading}}, click {{ui:schedule.new}}. From the page of all your
   automations, or the `+` of its column, first choose where it goes: a project, or
   {{ui:schedule.new.personal}} for a task outside every project. The form names that place under
   its title.
2. Under {{ui:automation.form.trigger}}, choose {{ui:automation.form.trigger.schedule}}. The other
   choice, a webhook, is covered in [webhooks and issues](webhooks-and-issues.md).
3. In the {{ui:schedule.form.section.request}} section, give it a {{ui:schedule.form.name}} and a
   {{ui:schedule.form.prompt}}. Each run starts from scratch, so say what to check, where, and what
   to do with a finding (open a card, write a report).
4. In {{ui:schedule.form.section.calendar}}, choose {{ui:schedule.form.cadence}}:
   - {{ui:schedule.form.kind.interval}}: every N minutes, hours or days, up to a year.
   - {{ui:schedule.form.kind.windows}}: runs at varying times inside windows you set, such as three
     times a day at any time, or five times between 9:00 and 12:00. See
     [runs in time windows](#runs-in-time-windows).
   - {{ui:schedule.form.kind.cron}}: a cron expression, or a preset such as
     {{ui:schedule.form.preset.weekdays}}. It is read on the server's clock.
   - {{ui:schedule.form.kind.once}}: a single date and time, which must be in the future.

   A line shows the next run, so you can check it.
5. In {{ui:schedule.form.section.agent}}, pick the CLI, model, effort and permission mode of the
   session.
6. In {{ui:schedule.form.section.safeguards}}, set the {{ui:schedule.form.maxDuration}} (30 minutes
   by default, 24 hours at most) and what happens
   {{ui:schedule.form.overlap}}: {{ui:schedule.form.overlap.skip}} drops the run, and
   {{ui:schedule.form.overlap.wait}} starts it once the previous one is done.
7. Click {{ui:schedule.form.create}}.

> [!WARNING]
> Nobody is there to answer a permission request: a run that asks waits until its maximum
> duration. Pick a permission mode that fits what the task has to do on its own. An unattended
> task can instead leave you a question to answer later, if you turn on
> {{ui:decision.settings.enable}} under {{ui:schedule.form.section.safeguards}}: see
> [webhooks and issues](webhooks-and-issues.md#let-an-unattended-agent-ask-you).

Sillage adds the run date and the previous run's date, link and last reply to each run, under
{{ui:schedule.form.promptContext}}. Write `{{date}}`, `{{previous_run_date}}`,
`{{previous_run_url}}` or `{{previous_run_summary}}` in the prompt to place them where you want.

An agent can create a task as well, through the schedules tool family (see
[agent tools](agent-tools.md)), list the project's tasks, change one when you ask, and start a
test run once you agree: the run is the same as {{ui:schedule.action.runNow}}, and the agent gives
you the link to its session. A run can
also change the cadence of its own task, and nothing else, if its prompt tells it to pace itself:
check again sooner when something is moving, later when nothing is. The change shows in the run's
session, and selecting the task’s name shows the new cadence.

## Personal automations

Some tasks belong to no project: a morning digest of your notes, a watch on a website, a reminder.
Create them from {{ui:schedule.title}} in the rail, with {{ui:schedule.new}} or the `+` of its
column, then {{ui:schedule.new.personal}}. A personal task works like any other, with these
differences:

- It is yours alone. Nobody else sees it, administrators included, where a project's tasks are seen
  by the project's members.
- It runs in a folder of its own, created with the task and kept from one run to the next, so a run
  finds what the previous one left there. The folder is listed in {{ui:discussions.files}}, and
  stays there if you delete the task.
- Its runs are personal sessions. They start from your account's default settings for the CLI, stay
  out of {{ui:discussions.title}}, and sit in the task's run history; a run's header leads back to
  its task.
- A run can notify you, and its check script runs in the task's folder, but it cannot leave you a
  question to answer: questions wait in a project's Activity.

From a personal discussion, an agent creates and manages personal tasks with the same tools when you
ask, without naming a project.

## Runs in time windows

{{ui:schedule.form.kind.windows}} places runs inside windows rather than at fixed times. Each
window chooses its days, its hours (or {{ui:schedule.windows.allDay}}) and how its runs are spread:

- {{ui:schedule.windows.mode.random}}: a number of runs per day, or per week across the chosen
  days, drawn at random in the window and kept apart by a minimum gap. Left empty, the gap is half
  the average spacing.
- {{ui:schedule.windows.mode.every}}: a run every N minutes from the window's start, each moved at
  random by up to the variation you set.

{{ui:schedule.windows.add}} adds another window, and the runs of all windows add up: every
30 minutes during office hours plus twice at night is two windows, which makes the frequency change
with the time of day. A window whose end comes before its start crosses midnight, such as 22:00 to
06:00.

Random times are drawn once and kept: the form lists the next runs, which are the ones Sillage
will use, and {{ui:schedule.windows.redraw}} draws others. Hours are read in your
[time zone](appearance-and-preferences.md#language-time-zone-and-time-format) when you create the
task, shown next to the list; if yours is another one when you later edit the task, the form offers
to switch.

## Check first, wake the agent when needed

A check is a script Sillage runs before each run of a scheduled task (webhook automations have
none). The run only costs a session when there is something to do: a new version, a changed file, a
failing test. A recurring watch then uses tokens only when it finds something.

1. Open the task's {{ui:schedule.form.section.safeguards}} section and click
   {{ui:schedule.check.add}}.
2. Write the script. It is a shell script by default, or any language with a shebang, and runs at
   the project root. What it prints reaches the agent, added to the prompt, or where you write
   `{{check_output}}`. The directory in `SILLAGE_STATE_DIR` is kept between runs, to compare with
   last time. `SILLAGE_FIRED_AT`, `SILLAGE_TRIGGER`, `SILLAGE_PREVIOUS_RUN_AT` and
   `SILLAGE_PROJECT_DIR` are also set.
3. Its exit code decides:

   | Exit code | Result |
   | --- | --- |
   | 0 | Wake the agent, with the script's output |
   | 10 | Nothing to do: no session, the first output line is the reason |
   | 11 | Notify you with what the script prints (a title line, or JSON), no session |
   | Anything else | An error: nothing runs |

4. Set the {{ui:schedule.check.timeout}} (5 to 1800 seconds, 120 by default).
5. Click {{ui:schedule.check.test}}. It runs the script on the server, as written, without
   launching anything, on a copy of the saved state. The verdict is
   {{ui:schedule.check.verdict.launch}}, {{ui:schedule.check.verdict.skip}},
   {{ui:schedule.check.verdict.notify}} or {{ui:schedule.check.verdict.error}}, with the output
   and errors.

A task shows {{ui:schedule.run.byCheck}} in its history for a run the check skipped, and
{{ui:schedule.action.runWithoutCheck}} starts one by hand regardless of the script.

> [!NOTE]
> A script an agent proposes does not run until you approve it. The task shows
> {{ui:schedule.state.approval}}: click {{ui:schedule.check.review}}, read the script, test it, then
> click {{ui:schedule.check.approve}}. Until then runs are skipped, and if the agent changes the
> script later, it needs your approval again. The script runs on the server with your account's
> rights, outside any session.

## Follow a task and its runs

Select a task’s name to see its schedule, limits and prompt. The strip shows up to 12 runs,
with the newest on the right. Hover, focus or tap a segment to see the result and time of
that run. Select the result to open the history.

The play button ({{ui:schedule.action.runNow}}) starts a run by hand when none is in progress.
Use the switch to pause or resume the task. Open {{ui:actions.more}} for the other actions.

- {{ui:schedule.action.edit}}, which reopens the form.
- {{ui:schedule.action.delete}}. The task stops, a run in progress is interrupted, and its past
  sessions move to the project's archived conversations, or for a personal task to your archived
  discussions.
- For the task's creator, {{ui:notifications.mute.silence}}, which keeps its runs going but stops
  what they send you (see [activity and notifications](activity-and-notifications.md)).

Open the run history on a task card to see each run with its date, its state
({{ui:schedule.run.running}}, {{ui:schedule.run.succeeded}}, {{ui:schedule.run.failed}},
{{ui:schedule.run.timedOut}}, {{ui:schedule.run.skipped}}) and a link to the session it opened,
where the result is. Runs started by hand are marked {{ui:schedule.run.manual}}.

If a model alias such as a CLI's default moves to a newer model between two runs, the history says
so, because context size, effort levels and prices may differ. Edit the task to keep the earlier
model.

> [!NOTE]
> When a subscription limit stops a run, scheduled runs are reported rather than resumed
> automatically. See [usage limits](usage-limits.md).
