---
title: Set up the composer and the status line
nav: Composer and status line
summary: Choose the model, effort and permissions of a conversation, pin the controls you use most, pick what the status line shows, and dictate a prompt.
who: Settings of a conversation, its owner. The pinned controls and the status line follow each account. Dictation is set up by an administrator and used by everyone.
editions: [desktop, server]
where: ["{{ui:composer.settings.title}}", "{{ui:statusBar.settings.title}}", "{{ui:settings.title > settings.section.stt}} | /settings/dictee"]
keywords: [model, effort, thinking, permissions, sandbox, pin, chip, quota, context, tokens, cost, microphone, voice, speech, transcription, whisper, glossary]
features: [composer, status-line, dictation]
related: [conversations, usage-limits, agent-accounts, consumption, secrets-and-git]
---

The composer is the field where you write to the agent. Under the text it carries the settings of this conversation; under it, a status line shows quota, context and what the agent is doing. Each agent keeps its own settings, because each CLI exposes different ones.

## Choose the model and effort

The chip after the paperclip and the microphone shows the model and, when the CLI has one, the thinking effort (for example "Sonnet 5 · Medium").

1. Click the chip.
2. Pick a model in the list. In the full settings panel, {{ui:composer.settings.searchModels}} filters it.
3. Set the effort with the slider under the list. It depends on the model.

{{ui:composer.settings.immediate}} Some changes need the session to restart; they take effect when the turn ends and the line {{ui:signal.pending}} appears until then. When the CLI cannot list its models, {{ui:composer.catalog.unavailable}}.

In a new conversation, the defaults come from the project's {{ui:project.settings.title > project.section.agents}} when it sets some for that agent, otherwise from your {{ui:settings.title > settings.section.cli}}.

## Open all the conversation settings

Click the sliders button on the right of the composer, before the send button: {{ui:composer.settings.title}} lists every setting of the CLI. A dot on the button flags plan mode, or, in the caution colour, a setting that removes a safeguard, when it is not already pinned under the text. The ones you will meet most:

- **Permissions** or approvals: how often the agent asks before acting. The levels differ by CLI, from asking for every tool to allowing everything. Values that remove a safeguard are marked with a caution colour.
- **Account**: which of your accounts the session bills to.
- **CLI-specific settings**: speed, sandbox and network for Codex, bash confinement, budget, reply style or advisor for Claude Code, web search for Grok Build, and so on.
- **MCP servers and skills**: which of the instance's servers and the skill library the session receives. See [MCP servers](mcp-servers.md) and [skills](skills.md).

On a phone, the model chip opens the whole panel. Where an option list depends on a login you just changed, a reload button asks the CLI again.

## Pin the controls you use most

When the composer is wide enough (not on a phone), any setting except model, effort and MCP servers can sit directly under the text.

1. Open {{ui:composer.settings.title}}.
2. Click the pin beside a setting. It moves to {{ui:composer.settings.pinnedSection}}; the pin button again unpins it.
3. Drag pinned settings to reorder them, or press <kbd>Space</kbd> on one, move it with the arrow keys and press <kbd>Space</kbd> again.

A setting with two states (for example web search) becomes a switch you click. Others open a short menu. Pins belong to your account and are kept per agent: Claude Code and Codex can show different ones. Nothing is pinned by default.

## Choose what the status line shows

The status line is the strip under the composer. It shows only what the CLI reports, and an item the CLI does not report hides itself. Hover a figure for its detail, or click it to open its source (usage, details, the panel's agents tab). When the line is too narrow, a +N badge lists the rest; on a touch screen, tapping the line opens the full list.

1. Click the sliders icon at the end of the line ({{ui:statusBar.configure}}), or {{ui:statusBar.sheet.customize}} on a phone.
2. Switch items on or off, and drag them to reorder.
3. For account quota and context, choose the format ({{ui:statusBar.format.bar}}, {{ui:statusBar.format.ring}} or {{ui:statusBar.format.text}}). For quota, choose whether to show the {{ui:statusBar.windows.busiest}} window or {{ui:statusBar.windows.all}}.
4. Use the preview agent picker to see what each CLI would report. A line tells which chosen items an agent does not report.
5. {{ui:statusBar.settings.reset}} brings the default line back.

Changes apply at once, to your account and all your sessions. The items:

| Item | Shows |
| --- | --- |
| {{ui:statusBar.item.cli.name}} | CLI logo, session loaded or idle |
| {{ui:statusBar.item.quota.name}} | Usage windows reported by the CLI (not for OpenCode) |
| {{ui:statusBar.item.context.name}} | How full the context window is |
| {{ui:statusBar.item.tokens.name}} | Input, output and cache |
| {{ui:statusBar.item.lastTurn.name}} | What the last message cost |
| {{ui:statusBar.item.cost.name}} | Cost at public prices; nothing is billed on a subscription |
| {{ui:statusBar.item.agents.name}} | Hidden when nothing runs |
| {{ui:statusBar.item.clock.name}} | While a turn runs |
| {{ui:statusBar.item.model.name}} | The resolved model, not the alias |
| {{ui:statusBar.item.version.name}} | Claude Code only |
| {{ui:statusBar.item.worktree.name}} | State, commits ahead and pull request |
| {{ui:statusBar.item.files.name}} | By this session |
| {{ui:statusBar.item.tools.name}} | With errors |
| {{ui:statusBar.item.previews.name}} | Dev servers started by the session |
| {{ui:statusBar.item.shortcuts.name}} | On computers only; first to go when space runs out |

By default the line shows the CLI, quota, tokens, running agents and the shortcut reminder. For quotas and limits, see [usage limits](usage-limits.md) and [consumption](consumption.md).

## Dictate a prompt

Click {{ui:composer.dictate.start}} (the microphone), speak, then click {{ui:composer.dictate.stop}}. A strip shows the recording time and the sound level; if no sound arrives it tells you to check the microphone. The transcribed text is inserted at the cursor, so you can edit it before sending. On a phone, the microphone replaces the send button while the field is empty.

Your browser asks for microphone access the first time; if you refuse, dictation reports it.

Recordings go from the browser to the Sillage server, which forwards them to a transcription provider. In a project, Sillage also sends the current branch and, when a cleanup model is set, a short glossary of the project (names and technical terms read from files such as `README.md`, `CLAUDE.md` or `package.json`) so that your code's vocabulary comes out right.

### Set up dictation

Dictation is off until an administrator connects a provider; without one, the microphone explains {{ui:composer.dictate.unconfigured.title}} and offers {{ui:composer.dictate.unconfigured.action}}.

1. Store the provider's API key as a secret ({{ui:settings.title > settings.section.secrets}}).
2. Open {{ui:settings.title > settings.section.stt}}.
3. Click a preset (Mistral, Groq or OpenAI) or fill {{ui:stt.baseUrl.label}} (any OpenAI-compatible API; empty turns dictation off) and {{ui:stt.model.label}}, then pick the {{ui:stt.secret.label}} among the secrets.
4. Optional: set a {{ui:stt.cleanupModel.label}}. This chat model from the same provider fixes terms and punctuation and builds the project glossary. Empty turns the pass off.
5. Save, then click {{ui:stt.test.button}}.

The settings apply to every account on the instance. See [secrets and Git access](secrets-and-git.md).
