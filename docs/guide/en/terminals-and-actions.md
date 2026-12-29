---
title: Use terminals and project actions
nav: Terminals and actions
summary: Open shells beside the conversation, and save recurring commands (tests, dev servers, scripts) as project actions you run in one click, including ones agents propose for your review.
who: Anyone who can open the project, including members of a shared project, uses terminals and creates, edits, runs and deletes actions. An action an agent wrote must be approved before it runs.
editions: [desktop, server]
where: ["{{ui:tour.step.panel.title > panel.tab.terminals}}", "{{ui:tour.step.panel.title > panel.tab.actions}}", "{{ui:actions.launcher.label}} | /p/:project/c/new", "{{ui:tour.step.palette.title}}"]
keywords: [shell, console, pty, powershell, test, dev server, script, button, systemd, logs, run, service, task, approve, review, command palette, search, zoom, rename, bell, reconnect, localhost, phone keys, read_terminal]
features: [terminals, project-actions]
related: [files-editor-git, worktrees, previews, services-and-resources, agent-tools, projects, activity-and-notifications]
---

The panel has a shell for manual checks, and a list of project actions: named commands you launch with a button instead of retyping them. Both work in the folder of the conversation, a worktree included, or in the project folder when you are outside a conversation.

## Open a terminal

1. Open the panel's {{ui:panel.tab.terminals}} tab.
2. Click {{ui:terminal.new}}. A shell opens in the conversation's working folder, or in the project folder from a project view.
3. Type in it. The tab names where the shell is and follows your `cd`: {{ui:terminal.dir.workspace}} for the project folder, otherwise the directory's name (a worktree shows its own).

A terminal keeps running when you close the panel, switch tab or leave the page. A green dot on the tab means the shell is alive, grey that it ended, red that it ended with an error code. A ring around the dot marks output you have not seen yet, and a bell a terminal that rang while you looked elsewhere. Double-click a tab to rename it, drag it to move it, and close it with its cross (a project action still running asks first). On a touch screen, hold a tab to rename or close it or copy its path, and move from there to drag it. The order is the project's, the same on every device.

- A project holds at most 6 terminals. They belong to the project: everyone who can open it sees them, and they are the same on every device.
- Windows terminals open PowerShell, preferring PowerShell 7 when installed.

> [!NOTE]
> A terminal is a real shell on the host under the Sillage account. On Server, members of a shared project can use it as well.

## Work in a terminal

- Select text to copy it (or <kbd>Ctrl</kbd> + <kbd>Shift</kbd> + <kbd>C</kbd>), paste with <kbd>Ctrl</kbd> + <kbd>V</kbd> or right-click, interrupt with <kbd>Ctrl</kbd> + <kbd>C</kbd>. {{ui:terminal.shortcuts.label}}, in the {{ui:toolbar.more}} menu, recalls these keys. From the keyboard, <kbd>Shift</kbd> + <kbd>F6</kbd> leaves the terminal: <kbd>Tab</kbd> and <kbd>F6</kbd> go to the shell.
- {{ui:terminal.search.open}} (<kbd>Ctrl</kbd> + <kbd>Shift</kbd> + <kbd>F</kbd>) searches the history: <kbd>Enter</kbd> goes to the next match, <kbd>Shift</kbd> + <kbd>Enter</kbd> to the previous one.
- {{ui:terminal.zoom.in}} and {{ui:terminal.zoom.out}} (<kbd>Ctrl</kbd> + <kbd>=</kbd> and <kbd>Ctrl</kbd> + <kbd>-</kbd>, <kbd>Ctrl</kbd> + <kbd>0</kbd> to reset) change the text size on this device.
- Click a `localhost` address a dev server prints: it opens in the [Preview](previews.md) tab, on that port and page. <kbd>Ctrl</kbd> + click (<kbd>Cmd</kbd> on macOS) opens it in a browser tab instead. Other links open in a new tab. On Server without a preview domain, `localhost` links open in a browser tab.
- Select an error and click {{ui:terminal.sendSelection}}: it lands in the composer as a code block.
- On a touch screen, a tap opens the keyboard and a finger scrolls the history; {{ui:terminal.toEnd}} returns to the last line. Hold a word to select it: a bar offers {{ui:terminal.view.copy.action}}, {{ui:terminal.view.paste.action}}, {{ui:terminal.selection.all}} and {{ui:terminal.selection.send}}.
- On a phone or tablet, a row of keys adds {{ui:terminal.view.key.escape}}, Tab, Ctrl (for the next key you type), Ctrl+C, the arrows, a few symbols, {{ui:terminal.view.paste.action}} and {{ui:terminal.view.copy.action}}.

## Connection, devices and restarts

- When the connection drops (a laptop waking up, a phone changing network), the terminal reconnects by itself and redraws its screen.
- A terminal open on two devices has one size. The device you type in sets it, and the other shows the same grid until you click into it or use the button in its corner.
- After Sillage restarts, a terminal that was running shows its last screen. {{ui:terminal.relaunch}} starts a new shell in the same tab and folder, below that screen; an action's terminal offers {{ui:terminal.relaunchAction}}.
- A program that rings the terminal bell (for example `printf '\a'` at the end of a long build) while nobody looks at the terminal sends a notification to whoever opened it: a toast, or a push on Server. Turn it off with {{ui:push.prefs.terminal}} in [notification settings](activity-and-notifications.md).

## Let an agent read a terminal

Agents of the project can list the panel terminals and read what one shows, colors removed: ask "look at the error in my terminal" instead of pasting it. They cannot type into your terminals. These tools belong to {{ui:agentTools.family.actions}} in [agent tools](agent-tools.md).

## Save an action

Actions belong to the project and show for everyone who sees it. A project holds up to 30.

1. Click the lightning button {{ui:actions.launcher.label}} in the conversation header (the board and new-conversation pages have it too), then {{ui:actions.new}}. Or open the panel's {{ui:panel.tab.actions}} tab and click {{ui:actions.new}}.
2. Give it a {{ui:actions.form.label}} and choose the {{ui:actions.form.kind}}:
   - {{ui:actions.kind.task}}: a command that finishes. It runs in a panel terminal and keeps its output and exit code.
   - {{ui:actions.kind.service}}: a command that keeps running, like a dev server. On Linux with systemd it runs in the background as a user unit, survives Sillage restarts and shows up under [services](services-and-resources.md); elsewhere it runs in a panel terminal.
3. Type the {{ui:actions.form.command}}. Your login shell runs it (Git Bash on Windows), and nothing is written to the repository.
4. Optionally set a {{ui:actions.form.subdir}} (relative to the worktree, no `..`), a {{ui:actions.form.description}} and, for a service, an {{ui:actions.form.url}} shown as a link while it runs, where `{port}` becomes the port it listens on.
5. Click {{ui:actions.form.create}}.

{{ui:actions.more}} on a row offers {{ui:actions.edit}} and {{ui:actions.delete}} (the button disappears for everyone; a service stops).

## Run an action

Run from any of:

- the {{ui:actions.launcher.label}} button in the header, whose badge counts running services: a click on one that runs shows its output, and a line of its own stops it;
- the panel's {{ui:panel.tab.actions}} tab;
- the command palette ({{ui:tour.step.palette.title}}).

Each row has one main button that matches its state: {{ui:actions.run}}, {{ui:actions.stop}} for a running service, or a way to show the output of a running task. The row says where it stands: {{ui:actions.state.neverRun}}, running with its listening ports, or how the last run ended. The list tells where it runs: {{ui:actions.where.worktree}} or {{ui:actions.where.root}}.

A launch leaves you where you are. When the run ends, a notice reports it (for example {{ui:actions.notice.succeeded}}, or the exit code) with a button to show the output; for a service, its notice offers to open the app once it listens.

While a service runs, a {{ui:actions.restart}} button beside {{ui:actions.stop}} restarts it in one click; under systemd, the menu also has {{ui:actions.logs}}. For a task, {{ui:actions.showOutput}} reopens its terminal.

## Review an action an agent proposed

Agents can write actions when their work shows a command you will want again, and they can run actions and read the latest output. A command they wrote cannot run until you approve it, and if an agent later changes the command, folder or address, you are asked again.

1. A proposed action shows {{ui:actions.badge.proposed}}, and a dot on the lightning button and a count on the {{ui:panel.tab.actions}} tab tell you. The thread also mentions it.
2. Click {{ui:actions.review}}.
3. Read the command, then click {{ui:actions.review.confirm}}.

Approval is not execution: after it, the action runs only when you, or an agent, launch it. An action you create yourself is approved already.
