# Install and sign in your agents

> Install the six agent CLIs from their pages in Settings, keep their versions in line, and sign them in with the machine's existing sign-ins or from the interface.

- Where: **Settings › Claude Code** (address in Sillage `/settings/claude`)
- Where: **Settings › Codex** (address in Sillage `/settings/codex`)
- Where: **Settings › OpenCode** (address in Sillage `/settings/opencode`)
- Where: **Settings › Grok Build** (address in Sillage `/settings/grok`)
- Where: **Settings › Google Antigravity** (address in Sillage `/settings/antigravity`)
- Where: **Settings › GitHub Copilot** (address in Sillage `/settings/copilot`)
- Who: Installing, updating and renewing a CLI's own sign-in, an administrator. Anyone adds their own extra accounts (see agent-accounts) and sets their own defaults and Claude Code's options (commit signature, never asking). Enabling or disabling a CLI, whoever can edit Sillage's configuration file on the host.
- Editions: Desktop and Server

Sillage does not reimplement the agents: it runs the vendors' own command-line tools (CLIs) on the machine that hosts it. The six CLIs are Claude Code, Codex, OpenCode, Grok Build, Google Antigravity and GitHub Copilot CLI. An administrator can add others: see [added-agents](added-agents.md). This page covers getting each one installed, keeping its version in line with what Sillage expects, and signing it in.

## What "installed" and "signed in" mean

A CLI must be present on the machine and signed in to a provider account before a conversation can use it. Sillage looks for each CLI by its usual executable name, so a CLI you already installed is picked up as is. Sillage can also install a copy of its own, which it then prefers for new conversations.

A CLI keeps one sign-in per machine: the **host sign-in**. Every conversation that does not name another account uses it. If the CLI is already signed in on the machine, there is nothing to do in Sillage. To use another subscription or an API key for a given conversation, add an account: see [agent-accounts](agent-accounts.md).

## Find a CLI's settings

Each CLI has a page in **Settings**, listed by its name under **Agents**. Its address is `/settings/` followed by the CLI: `claude`, `codex`, `opencode`, `grok`, `antigravity` or `copilot`. The page's bar gives the vendor and the installed version, with a badge when the CLI is missing or has an update. For administrators, a dot on a CLI's entry in the list marks an update.

| Tab | What it holds |
| --- | --- |
| **General** | On a computer, whether the CLI is ready, meaning installed and signed in, with a button that starts a conversation. Then the installed version, with the install or update button for administrators; other accounts read **Administrators only** in its place. For Claude Code, the [commit signature](#turn-off-claude-code-s-commit-signature). |
| **Defaults** | What your new conversations with this CLI start with: the composer's settings, such as model, effort, permissions and account, and the MCP servers. They apply to your account only: see [composer-and-status-line](composer-and-status-line.md). |
| **Accounts** | The host sign-in, for administrators (Claude Code, Codex, Grok Build and Copilot), then your extra accounts: see [agent-accounts](agent-accounts.md). |

While a CLI is missing, its page on a computer only offers to install it, and the tabs come with it. Administrators also get a switch there that shows or hides the install offer on the new-conversation page.

The page opens on **General**; the other tabs have an address of their own, such as `/settings/claude?section=accounts`. For OpenCode, the third tab is **Providers**, its model providers. Administrators also get **Endpoints** and **Models**; for other accounts, **Providers** only says that an administrator manages them. See [agent-accounts](agent-accounts.md#connect-an-opencode-provider).

## Install a CLI from Settings

1. Open the CLI's page in **Settings**. It says so when the CLI is not installed.
2. Click **Install**, followed by the version Sillage recommends. A progress line shows what is downloaded. The package weighs several hundred megabytes, so it can take a few minutes. You can keep using Sillage meanwhile.
3. If the install fails, click **Retry**.

When a CLI is missing, the new-conversation page also offers administrators to install it once they pick it, and a **Don't offer again** button stops suggesting that CLI. While the CLI is missing, the **Offer to install it** switch of its page turns that suggestion back on, or off. Installing needs an administrator: other accounts get neither the button nor the switch. On Desktop, the app brings the runtime it needs to install CLIs, so you do not need Node.js on the computer.

> [!NOTE]
> Sillage does not install or update a CLI configured with a custom executable. Its row says: **This executable is configured separately. Update it with its original installer.**

## Keep versions in line

Sillage keeps a recommended version for each CLI and compares it with the installed one when you open the app. The **Version** group of the CLI's **General** tab shows the installed version and a status, with the recommended version when it differs:

| Status | Meaning |
| --- | --- |
| **Up to date** | The installed version is the recommended one. |
| **Update available** | An older version is installed. For administrators, a dot marks **Settings** and the CLI's entry in its list. |
| **Newer version installed** | A newer version than recommended: Sillage never flags it as out of date. |
| **Unverified version** | The version could not be read. |
| **Not installed** | Not installed. |
| **Disabled** | Turned off in the server configuration. |

To update:

1. Open the CLI's page in **Settings**. **Check**, in the **Version** group, reads the versions again; when an update waits, it is the round arrow beside the install button.
2. Click **Install** followed by the recommended version (**Update to** on a phone).
3. If sessions of that CLI are running, the update waits for its sessions, questions and background tasks to finish. **Cancel update** withdraws it.

**Location** gives the path of the executable, and the information icon of the version row says whether it comes from Sillage or from the system. Installing over a system installation adds a Sillage-managed copy, which Sillage uses from then on; the system one is left alone. If the system installation later becomes newer than Sillage's copy, on the same major version, Sillage runs the system one instead: a CLI that updates itself, like Claude Code, brings its new models without waiting for the next Sillage release. The row then names the version of the copy set aside, and the model list follows within a minute. Updating OpenCode to a new major version migrates the machine's OpenCode history on its first start: the row warns you beforehand.

Only an administrator can install or update. Other accounts see the versions without the buttons.

## Sign in

### Reuse the machine's sign-in

If you already use a CLI in a terminal on the same machine, it is signed in already, and Sillage reuses that sign-in for every conversation without an account of its own. Nothing to enter. If the CLI turns out not to be signed in, the turn fails: sign it in as described below.

### Sign in from the interface

An administrator can sign the host CLI in without a terminal:

1. Open the CLI's **Accounts** tab: **Settings › Claude Code › Accounts**, or the same tab of Codex, Grok Build or GitHub Copilot.
2. The first group of the tab is the sign-in of the machine. Check its state: **Signed in**, **Signed out** or **Status unavailable**. The refresh button next to it reads it again.
3. Click **Sign in again**.
4. Open the page Sillage shows, signed in to the account the instance should use.
   - For Codex, Grok and Copilot, enter the code displayed. It stays valid for fifteen minutes. Codex refuses device codes until the ChatGPT account allows them in its security settings.
   - For Claude, authorize Claude Code, then paste back the code the page shows and validate it.
5. The window closes by itself once the CLI is signed in again, and a message says so. Conversations without their own account use it from their next turn.

Closing the window before you confirm stops the attempt and leaves the current sign-in as it was.

If an environment variable carrying a token is set for the server, the state reads **Token from the environment**: it answers ahead of the stored sign-in, so signing in again changes nothing until that variable is removed.

Antigravity and OpenCode have no host sign-in to renew from here. Antigravity signs in through its accounts, OpenCode through its providers: see [agent-accounts](agent-accounts.md).

## Renew an expired sign-in

When the host sign-in of Claude Code, Codex, Grok Build or Copilot expires, turns fail and the failed turn shows a sign-in button for administrators; other accounts are told to ask an administrator. The same button sits in the CLI's **Accounts** tab. Use it as described above: idle conversations pick up the new sign-in at their next turn.

For Claude, the **Host CLI sign-in** row also shows the estimated expiry date, and warns before it: the date can be an estimate, and the sign-in may stop working up to three days earlier. Older CLI versions, API keys and environment tokens report no date. Administrators also get a notification as the date nears; its **Sign in again** button opens the tab and starts the sign-in.

## Stop Claude Code asking in "Allow everything"

Even in **Allow everything**, Claude Code asks before a removal it cannot verify: an `rm` on a variable that may be empty, an `rm ./*` after a `cd`, or a command it cannot read with certainty. The session waits until someone answers. To have Sillage accept these requests for you, press **Allow and don’t ask again, in my “Allow everything” sessions** on such a request: it allows this one, turns the switch on for all your sessions in **Allow everything**, and a message lets you undo it.

You can also turn it on or off at any time:

- In the message field's settings, open **Permissions**: with **Allow everything** chosen, **Never ask** is under the list.
- Or open **Settings › Claude Code › General** and find it under **Permissions**. It is the same switch.

> This check is the last safety net against an `rm -rf $VAR/*` whose variable is empty, which would delete from the root of the disk. With the switch on, nothing stops that command.

The switch is off by default and yours alone: it applies at once to your sessions, running ones included, never to other accounts. A request already on screen still waits for your answer. Each acceptance covers one call and leaves a line in the conversation with Claude Code's reason. The agent's questions, plans to approve, and the `ask` rules and hooks of your own Claude Code settings still wait for you, and so does everything in the other permission modes, plan mode included. The other CLIs have no such switch.

## Turn off Claude Code's commit signature

Claude Code ends the commits it writes with a `Co-Authored-By: Claude` trailer, and its pull requests with a "Generated with Claude Code" line. To leave both out:

1. Open **Settings › Claude Code › General**.
2. Under **Git**, turn off **Commit signature**.

The switch is yours: it applies to the sessions you start afterwards, not to other accounts, and a session already running keeps its signature until it restarts. On, the default, Sillage changes nothing: Claude Code's own settings, on the host or in the repository, decide. The other CLIs have no such switch: Codex's signature is a setting of the ChatGPT account, Copilot's lives only in its own settings file, and Grok Build, OpenCode and Antigravity add none.

## When Claude Code cannot read its configuration

If the CLI's `.claude.json` is damaged, every Claude conversation fails at once. Instead of an empty error, the thread shows a notice naming the file; open its details for the path of the CLI's newest backup and the command that restores it (`cp -f` of the backup over the file, run on the machine that hosts the CLI). When no backup exists, fix the JSON or move the file aside and the CLI starts over with defaults. Sillage does not restore it for you. Claude accounts share this file: only their sign-in differs. It lives on the Sillage machine, so on Server it is on the server, not on your computer.

## Enable or disable a CLI

Enabling or disabling a CLI is part of the server configuration, not a switch in the interface. Each CLI has an `enabled` setting (on by default) and the executable to run, in the `[agents.<name>]` tables of the configuration file: `~/.config/sillage/config.toml` on Server (or the path in `SILLAGE_CONFIG`), `config.toml` in the app's data folder on Desktop (see [install-desktop](install-desktop.md)). For example, `enabled = false` under `[agents.copilot]`. A disabled CLI is not probed, not offered for install, shows **Disabled** on its page in **Settings**, and refuses to start a conversation. Restart Sillage after editing the file.
