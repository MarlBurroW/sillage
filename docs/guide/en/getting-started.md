---
title: Get started with Sillage
nav: First steps
summary: From nothing to a first conversation with an agent, then picking it up from another device.
editions: [desktop, server]
where: ["{{ui:settings.title > settings.section.about > about.tour.title}} | /settings/a-propos", "{{ui:projects.create.title}} | /projects/new"]
keywords: [first steps, setup, onboarding, first run, tutorial, quick start, first project, first account]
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

## 3. Go through the first-run tour

The first time, Sillage opens a guided setup. Nothing in it is final: everything lives in Settings.

On Server, the tour starts with {{ui:onboarding.step.account.create}}. A database with no account has no sign-in page: you choose a {{ui:onboarding.account.displayName}}, a {{ui:onboarding.account.username}} and a {{ui:onboarding.account.password}}, then click {{ui:onboarding.shell.createAccount}}. This first account is the administrator, and there is no open sign-up: later accounts are created from {{ui:settings.title > settings.section.accounts}}. An account an administrator creates for you opens on its own tour, which starts with {{ui:onboarding.step.account.member}}, where you can replace the temporary password.

The steps that follow are the same on both editions, with these differences:

| Step | What you do |
| --- | --- |
| {{ui:onboarding.step.welcome}} | Read what Sillage is. |
| {{ui:onboarding.step.appearance}} | Pick a theme and reading settings. |
| {{ui:onboarding.step.agents}} | See which agent CLIs are installed and signed in. |
| {{ui:onboarding.step.work}} | Choose how much room an agent gets: permissions, checkpoints. |
| {{ui:onboarding.step.rules}} | Set your general instructions and where project instructions and memory live. |
| {{ui:onboarding.step.address.both}} | Server only. An administrator confirms the public address; everyone can install the app on a phone and turn on notifications. |
| {{ui:onboarding.step.remote}} | Desktop only. Optional: opens Sillage to your other devices through Tailscale. |
| {{ui:onboarding.step.ready}} | A summary, then the way out to your first project. |

Click {{ui:onboarding.shell.skip}} to leave the tour, or {{ui:onboarding.shell.later}} on a step to come back to it. You can replay it from {{ui:settings.title > settings.section.about > about.tour.title}}.

## 4. Install and sign in an agent

One signed-in agent is enough to begin. In the tour's {{ui:onboarding.step.agents}} step, each CLI shows whether it is installed and signed in. A missing CLI has an install button on its line, for administrators. If none is installed, the tour suggests starting with Claude Code; other accounts are asked to turn to an administrator.

Sillage reuses the sign-in a CLI already keeps on the machine. To use another subscription or an API key, add an account from the same step or from {{ui:settings.title}}. On Server, installing a CLI is the administrator's job.

Later, install and update CLIs from {{ui:settings.title > cliUpdates.title}}. See [connect-agents](connect-agents.md) and [agent-accounts](agent-accounts.md).

## 5. Open or create a project

A project is a folder on the machine that runs Sillage. The tour ends with {{ui:onboarding.shell.createProject}}, which opens {{ui:projects.create.title}}. Choose the {{ui:projects.create.mode}}:

- {{ui:projects.create.mode.new}}: an empty folder named after the project.
- {{ui:projects.create.mode.existing}}: a directory already on the machine.
- {{ui:projects.create.mode.clone}}: fetch a remote repository.
- {{ui:projects.create.mode.sample}}: a small repository written by Sillage, with tests that fail on purpose, to watch an agent read, fix and propose a commit with no risk.

Give it a {{ui:projects.create.name}} and click {{ui:projects.create.submit}}. Later, the {{ui:shell.rail.add}} entry of the rail opens a list of your projects with a {{ui:projects.create.title}} button. More in [projects](projects.md).

## 6. Start a first conversation

1. Open the project in the rail, then click the {{ui:shell.project.newSession}} button in its column.
2. Under {{ui:draft.cli.legend}}, pick the agent that will work.
3. Write in the composer and send. <kbd>Enter</kbd> sends, <kbd>Shift</kbd> <kbd>Enter</kbd> adds a line.

The agent works in the project folder, and the conversation shows what it does. A turn keeps running with the browser closed. See [conversations](conversations.md) and [composer-and-status-line](composer-and-status-line.md). To look around the screen first, read the [interface tour](interface-tour.md).

If you have no project yet, {{ui:discussions.title}} in the rail starts a personal conversation outside any project ([personal-discussions](personal-discussions.md)).

## 7. Pick it up from another device

- **Server**: open the same address from another computer or a phone and sign in. Conversations and running turns live on the instance and your settings follow your account, so you find everything where you left it. Reaching the address from outside your home needs a route: see [remote-access](remote-access.md).
- **Desktop**: the app listens on this computer only. To follow it from a phone, turn on {{ui:settings.title > settings.section.remoteAccess}}, which uses Tailscale. Phone notifications do not exist on Desktop.

> [!NOTE]
> Closing the browser does not stop an agent. Putting the host to sleep does.
