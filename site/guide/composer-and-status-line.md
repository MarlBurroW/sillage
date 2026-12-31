# Set up the composer and the status line

> Choose the model, effort and permissions of a conversation, pin the controls you use most, pick what the status line shows, and dictate a prompt.

- Where: **Conversation settings**
- Where: **Status line**
- Where: **Settings › Voice** (address in Sillage `/settings/voix?section=providers`)
- Who: Settings of a conversation, its owner. The pinned controls and the status line follow each account. Dictation is set up by an administrator and used by everyone.
- Editions: Desktop and Server

The composer is the field where you write to the agent. Under the text it carries the settings of this conversation; under it, a status line shows quota, context and what the agent is doing. Each agent keeps its own settings, because each CLI exposes different ones.

If you told the welcome conversation you are not technical, the composer keeps the field, attachments and voice only: conversations start from your defaults, in the **Defaults** tab of each CLI's page in **Settings**. To get the whole composer back, change your profile in **Settings › Features**.

## Choose the model and effort

The chip below the text shows the model and, when the CLI has one, the thinking effort (for example "Sonnet 5 · Medium").

1. Click the chip.
2. Pick a model in the list. A long list starts with **Search models**: type words of the name, id or provider in any order ("opus nano"), or just start typing on the list; <kbd>Enter</kbd> takes the first match. The figure on the right of a model is its context window ("200k", "1M"), as the CLI or the public model lists give it. The same search appears wherever a model is chosen: scheduled tasks, automations, project and account defaults, board sessions, handoff and benchmarks.
3. Set the effort with the slider under the list. It depends on the model.

**Each choice applies immediately.** Some changes need the session to restart; they take effect when the turn ends and the line **Setting not in force yet** appears until then. When the CLI cannot list its models, **Model list unavailable, the saved setting is kept.**.

When a provider's safeguards stop a message, Claude Code continues with another model. The chip then names the model that really answers, with an arrow in the caution colour, and its list says why and offers two ways out:

- **Stay on** that model: saves it for this conversation.
- **Back to** your model: it may stop the same subject again.

Without a choice, the conversation returns to your model when its session restarts. Changing another setting, such as the effort, keeps the replacement. Codex replaces the model for one turn only, so there is nothing to choose.

In a new conversation, the defaults come from the project's **Project settings › Agents** when it sets some for that agent, otherwise from yours, in the **Defaults** tab of the CLI's page in **Settings**.

## Open all the conversation settings

Click the sliders button next to the model and pinned settings to open **Conversation settings**. It lists every setting of the CLI. A dot on the button flags plan mode, or, in the caution colour, a setting that removes a safeguard, when it is not already pinned under the text. The ones you will meet most:

- **Permissions** or approvals: how often the agent asks before acting. The levels differ by CLI, from asking for every tool to allowing everything. Values that remove a safeguard are marked with a caution colour.
- **Account**: which of your accounts the session bills to.
- **CLI-specific settings**: speed, sandbox, network and approval reviewer for Codex, bash confinement, budget, reply style, advisor or the model that runs web searches for Claude Code, web search for Grok Build, and so on. The web search model (Claude Code 2.1.349 or later, ignored by older versions) can be **Session model**, so the conversation's own model reads the results, or a cheaper one for long sessions; changing it restarts the session.
- ****Reviewer**** (Codex): who answers its approval requests. **You** get them as permission cards; **Automatic review** lets a Codex reviewer model allow or deny each one by risk, on your quota. See [denied actions](conversations.md#answer-the-agent).
- **MCP servers and skills**: which of the instance's servers and the skill library the session receives. See [MCP servers](mcp-servers.md) and [skills](skills.md).

On a phone, the model chip opens the whole panel. Where an option list depends on a login you just changed, a reload button asks the CLI again.

## Keep these settings for the next sessions

The footer of **Conversation settings** saves what the composer shows as your defaults for this agent: click the button that names it (for Claude Code, "Set as Claude Code default"). New sessions with that agent then start with these settings; the other agents keep theirs. When the settings already are your defaults, the footer says so instead. Extra folders and the project's own MCP servers are left out, since they belong to one project. If the project has its own defaults for that agent (**Project settings › Agents**), they still apply in that project.

The first time you send a message with an agent after changing its settings, the new conversation asks above the composer whether to keep them: **Set as default** saves them, the cross dismisses the question. It is asked once per agent. Your defaults stay editable in the **Defaults** tab of the CLI's page in **Settings**, such as **Settings › Claude Code › Defaults**.

## Pin the controls you use most

When the composer is wide enough (not on a phone), any setting except model, effort and MCP servers can sit directly under the text.

1. Open **Conversation settings**.
2. Click the pin beside a setting. It moves to **Under the composer**; the pin button again unpins it.
3. Drag pinned settings to reorder them, or press <kbd>Space</kbd> on one, move it with the arrow keys and press <kbd>Space</kbd> again.

A setting with two states (for example web search) becomes a switch you click. Others open a short menu. Pins belong to your account and are kept per agent: Claude Code and Codex can show different ones. Nothing is pinned by default.

## Choose what the status line shows

While the agent works, an animated indicator below its latest message shows the current step. On a computer the status line keeps that step in view when you scroll up. When the agent needs your answer, the request takes the place of the indicator.

On a computer, hover over a count above the composer or focus it with <kbd>Tab</kbd> for details.
For example, the loop count shows when each prompt runs and what it asks the agent to do.
Press <kbd>Escape</kbd> to close the tooltip.

The status line is the strip under the composer. On a computer it starts with the MCP servers and the skills of the session, then says in one sentence what the session does: at rest, the step under way and for how long, or that it waits for your answer, in which case a click goes to the request. What can run beside a turn stands above the field: sub-agents, background work, scheduled wake-ups, messages in the queue. The items you choose are at the other end of the line. It shows only what the CLI reports, and an item the CLI does not report hides itself. Hover a figure for its detail, or click it to open its source (usage, details, the panel's agents tab). When the line is too narrow, a +N badge lists the rest; on a touch screen, tapping the line opens the full list.

1. Click the sliders icon at the end of the line (**Customize the status line**), or **Customize the line** on a phone.
2. Switch items on or off, and drag them to reorder.
3. For account quota and context, choose the format (**Bar**, **Ring** or **Text**). For quota, choose whether to show the **Most used** window or **All**.
4. On a computer, the line itself changes as you choose. On a phone, use the preview's agent picker to see what each CLI would report. A note tells which chosen items an agent does not report.
5. **Restore defaults** brings the default line back.

Changes apply at once, to your account and all your sessions. The items:

| Item | Shows |
| --- | --- |
| **CLI and session state** | CLI logo, session loaded or idle. Always shown at the start of the line on a computer |
| **Account quota** | Usage windows reported by the CLI (not for OpenCode) |
| **Context** | How full the context window is |
| **Session tokens** | Input, output and cache |
| **Last turn tokens** | What the last message cost |
| **API-equivalent cost** | Cost at public prices; nothing is billed on a subscription |
| **Sub-agents and background tasks** | Hidden when nothing runs |
| **Turn duration** | While a turn runs |
| **Actual model** | The resolved model, not the alias |
| **CLI version** | Claude Code only |
| **Worktree** | State, commits ahead and pull request |
| **Files changed** | By this session |
| **Tool calls** | With errors |
| **Active previews** | Dev servers started by the session |
| **Shortcut reminder** | On computers only, off until you turn it on; first to go when space runs out |

When the CLI says where it compacts on its own (Claude Code and OpenCode 2 do; OpenCode from its first answer on a model), the context gauge marks that point with a tick and its percentage counts up to it: 100 % means auto-compaction. Hover the gauge for the tokens used, the threshold and the window. The ring beside the composer, session rows and session previews give the same percentage.

By default the line shows the CLI, quota, tokens and running agents. For quotas and limits, see [usage limits](usage-limits.md) and [consumption](consumption.md).

## Dictate a prompt

Click **Dictate a message** (the microphone) and speak. On a phone, the microphone stays beside the add button while you type. Your words appear at the cursor, underlined while they may change. Some providers, including Parakeet, return the text when you stop. Click **Stop dictation**, or press <kbd>Esc</kbd>, when you are done.

- **Send without stopping first**: press <kbd>Enter</kbd>. The message waits for your last words, then leaves.
- **Go on by hand**: type. The microphone closes, and what you said stays in place.
- The bar under the field shows the time and, unless your browser does the listening, the sound level. If no sound arrives, it tells you to check the microphone.
- If the connection drops, keep talking: Sillage keeps the sound, and writes what is missing once it is back.

Providers marked **Live** write as you speak. The others transcribe the whole dictation when you stop.

The sound waves next to the microphone, **Start voice mode**, start a spoken conversation instead: see [voice mode](voice.md).

Your browser asks for microphone access the first time; if you refuse, dictation reports it.

Your voice goes from the browser to the Sillage server, which passes it on to the provider that listens. When **Correction** is on, a chat model then sets technical terms and punctuation right, once you are done. In a project, it is given the current branch and a short glossary (names and technical terms read from files such as `README.md`, `CLAUDE.md` or `package.json`), so that your code's vocabulary comes out right. Press <kbd>Enter</kbd> a second time to send without waiting for it.

### Set up dictation

Dictation only needs a **Speech-to-text provider**. An administrator sets it up for the whole instance. Other accounts see whom to ask. In a browser that can listen by itself, any account may also [dictate with it](#dictate-with-your-browser), with nothing to set up.

1. Click the microphone in the composer. If no provider is connected yet, you can also open **Settings › Voice** and choose **Set up dictation**.
2. Sillage suggests Parakeet: free, without an account, it runs on Sillage's own machine and shows the text when you stop dictating. Click **Install** and wait for the download. To see the words as you speak, pick a provider marked **Live**.
3. For another provider, enter the key or address and click **Connect**. If you started from the microphone, click **Start dictating** to begin.

You can dictate as soon as transcription is ready. Add spoken replies later to use [voice mode](voice.md#set-it-up).

**Settings › Voice** holds the rest:

- **Spoken language**: the one you dictate in, which may differ from the interface's. Each account sets its own.
- **Speech to text**, under **Providers**: the provider that writes what you say, the same for dictation and voice mode. Administrators choose it.
- **Correction**, in the same place. It needs Mistral, Google, or a server of yours with a chat model, and adds a moment at the end of each dictation.

### Dictate with your browser

Chrome, Edge and Safari can write down speech by themselves, free and as you speak. In the setup window, choose **This browser**, check the **Spoken language**, then click **Use this browser**. You can also turn on **Dictate with this browser** in **Settings › Voice** at any time, even when this Sillage has a provider.

- The choice holds for this device and this browser only. Another one goes on with the provider of this Sillage.
- The sound does not go through Sillage: it goes to the browser's maker, named next to the switch (Google for Chrome, Microsoft for Edge, Apple for Safari). Parakeet keeps it on Sillage's machine instead.
- The browser listens in one language: the **Spoken language**, shown under the field as you dictate. Until you choose one, it is the interface's. If it writes nonsense, set it in **Settings › Voice**.
- Punctuation and technical terms often come out less well than with a provider.
- [Voice mode](voice.md) keeps the provider of this Sillage.
- Without this choice on screen, the browser has no recognition: Firefox by default, and the window of the Desktop app. Some browsers based on Chrome show it but have no service behind it: dictation then says that the browser cannot transcribe.

On a server, open Sillage over HTTPS: browsers do not give the microphone to plain HTTP addresses.
