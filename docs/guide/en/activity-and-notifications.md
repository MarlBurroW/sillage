---
title: Know when Sillage needs you
nav: Activity and notifications
summary: See which sessions wait on you, answer questions and decisions from one list, read the messages that need no answer, and choose how Sillage alerts you on each device.
who: Each account sees and answers its own sessions, decisions and notifications. Sounds are set per device; push is turned on per device, and the alert switches apply to all your devices. Push notifications exist on Server only.
editions: [desktop, server]
where: ["{{ui:tour.step.rail.title > shell.overview.heading}} | /wall", "{{ui:tour.step.rail.title > notifications.page.title}} | /notifications", "{{ui:decision.page.title}} | /decisions", "{{ui:settings.title > sounds.title}} | /settings/sons", "{{ui:settings.title > settings.section.notifications}} | /settings/notifications"]
keywords: [agent waiting, alerts, unread, badge, toast, push, pwa, favicon, tab title, awaiting input, permission, history, mute, bell]
features: [attention, decisions, notifications]
related: [session-wall, webhooks-and-issues, scheduled-tasks, usage-limits, interface-tour, conversations]
---

Agents often work while you do something else. Sillage separates what needs your answer from what
only informs you, so you can leave and come back at the right moment.

| Where | What it holds |
| --- | --- |
| **Activity** | Sessions waiting on you (a permission, a question, a plan), decisions to make, sessions running, and conversations with unread changes. Everything with an answer button. |
| **Notifications** | Messages that wait on nobody: a result from a scheduled task, an update, a site that signed a browser profile out. |
| Tab title, favicon, sounds, push | The same events, outside the Sillage window. |

## See what waits on you in Activity

Choose {{ui:shell.overview.heading}} in the rail. Its column groups conversations across all
projects:

- {{ui:shell.activity.awaiting}}: sessions blocked on a request, decisions to make, benchmark
  runs blocked on a request, and sessions a restart cut that you can resume. Answer from the conversation; the row leaves the list once handled.
- {{ui:shell.activity.running}}: sessions that are working. On a computer, the benchmarks at work have
  their own heading right under it.
- {{ui:shell.activity.unread}}: conversations that changed while you were elsewhere.
- {{ui:shell.favorites.heading}} and your saved {{ui:shell.activity.views}}.

Beside the column the page is the session wall: clicking a heading fills it with that section and
clicking a row opens its session over it. See [the session wall](session-wall.md). When nothing is
waiting, the column says so ({{ui:shell.activity.quiet}}).

The rail's Activity entry shows a badge with the number of sessions and decisions waiting on you, so you see it from any project. The Notifications entry shows a dot while messages are unread.

Activity also follows [linked computers](remote-access.md). A small monitor identifies each remote session. A question on another machine can alert you while Sillage is open. If a machine is missing, use {{ui:machines.incomplete}} to check the connection. Phone push notifications and notification history stay on their original Sillage.

## Answer a decision

A scheduled task, a webhook automation or GitHub maintenance can ask you to decide while
unattended. The question shows as a toast ({{ui:toast.decision.title}}) and as a row under
{{ui:decision.sidebar.heading}} in Activity. Click {{ui:toast.decision.answer}}, pick a suggested
answer or write your own, then {{ui:decision.dialog.send}}. {{ui:decision.dialog.later}} leaves it
pending. Clicking an answer directly opens the same window with that answer already chosen: nothing
leaves before {{ui:decision.dialog.send}}. The history icon of the Activity column ({{ui:decision.sidebar.history}}) opens the
{{ui:decision.page.title}} page, with {{ui:decision.page.pending}} and {{ui:decision.page.all}}
(answered, expired, withdrawn). Setting them up is in [webhooks and issues](webhooks-and-issues.md#let-an-unattended-agent-ask-you).

## Read your notifications

Choose {{ui:notifications.page.title}} in the rail. A notification is a message that needs no
answer. The page lists them day by day. On a computer, its tabs sort them
({{ui:notifications.filter.all}}, {{ui:notifications.filter.unread}},
{{ui:notifications.filter.messages}}, {{ui:notifications.filter.alerts}}) and the column says who speaks:
{{ui:notifications.sender.all}}, Sillage, then each task, session or browser profile. Choose one to keep
its messages only.

On a computer, a message that waits for you to close it stands at the top right, under the bars of the
page; a short confirmation shows in the bottom corner and goes.

Nothing opens by itself. Open a notification to read it, with its details, files the task attached and
links to the session or the task ({{ui:notifications.notice.session}},
{{ui:notifications.notice.task}}); it shows beside the list, and <kbd>Escape</kbd> closes it. Some carry an
action button, such as {{ui:notifications.action.update}} or {{ui:notifications.action.retry}}.

- {{ui:notifications.page.markAllRead}} clears the unread count.
- A message that repeats (a check failing every hour, the same disk warning) merges into one entry
  that shows how many times it came ({{ui:notifications.fact.repeats}}), instead of piling up.
- {{ui:notifications.delete.one}} removes one. {{ui:notifications.delete.read}} removes the ones you
  read, and an open notification can also delete everything from its source. Files go with them.
- On a task's card or its notification, {{ui:notifications.mute.silence}} silences what it says to you, and
  {{ui:notifications.mute.restore}} brings it back. Muted messages still reach the history.

Notifications are kept 90 days, even the ones your settings keep silent, and leave with their
project.

## The tab title and the favicon

The browser tab says what waits without opening it. The title starts with `(2)` when two sessions
wait on you, and a check mark when the conversation you have open finished while the tab was in
the background. The icon gets a coloured dot: amber for waiting, green for finished. Desktop shows
the same title in its window and ignores the icon.

## Play a sound

Sounds are off by default and set per device, so your phone and your desk keep their own. They play
for what happens away from the conversation you are looking at.

1. Open {{ui:settings.title > sounds.title}} and switch on {{ui:sounds.enabled}}.
2. Set the {{ui:sounds.volume}}.
3. Under {{ui:sounds.events}}, pick a sound for each event: {{ui:sounds.event.done}},
   {{ui:sounds.event.attention}} and {{ui:sounds.event.problem}}. Choose a built-in sound or
   {{ui:sounds.choice.custom}}, a short audio file under 512 KB kept in the browser.
   {{ui:sounds.test}} plays it.

The command palette (<kbd>Ctrl</kbd>+<kbd>K</kbd>, then {{ui:sounds.palette.mute}}) turns every
sound off and on in one gesture.

## Get push notifications (Server)

On Server, installed as a web app, Sillage can notify you when the window is closed. Desktop has
no push: it keeps toasts and the sounds above.

1. Open Sillage over HTTPS. On iPhone and iPad, add it to the Home Screen first, then open it
   from its icon.
2. Open {{ui:settings.title > settings.section.notifications}}, tab
   {{ui:settings.notifications.tab.devices}}, click {{ui:push.enable}} ({{ui:push.enable.short}} on a computer), then
   accept the browser's permission request.
3. On the {{ui:settings.notifications.tab.alerts}} tab, each kind has two switches, for all your
   devices: {{ui:push.prefs.column.app}} for a toast while Sillage is open in front of you, and
   {{ui:push.prefs.column.devices}} for a notification on your subscribed devices. For example
   {{ui:push.prefs.decision}}, {{ui:push.prefs.cliRequest}}, {{ui:push.prefs.turnCompleted}},
   {{ui:push.prefs.usageLimit}}, {{ui:push.prefs.scheduleFailed}}, {{ui:push.prefs.notice}} and
   {{ui:push.prefs.terminal}}. Administrators also get alerts about storage, the server's memory, updates and expiring
   CLI sign-ins. Turning an alert off loses nothing: messages stay in
   {{ui:notifications.page.title}}, questions in {{ui:shell.overview.heading}}.
4. Use {{ui:push.test.send}} to check, with a delay so you can close Sillage and lock your phone.
   {{ui:push.devices.title}} lists every device, and {{ui:push.devices.remove}} drops one.

Nothing is sent while the conversation is open in front of you. The device where Sillage is open
shows a toast instead of a push. Tapping a notification opens its page in the Sillage already
running, and the number on the installed app's icon counts everything that waits for you.
