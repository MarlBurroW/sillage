# Use several accounts per agent

> Add extra subscriptions or API keys for an agent, then choose which one each conversation runs on.

- Where: **Settings › Claude accounts** (address in Sillage `/settings/comptes-claude`)
- Where: **Settings › Codex accounts** (address in Sillage `/settings/comptes-codex`)
- Where: **Settings › Grok accounts** (address in Sillage `/settings/comptes-grok`)
- Where: **Settings › Copilot accounts** (address in Sillage `/settings/comptes-copilot`)
- Where: **Settings › Antigravity accounts** (address in Sillage `/settings/comptes-antigravity`)
- Where: **Settings › OpenCode providers** (address in Sillage `/settings/fournisseurs-opencode`)
- Where: **Conversation settings › Account**
- Who: Each account adds, renames and deletes its own agent accounts, administrators included. OpenCode providers are global, so an administrator connects them.
- Editions: Desktop and Server

A CLI signs in to one account per machine. Sillage lets you register more: a work and a personal subscription, a second seat when the first one runs out of quota, or an API key billed per use. You then pick the account when you start a conversation, or change it later from the conversation's settings.

Accounts belong to the Sillage account that registered them. Nobody else sees them or can pick them, administrators included, because a token or key charges a subscription or a bill. This holds on Server as on Desktop, where there is one account.

## What each agent offers

| Agent | Extra accounts | How you sign in |
| --- | --- | --- |
| Claude Code | **Claude accounts** | A subscription through a guided sign-in, or a pasted token or API key |
| Codex | **Codex accounts** | A ChatGPT subscription through a device code, or an OpenAI API key |
| Grok Build | **Grok accounts** | A Grok subscription through a device code, or an xAI API key |
| GitHub Copilot CLI | **Copilot accounts** | A GitHub account through a device code |
| Google Antigravity | **Antigravity accounts** | A Google account, a Gemini API key, or Google Cloud credentials |
| OpenCode | **OpenCode providers** | An API key per provider, connected by an administrator |

Conversations that do not pick an account use the CLI's own sign-in on the machine: see [connect-agents](connect-agents.md).

## Add a Claude account

1. Open **Settings › Claude accounts** and click **Add an account**.
2. Give it a **Name**, such as Work or Personal. It is the name shown in the composer.
3. Under **How to add it**, choose:
   - **Sign in with a subscription**: click **Start sign-in**, open the authorization page signed in to the Claude account you want, authorize Claude Code, paste the code the page shows and click **Validate the code**. The account comes with its usage gauge.
   - **Paste a token or an API key**: paste a subscription token or a Console API key into **Token or API key**, then click **Save account**. An API key is billed per use and has no plan limits to read.

Secrets are stored encrypted and never shown again. A subscription token expires after a year; use **Edit** to replace it with a new one. Leave the field empty to keep the current token.

## Add a Codex, Grok or Copilot account

1. Open the agent's section in **Settings** and click **Add an account** (the button is called the same way in each).
2. Enter a name and click **Create account**. The sign-in opens straight away: an account that is not signed in is of no use yet.
3. Choose how to sign in:
   - **Sign in with a device code**: open the page shown, signed in to the account you want, enter the code, and wait. The code stays valid for fifteen minutes.
   - **Use an API key** (Codex and Grok): paste the key. Sillage hands it to the CLI, which stores it in the account's own home. It is never shown again.

Copilot only has the device code. Codex refuses device codes until the ChatGPT account allows them in its security settings. An extra account gets a home of its own where only the sign-in differs: settings, skills and conversation history stay shared with the CLI's own, so a conversation can resume whichever account opened it.

Each account row shows **Signed in** or **Not signed in**. Use **Sign in** on a pending account, **Sign out of this account** to sign it out, **Rename** to rename it and **Delete** to remove it.

## Add an Antigravity account

1. Open **Settings › Antigravity accounts** and click **Add an account**.
2. Enter a name and create the account. The sign-in opens straight away; later, **Sign in** on its row reopens it.
3. Pick the **Sign-in method** and fill in what it asks:
   - **Google account (Free, Pro, Ultra)**: nothing more.
   - **Gemini Enterprise**: the **Google Cloud project** and the **Google Cloud location**.
   - **Gemini API key**: the key.
   - **Gemini Enterprise Agent Platform**: an optional key; without one, the Google Cloud project and location, with the Application Default Credentials set up on the machine.
4. Click **Sign in**.
5. For a Google account, click **Open Google sign-in** and sign in within fifteen minutes. On a remote server, your browser may show an unreachable page after Google approves: copy its complete address into **Return address after Google sign-in** and click **Complete sign-in**. On Desktop, the sign-in normally completes by itself.

Deleting an Antigravity account stops its running sessions and removes its sign-in. Histories and artifacts stay: pick another connected account to continue those conversations.

## Connect an OpenCode provider

OpenCode works with providers rather than accounts, and a provider serves every conversation on the machine. Only an administrator sees this page.

1. Open **Settings › OpenCode providers** and click **Connect a provider**.
2. Search for the **Provider**, paste the **API key** and optionally a **Name** to tell several keys apart. Click **Connect**.

OpenCode keeps the key on the machine, for every conversation and for its own terminal interface; Sillage passes it on once and does not keep it. Sign-in methods other than an API key (ChatGPT, GitHub Copilot, an OpenCode account) go through `opencode auth login` in a terminal. **Disconnect** makes OpenCode forget a key: its models disappear from every conversation. Without any provider, OpenCode only offers its free models.

## Choose the account of a conversation

When you start a conversation, the **Account** choice appears right below the agent choice as soon as you have an extra account for that agent; with none, a single card shows the quota of the CLI's own sign-in once it can be read. The CLI's own sign-in is listed first, then your accounts. Each shows a ring for its most loaded quota window, and a note when there is no gauge: **API key · billed per use**, **No plan limits**, or **Budget shown after its first turn**. When the selected account passes 75 % and another is at least 20 points freer, the freer one is labelled **More room**.

To change it later, open **Conversation settings** and pick another **Account**. The change applies when the session next restarts, like the permission mode. Only accounts that are signed in are listed. A conversation set to an account you later deleted falls back to the CLI's sign-in on its next launch, with a notice in the thread.

OpenCode has no account choice: its models come from the connected providers.

## Set a default account

Choose the agent in **Settings › CLI defaults** and set its **Account**: every new conversation you start with that agent begins on it. The setting follows your Sillage account, so two people in one project can start on different accounts. Conversations already open keep their own choice.

## Compare usage across accounts

The status line shows the quota of the account a conversation runs on, and its panel lists every window: see [usage-limits](usage-limits.md) and [composer-and-status-line](composer-and-status-line.md). The **Consumption** page breaks tokens and cost down by agent, model, project and Sillage account, not by agent account: see [consumption](consumption.md).
