# Choose the features in your interface

> Choose which features show in your interface, starting from the profile you gave, and set up the ones that need something when you turn them on.

- Where: **Settings › Features** (address in Sillage `/settings/fonctionnalites`)
- Who: Each account chooses its own. Connecting a speech service and turning on the agents' browser for the instance are for administrators.
- Editions: Desktop and Server

Sillage does a lot, and you may not need all of it. Turn off what you do not use: it leaves your interface, the command palette included, and comes back when you turn it on again. Each account chooses its own, so another person on the same instance keeps theirs.

Until you flip a switch, the profile you give in the [welcome conversation](getting-started.md#the-welcome-conversation) decides: a developer gets nearly everything, someone who is not technical gets a lighter interface. The conversation shows what your profile turned on, with the rest folded below; there is nothing to decide there. An account that never went through it has everything on.

## Change your profile

1. Open **Settings › Features**.
2. Choose another **Profile** in the page's bar (at the top of the page on a phone).

The switches you never flipped follow it at once. **I'm not technical** also keeps new conversations and the composer simple, and shows [tool activity](tool-activity.md) and reasoning in their simplest form; a choice made in [appearance](appearance-and-preferences.md) stays.

## Ask an agent for a feature

Ask any agent to turn a feature on, in your own words: it is on at once, and a card in the conversation says so, with **To set up** when it still needs something. This includes the news and the resume after a usage limit, as long as another feature is still off; once everything else is on, switch those two on in their own settings.

When a feature your profile left out would help with what you ask, the agent can also suggest it on a card, with a sentence on why. **Turn on** turns it on and opens what it still needs, if anything. **Decline** keeps it off, and no agent suggests it again. A feature you turned off yourself is never suggested, but you can still ask for it.

## Turn a feature on or off

1. Open **Settings › Features**.
2. Pick a tab: **Spaces**, **Conversations**, **Projects** or **Background**.
3. Flip the switch on the feature's line.

The settings icon on a line opens the feature's own settings, which stay in **Settings** while the feature is off. Where those settings are yours (voice, radio, news, Git access, your browser, notifications, usage limits), their page carries the same switch.

## What a switch removes

Agents keep their tools when you hide a feature. Five switches also stop work on your behalf. They control **Your browser**, **Notifications on your devices**, **Resume after a usage limit**, **Resume after a restart** and **Pull request monitoring**.

| Feature | When it is off |
| --- | --- |
| **Pull requests** | Its entry leaves the rail, its view leaves the project column, and its commands leave the palette. |
| **Benchmarks** | Its entry leaves the rail (or its **More** menu), and its commands leave the palette. |
| **Consumption**, **Services**, **Resources** | Their tab leaves the **Monitoring** page, and their commands leave the palette. With all three off, **Monitoring** leaves the rail. |
| **Radio** | Its button leaves the rail (or its **More** menu) and the music stops. |
| **Voice** | The composer loses dictation and voice mode. |
| **AI news** | No more headlines while an agent works. |
| **Export and share**, **Continue in another CLI**, **Side questions**, **Codex goals**, **Compact the context** | The conversation header, its **More** menu included, and the palette no longer offer them. |
| **MCP servers**, **Skills** | Their controls leave the composer, the panel and the palette. |
| **Board** | The board leaves the project column, and cards leave conversations and the palette. |
| **Automations**, **Worktrees** | Their view leaves the project column. A new conversation no longer offers a worktree. |
| **Git**, **Terminals and actions**, **Previews**, **Agents' browser**, **Agents and background work** | Their tab leaves the panel. Project actions go with the terminals. |
| **Your browser** | Agents lose access to your browser at once, even in a session already running, and the tabs they held go back to you, still open. |
| **Notifications on your devices** | Your devices no longer get system notifications. Notifications inside Sillage stay. |
| **Pull request monitoring** | Your GitHub PR watches pause. Sillage stops checking PRs, waking agents and requesting merges. [Existing watches](pull-requests.md) can be resumed once you turn it back on. |
| **Resume after a usage limit** | A session stopped by a usage limit waits for you to resume it. |
| **Resume after a restart** | A session cut by a restart waits for you in **Activity**. See [updates](updates-and-release-notes.md). |

On Desktop, **Notifications on your devices** and **Resume after a restart** are not listed: push notifications exist on Server only, and Desktop always asks before resuming sessions.

## Set up a feature when you turn it on

Some features need something before they work. When you turn one on without it, a window asks for it right away. Close it to do it later: **To set up** on the feature's line opens it again.

| Feature | What it asks for |
| --- | --- |
| **Voice** | A speech service that listens and speaks. Voice mode's own window opens directly and closes once both work; an administrator connects it for the whole instance. See [voice mode](voice.md). |
| **Pull request monitoring** | A GitHub token for this account to read checks, reviews and comments. |
| **Git** | A token for your forge, so agents can push. See [secrets and Git access](secrets-and-git.md). |
| **Notifications on your devices** | This device, enrolled for notifications. See [activity and notifications](activity-and-notifications.md). |
| **Your browser** | The Sillage extension, installed and linked in your browser. See [browsers](browsers.md). |
| **Agents' browser** | The browser tools, which an administrator turns on for the instance. See [agent tools](agent-tools.md). |

The same window opens from an agent's card. When a usage limit stops one of your sessions while **Resume after a usage limit** is off, the notice in the thread offers **Resume on its own next time**, which turns it on with its default settings. See [usage limits](usage-limits.md).
