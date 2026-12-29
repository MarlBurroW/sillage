---
title: Handle subscription limits and resume after them
nav: Usage limits
summary: See how much of your subscription quota is used, know what happens when a limit stops a turn, and let Sillage resume the session once the limit lifts.
who: Everything here is personal: quotas follow the account a conversation runs on, and the automatic resume setting follows your Sillage account. Spending a free reset on the CLI's own sign-in is for administrators.
editions: [desktop, server]
where: ["{{ui:settings.title > settings.section.usageLimits}} | /settings/limites", "{{ui:settings.title > settings.section.notifications}} | /settings/notifications"]
keywords: [spending limits, quota, rate limit, 5h, weekly, window, reset, overage, credits, resume, wait, plan, usage]
features: [usage-resume]
related: [agent-accounts, composer-and-status-line, consumption, activity-and-notifications, scheduled-tasks, features]
---

Subscriptions come with limits: a window of a few hours, a weekly one, sometimes per model. When one is used up, the CLI stops the turn until the window resets. Sillage shows how loaded your accounts are before that happens, tells you when a session is stopped and when it will be able to continue, and can resume the session by itself.

## See where you stand

Quotas show in three places:

- **The status line of a conversation.** The quota item shows the usage windows the CLI reports, as a bar, a ring or text. It is on by default. Click it to open the usage panel: every window with its percentage and reset time, the plan, and when the figures were read. Use the refresh button there to read them again. Click {{ui:statusBar.configure}} to choose which windows show ({{ui:statusBar.windows.busiest}} or {{ui:statusBar.windows.all}}) and their {{ui:statusBar.format.bar}}, {{ui:statusBar.format.ring}} or {{ui:statusBar.format.text}} format. See [composer-and-status-line](composer-and-status-line.md).
- **The Activity wall.** A band above the sessions shows every subscription you can use at once, the CLIs' sign-ins and your own accounts: see [session-wall](session-wall.md).
- **The new-conversation page.** Below the field, each account of the agent shows what is used of every one of its windows, with a ring for the most loaded, so you can start on the freest: see [agent-accounts](agent-accounts.md). Hover an account for its reset times. With only the CLI's own sign-in, it shows once its quota can be read. On a phone, the chosen account and its windows show in the middle of the page; tap them to see the other accounts and switch.

What is reported depends on the CLI and the account. An account with no plan limits, such as an API key billed per use, shows no gauge ({{ui:draft.account.noGauge}}). Copilot reports its budget only after its first turn.

On some accounts, a free reset appears in the usage panel ({{ui:usage.resets.title}}, Codex). {{ui:usage.resets.use}} brings every window back to zero at once, after a confirmation, and cannot be undone. Sessions stopped by the limit resume within a minute if automatic resume is on. The reset of the CLI's own sign-in is for administrators; an additional account's, for its owner.

## When a limit stops a turn

The turn ends and the thread shows a {{ui:usageLimit.notice.title}} notice. It says when the limit lifts and whether Sillage will resume the session. When it will not, it gives the reason:

| Reason | Meaning |
| --- | --- |
| {{ui:usageLimit.reason.disabled}} | Automatic resume is off. |
| {{ui:usageLimit.reason.threshold}} | The limit lifts later than the maximum wait you set. |
| {{ui:usageLimit.reason.schedule}} | The session is a scheduled run. |
| {{ui:usageLimit.reason.unknown_reset}} | The CLI did not give a reset time. |
| {{ui:usageLimit.reason.already_resumed}} | It was already resumed once for this limit. |
| {{ui:usageLimit.reason.other}} | Someone wrote in the session, interrupted it or archived it before the limit lifted. |

You are also notified: a message in the app, and on Server a push notification (the {{ui:push.prefs.usageLimit}} option under {{ui:settings.title > settings.section.notifications}}; push is not available on Desktop). Whatever the resume setting, the notification says when the limit lifts and whether the session resumes. See [activity-and-notifications](activity-and-notifications.md).

You can also write in the session yourself once the limit lifts, or switch the conversation to another account or agent: see [switch-agents](switch-agents.md).

## Resume automatically

Automatic resume is off by default: a resume nobody asked for spends quota behind your back. When a limit stops one of your sessions while it is off, the notice in the thread offers {{ui:usageLimit.nudge.enable}}: one click turns it on with the default settings, for the next limit.

1. Open {{ui:settings.title > settings.section.usageLimits}}.
2. Switch on {{ui:usageLimits.resume.short}}.
3. Under {{ui:usageLimits.resume.giveUp}}, set how far away the lift may be. The default is 12 hours; the value goes from 0.25 to 168. A weekly limit lifted days later would restart work nobody wants anymore, so past this wait the session stays stopped.
4. Optionally write a {{ui:usageLimits.resume.message}}. It is sent to the agent as a new message when the limit lifts. Leave it empty for the default text, which asks the agent to pick up exactly where it stopped.
5. Save.

Once the limit lifts, Sillage waits about a minute, then sends the message and the thread shows {{ui:usageLimit.notice.resumed}}. A resume survives a restart of Sillage.

Sillage resumes only a session the limit stopped mid-turn. It does not resume a session you interrupted or wrote in since, and it resumes once per limit: if the session stops again without anyone writing in between, it stays stopped. Scheduled runs are only reported, since their next run starts over.

The setting is yours: the resumed work spends the quota of the account the session runs on, and each person chooses for their own sessions.
