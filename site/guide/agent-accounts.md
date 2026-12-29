# Use several accounts per agent

> Add extra subscriptions or API keys for an agent, then choose which one each conversation runs on.

- Where: **Settings › Claude Code › Accounts** (address in Sillage `/settings/claude?section=accounts`)
- Where: **Settings › Codex › Accounts** (address in Sillage `/settings/codex?section=accounts`)
- Where: **Settings › Grok Build › Accounts** (address in Sillage `/settings/grok?section=accounts`)
- Where: **Settings › GitHub Copilot › Accounts** (address in Sillage `/settings/copilot?section=accounts`)
- Where: **Settings › Google Antigravity › Accounts** (address in Sillage `/settings/antigravity?section=accounts`)
- Where: **Settings › OpenCode › Providers** (address in Sillage `/settings/opencode?section=accounts`)
- Where: **Conversation settings › Account**
- Who: Each account adds, renames and deletes its own agent accounts, administrators included. OpenCode providers are global, so an administrator connects them.
- Editions: Desktop and Server

A CLI signs in to one account per machine. Sillage lets you register more: a work and a personal subscription, a second seat when the first one runs out of quota, or an API key billed per use. You then pick the account when you start a conversation, or change it later from the conversation's settings.

Accounts belong to the Sillage account that registered them. Nobody else sees them or can pick them, administrators included, because a token or key charges a subscription or a bill. This holds on Server as on Desktop, where there is one account.

## What each agent offers

Each CLI has a page in **Settings**, under **Agents**. Its accounts are in one of its tabs:

| Agent | Extra accounts | How you sign in |
| --- | --- | --- |
| Claude Code | **Claude Code › Accounts** | A subscription through a guided sign-in, or a pasted token or API key |
| Codex | **Codex › Accounts** | A ChatGPT subscription through a device code, or an OpenAI API key |
| Grok Build | **Grok Build › Accounts** | A Grok subscription through a device code, or an xAI API key |
| GitHub Copilot CLI | **GitHub Copilot › Accounts** | A GitHub account through a device code |
| Google Antigravity | **Google Antigravity › Accounts** | A Google account, a Gemini API key, or Google Cloud credentials |
| OpenCode | **OpenCode › Providers** | Per provider, an API key, a sign-in or credentials already on the machine, and endpoints of your own; connected by an administrator |

Conversations that do not pick an account use the CLI's own sign-in on the machine: see [connect-agents](connect-agents.md).

## Add a Claude account

1. Open **Settings › Claude Code › Accounts** and click **Add an account**, beside **Saved accounts**.
2. Give it a **Name**, such as Work or Personal. It is the name shown in the composer.
3. Under **How to add it**, choose:
   - **Sign in with a subscription**: click **Start sign-in**, open the authorization page signed in to the Claude account you want, authorize Claude Code, paste the code the page shows and click **Validate the code**. The account comes with its usage gauge.
   - **Paste a token or an API key**: paste a subscription token or a Console API key into **Token or API key**, then click **Save account**. An API key is billed per use and has no plan limits to read.

Secrets are stored encrypted and never shown again. A subscription token expires after a year; use **Edit** to replace it with a new one. Leave the field empty to keep the current token.

## Add a Codex, Grok or Copilot account

1. Open the **Accounts** tab of the CLI's page in **Settings** and click **Add an account**, beside **Saved accounts** (the button is called the same way for each CLI).
2. Enter a name and click **Create and sign in** (**Create account** on a phone). The sign-in opens straight away: an account that is not signed in is of no use yet.
3. Sign in:
   - With a device code: Sillage asks the CLI for one straight away (on a phone, click **Sign in with a device code**). Open the page shown, signed in to the account you want, enter the code, and wait: the window closes by itself. The code stays valid for fifteen minutes.
   - With a key (Codex and Grok): click **Use an API key instead** (**Use an API key** on a phone) and paste it. Sillage hands it to the CLI, which stores it in the account's own home. It is never shown again.

Copilot only has the device code. Codex refuses device codes until the ChatGPT account allows them in its security settings. An extra account gets a home of its own where only the sign-in differs: settings, skills and conversation history stay shared with the CLI's own, so a conversation can resume whichever account opened it.

Each account row shows **Signed in** or **Not signed in**. Use **Sign in** on a pending account. The menu at the end of its row has the rest: **Rename**, **Sign out of this account** and **Delete**.

## Add an Antigravity account

1. Open **Settings › Google Antigravity › Accounts** and click **Add an account**.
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

OpenCode works with providers rather than accounts, and a provider serves every conversation on the machine. Only an administrator manages them: other accounts see a notice in the tab instead. Connecting them from Sillage needs OpenCode 2: with OpenCode 1, run `opencode auth login` in a terminal.

1. Open **Settings › OpenCode › Providers** and click **Connect a provider**.
2. Search for the **Provider**. The list is OpenCode's own catalog, more than 300 providers: Anthropic, OpenAI, OpenRouter, NanoGPT, GitHub Copilot, Amazon Bedrock, Google Vertex and so on.
3. When the provider offers several, choose the **Method**:
   - **API key**: paste the key. A few providers ask for a detail besides, such as an Azure resource name.
   - **Sign-in**: click **Continue**, then **Open the page**. With a device code (GitHub Copilot, ChatGPT, xAI), type the code shown in the window on the provider's page: the window closes by itself once you approve. With a browser sign-in on a remote server, the sign-in ends on a page your browser cannot reach: copy its complete address into **Address of the last page** and click **Confirm**. On Desktop, it normally completes by itself.
   - **External**: credentials already set up on the machine, such as an AWS profile or Google Cloud's Application Default Credentials.
4. Optionally type a **Name** to tell several accounts apart, then confirm.

A provider can hold several accounts. With more than one, the account OpenCode uses is marked **In use**: **Use this account** switches to another, for every conversation. **Rename** changes an account's name, and **Sign in again** marks a sign-in that expired: **Reconnect** on its row signs in again. These actions are in the menu at the end of the row. A provider that OpenCode reads from an environment variable has a padlock instead, and names the variable: change it where it is set.

OpenCode keeps each credential on the machine, for every conversation and for its own terminal interface; Sillage passes a key on once and does not keep it. **Disconnect** makes OpenCode forget an account: without another one, the provider's models disappear from every conversation. Without any provider, OpenCode only offers its free models.

## Add your own endpoint to OpenCode

The **Endpoints** tab of OpenCode's page declares model servers that are not in OpenCode's catalog: a gateway you host, a provider whose API is compatible with OpenAI's or Anthropic's, or Ollama, LM Studio or vLLM on another machine. Running on the Sillage machine at their usual port, those three need no entry: OpenCode finds them by itself.

1. Open the tab and click **Add an endpoint**.
2. Choose the **Type**: a compatible API, or one of the three local runtimes.
3. For a compatible API, type a **Name**: its models are named after it, `acme/model`. Then type the **API address**, which usually ends in `/v1`, and the **API key** if the server asks for one.
4. Click **Detect** to read the models from the server, or type one model ID per line. A runtime needs no list: OpenCode reads its models itself.
5. Click **Add**.

The endpoint then shows in the **Providers** tab like any provider, and its models in the model choice of OpenCode conversations. A conversation that is already running sees a change when it next starts. Sillage keeps the address and the model list and gives them to OpenCode each time it starts one: nothing is written to OpenCode's own configuration file, so its terminal interface does not see these endpoints. The key goes to OpenCode, which keeps it like any other. **Remove** takes the endpoint's models away and makes OpenCode forget its key.

## Choose which models of an OpenCode provider are offered

Some providers bring hundreds of models at once (OpenRouter, NanoGPT): all of them would land in the model choice of OpenCode conversations. The **Models** tab of OpenCode's page lists every provider that brings models, connected or not (OpenCode's free models, a runtime on this machine), with how many are offered.

1. Open the tab and click **Choose** on the provider's row.
2. To keep only a few, untick **All models**, then search for each model you want and tick it. The box above the list acts on what the search shows. To review the selection, switch the list from all models to the checked ones.
3. Click **Save**.

The change applies at once, for every account: the model choice, and agents that start a session with `start_session`, only offer the ticked models. A conversation already on a model you hide keeps it. When every model of a provider is ticked, those it adds later are offered too; with a selection, they stay hidden until you tick them. If OpenCode's default model is hidden, the first model offered takes its place for new conversations. OpenCode itself is not changed: its terminal interface still lists everything.

## Choose the account of a conversation

On the page of a new conversation, the agent's accounts always show below the field, with everything used of their quotas: nothing to open or hover (on a phone, the chosen account is in the middle of the page, and a tap shows the others). The CLI's own sign-in comes first, then your accounts; click an account to start on it. With no extra account, the CLI's sign-in stands alone, once its quota can be read. Each shows a ring for its most loaded window, then the percentage used of every window, and a note when there is no gauge: **API key · billed per use**, **No plan limits**, or **Budget shown after its first turn**. When the selected account passes 75 % and another is at least 20 points freer, the freer one is labelled **More room**.

To change it later, open **Conversation settings** and pick another **Account**. The change applies when the session next restarts, like the permission mode. Only accounts that are signed in are listed. A conversation set to an account you later deleted falls back to the CLI's sign-in on its next launch, with a notice in the thread.

OpenCode has no account choice: its models come from the connected providers.

## Set a default account

Open the **Defaults** tab of the CLI's page in **Settings**, such as **Settings › Codex › Defaults**, and set its **Account**: every new conversation you start with that agent begins on it. The setting follows your Sillage account, so two people in one project can start on different accounts. Conversations already open keep their own choice.

## Compare usage across accounts

The status line shows the quota of the account a conversation runs on, and its panel lists every window: see [usage-limits](usage-limits.md) and [composer-and-status-line](composer-and-status-line.md). The **Consumption** page breaks tokens and cost down by agent, model, project and Sillage account, not by agent account: see [consumption](consumption.md).
