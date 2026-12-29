# Use terminals and project actions

> Open shells beside the conversation, and save recurring commands (tests, dev servers, scripts) as project actions you run in one click, including ones agents propose for your review.

- Where: **The panel › Terminals**
- Where: **The panel › Actions**
- Where: **Actions** (address in Sillage `/p/:project/c/new`)
- Where: **The palette**
- Who: Anyone who can open the project, including members of a shared project, uses terminals and creates, edits, runs and deletes actions. An action an agent wrote must be approved before it runs.
- Editions: Desktop and Server

The panel has a shell for manual checks, and a list of project actions: named commands you launch with a button instead of retyping them. Both work in the folder of the conversation, a worktree included, or in the project folder when you are outside a conversation.

## Open a terminal

1. Open the panel's **Terminals** tab.
2. Click **New terminal**. A shell opens in the conversation's working folder, or in the project folder from a project view.
3. Type in it. The tab names where the shell is and follows your `cd`: **workspace** for the project folder, otherwise the directory's name (a worktree shows its own).

A terminal keeps running when you close the panel, switch tab or leave the page. A green dot on the tab means the shell is alive, grey that it ended, red that it ended with an error code. A ring around the dot marks output you have not seen yet, and a bell a terminal that rang while you looked elsewhere. Double-click a tab to rename it, drag it to move it, and close it with its cross (a project action still running asks first). On a touch screen, hold a tab to rename or close it or copy its path, and move from there to drag it. The order is the project's, the same on every device.

- A project holds at most 6 terminals. They belong to the project: everyone who can open it sees them, and they are the same on every device.
- Windows terminals open PowerShell, preferring PowerShell 7 when installed.

> [!NOTE]
> A terminal is a real shell on the host under the Sillage account. On Server, members of a shared project can use it as well.

## Work in a terminal

- Select text to copy it (or <kbd>Ctrl</kbd> + <kbd>Shift</kbd> + <kbd>C</kbd>), paste with <kbd>Ctrl</kbd> + <kbd>V</kbd> or right-click, interrupt with <kbd>Ctrl</kbd> + <kbd>C</kbd>. **Terminal shortcuts**, in the **More** menu, recalls these keys. From the keyboard, <kbd>Shift</kbd> + <kbd>F6</kbd> leaves the terminal: <kbd>Tab</kbd> and <kbd>F6</kbd> go to the shell.
- **Search** (<kbd>Ctrl</kbd> + <kbd>Shift</kbd> + <kbd>F</kbd>) searches the history: <kbd>Enter</kbd> goes to the next match, <kbd>Shift</kbd> + <kbd>Enter</kbd> to the previous one.
- **Larger text** and **Smaller text** (<kbd>Ctrl</kbd> + <kbd>=</kbd> and <kbd>Ctrl</kbd> + <kbd>-</kbd>, <kbd>Ctrl</kbd> + <kbd>0</kbd> to reset) change the text size on this device.
- Click a `localhost` address a dev server prints: it opens in the [Preview](previews.md) tab, on that port and page. <kbd>Ctrl</kbd> + click (<kbd>Cmd</kbd> on macOS) opens it in a browser tab instead. Other links open in a new tab. On Server without a preview domain, `localhost` links open in a browser tab.
- Select an error and click **Send the selection to the agent**: it lands in the composer as a code block.
- On a touch screen, a tap opens the keyboard and a finger scrolls the history; **Back to the end** returns to the last line. Hold a word to select it: a bar offers **Copy**, **Paste**, **Select all** and **Send to the agent**.
- On a phone or tablet, a row of keys adds **Esc**, Tab, Ctrl (for the next key you type), Ctrl+C, the arrows, a few symbols, **Paste** and **Copy**.

## Connection, devices and restarts

- When the connection drops (a laptop waking up, a phone changing network), the terminal reconnects by itself and redraws its screen.
- A terminal open on two devices has one size. The device you type in sets it, and the other shows the same grid until you click into it or use the button in its corner.
- After Sillage restarts, a terminal that was running shows its last screen. **Relaunch here** starts a new shell in the same tab and folder, below that screen; an action's terminal offers **Run again**.
- A program that rings the terminal bell (for example `printf '\a'` at the end of a long build) while nobody looks at the terminal sends a notification to whoever opened it: a toast, or a push on Server. Turn it off with **Terminal bells** in [notification settings](activity-and-notifications.md).

## Let an agent read a terminal

Agents of the project can list the panel terminals and read what one shows, colors removed: ask "look at the error in my terminal" instead of pasting it. They cannot type into your terminals. These tools belong to **Actions and terminals** in [agent tools](agent-tools.md).

## Save an action

Actions belong to the project and show for everyone who sees it. A project holds up to 30.

1. Click the lightning button **Actions** in the conversation header (the board and new-conversation pages have it too), then **New action**. Or open the panel's **Actions** tab and click **New action**.
2. Give it a **Label** and choose the **Kind**:
   - **Task**: a command that finishes. It runs in a panel terminal and keeps its output and exit code.
   - **Service**: a command that keeps running, like a dev server. On Linux with systemd it runs in the background as a user unit, survives Sillage restarts and shows up under [services](services-and-resources.md); elsewhere it runs in a panel terminal.
3. Type the **Command**. Your login shell runs it (Git Bash on Windows), and nothing is written to the repository.
4. Optionally set a **Folder** (relative to the worktree, no `..`), a **Description** and, for a service, an **Address** shown as a link while it runs, where `{port}` becomes the port it listens on.
5. Click **Create**.

**More** on a row offers **Edit** and **Delete** (the button disappears for everyone; a service stops).

## Run an action

Run from any of:

- the **Actions** button in the header, whose badge counts running services: a click on one that runs shows its output, and a line of its own stops it;
- the panel's **Actions** tab;
- the command palette (**The palette**).

Each row has one main button that matches its state: **Run**, **Stop** for a running service, or a way to show the output of a running task. The row says where it stands: **Not run yet**, running with its listening ports, or how the last run ended. The list tells where it runs: **Runs in this conversation’s worktree.** or **Runs at the project root.**.

A launch leaves you where you are. When the run ends, a notice reports it (for example **Succeeded**, or the exit code) with a button to show the output; for a service, its notice offers to open the app once it listens.

While a service runs, a **Restart** button beside **Stop** restarts it in one click; under systemd, the menu also has **Follow the logs**. For a task, **Show the last output** reopens its terminal.

## Review an action an agent proposed

Agents can write actions when their work shows a command you will want again, and they can run actions and read the latest output. A command they wrote cannot run until you approve it, and if an agent later changes the command, folder or address, you are asked again.

1. A proposed action shows **To review**, and a dot on the lightning button and a count on the **Actions** tab tell you. The thread also mentions it.
2. Click **Review**.
3. Read the command, then click **Approve**.

Approval is not execution: after it, the action runs only when you, or an agent, launch it. An action you create yourself is approved already.
