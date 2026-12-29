# Read what the agent is doing

> Choose how tool calls and thinking appear in a conversation, and follow sub-agents, workflows and background shells from the panel.

- Where: **Settings › Appearance › Agent** (address in Sillage `/settings/apparence`)
- Where: **The panel › Agents and background work**
- Who: The display settings belong to each account. Following sub-agents is open to anyone who can read the conversation; stopping background work is for its owner.
- Editions: Desktop and Server

While an agent works, its thread fills with tool calls (reading files, running commands, editing, searching, browsing) and, if you allow it, its thinking. Sillage gives all six CLIs the same presentation, so you can read a Codex thread the way you read a Claude Code one. Two settings decide how much of it you see, and a panel tab follows the agents the main agent launched.

## Choose how tool calls look

1. Open **Settings › Appearance** and switch to the **Agent** category.
2. Under **Tools in conversations**, click a style. A preview built from the real components shows it at once.

The styles:

- **Discreet lines**: the default, one quiet line per call.
- **Timeline**: calls along a vertical line.
- **By purpose**: calls grouped by purpose: checking the project, reading and exploring, making changes, running checks, browsing the web.
- **Useful previews**: previews of what each call returned.
- **Compact console**: a compact terminal-like list.
- **Classic**: one card per call.
- **Minimal**: one line per run of calls, saying what kind of work it is. It changes what is shown, not only how, for readers who do not follow the details. It is the default for someone who told the welcome conversation they are not technical.

Completed sequences fold when the agent speaks again, and failures stay visible. Click a call to open its details: the **Input** and **Output**, a **Readable** or **Raw** view, and for edits a diff with the number of lines added and removed. Long outputs load in full when you open them; on a touch screen they are cut, and **Show all** opens the rest. While a command runs, its output fills in as it arrives (with Claude Code, from a few seconds in). A call made by an MCP server shows an MCP mark, and one made by Sillage's own tools the Sillage logo, in place of the tool icon; a folded sequence counts them in its heading. A browser call offers **Watch the browser**; a sub-agent call offers **View the sub-agent's thread**.

The setting follows your account on every device.

## Choose how thinking appears

Under **Thinking**, in the same category:

- **Folded**: the default. One line per thought with its duration; click it to read.
- **Live** follows the latest lines as they arrive. The first reply, tool call or end of the turn folds the text down to its opening words. Click the line to read the full text.
- **Hidden**: removed from the thread. The activity line still shows when the agent is thinking.

Claude Code can send a token estimate before it sends any words. Watch the count in the activity line. If Claude sends the whole summary with the next reply or tool call, you see its opening words straight away and can click to read the rest.

With recent Claude models, what the agent writes between two tool calls, including its answer to a message you send while it works, may reach Sillage as a summary only. It shows as a normal message marked ****summary**** next to the time; the exact wording is not available.

## Follow sub-agents and background work

When an agent launches sub-agents, a workflow or a command in the background, open the panel's **Agents and background work** tab. The tab shows how many are running. See [files, editor and Git](files-editor-git.md) for the other tabs.

- **Sub-agents**: each has a row with a progress summary, its tool count and tokens, and, when the CLI reports them, the model and effort it runs with. Click a row to read its own thread, laid out like the main one. **Back to the list** returns to the list.
- **Workflows** (Claude Code): the workflow lists its phases and agents. Click an agent to read its thread; **Back to the workflow** returns.
- **Background work**: shell commands, monitors, goals and backgrounded sub-agents are listed under **Background work**, each with its children underneath. A shell row unfolds to show what it prints, with its colours, refreshed while it is open; its final report lands in the thread of the agent that launched it. Output is available for Claude Code, OpenCode and Grok Build.
- **Stop**: **Stop this background task** ends a background task, and **Stop this sub-agent** ends a sub-agent running in the background, for Claude Code and OpenCode. A Codex goal can be paused with **Pause this goal**. Copilot, Antigravity and Grok Build only let the model stop its own background work. Stopping is for the conversation's owner; other members follow without stopping.

Without any, the tab says **Nothing running**. The status line can also count running sub-agents and tasks (see [the composer and the status line](composer-and-status-line.md)).

## See what a turn changed

Under a turn that changed files, a line reads "N files changed in this turn" with the added and removed lines. Click it to see the changes in the Git tab. **Revert to before this turn** puts the workspace back as it was before the turn, including anything changed since, after a confirmation that saves the current state first so you can **Undo revert**. The same dialog can also fork the conversation from before the turn (**Also fork the conversation from before this turn**). Commits are kept; the files they contained come back as uncommitted changes, and the agent is not told. Only the owner can revert, and not while a turn is running.
