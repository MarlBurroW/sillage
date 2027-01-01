---
title: Choose the features in your interface
nav: Features
summary: Choose which features show in your interface, starting from the profile you gave, and set up the ones that need something when you turn them on.
who: Each account chooses its own. Connecting a speech service and turning on the agents' browser for the instance are for administrators.
editions: [desktop, server]
where: ["{{ui:settings.title > features.title}} | /settings/fonctionnalites"]
keywords: [feature flags, toggle, switch off, hide, declutter, simplify, simple interface, rail, radio, benchmarks, profile, change profile, not technical, preset, setup, propose_feature, suggestion]
related: [getting-started, appearance-and-preferences, voice, secrets-and-git, activity-and-notifications, browsers, agent-tools, usage-limits]
---

Sillage does a lot, and you may not need all of it. Turn off what you do not use: it leaves your interface, the command palette included, and comes back when you turn it on again. Each account chooses its own, so another person on the same instance keeps theirs.

Until you flip a switch, the profile you give in the [welcome conversation](getting-started.md#the-welcome-conversation) decides: a developer gets nearly everything, someone who is not technical gets a lighter interface. The conversation shows what your profile turned on, with the rest folded below; there is nothing to decide there. An account that never went through it has everything on.

## Change your profile

1. Open {{ui:settings.title > features.title}}.
2. Choose another {{ui:features.profile}} in the page's bar (at the top of the page on a phone).

The switches you never flipped follow it at once. {{ui:welcome.profile.nonTechnical}} also keeps new conversations and the composer simple, and shows [tool activity](tool-activity.md) and reasoning in their simplest form; a choice made in [appearance](appearance-and-preferences.md) stays.

## Ask an agent for a feature

Ask any agent to turn a feature on, in your own words: it is on at once, and a card in the conversation says so, with {{ui:features.setup.todo}} when it still needs something. This includes the news and the resume after a usage limit, as long as another feature is still off; once everything else is on, switch those two on in their own settings.

When a feature your profile left out would help with what you ask, the agent can also suggest it on a card, with a sentence on why. {{ui:features.proposal.accept}} turns it on and opens what it still needs, if anything. {{ui:request.decline}} keeps it off, and no agent suggests it again. A feature you turned off yourself is never suggested, but you can still ask for it.

## Turn a feature on or off

1. Open {{ui:settings.title > features.title}}.
2. Pick a tab: {{ui:features.group.spaces}}, {{ui:features.group.conversation}}, {{ui:features.group.projects}} or {{ui:features.group.background}}.
3. Flip the switch on the feature's line.

The settings icon on a line opens the feature's own settings, which stay in {{ui:settings.title}} while the feature is off. Where those settings are yours (voice, radio, news, Git access, your browser, notifications, usage limits), their page carries the same switch.

## What a switch removes

Agents keep their tools when you hide a feature. Five switches also stop work on your behalf. They control {{ui:features.userBrowser}}, {{ui:features.phoneNotifications}}, {{ui:features.usageResume}}, {{ui:features.restartResume}} and {{ui:features.pullRequestWatch}}.

| Feature | When it is off |
| --- | --- |
| {{ui:features.pullRequests}} | Its entry leaves the rail, its view leaves the project column, and its commands leave the palette. |
| {{ui:features.benchmarks}} | Its entry leaves the rail (or its {{ui:toolbar.more}} menu), and its commands leave the palette. |
| {{ui:features.consumption}}, {{ui:features.services}}, {{ui:features.resources}} | Their tab leaves the {{ui:supervision.title}} page, and their commands leave the palette. With all three off, {{ui:supervision.title}} leaves the rail. |
| {{ui:features.radio}} | Its button leaves the rail (or its {{ui:toolbar.more}} menu) and the music stops. |
| {{ui:features.voice}} | The composer loses dictation and voice mode. |
| {{ui:features.news}} | No more headlines while an agent works. |
| {{ui:features.sharing}}, {{ui:features.handoff}}, {{ui:features.sideQuestion}}, {{ui:features.threadGoals}}, {{ui:features.compact}} | The conversation header, its {{ui:toolbar.more}} menu included, and the palette no longer offer them. |
| {{ui:features.mcp}}, {{ui:features.skills}} | Their controls leave the composer, the panel and the palette. |
| {{ui:features.board}} | The board leaves the project column, and cards leave conversations and the palette. |
| {{ui:features.schedules}}, {{ui:features.worktrees}} | Their view leaves the project column. A new conversation no longer offers a worktree. |
| {{ui:features.git}}, {{ui:features.terminals}}, {{ui:features.previews}}, {{ui:features.agentBrowser}}, {{ui:features.backgroundAgents}} | Their tab leaves the panel. Project actions go with the terminals. |
| {{ui:features.userBrowser}} | Agents lose access to your browser at once, even in a session already running, and the tabs they held go back to you, still open. |
| {{ui:features.phoneNotifications}} | Your devices no longer get system notifications. Notifications inside Sillage stay. |
| {{ui:features.pullRequestWatch}} | Your GitHub PR watches pause. Sillage stops checking PRs, waking agents and requesting merges. [Existing watches](pull-requests.md) can be resumed once you turn it back on. |
| {{ui:features.usageResume}} | A session stopped by a usage limit waits for you to resume it. |
| {{ui:features.restartResume}} | A session cut by a restart waits for you in {{ui:shell.overview.heading}}. See [updates](updates-and-release-notes.md). |

On Desktop, {{ui:features.phoneNotifications}} and {{ui:features.restartResume}} are not listed: push notifications exist on Server only, and Desktop always asks before resuming sessions.

## Set up a feature when you turn it on

Some features need something before they work. When you turn one on without it, a window asks for it right away. Close it to do it later: {{ui:features.setup.todo}} on the feature's line opens it again.

| Feature | What it asks for |
| --- | --- |
| {{ui:features.voice}} | A speech service that listens and speaks. Voice mode's own window opens directly and closes once both work; an administrator connects it for the whole instance. See [voice mode](voice.md). |
| {{ui:features.pullRequestWatch}} | A GitHub token for this account to read checks, reviews and comments. |
| {{ui:features.git}} | A token for your forge, so agents can push. See [secrets and Git access](secrets-and-git.md). |
| {{ui:features.phoneNotifications}} | This device, enrolled for notifications. See [activity and notifications](activity-and-notifications.md). |
| {{ui:features.userBrowser}} | The Sillage extension, installed and linked in your browser. See [browsers](browsers.md). |
| {{ui:features.agentBrowser}} | The browser tools, which an administrator turns on for the instance. See [agent tools](agent-tools.md). |

The same window opens from an agent's card. When a usage limit stops one of your sessions while {{ui:features.usageResume}} is off, the notice in the thread offers {{ui:usageLimit.nudge.enable}}, which turns it on with its default settings. See [usage limits](usage-limits.md).
