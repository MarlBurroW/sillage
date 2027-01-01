---
title: Switch agents, fork and link conversations
nav: Handoff and forks
summary: Continue a conversation in another CLI, fork it from an earlier message, reference one conversation from another, or move it to another project.
who: Anyone who can read a conversation can continue it in another CLI or copy its reference; the new conversation is theirs. Forking and moving are for the conversation's owner.
editions: [desktop, server]
where: ["{{ui:toolbar.more > conversation.handoff.menu}}", "{{ui:toolbar.more > conversation.move.title}}", "{{ui:message.fork.action}}", "{{ui:composer.insert.trigger > composer.insert.session}}"]
keywords: [hand over, switch from Claude to Codex, handoff, continue, another CLI, claude to codex, branch, fork, context, transfer, @@, session reference, move project]
features: [handoff, session-references]
related: [conversations, agent-accounts, projects, personal-discussions, coordinate-sessions]
---

Each conversation stays with the CLI that started it. To switch agents, open a linked conversation and choose how much of the original thread to carry over. You can also fork from a message, reference another conversation or move a thread to a different project.

![Handoff from Claude Code with Codex selected and a context budget of 16k tokens](screenshot:handoff)

## Continue in another CLI

For example, ask Codex to review a change Claude Code just made, or pick up the work when Claude Code hits its limit.

1. Open the conversation and click {{ui:conversation.handoff.menu}} in the header's {{ui:toolbar.more}} menu (in the header itself if you keep it in view).
2. Under {{ui:conversation.handoff.agent}}, pick a CLI. The one in use is not offered.
3. Pick its {{ui:composer.setting.model}} and, if you have several, its {{ui:draft.account.legend}}.
4. Under {{ui:conversation.handoff.budget.label}}, keep the default budget of 16k tokens or choose 8k, 32k or 64k.
5. Click the "Continue with …" button, which names the chosen CLI.

The new conversation opens in the same worktree, on the same card and topic. It shows {{ui:conversation.continuation.ready}} with the {{ui:conversation.continuation.context}}: click {{ui:conversation.continuation.start}} to let the agent pick up from there, or write your next request in the composer. Your request is never shortened and becomes the first message of the thread.

A linked machine needs write access for a handoff or a fork. Both conversations and both CLIs stay on that machine. In the remote view of an empty continuation, the budget and a link to the original conversation replace the full instruction block. You can only reopen the source while the link can still read it in the same project.

### What the next agent receives

The agent does not get a summary. It receives a selection of the old thread, in full text, with roles, in this priority order:

1. the original request;
2. the latest exchanges, working backward without skipping messages (interrupted turns are marked as partial);
3. the tool calls inside that window, most recent first, with long inputs and outputs truncated.

What does not fit is replaced by a reference saying which messages are missing, and the agent can read them back with the Sillage MCP server's `read_conversation` tool. Reasoning, attachments and each CLI's native tool state are not transferred. The budget is counted conservatively, one token per byte, so a larger budget leaves less room for the work ahead.

The block stays in the new conversation's instructions for its whole life. {{ui:conversation.meta.details}}, in the header's {{ui:toolbar.more}} menu, shows the exact text under {{ui:conversation.meta.handoff}}, with a chip that links back to the source.

Project memory is shared between CLIs and can contradict the transferred thread when an earlier session wrote something else: the agent is told the continued thread takes precedence.

## Fork from a message

A fork starts a new conversation with the same CLI that continues the history up to the message before the one you chose.

1. Point at one of your messages and click {{ui:message.fork.action}}.
2. Read the confirmation ({{ui:conversation.fork.confirm.title}}) and click {{ui:conversation.fork.confirm.action}}.

The original is untouched. The chosen message comes back in the branch's composer so you can rephrase it. The branch keeps the card and is titled like the original with "(branche)" added. For Claude Code, Codex, OpenCode and Grok Build the fork is native: the CLI branches its own session. Antigravity and Copilot have no native fork, so the branch starts a new session that receives the history as portable context, as in a handoff. The same holds for a conversation that was moved to another project.

## Reference another conversation

Type `@@` in the composer to search sessions by title, agent or id. Pick one with <kbd>Enter</kbd> or <kbd>Tab</kbd>: the field shows its title, tinted, with the session's details on hover, and the agent receives a `session:` reference. The title goes as one piece: <kbd>Backspace</kbd> removes it whole. The sent message shows it as a link with a preview. Archived sessions appear once you type a search. In a project conversation, the **+** menu ({{ui:composer.insert.trigger}}) also offers {{ui:composer.insert.session}}. {{ui:sessionRef.copy}} in a session's menu copies its reference to paste anywhere, and a pasted Sillage conversation address works too.

References in your messages and in the agent's replies show the session's title, agent and state, and open the original thread. An agent receiving a reference can read that conversation through its Sillage tools.

In a project, the picker offers {{ui:sessionRef.picker}}. If the project has {{ui:project.settings.crossProjects}} turned on ({{ui:project.settings.title > project.section.agents}}), it offers {{ui:sessionRef.picker.all}} instead, and references to those projects work. In a personal discussion it lists all the sessions you can read. A session you cannot read shows {{ui:sessionRef.unavailable}}.

## Move a conversation to another project

Use it when a session was started in the wrong project.

1. Click {{ui:conversation.move.title}} in the header's {{ui:toolbar.more}} menu.
2. Choose the {{ui:conversation.move.project}} (any project you own or that is shared, unless archived) and click {{ui:conversation.move.action}}.

The conversation keeps its id, title, history, attachments and favorite mark, and its old link still opens it. If the agent is working, the move waits for the turn and background work to end. The next message starts a new native thread in the destination folder, with that project's instructions, memory, skills and MCP servers; the agent receives selected past messages and can reread the rest. Files and project memory are not moved. The card, topic and worktree are detached, and earlier revert points no longer apply. Moving into a shared project makes the conversation readable to its members ({{ui:conversation.move.shared}}).

Only the owner can move a conversation. Scheduled runs, benchmark runs and the welcome conversation cannot move. For a [personal discussion](personal-discussions.md), use {{ui:discussions.project.move}} or {{ui:discussions.project.create}}. An agent can move the same conversation with `move_session` once you identify the destination.
