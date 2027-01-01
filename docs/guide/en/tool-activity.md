---
title: Read what the agent is doing
nav: Tool activity
summary: Choose how tool calls and thinking appear in a conversation, and follow sub-agents, workflows and background shells from the panel.
who: The display settings belong to each account. Following sub-agents is open to anyone who can read the conversation; stopping background work is for its owner.
editions: [desktop, server]
where: ["{{ui:settings.title > settings.section.appearance > appearance.category.tools}} | /settings/apparence", "{{ui:tour.step.panel.title > panel.tab.agents}}"]
keywords: [tools, tool calls, timeline, console, thinking, reasoning, sub-agent, subagent, workflow, background, shell, monitor, diff, revert, checkpoint]
features: [tool-presentation, agents-pane]
related: [conversations, composer-and-status-line, files-editor-git, terminals-and-actions, appearance-and-preferences]
---

While an agent works, its thread fills with tool calls (reading files, running commands, editing, searching, browsing) and, if you allow it, its thinking. Sillage gives all six CLIs the same presentation, so you can read a Codex thread the way you read a Claude Code one. Two settings decide how much of it you see, and a panel tab follows the agents the main agent launched.

## Choose how tool calls look

1. Open {{ui:settings.title > settings.section.appearance}} and switch to the {{ui:appearance.category.tools}} category.
2. Under {{ui:toolStyle.title}}, click a style. A preview built from the real components shows it at once.

The styles:

- {{ui:toolStyle.inline}}: the default, one quiet line per call.
- {{ui:toolStyle.timeline}}: calls along a vertical line.
- {{ui:toolStyle.intent}}: calls grouped by purpose: checking the project, reading and exploring, making changes, running checks, browsing the web.
- {{ui:toolStyle.cards}}: previews of what each call returned.
- {{ui:toolStyle.console}}: a compact terminal-like list.
- {{ui:toolStyle.classic}}: one card per call.
- {{ui:toolStyle.sober}}: one line per run of calls, saying what kind of work it is. It changes what is shown, not only how, for readers who do not follow the details. It is the default for someone who told the welcome conversation they are not technical.

Completed sequences fold when the agent speaks again, and failures stay visible. Click a call to open its details: the {{ui:toolcall.payload.input}} and {{ui:toolcall.payload.output}}, a {{ui:toolcall.view.readable}} or {{ui:toolcall.view.raw}} view, and for edits a diff with the number of lines added and removed. Long outputs load in full when you open them; on a touch screen they are cut, and {{ui:common.showAll}} opens the rest. While a command runs, its output fills in as it arrives (with Claude Code, from a few seconds in). A call made by an MCP server shows an MCP mark, and one made by Sillage's own tools the Sillage logo, in place of the tool icon; a folded sequence counts them in its heading. A browser call offers {{ui:toolcall.browser.view}}; a sub-agent call offers {{ui:toolcall.subagent.view}}.

The setting follows your account on every device.

With OpenCode 2.7, a script’s tool call shows the pages and tools it used. Expand it to see the code. For requests that change data through OpenCode’s own API, Sillage applies the stricter of your command and file editing permissions. A script that reads a web page still follows your web access setting.

## Choose how thinking appears

Under {{ui:thinkingDisplay.title}}, in the same category:

- {{ui:thinkingDisplay.folded}}: the default. One line per thought with its duration; click it to read.
- {{ui:thinkingDisplay.live}} follows the latest lines as they arrive. The first reply, tool call or end of the turn folds the text down to its opening words. Click the line to read the full text.
- {{ui:thinkingDisplay.hidden}}: removed from the thread. The activity line still shows when the agent is thinking.

Claude Code can send a token estimate before it sends any words. Watch the count in the activity line. If Claude sends the whole summary with the next reply or tool call, you see its opening words straight away and can click to read the rest.

With recent Claude models, what the agent writes between two tool calls, including its answer to a message you send while it works, may reach Sillage as a summary only. It shows as a normal message marked **{{ui:message.summarized}}** next to the time; the exact wording is not available.

## Follow sub-agents and background work

When an agent launches sub-agents, a workflow or a command in the background, open the panel's {{ui:panel.tab.agents}} tab. The tab shows how many are running. See [files, editor and Git](files-editor-git.md) for the other tabs.

- **Sub-agents**: each has a row with a progress summary, its tool count and tokens, and, when the CLI reports them, the model and effort it runs with. Click a row to read its own thread, laid out like the main one. {{ui:subagent.pane.back}} returns to the list.
- **Sessions started by OpenCode** (2.6 and later): when an agent creates another session through a script, each run appears as a separate sub-agent. It can keep working after the main reply. You can read its tools, answer its requests and stop it separately.
- **Images generated by OpenCode** appear in the thread when OpenCode confirms the saved files. Sillage shows up to 4 MiB per render from the project, the conversation’s outputs or OpenCode’s temporary session folder. The report keeps the paths to the other files.
- **Workflows** (Claude Code): the workflow lists its phases and agents. Click an agent to read its thread; {{ui:panel.workflow.back}} returns.
- **Background work**: shell commands, monitors, goals and backgrounded sub-agents are listed under {{ui:panel.background.title}}, each with its children underneath. A shell row unfolds to show what it prints, with its colours, refreshed while it is open; its final report lands in the thread of the agent that launched it. Output is available for Claude Code, OpenCode and Grok Build.
- **Stop**: {{ui:panel.background.stop}} ends a background task, and {{ui:subagent.pane.stop}} ends a sub-agent running in the background, for Claude Code and OpenCode. A Codex goal can be paused with {{ui:panel.background.pauseGoal}}. Copilot, Antigravity and Grok Build only let the model stop its own background work. Stopping is for the conversation's owner; other members follow without stopping.

Without any, the tab says {{ui:subagent.pane.empty.title}}. The status line can also count running sub-agents and tasks (see [the composer and the status line](composer-and-status-line.md)).

## See what a turn changed

Under a turn that changed files, a line reads "N files changed in this turn" with the added and removed lines. Click it to see the changes in the Git tab. {{ui:checkpoint.restore.action}} puts the workspace back as it was before the turn, including anything changed since, after a confirmation that saves the current state first so you can {{ui:checkpoint.undo.action}}. The same dialog can also fork the conversation from before the turn ({{ui:checkpoint.restore.fork.label}}). Commits are kept; the files they contained come back as uncommitted changes, and the agent is not told. Only the owner can revert, and not while a turn is running.
