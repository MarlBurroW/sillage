# Run agent tasks on a schedule

> Start an agent on an interval, in time windows at varying times, on a cron pattern or a date, let a check script decide whether it is worth waking it, and follow each run.

- Where: **Project views › Automations** (address in Sillage `/p/:project/schedules`)
- Where: **The rail: your spaces › More › Automations** (address in Sillage `/automations`)
- Who: Anyone working in the project (owner or member) creates tasks. A task is edited, run, paused or deleted by its creator or the project's owner; other members see it and its run history. A personal task, outside every project, is its creator's alone, administrators included. Agents can create tasks themselves when the schedules tool family is on.
- Editions: Desktop and Server

A scheduled task runs a prompt at times you choose, with nobody at the keyboard: a daily look at
new CLI releases, a weekly report, a one-off reminder for Friday. Each run opens a fresh session
with the CLI, model, effort and permissions you set, and Sillage adds context from the previous
run. A check script can decide beforehand whether the run is needed at all.

The host must be awake and Sillage running when a task is due. On Desktop, quitting the app or
putting the computer to sleep means no runs.

![The automations view of a project, with a weekly task and its run history](https://usesillage.dev/screenshots/schedule-light.webp)

## Find an automation

Open the project and choose **Automations** in its views bar. The page lists the
project's tasks, with when each runs, its next and last run, and its limits. The sessions that
runs open stay out of the project's session list: they are grouped under their task, in its run
history.

To see all your automations at once, open **Automations** in the rail: it waits in
**More** until you pin it ([interface-tour](interface-tour.md#choose-what-stays-in-view)),
and **All automations** on a project's page leads there too. Its column lists your
[personal automations](#personal-automations) under **Personal**, then every project's
tasks under their project, with a dot for their state and when they run next; the page beside it
shows their cards grouped the same way. A group's name, in the column or on the page, shows only
its tasks, and the **All** filter brings the others back.

Each task has its own page, with its run history open: choose it in the column, or search for its
name in the command palette. Notifications about a task lead there as well.

## Create a task

1. In **Automations**, click **New automation**. From the page of all your
   automations, or the `+` of its column, first choose where it goes: a project, or
   **Personal** for a task outside every project. The form names that place under
   its title.
2. Under **Starts**, choose **On a schedule**. The other
   choice, a webhook, is covered in [webhooks and issues](webhooks-and-issues.md).
3. In the **Request** section, give it a **Name** and a
   **Prompt**. Each run starts from scratch, so say what to check, where, and what
   to do with a finding (open a card, write a report).
4. In **Calendar**, choose **When it runs**:
   - **Interval**: every N minutes, hours or days, up to a year.
   - **Windows**: runs at varying times inside windows you set, such as three
     times a day at any time, or five times between 9:00 and 12:00. See
     [runs in time windows](#runs-in-time-windows).
   - **Cron**: a cron expression, or a preset such as
     **Weekdays, 9:00**. It is read on the server's clock.
   - **Once**: a single date and time, which must be in the future.

   A line shows the next run, so you can check it.
5. In **Agent**, pick the CLI, model, effort and permission mode of the
   session.
6. In **Safeguards**, set the **Maximum duration (min)** (30 minutes
   by default, 24 hours at most) and what happens
   **If the previous run is still going**: **skip** drops the run, and
   **wait** starts it once the previous one is done.
7. Click **Create the task**.

> [!WARNING]
> Nobody is there to answer a permission request: a run that asks waits until its maximum
> duration. Pick a permission mode that fits what the task has to do on its own. An unattended
> task can instead leave you a question to answer later, if you turn on
> **The agent can ask you to decide** under **Safeguards**: see
> [webhooks and issues](webhooks-and-issues.md#let-an-unattended-agent-ask-you).

Sillage adds the run date and the previous run's date, link and last reply to each run, under
**Context added to each run**. Write `{{date}}`, `{{previous_run_date}}`,
`{{previous_run_url}}` or `{{previous_run_summary}}` in the prompt to place them where you want.

An agent can create a task as well, through the schedules tool family (see
[agent tools](agent-tools.md)), list the project's tasks, change one when you ask, and start a
test run once you agree: the run is the same as **Run now**, and the agent gives
you the link to its session. A run can
also change the cadence of its own task, and nothing else, if its prompt tells it to pace itself:
check again sooner when something is moving, later when nothing is. The change shows in the run's
session, and selecting the task’s name shows the new cadence.

## Personal automations

Some tasks belong to no project: a morning digest of your notes, a watch on a website, a reminder.
Create them from **Automations** in the rail, with **New automation** or the `+` of its
column, then **Personal**. A personal task works like any other, with these
differences:

- It is yours alone. Nobody else sees it, administrators included, where a project's tasks are seen
  by the project's members.
- It runs in a folder of its own, created with the task and kept from one run to the next, so a run
  finds what the previous one left there. The folder is listed in **Discussion folders**, and
  stays there if you delete the task.
- Its runs are personal sessions. They start from your account's default settings for the CLI, stay
  out of **Discussions**, and sit in the task's run history; a run's header leads back to
  its task.
- A run can notify you, and its check script runs in the task's folder, but it cannot leave you a
  question to answer: questions wait in a project's Activity.

From a personal discussion, an agent creates and manages personal tasks with the same tools when you
ask, without naming a project.

## Runs in time windows

**Windows** places runs inside windows rather than at fixed times. Each
window chooses its days, its hours (or **All day**) and how its runs are spread:

- **At random**: a number of runs per day, or per week across the chosen
  days, drawn at random in the window and kept apart by a minimum gap. Left empty, the gap is half
  the average spacing.
- **Regular**: a run every N minutes from the window's start, each moved at
  random by up to the variation you set.

**Add a window** adds another window, and the runs of all windows add up: every
30 minutes during office hours plus twice at night is two windows, which makes the frequency change
with the time of day. A window whose end comes before its start crosses midnight, such as 22:00 to
06:00.

Random times are drawn once and kept: the form lists the next runs, which are the ones Sillage
will use, and **Draw other times** draws others. Hours are read in your
[time zone](appearance-and-preferences.md#language-time-zone-and-time-format) when you create the
task, shown next to the list; if yours is another one when you later edit the task, the form offers
to switch.

## Check first, wake the agent when needed

A check is a script Sillage runs before each run of a scheduled task (webhook automations have
none). The run only costs a session when there is something to do: a new version, a changed file, a
failing test. A recurring watch then uses tokens only when it finds something.

1. Open the task's **Safeguards** section and click
   **Add a check**.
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

4. Set the **Time limit (s)** (5 to 1800 seconds, 120 by default).
5. Click **Test**. It runs the script on the server, as written, without
   launching anything, on a copy of the saved state. The verdict is
   **Would wake the agent**, **Nothing to do**,
   **Would notify you, no session** or **Error: nothing would run**, with the output
   and errors.

A task shows **· nothing to do** in its history for a run the check skipped, and
**Run without checking** starts one by hand regardless of the script.

> [!NOTE]
> A script an agent proposes does not run until you approve it. The task shows
> **Awaiting approval**: click **Review and approve**, read the script, test it, then
> click **Approve**. Until then runs are skipped, and if the agent changes the
> script later, it needs your approval again. The script runs on the server with your account's
> rights, outside any session.

## Follow a task and its runs

Select a task’s name to see its schedule, limits and prompt. The strip shows up to 12 runs,
with the newest on the right. Hover, focus or tap a segment to see the result and time of
that run. Select the result to open the history.

The play button (**Run now**) starts a run by hand when none is in progress.
Use the switch to pause or resume the task. Open **More** for the other actions.

- **Edit**, which reopens the form.
- **Delete**. The task stops, a run in progress is interrupted, and its past
  sessions move to the project's archived conversations, or for a personal task to your archived
  discussions.
- For the task's creator, **Mute its notifications**, which keeps its runs going but stops
  what they send you (see [activity and notifications](activity-and-notifications.md)).

Open the run history on a task card to see each run with its date, its state
(**running**, **finished**, **failed**,
**cut off**, **skipped**) and a link to the session it opened,
where the result is. Runs started by hand are marked **· manual**.

If a model alias such as a CLI's default moves to a newer model between two runs, the history says
so, because context size, effort levels and prices may differ. Edit the task to keep the earlier
model.

> [!NOTE]
> When a subscription limit stops a run, scheduled runs are reported rather than resumed
> automatically. See [usage limits](usage-limits.md).
