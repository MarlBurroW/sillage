---
title: Work in a conversation
nav: Conversations
summary: Start a conversation with an agent, steer it or ask it a side question while it works, answer its requests, and keep, rename, archive or delete it.
who: Anyone who can open the project starts conversations in it. Only a conversation's owner writes to it; other members of a shared project read it.
editions: [desktop, server]
where: ["{{ui:shell.project.sessions}} | /p/:project/c/new", "{{ui:discussions.title}} | /discussions/new", "{{ui:composer.settings.title}}", "{{ui:settings.title > settings.section.files > files.outside.title}} | /settings/fichiers"]
keywords: [message queue, stop an agent, cancel, session, thread, chat, prompt, queue, steer, interrupt, side question, btw, aside, permissions, attachments, images, outputs, file links, archive, delete, rename, resume, journal]
features: [native-agents, persistent-sessions, queue-and-steer, media, side-question, open-with, codex-goals]
related: [composer-and-status-line, tool-activity, switch-agents, find-your-work, worktrees, personal-discussions]
---

A conversation is one session of one agent: Claude Code, Codex, OpenCode, Grok Build, Google Antigravity or GitHub Copilot CLI. Sillage runs the agent's own CLI with your account and tools, and keeps the whole thread in a journal on the host. You can close the browser, come back later or open the thread from another device: the replies and the tool activity are still there. The work continues as long as the host is awake and Sillage is running.

When a session you recently read finishes while you are elsewhere in Sillage, the list fetches the new replies without marking them read. If you open it during the update, the thread waits for the new messages. An unchanged session opens from the copy on this device. That copy also stays available offline.

![An agent asking for a permission in a conversation](screenshot:permission)

## Start a conversation

1. Open a project, then click {{ui:draft.title}} in its column (or press <kbd>Ctrl</kbd> <kbd>Shift</kbd> <kbd>O</kbd>, <kbd>Cmd</kbd> <kbd>Shift</kbd> <kbd>O</kbd> on a Mac). For a conversation outside any project, see [personal discussions](personal-discussions.md). The Sillage logo, at the top of the rail, opens {{ui:start.home}}: the same page for any of your projects, picked above the field.
2. Above the field, pick the agent, with the mouse or the arrow keys. Hover it (on a touch screen, rest a finger on it) for its version and when you last used it in this project. An agent whose CLI is missing carries a download icon: an administrator picks it to install it, or to stop seeing it with {{ui:agent.install.dismiss}}. On a phone, the button above the field that names the agent opens the same list.
3. Below the field, read how much of each account is already used, and pick the one the session starts on if you have several. See [agent accounts](agent-accounts.md).
4. With {{ui:worktree.select.label}}, the first button below the field, choose where the agent works (see below). It appears only when the project is a Git repository.
5. Optional: pick a topic beside it, or detach the card shown in the field when you came from the board.
6. Set the model, effort and permissions from the composer's chip and settings, then write your request and send it.

Nothing exists until you send the first message: leaving the page creates no empty conversation, and your text, the agent, the account and the options you chose are there when you come back. The first turn gives the conversation its title, or the card's title when it starts from a card. The new conversation takes its starting model and permissions from the project's defaults ({{ui:project.settings.title > project.section.agents}}) when it has some for that agent, otherwise from yours (the {{ui:cliSettings.tab.defaults}} tab of the CLI's page in {{ui:settings.title}}).

### Choose where it works

{{ui:worktree.select.label}} offers:

- {{ui:worktree.root.label}}: the project's own folder, on its current branch.
- An existing worktree, listed by name. It is marked {{ui:worktree.dirty}} when it holds changes.
- {{ui:worktree.new}}: type a {{ui:worktree.branch.label}} (an existing branch is reused as is), optionally the branch to start {{ui:worktree.branch.from}}, then click {{ui:worktree.create.action}}.

Starting from a board card writes in the field the sentence that hands it over, which you can change before you send it, and proposes the card's worktree when it has one. Otherwise the session starts in the project folder, and {{ui:worktree.new}} takes the name of the card. See [worktrees](worktrees.md).

### Resume a session started in a terminal

For Claude Code, OpenCode (2.x), Antigravity, Copilot and the [added agents](added-agents.md) that can list and reopen their sessions, a new conversation in the project folder offers {{ui:start.resume}} below the field. Search a session by its title, first message or branch, then click it to adopt it (on a phone, the list is in the agent's panel): Sillage copies nothing and the conversation continues the same session. Avoid using both at once. The button goes away when a worktree is chosen, or when the agent has no session in that folder.

## Send, queue and steer

Press <kbd>Enter</kbd> to send, <kbd>Shift</kbd> <kbd>Enter</kbd> for a new line. With the on-screen keyboard of a phone or a tablet, <kbd>Enter</kbd> adds a line and the button sends; pull the thread down or tap beside a message to put the keyboard away. While the agent works you can keep writing:

- **Queue**: click {{ui:composer.send.queue}} or press <kbd>Enter</kbd>. The message is kept on the server with its attachments and delivered once the turn ends, even after a restart. It appears under {{ui:queued.title}}.
- **Steer**: click {{ui:composer.steer.aria}} to send a message during the current turn. Your message appears in the thread right away, above the agent’s activity. When this button is available, <kbd>⌘</kbd> <kbd>Enter</kbd> on Mac or <kbd>Ctrl</kbd> <kbd>Enter</kbd> elsewhere does the same. For a message already in the queue, click {{ui:queued.steer}}.
- **Take back or remove**: on a queued message, {{ui:queued.edit}} puts it back in the composer, and {{ui:queued.remove}} drops it.
- **Interrupt**: click {{ui:composer.stop}} (the square to the left of the send controls below the message field), or press <kbd>Esc</kbd> twice; between the two, the line under the field says what the second one does. Your draft stays in the field.

Claude Code, Codex, OpenCode and Grok Build accept instructions during a turn. GitHub Copilot CLI supports steering from version 1.0.125. Older versions keep the message in the queue. With Google Antigravity, you can queue a message or interrupt the turn.

After a restart, a message whose delivery could not be confirmed shows {{ui:queued.uncertain}} (or {{ui:queued.held}}). Use {{ui:queued.resume}} or {{ui:queued.resend}} to deliver it; resending may make the agent act twice on the same request.

The same happens when the CLI stops answering. If it has not taken a message after 5 minutes, start included, Sillage stops it, says so in the thread and keeps the message in the queue; the next message starts a fresh CLI. A steer not acknowledged within 90 seconds stays in the queue the same way, and the turn goes on.

Your message appears right away, even while Sillage creates the conversation or loads its history. If sending takes a moment, {{ui:outbox.sending}} appears below the message. If creation fails, your first message and its attachments return to the composer.

In an existing conversation, if the server cannot be reached, it reads {{ui:outbox.waiting}} and leaves by itself when Sillage is back within ten minutes; past that, or when it is refused, it reads {{ui:outbox.failed}}, with {{ui:outbox.resend}} and {{ui:outbox.discard}}. If you are elsewhere by then, a notification says so and opens the conversation. What you have not sent yet stays in the composer when you close Sillage, on this device.

Press <kbd>↑</kbd> in an empty composer to recall your earlier messages, <kbd>↓</kbd> to go forward. Writing in an archived conversation unarchives it.

## Ask a side question

To ask « where are you at? » or « why this choice? » without interrupting the agent or adding to its conversation, click {{ui:conversation.aside.open}} in the header. A small panel opens above the composer: type the question and press <kbd>Enter</kbd>. The agent's CLI answers from what the session already knows, while a turn runs or between turns, and the answer stays in the panel: it never enters the thread, the CLI's own history or the context of the next turn. Ask follow-ups in the same panel. Each follow-up sends the last 20 answered exchanges, with excerpts of answers over 20,000 characters. You can still read and quote every answer in full. {{ui:conversation.aside.toComposer}} puts a question and its answer in the composer, as a quote you complete before sending. Closing the panel discards the exchanges.

- The question uses the session's model and quota, with the whole context as input. Codex and OpenCode count its tokens in the conversation's consumption; Claude Code counts them with the next turn; Grok Build does not report them.
- A session whose CLI is stopped is resumed to answer. One that has never run a turn has nothing to answer from yet.
- Claude Code, Codex, OpenCode (2.x) and Grok Build answer side questions. OpenCode 1.x, Google Antigravity and GitHub Copilot CLI offer no way to do it outside the thread, so the button is not shown for them.
- Only the conversation's owner can ask: the question spends their quota.

## Set a Codex goal

In your own Codex conversation, send a first message, then open {{ui:toolbar.more}} and choose {{ui:goal.title}}. You can also find it in the command palette. This requires Codex 0.172.0 or later and the {{ui:features.threadGoals}} switch. The switch starts on for developer and technical profiles.

1. Describe the result and set a total token budget if you want one. {{ui:goal.create}} saves the objective without starting any work.
2. Choose {{ui:goal.start}}. Without a budget, confirm that you want to proceed. Codex can now take turns without a new message, even if you leave the conversation. The current effort stays selected.
3. Follow the goal and its token count in the thread. {{ui:goal.pause}} prevents further autonomous turns. You can also pause it in the [Agents tab](tool-activity.md).
4. Open {{ui:goal.title}} again to resume, change the budget when resuming or clear an inactive goal. Clearing keeps the conversation and the usage history.

Codex checks the budget **after** each turn, so the last turn can exceed it. To continue, set a total higher than the tokens already spent or leave the field empty to remove the limit.

## Answer the agent

When the agent needs you, the conversation shows {{ui:signal.awaiting}} and the same request appears in Activity. See [activity and notifications](activity-and-notifications.md).

- **Permission**: a card titled "… is requesting a permission" shows the command or path. Click {{ui:permission.allow}}, {{ui:permission.allowSession}} or {{ui:permission.deny}}. {{ui:permission.allowSession}} appears only when the CLI can keep that approval for the rest of the session. When the CLI gives a reason, the card shows it under the title: Codex says why it asks again to rerun a command outside its sandbox, and GitHub Copilot CLI (1.0.128 or later, with {{ui:composer.copilotPermission.auto}} permissions) sums up what a long or chained shell command will do. For a file edit, Claude Code offers instead to accept every edit, which this card does not apply: to stop being asked, set {{ui:composer.setting.permission}} to {{ui:composer.permission.acceptEdits}} in {{ui:composer.settings.title}}.
- **Question**: choose an option or write your own answer, then send. Some questions do not pause the turn: you answer while the agent keeps working, and nothing is chosen for you. An answer you started waits while you look at another session, until you reload Sillage. {{ui:question.skip}} declines.
- **Plan**: for CLIs that submit plans (Claude Code and Grok Build), read the plan, then approve it, choosing how freely the agent may act ({{ui:plan.followUp.acceptEdits}} or {{ui:plan.followUp.ask}}), or {{ui:plan.review.continuePlanning}}.
- **Service input**: an MCP server may ask for information; answer or {{ui:request.decline}}.

With Codex's {{ui:composer.reviewer.autoReview}} (see [the composer](composer-and-status-line.md)), its reviewer decides instead of you. An action it denies shows in the thread with the command and the reviewer's reason. {{ui:codex.autoReview.allowOnce}} allows that exact action, once: Codex records your approval and the agent retries it, right away if the turn has ended. It is not a request, so the turn does not wait for it; once used, the button gives way to {{ui:codex.autoReview.allowed}}; it is disabled when the session has moved to another Codex thread.

Every request is a card built the same way: what is asked and why, the main answer first, the way out last, explanations behind the info icon. A coloured rim around a card means your answer is expected; it goes once you have answered, and what was decided stays in the thread as a line you can open.

Without the mouse: from an empty message field, <kbd>↑</kbd> goes to the request that waits, <kbd>1</kbd>, <kbd>2</kbd> or <kbd>3</kbd> picks an answer, and <kbd>Ctrl</kbd> <kbd>J</kbd> (<kbd>⌘</kbd> <kbd>J</kbd> on a Mac) opens the next session that waits for you.

Only the owner of a conversation can decide. Other members see the request without the rim, and {{ui:request.ownerOnly}}.

## Attach files, images and media

Choose {{ui:composer.insert.trigger > composer.attach.label}} from the **+** button (the paperclip in the simple composer), drop files on the conversation ({{ui:conversation.drop.attach}}), or paste images. A message takes up to 5 attachments of 20 MB each. A long paste (40 lines or 4,000 characters) becomes a text attachment; {{ui:composer.paste.inline}} turns it back into text.

Images in the thread open in a viewer with zoom, rotation, {{ui:image.copy}} and {{ui:image.download}}. Audio and video attachments play inline.

### Files the agent makes for you

Each conversation has an outputs folder outside every repository, where its agent puts what it makes for you that does not belong in the project: screenshots, renders, exports, generated files, reports. It lasts as long as the conversation. An HTML mockup the agent makes there can show live in its answer: see [mockups in the thread](previews.md#see-a-mockup-in-the-thread).

When the agent shows a local image in a reply, you can compare versions even if it reuses the same filename. Open either image to see that version again, including after reopening the conversation. A file link still opens the current file.

Sillage keeps copies from the outputs folder, the working directory and linked worktrees as the agent finishes each message (up to 20 MiB per image and 40 MiB in total per message). Where no copy exists, including for older replies and files elsewhere, the thread loads the current file if available.

A file path the agent cites becomes a link: click it to open the file in the panel, where you can read, copy, edit or download it. When the path carries a line (`src/app.ts:42`) or a range (`src/app.ts:42-60`), the editor opens there with those lines selected. Hover such a link to preview those lines without opening the panel; on a phone, a tap shows the preview and its button opens the editor. A range written alone on its own line shows those lines in the thread, as they stood at the end of the turn; {{ui:code.excerpt.modified}} means the file has changed since, and {{ui:code.excerpt.live}} means the turn had no capture (a folder outside Git), so the lines come from the file as it is now. Paths in the project, its folders and the outputs folder always open. Files elsewhere on the machine open too, unless an admin turned off {{ui:files.outside.title}} in {{ui:settings.title}} › {{ui:settings.section.files}}; the agent knows that setting and tells you about it when a file cannot open.

On a local desktop, click a PDF, Word, PowerPoint or Excel link to see {{ui:openWith.label}}. Press Enter to open it in {{ui:openWith.sillage}} or choose an application. On macOS, the default app comes first in the list of applications and you can also choose {{ui:openWith.revealFinder}}. Windows offers {{ui:openWith.systemDefault}} and {{ui:native.revealExplorer}}. Linux offers {{ui:openWith.systemDefault}} when a graphical session and `xdg-open` are available. When you connect remotely, the link opens directly in the panel.

In the Desktop app, a link to a Stream Deck plugin or a ZIP archive shows the actual file name. Choose {{ui:native.open}} to hand it to the application associated with that format, or [find the file on disk](files-editor-git.md#find-a-file-on-your-computer). A link to an executable such as an `.exe` shows its location without running it. A folder link opens the folder.

## Keep your conversations tidy

In a project's column, point at a conversation and click the `…` button ({{ui:shell.conversation.actions}}), or right-click it. On a touch screen, hold a finger on it:

- {{ui:shell.rename}}, or double-click the title. A name you set is never replaced by the agent's suggestion.
- {{ui:shell.conversation.favorite}}, to find it under {{ui:shell.favorites.heading}} in Activity.
- {{ui:sessionRef.copy}}: copies a `session:` reference to paste in a message or a card. It stays valid after a rename or an archive.
- {{ui:shell.topics.moveTo}}, to file it under a topic. See [topics](topics.md).
- {{ui:shell.conversation.archive}}: the conversation leaves the list and moves under the "Archived" fold at the bottom of the column. Archiving also removes its revert points.
- {{ui:shell.delete}}: removes the conversation after a confirmation. For a personal discussion, its folder and your personal memory are kept.

Only the owner can rename, archive or delete. Other members of a shared project can open the conversation read-only ({{ui:composer.placeholder.readonly}}).

An administrator can also have inactive conversations archived on a schedule, in {{ui:settings.title > settings.section.archiving}}: a conversation is filed only once its owner has read it through, and never while it is running, waiting for an answer or still carrying background work. See [storage-and-backup](storage-and-backup.md#archive-conversations).

## What the header offers

The bar at the top of a conversation names its project, its branch and its card; a click on one opens it. When the session works in a worktree, it also carries {{ui:review.launch.action}}, {{ui:git.changes.title}} with their number, the pull request and, once the branch is merged, {{ui:worktrees.clean}}. On a wide screen, the state of the worktree is written next to the branch: see [worktrees](worktrees.md). It keeps in view {{ui:conversation.search}}, {{ui:conversation.aside.open}} (see [above](#ask-a-side-question)), the link to a card, the actions launcher and the focus mode button. A personal discussion has {{ui:discussions.project.create}} instead of the project buttons. Its {{ui:toolbar.more}} menu holds {{ui:conversation.meta.details}}, {{ui:conversation.usage.title}}, instructions, {{ui:conversation.compact.action}} for CLIs that support it (only between turns), {{ui:export.title}} for the owner (see [export and share](export-and-share.md)), {{ui:conversation.handoff.menu}} and {{ui:conversation.move.title}} (see [switch agents](switch-agents.md)). You choose which buttons stay in view: see [the interface](interface-tour.md#choose-what-stays-in-view). The panel button opens the side panel beside the thread.

> [!NOTE]
> Settings changed during a turn that need a restart apply when the turn ends; the line {{ui:signal.pending}} says so.
