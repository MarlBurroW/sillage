---
title: Get started with Sillage
nav: First steps
summary: From nothing to a first conversation with an agent, then picking it up from another device.
editions: [desktop, server]
where: ["{{ui:settings.title > settings.section.about > about.tour.welcome}} | /settings/a-propos", "{{ui:projects.create.title}} | /projects/new"]
keywords: [first steps, setup, onboarding, first run, tutorial, quick start, first project, first account, welcome conversation, guide agent]
features: [onboarding]
related: [desktop-or-server, install-desktop, install-server, interface-tour, connect-agents, projects, remote-access, conversations]
---

Sillage runs the official command-line agents (Claude Code, Codex, OpenCode, Grok Build, Google Antigravity and GitHub Copilot CLI) on a machine of yours and shows them in a web interface. This page takes you from nothing to a first conversation. Each step links to the page that goes deeper.

## 1. Choose an edition

- **Desktop** is an app for one person, on the computer where you code. No sign-in page, no password.
- **Server** is a service on a host you control (a Linux box, a Mac, a container), reached from a browser. It has several accounts and remote access, and can notify your phone.

If you are unsure, start with Desktop. [Desktop or Server](desktop-or-server.md) compares them.

## 2. Install and open it

1. Desktop: follow [install-desktop](install-desktop.md), then open Sillage. The window opens on its own and you are already signed in.
2. Server: follow [install-server](install-server.md), then open its address in a browser.

## 3. Go through the first run

The first time, Sillage opens a few screens, then a conversation with one of your agents that sets up the rest. Nothing in it is final: everything lives in Settings.

On Server, the first screen is {{ui:onboarding.step.account.create}}. A database with no account has no sign-in page: you choose a {{ui:onboarding.account.displayName}}, a {{ui:onboarding.account.username}} and a {{ui:onboarding.account.password}}, then click {{ui:onboarding.shell.createAccount}}. This first account is the administrator, and there is no open sign-up: later accounts are created from {{ui:settings.title > settings.section.accounts}}. An account an administrator creates for you opens on {{ui:onboarding.step.account.member}}, where you can replace the temporary password.

Then, on both editions:

| Step | What you do |
| --- | --- |
| {{ui:onboarding.step.welcome}} | Read what Sillage is. |
| {{ui:onboarding.step.agents}} | See which agent CLIs are installed and signed in. When several are, choose under {{ui:onboarding.agents.welcome}} the one you will talk to next; one known to be signed in comes first. |

The last button, named after that agent, opens the welcome conversation. With no CLI installed, {{ui:onboarding.shell.finish}} leads to your first project instead, and the conversation waits in {{ui:settings.title > settings.section.about > about.tour.welcome}}.

### The welcome conversation

Sillage first asks what kind of user you are, on a card or in your own words, and an agent takes it from there, in words that fit your answer. You can change that answer later in {{ui:settings.title > features.title}}. Nothing runs before you answer: you can leave the conversation and find it again in {{ui:discussions.title}}. The agent shows the settings one at a time, as cards in the conversation:

- the look of Sillage;
- how much agents ask before acting;
- what Sillage can do: the [features](features.md) your answer turned on, the others folded below. Nothing to decide, but you can ask the agent to turn any of them on;
- a draft of your [personal instructions](instructions-and-memory.md), from what you told it, which you edit and save;
- on Server, the address Sillage is reached at, with how to install it on a phone and turn on notifications; an administrator confirms the address there. On Desktop, access from your other devices. If you say you are not technical, this step waits until you ask about your phone.

If you say you are not technical, the agent chooses the technical settings for you and tells you what it chose; it never turns off the safeguards, which only you can do. It can also point at a part of the screen, which then stands out with a short caption. A summary ends the conversation and leads to your first project; under {{ui:features.setup.todo}}, it lists what you turned on that still needs something, and each name opens what it needs. Ask it where new projects keep their instructions and memory, and it shows that setting too. Your later conversations keep the same simple composer, and their threads start without reasoning and with one line per run of tool calls, which {{ui:settings.title > settings.section.appearance}} changes.

The agent uses Sillage's tools only: no shell, no file reads or edits, and no permission to grant. The conversation shows what it says, not how it works: no reasoning, tool calls, usage, model or effort, which every other conversation keeps. Its header keeps to the path too: no sharing, handoff or compaction, and {{ui:discussions.project.create}} opens the same short form as the summary. {{ui:settings.title > settings.section.about > about.tour.welcome}} opens a new welcome conversation, with the CLI you used last or another one picked beside the button; nothing you set is undone. Every setting stays in {{ui:settings.title}}.

## 4. Install and sign in an agent

One signed-in agent is enough to begin. At the first run's {{ui:onboarding.step.agents}} step, each CLI shows whether it is installed and signed in. Signed-in CLIs come first and the others stay folded, unless none is signed in: each then opens onto how to sign it in. A missing CLI has an install button on its line, for administrators. If none is installed, the step suggests starting with Claude Code; other accounts are asked to turn to an administrator.

Sillage reuses the sign-in a CLI already keeps on the machine. To use another subscription or an API key, add an account from the same step or from the {{ui:cliSettings.tab.accounts}} tab of the CLI's page in {{ui:settings.title}}. On Server, installing a CLI is the administrator's job.

Later, install and update each CLI from its page in {{ui:settings.title}}, under {{ui:settings.group.agents}}. See [connect-agents](connect-agents.md) and [agent-accounts](agent-accounts.md).

## 5. Open or create a project

A project is a folder on the machine that runs Sillage. The welcome conversation ends with {{ui:welcome.recap.project}}, which opens {{ui:projects.create.title}}. Choose the {{ui:projects.create.mode}}:

- {{ui:projects.create.mode.new}}: an empty folder named after the project.
- {{ui:projects.create.mode.existing}}: a directory already on the machine.
- {{ui:projects.create.mode.clone}}: fetch a remote repository.
- {{ui:projects.create.mode.sample}}: a small repository written by Sillage, with tests that fail on purpose, to watch an agent read, fix and propose a commit with no risk.

If you told the welcome conversation you are not technical, the page only asks for a name: the project goes into `projects` in your home folder, and {{ui:projects.create.more}} shows the choices above, the sample project aside.

Give it a {{ui:projects.create.name}} and click {{ui:projects.create.submit}}. Later, the {{ui:shell.rail.add}} entry of the rail opens a list of your projects with a {{ui:projects.create.title}} button. More in [projects](projects.md).

## 6. Start a first conversation

1. Open the project in the rail, then click the {{ui:draft.title}} button in its column.
2. Under {{ui:draft.cli.legend}}, pick the agent that will work. If you told the welcome conversation you are not technical, the page shows only the agent you last talked to and the composer; {{ui:draft.more}} shows the other agents and settings, and {{ui:draft.less}} folds them back.
3. Write in the composer and send. <kbd>Enter</kbd> sends, <kbd>Shift</kbd> <kbd>Enter</kbd> adds a line; on a phone, the button sends.

The agent works in the project folder, and the conversation shows what it does. A turn keeps running with the browser closed. See [conversations](conversations.md) and [composer-and-status-line](composer-and-status-line.md). To look around the screen first, see [interface-tour](interface-tour.md).

If you have no project yet, {{ui:discussions.title}} in the rail starts a personal conversation outside any project ([personal-discussions](personal-discussions.md)).

## 7. Pick it up from another device

- **Server**: open the same address from another computer or a phone and sign in. Conversations and running turns live on the instance and your settings follow your account, so you find everything where you left it. Reaching the address from outside your home needs a route: see [remote-access](remote-access.md).
- **Desktop**: the app listens on this computer only. To follow it from a phone, turn on {{ui:settings.title > settings.section.remoteAccess}}, which uses Tailscale. Phone notifications do not exist on Desktop.

> [!NOTE]
> Closing the browser does not stop an agent. Putting the host to sleep does.
