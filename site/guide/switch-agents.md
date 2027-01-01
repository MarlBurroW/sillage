# Switch agents, fork and link conversations

> Continue a conversation in another CLI, fork it from an earlier message, reference one conversation from another, or move it to another project.

- Where: **More › Continue in another CLI...**
- Where: **More › Move to another project**
- Where: **Fork**
- Where: **Add to message › Session**
- Who: Anyone who can read a conversation can continue it in another CLI or copy its reference; the new conversation is theirs. Forking and moving are for the conversation's owner.
- Editions: Desktop and Server

Each conversation stays with the CLI that started it. To switch agents, open a linked conversation and choose how much of the original thread to carry over. You can also fork from a message, reference another conversation or move a thread to a different project.

![Handoff from Claude Code with Codex selected and a context budget of 16k tokens](https://usesillage.dev/screenshots/handoff-light.webp)

## Continue in another CLI

For example, ask Codex to review a change Claude Code just made, or pick up the work when Claude Code hits its limit.

1. Open the conversation and click **Continue in another CLI...** in the header's **More** menu (in the header itself if you keep it in view).
2. Under **Continue with**, pick a CLI. The one in use is not offered.
3. Pick its **Model** and, if you have several, its **Account**.
4. Under **Context carried over**, keep the default budget of 16k tokens or choose 8k, 32k or 64k.
5. Click the "Continue with …" button, which names the chosen CLI.

The new conversation opens in the same worktree, on the same card and topic. It shows **Ready to continue** with the **Transferred context**: click **Continue with this context** to let the agent pick up from there, or write your next request in the composer. Your request is never shortened and becomes the first message of the thread.

A linked machine needs write access for a handoff or a fork. Both conversations and both CLIs stay on that machine. In the remote view of an empty continuation, the budget and a link to the original conversation replace the full instruction block. You can only reopen the source while the link can still read it in the same project.

### What the next agent receives

The agent does not get a summary. It receives a selection of the old thread, in full text, with roles, in this priority order:

1. the original request;
2. the latest exchanges, working backward without skipping messages (interrupted turns are marked as partial);
3. the tool calls inside that window, most recent first, with long inputs and outputs truncated.

What does not fit is replaced by a reference saying which messages are missing, and the agent can read them back with the Sillage MCP server's `read_conversation` tool. Reasoning, attachments and each CLI's native tool state are not transferred. The budget is counted conservatively, one token per byte, so a larger budget leaves less room for the work ahead.

The block stays in the new conversation's instructions for its whole life. **Session details**, in the header's **More** menu, shows the exact text under **Context carried over from the source**, with a chip that links back to the source.

Project memory is shared between CLIs and can contradict the transferred thread when an earlier session wrote something else: the agent is told the continued thread takes precedence.

## Fork from a message

A fork starts a new conversation with the same CLI that continues the history up to the message before the one you chose.

1. Point at one of your messages and click **Fork**.
2. Read the confirmation (**Fork from this message?**) and click **Fork**.

The original is untouched. The chosen message comes back in the branch's composer so you can rephrase it. The branch keeps the card and is titled like the original with "(branche)" added. For Claude Code, Codex, OpenCode and Grok Build the fork is native: the CLI branches its own session. Antigravity and Copilot have no native fork, so the branch starts a new session that receives the history as portable context, as in a handoff. The same holds for a conversation that was moved to another project.

## Reference another conversation

Type `@@` in the composer to search sessions by title, agent or id. Pick one with <kbd>Enter</kbd> or <kbd>Tab</kbd>: the field shows its title, tinted, with the session's details on hover, and the agent receives a `session:` reference. The title goes as one piece: <kbd>Backspace</kbd> removes it whole. The sent message shows it as a link with a preview. Archived sessions appear once you type a search. In a project conversation, the **+** menu (**Add to message**) also offers **Session**. **Copy reference** in a session's menu copies its reference to paste anywhere, and a pasted Sillage conversation address works too.

References in your messages and in the agent's replies show the session's title, agent and state, and open the original thread. An agent receiving a reference can read that conversation through its Sillage tools.

In a project, the picker offers **Sessions in this project**. If the project has **Act on my other projects** turned on (**Project settings › Agents**), it offers **Sessions of your projects** instead, and references to those projects work. In a personal discussion it lists all the sessions you can read. A session you cannot read shows **Session unavailable**.

## Move a conversation to another project

Use it when a session was started in the wrong project.

1. Click **Move to another project** in the header's **More** menu.
2. Choose the **Destination project** (any project you own or that is shared, unless archived) and click **Move session**.

The conversation keeps its id, title, history, attachments and favorite mark, and its old link still opens it. If the agent is working, the move waits for the turn and background work to end. The next message starts a new native thread in the destination folder, with that project's instructions, memory, skills and MCP servers; the agent receives selected past messages and can reread the rest. Files and project memory are not moved. The card, topic and worktree are detached, and earlier revert points no longer apply. Moving into a shared project makes the conversation readable to its members (**This project is shared: its members will be able to read this conversation.**).

Only the owner can move a conversation. Scheduled runs, benchmark runs and the welcome conversation cannot move. For a [personal discussion](personal-discussions.md), use **Move to a project** or **Create a project**. An agent can move the same conversation with `move_session` once you identify the destination.
