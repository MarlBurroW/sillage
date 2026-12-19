---
title: Install and sign in your agents
nav: Agent CLIs
summary: Install the six agent CLIs from Settings, keep their versions in line, and sign them in with the machine's existing sign-ins or from the interface.
who: Installing, updating and renewing a CLI's own sign-in, an administrator. Anyone adds their own extra accounts (see agent-accounts). Enabling or disabling a CLI, whoever can edit Sillage's configuration file on the host.
editions: [desktop, server]
where: ["{{ui:settings.title > cliUpdates.title}} | /settings/cli-versions", "{{ui:settings.title > settings.section.claudeAccounts}} | /settings/comptes-claude", "{{ui:settings.title > settings.section.codexAccounts}} | /settings/comptes-codex", "{{ui:settings.title > settings.section.opencodeProviders}} | /settings/fournisseurs-opencode"]
keywords: [connect Claude Code, claude code, codex, opencode, grok build, antigravity, copilot, cli, install, update, version, login, sign in, expired, token, npm]
features: [native-agents, cli-updates, sign-in-renewal]
related: [agent-accounts, usage-limits, switch-agents, desktop-or-server, users-and-permissions]
---

Sillage does not reimplement the agents: it runs the vendors' own command-line tools (CLIs) on the machine that hosts it. The six CLIs are Claude Code, Codex, OpenCode, Grok Build, Google Antigravity and GitHub Copilot CLI. This page covers getting each one installed, keeping its version in line with what Sillage expects, and signing it in.

## What "installed" and "signed in" mean

A CLI must be present on the machine and signed in to a provider account before a conversation can use it. Sillage looks for each CLI by its usual executable name, so a CLI you already installed is picked up as is. Sillage can also install a copy of its own, which it then prefers for new conversations.

A CLI keeps one sign-in per machine: the **host sign-in**. Every conversation that does not name another account uses it. If the CLI is already signed in on the machine, there is nothing to do in Sillage. To use another subscription or an API key for a given conversation, add an account: see [agent-accounts](agent-accounts.md).

## Install a CLI from Settings

1. Open {{ui:settings.title > cliUpdates.title}}.
2. Find the CLI. Its badge reads {{ui:cliUpdates.missing}} when it is not installed.
3. Click **Install**, followed by the version Sillage recommends. A progress line shows what is downloaded. The package weighs several hundred megabytes, so it can take a few minutes. You can keep using Sillage meanwhile.
4. If the install fails, click {{ui:agent.install.retry}}.

When a CLI is missing, the new-conversation page also shows administrators the same install button next to it, and a button to stop suggesting that CLI. Installing needs an administrator. On Desktop, the app brings the runtime it needs to install CLIs, so you do not need Node.js on the computer.

> [!NOTE]
> Sillage does not install or update a CLI configured with a custom executable. Its row says: {{ui:cliUpdates.custom}}

## Keep versions in line

Sillage keeps a recommended version for each CLI and compares it with the installed one when you open the app. Each row shows the {{ui:cliUpdates.installed}} and the {{ui:cliUpdates.recommended}}, with a status:

| Status | Meaning |
| --- | --- |
| {{ui:cliUpdates.current}} | The installed version is the recommended one. |
| {{ui:cliUpdates.available}} | An older version is installed. A dot marks {{ui:settings.title}} and the {{ui:cliUpdates.title}} entry, for administrators. |
| {{ui:cliUpdates.newer}} | A newer version than recommended: Sillage never flags it as out of date. |
| {{ui:cliUpdates.unknown}} | The version could not be read. |
| {{ui:cliUpdates.missing}} | Not installed. |
| {{ui:cliUpdates.disabled}} | Turned off in the server configuration. |

To update:

1. Open {{ui:settings.title > cliUpdates.title}}. Click {{ui:cliUpdates.check}} to read the versions again.
2. Click **Update to** the recommended version on the CLI's row.
3. If sessions of that CLI are running, the update waits for its sessions, questions and background tasks to finish. {{ui:cliUpdates.cancel}} withdraws it.

The details under each row say whether the CLI is managed by Sillage or a system installation. Installing over a system installation adds a Sillage-managed copy, which Sillage uses from then on; the system one is left alone. Updating OpenCode to a new major version migrates the machine's OpenCode history on its first start: the row warns you beforehand.

Only an administrator can install or update. Other accounts see the versions and a notice saying so.

## Sign in

### Reuse the machine's sign-in

If you already use a CLI in a terminal on the same machine, it is signed in already, and Sillage reuses that sign-in for every conversation without an account of its own. Nothing to enter. If the CLI turns out not to be signed in, the turn fails: sign it in as described below.

### Sign in from the interface

An administrator can sign the host CLI in without a terminal:

1. Open the settings section of the agent: {{ui:settings.title > settings.section.claudeAccounts}}, {{ui:settings.title > settings.section.codexAccounts}}, {{ui:settings.title > settings.section.grokAccounts}} or {{ui:settings.title > settings.section.copilotAccounts}}.
2. In the {{ui:hostLogin.group}} group, check the state: {{ui:hostLogin.state.connected}}, {{ui:hostLogin.state.disconnected}} or {{ui:hostLogin.state.unavailable}}. The refresh button next to it reads it again.
3. Click {{ui:hostLogin.open}}.
4. Open the page Sillage shows, signed in to the account the instance should use.
   - For Codex, Grok and Copilot, enter the code displayed. It stays valid for fifteen minutes. Codex refuses device codes until the ChatGPT account allows them in its security settings.
   - For Claude, authorize Claude Code, then paste back the code the page shows and validate it.
5. The dialog confirms when the CLI is signed in again. Conversations without their own account use it from their next turn.

Closing the dialog before you confirm stops the attempt and leaves the current sign-in as it was.

If an environment variable carrying a token is set for the server, the state reads {{ui:hostLogin.state.env}}: it answers ahead of the stored sign-in, so signing in again changes nothing until that variable is removed.

Antigravity and OpenCode have no host sign-in to renew from here. Antigravity signs in through its accounts, OpenCode through its providers: see [agent-accounts](agent-accounts.md).

## Renew an expired sign-in

When the host sign-in of Claude Code, Codex, Grok Build or Copilot expires, turns fail and the failed turn shows a sign-in button for administrators; other accounts are told to ask an administrator. The same button sits in the agent's settings section. Use it as described above: idle conversations pick up the new sign-in at their next turn.

For Claude, the {{ui:claudeAccounts.host.title}} row also shows the estimated expiry date, and warns before it: the date can be an estimate, and the sign-in may stop working up to three days earlier. Older CLI versions, API keys and environment tokens report no date.

## When Claude Code cannot read its configuration

If the CLI's `.claude.json` is damaged, every Claude conversation fails at once. Instead of an empty error, the thread shows a notice naming the file; open its details for the path of the CLI's newest backup and the command that restores it (`cp -f` of the backup over the file, run on the machine that hosts the CLI). When no backup exists, fix the JSON or move the file aside and the CLI starts over with defaults. Sillage does not restore it for you. Claude accounts share this file: only their sign-in differs. It lives on the Sillage machine, so on Server it is on the server, not on your computer.

## Enable or disable a CLI

Enabling or disabling a CLI is part of the server configuration, not a switch in the interface. Each CLI has an `enabled` setting (on by default) and the executable to run, in the `[agents.<name>]` tables of the configuration file: `~/.config/sillage/config.toml` on Server (or the path in `SILLAGE_CONFIG`), `config.toml` in the app's data folder on Desktop (see [install-desktop](install-desktop.md)). For example, `enabled = false` under `[agents.copilot]`. A disabled CLI is not probed, not offered for install, shows {{ui:cliUpdates.disabled}} in {{ui:cliUpdates.title}}, and refuses to start a conversation. Restart Sillage after editing the file.
