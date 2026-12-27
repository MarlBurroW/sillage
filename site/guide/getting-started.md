# Get started with Sillage

> From nothing to a first conversation with an agent, then picking it up from another device.

- Where: **Settings › About › Open the welcome conversation** (address in Sillage `/settings/a-propos`)
- Where: **New project** (address in Sillage `/projects/new`)
- Editions: Desktop and Server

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

On Server, the first screen is **Create your account**. A database with no account has no sign-in page: you choose a **Display name**, a **Username** and a **Password**, then click **Create the account**. This first account is the administrator, and there is no open sign-up: later accounts are created from **Settings › Accounts**. An account an administrator creates for you opens on **Your account**, where you can replace the temporary password.

Then, on both editions:

| Step | What you do |
| --- | --- |
| **Welcome** | Read what Sillage is. |
| **Your agents** | See which agent CLIs are installed and signed in. When several are, choose under **Welcome conversation with** the one you will talk to next; one known to be signed in comes first. |

The last button, named after that agent, opens the welcome conversation. With no CLI installed, **Finish** leads to your first project instead, and the conversation waits in **Settings › About › Open the welcome conversation**.

### The welcome conversation

Sillage first asks what kind of user you are, on a card or in your own words, and an agent takes it from there, in words that fit your answer. You can change that answer later in **Settings › Features**. Nothing runs before you answer: you can leave the conversation and find it again in **Discussions**. The agent shows the settings one at a time, as cards in the conversation:

- the look of Sillage;
- how much agents ask before acting;
- what Sillage can do: the [features](features.md) your answer turned on, the others folded below. Nothing to decide, but you can ask the agent to turn any of them on;
- a draft of your [personal instructions](instructions-and-memory.md), from what you told it, which you edit and save;
- on Server, the address Sillage is reached at, with how to install it on a phone and turn on notifications; an administrator confirms the address there. On Desktop, access from your other devices. If you say you are not technical, this step waits until you ask about your phone.

If you say you are not technical, the agent chooses the technical settings for you and tells you what it chose; it never turns off the safeguards, which only you can do. It can also point at a part of the screen, which then stands out with a short caption. A summary ends the conversation and leads to your first project; under **To set up**, it lists what you turned on that still needs something, and each name opens what it needs. Ask it where new projects keep their instructions and memory, and it shows that setting too. Your later conversations keep the same simple composer, and their threads start without reasoning and with one line per run of tool calls, which **Settings › Appearance** changes.

The agent uses Sillage's tools only: no shell, no file reads or edits, and no permission to grant. The conversation shows what it says, not how it works: no reasoning, tool calls, usage, model or effort, which every other conversation keeps. Its header keeps to the path too: no sharing, handoff or compaction, and **Create a project** opens the same short form as the summary. **Settings › About › Open the welcome conversation** opens a new welcome conversation, with the CLI you used last or another one picked beside the button; nothing you set is undone. Every setting stays in **Settings**.

## 4. Install and sign in an agent

One signed-in agent is enough to begin. At the first run's **Your agents** step, each CLI shows whether it is installed and signed in. Signed-in CLIs come first and the others stay folded, unless none is signed in: each then opens onto how to sign it in. A missing CLI has an install button on its line, for administrators. If none is installed, the step suggests starting with Claude Code; other accounts are asked to turn to an administrator.

Sillage reuses the sign-in a CLI already keeps on the machine. To use another subscription or an API key, add an account from the same step or from the **Accounts** tab of the CLI's page in **Settings**. On Server, installing a CLI is the administrator's job.

Later, install and update each CLI from its page in **Settings**, under **Agents**. See [connect-agents](connect-agents.md) and [agent-accounts](agent-accounts.md).

## 5. Open or create a project

A project is a folder on the machine that runs Sillage. The welcome conversation ends with **Create my first project**, which opens **New project**. Choose the **Workspace origin**:

- **New folder**: an empty folder named after the project.
- **Existing directory**: a directory already on the machine.
- **Clone a repository**: fetch a remote repository.
- **Sample project**: a small repository written by Sillage, with tests that fail on purpose, to watch an agent read, fix and propose a commit with no risk.

If you told the welcome conversation you are not technical, the page only asks for a name: the project goes into `projects` in your home folder, and **More options** shows the choices above, the sample project aside.

Give it a **Name** and click **Create project**. Later, the **Add to the rail** entry of the rail opens a list of your projects with a **New project** button. More in [projects](projects.md).

## 6. Start a first conversation

1. Open the project in the rail, then click the **New conversation** button in its column.
2. Under **Agent**, pick the agent that will work. If you told the welcome conversation you are not technical, the page shows only the agent you last talked to and the composer; **More options** shows the other agents and settings, and **Fewer options** folds them back.
3. Write in the composer and send. <kbd>Enter</kbd> sends, <kbd>Shift</kbd> <kbd>Enter</kbd> adds a line; on a phone, the button sends.

The agent works in the project folder, and the conversation shows what it does. A turn keeps running with the browser closed. See [conversations](conversations.md) and [composer-and-status-line](composer-and-status-line.md). To look around the screen first, see [interface-tour](interface-tour.md).

If you have no project yet, **Discussions** in the rail starts a personal conversation outside any project ([personal-discussions](personal-discussions.md)).

## 7. Pick it up from another device

- **Server**: open the same address from another computer or a phone and sign in. Conversations and running turns live on the instance and your settings follow your account, so you find everything where you left it. Reaching the address from outside your home needs a route: see [remote-access](remote-access.md).
- **Desktop**: the app listens on this computer only. To follow it from a phone, turn on **Settings › Remote access**, which uses Tailscale. Phone notifications do not exist on Desktop.

> [!NOTE]
> Closing the browser does not stop an agent. Putting the host to sleep does.
