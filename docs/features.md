# Feature reference

[Back to the overview](../README.md) · [Get started](../README.md#server-or-desktop)

This guide covers the details behind the [main features](../README.md#what-you-can-do).
Features that need remote access, push notifications or incoming webhooks use
Sillage Server. The [desktop guide](desktop.md#what-differs-from-sillage-server)
explains the differences.

## Exporting and sharing conversations

The conversation owner can open **Export and share** from the conversation's
action bar. Preparation freezes the current journal: later replies do not change
the export. Choose a first and last message, exclude individual items, and edit
the page title, introduction and optional pseudonym. The selection counter includes
all pages, even while searching. Search filters the chooser without changing the
export. On phones, presentation and tool settings fold away above the selection.

Tools default to an activity summary without their arguments, results or paths.
You can hide them, include inputs and outputs independently, or override the
setting for a particular call. Reasoning, internal events and binary attachments
are excluded. Local images are opt-in and each selected image needs visual review;
remote images are never fetched. Image pixels and embedded metadata are not scanned.

Secretlint and local rules scan the selected text for credentials, email addresses,
IP addresses and personal paths. Findings are masked by default. Review individual
findings or identical occurrences together. Separate tabs show detected values,
all text and images awaiting review. Select text to add a manual mask, or enter a
literal word or phrase to mask every occurrence in the selected content.
Going back preserves review choices; a new analysis retains choices only for
unchanged fields. Images already reviewed remain approved when still selected.
Detection is not exhaustive; review the final preview before sharing.

The preview, HTML download and public page use the same artifact. It works offline,
includes its styles and selected images, and runs no JavaScript. Excluded data is
absent from the file. Enlarge the preview inside the dialog for reading on a phone.
Exports are limited to 50 MiB; preparation expires after an hour.

Both editions can download HTML. **Server** additionally offers anonymous public
links when its public URL is configured in Settings. Links expire after 30 days by
default, with a custom date or no expiration available. **Shared links** lists the
session's published copies and lets the owner revoke them. A published copy is
immutable: export again to share changes. Archiving preserves links; deleting the
session invalidates them. Revocation cannot remove files readers already downloaded.

HTML artifacts are stored under the instance data directory in
`conversation-exports/`, outside the frontend directory. Public pages are served
at `/s/:token`, without authentication, with sandboxing, no indexing and no caching.
The periodic cleanup removes expired, revoked and orphaned files.

## Working with your agents

- **Phone and computer.** Pin the places you visit most in the bottom bar of a
  phone. Hold the new conversation button to start a discussion or create a
  project. On a computer, use the keyboard to move through a list in the column
  and open an item beside it. [Find your way around](guide/en/interface-tour.md).
- **From a discussion to a project.** Move a personal discussion to a new or
  existing project with its history, attachments and link. Members of a shared
  project can then read the whole thread. To share only a brief, create a
  project with a separate session. [Where files go](guide/en/personal-discussions.md).
- **Sessions that outlive the client.** The event journal on the server is the
  source of truth, not the browser: close the browser mid-turn and reopen on a
  phone through your configured remote connection. While the host stays awake and
  Sillage is running, the agent keeps working and the thread replays as it happened.
  Sillage Desktop opens itself to your own devices through Tailscale from
  **Settings › Remote access**, with no password to type on them.
  [Desktop remote access](desktop.md#remote-access).
- **A session wall.** Follow several sessions side by side on one screen. The
  Activity list sits beside it: a heading fills the wall with what waits on you,
  what is working or what is unread. Click a session and it grows to the foreground,
  a complete conversation with its composer, then goes back to its place. Save
  the views you come back to by picking filters, or with a GitHub-style query.
  Choose the details on the cards and whether to show the project logo.
- **A queue, and steering.** A sent message appears in the thread immediately.
  While a turn runs, queue a message on the server or send it straight into
  the turn if the agent supports steering. You can withdraw a queued message.
- **One grammar for every CLI.** Claude Code, Codex, OpenCode, Grok Build, Google Antigravity and GitHub Copilot CLI are translated
  into a single event schema, so history, search, the board and the panel behave the
  same way whichever one ran the conversation.
- **Agents beyond the six.** An administrator adds any agent that speaks the Agent
  Client Protocol, from its public registry or by its command (Settings › Other agents).
  It is then offered for conversations, cards, scheduled tasks and benchmarks, with the
  models and modes it announces. Sillage offers only what the agent says it can do, and
  does not count its tokens. All accounts share the agent's sign-in. Back up
  before using one for the first time. Older versions through 0.63.1 can no
  longer display several lists after that. [Adding and testing agents](guide/en/added-agents.md).
- **Pull requests across repositories.** Read GitHub.com checks and comments,
  leave remarks on lines and submit one review. Link a card or give an agent
  a worktree to test the change. [Review a pull request](guide/en/review-pull-requests.md).
- **Guided reviews.** Choose a built-in CLI to take you through the changes
  from a turn, a worktree or a project's pull request. Read the actual diff,
  add remarks and check what the guide skipped. The guide uses the selected
  account's quota. [Review a change](guide/en/files-editor-git.md).
- **The repository, one panel away.** File explorer, editor, diffs, a branch graph
  and terminals, beside the conversation that changed them. Stage changes, commit,
  manage branches and remotes, or copy and move several files at once. The commit
  history draws its branches and merges as a graph, over the current branch or all
  of them, with a diff inspector for each commit. The file tree stays fast in large
  workspaces, searches file names and contents, and shows symlinks; open files follow
  what agents write to disk and compare an unsaved draft with the disk version.
  Images that agents read or produce open in a viewer with zoom, rotation, copy and
  download. The file explorer also supports zoom. In Desktop you can open a file
  in its own application or reveal it on disk. Markdown images also resolve in
  worktrees linked after the conversation started. The journal keeps a copy
  of local Markdown images when an agent finishes
  a message, so replacing a file preserves earlier iterations in the thread and exports.
  The outputs folder, cwd and linked worktrees qualify, up to 20 MiB per image and
  40 MiB per completion. Other images use the live file with a distinct URL per message.
  Each conversation has an outputs folder outside every repository
  (`conversation-outputs/<id>` in the data directory, `$SILLAGE_OUTPUT_DIR` for its
  agent): screenshots, exports and generated files the agent makes for the user go
  there instead of into the project, and stay as long as the conversation. File paths
  cited in the thread open in the panel, outputs and files outside the project
  included, unless an admin turns off "Files outside projects" (Settings › Files). Audio and video attachments play in the
  conversation and on the board.
- **What each turn changed, and a way back.** With turn checkpoints enabled on a
  project, Sillage captures the workspace before and after every turn in hidden git
  refs. Each turn lists the files it changed, opens them as a diff, and can be
  reverted: the files go back to their state before the turn, commits made during
  it stay as uncommitted changes, and you can fork the conversation from before
  that turn at the same time.
- **Git and GitHub access for agents.** A GitHub token connected in Sillage reaches
  the agent's own commands, whatever way the project was created. `git` asks Sillage's
  credential helper after the repository's and the user's own helpers, and gets the
  token at the time it asks, so a session opened before the connection pushes at
  once. `gh` gets it as `GH_TOKEN` when its session starts, unless the server's
  environment or a `gh auth login` on the machine already signs it in. GitHub Copilot
  sessions never receive it, since Copilot would take it for its own sign-in.
- **Project actions.** Save a test command, a dev server or a debug script as a
  button, available from the project header, the workspace panel and the command
  palette. Tasks keep their output and exit code; services run as persistent user
  units on Linux with systemd, with a terminal fallback elsewhere. A launch keeps
  you where you are: the button shows the run's state and a notice reports how it
  ended, with its output one click away. Agents can propose actions for you to
  review before their first launch from the interface, and read the output of the
  latest run, yours included. Selecting a running service in Actions opens
  its output. Stopping it takes a separate click.
  Definitions stay in Sillage, without adding files to your repository.
- **Worktrees, followed to the end.** Start a conversation on the project root, on
  an existing worktree, or on a branch Sillage creates for it. The project page lists
  every tree git knows, including those created from a shell, compared with the
  default branch, in two tabs: *in progress* (uncommitted work, commits to merge, a
  fresh tree) and *done* (merged, leftovers, or folder missing), with the sessions
  working there. The sidebar shows each conversation's branch and state.
  Delivery is checked against both the local default branch and its fetched origin ref.
  Origin is refreshed in the background at most every two minutes while worktrees are
  consulted, without pulling or changing local branches. A GitHub-linked board also
  supplies PR state, link and checks. A merged PR proves delivery only for its exact
  head commit and the default target branch; later commits and uncommitted files
  remain visible. This also recognizes squash merges after subsequent edits on main.
  Unavailable forge metadata falls back to Git. Server and Desktop share this behavior.
  Cleaning up a tree is one action that first says what would be lost.
  **Clean up all**, in the *done* tab, removes every merged or missing tree in one confirmation: untick
  the ones to keep; trees where a session is working are left out, and each is
  reassessed on the server before removal. A merged branch
  whose tree still holds files (a capture, a demo script) is shown as *leftovers*
  rather than uncommitted, with the files named; keep them and the tree counts as
  merged until they change. Agents create, list and remove worktrees through
  `create_worktree`, `list_worktrees` and `remove_worktree`, so the interface sees
  them; removal refuses unmerged work unless forced, never the agent's own tree, and
  only a session of the project owner may remove a tree, as in Worktrees.
  A Sillage tree removed with plain `git worktree remove` is forgotten silently once
  git and the disk agree it is gone; *missing* is kept for folders that vanished
  while git still lists them.
- **References between conversations.** Type `@@` to find a session and insert a
  reference, or copy one from the session menu. References in messages and agent
  replies show a preview and open the original conversation. The composer's
  **Insert** menu explains the shortcuts for files (`@`), sessions (`@@`), cards
  (`#`), commands (`/`) and skills (`$`, where supported by the CLI).
- **Your choice of tool presentation.** Appearance settings offer discreet lines,
  a timeline, groups by purpose, useful previews, a compact console and the classic
  view. Completed sequences fold when the agent speaks again. Open details to read
  inputs, outputs and file changes; failures remain visible in folded groups.
  Long histories load progressively and full tool outputs load on demand.
- **Your choice of reasoning display.** The agent's thinking shows folded by default, one
  line with its duration that opens on a click. Live opens it while the agent writes and
  folds it once the answer starts; Hidden leaves only the activity line. Only the display
  changes, so past reasoning returns when you switch back.
- **Concentration mode.** Hide navigation and secondary controls while keeping the
  conversation, composer and temporary file panels available. Restore the previous
  layout without losing a draft or your reading position. Conversation actions
  remain directly accessible as icons outside this mode, including on phones.
- **Reading preferences.** Adjust the conversation width and activity indicator in
  Appearance settings. Optionally add RSS or Atom feeds in News to read headlines
  while an agent works; the feed is off until you enable it.
- **Full-text search** across every conversation in every project.
- **Keyboard shortcuts.** Cmd/Ctrl+Shift+O starts a conversation, Alt+↑ and Alt+↓ step
  through the sessions, Cmd/Ctrl+J goes to the next one that waits for you, Cmd/Ctrl+.
  opens or closes the panel, Cmd/Ctrl+B folds the column and `/` puts the cursor in the
  composer. F6 goes from the rail to the column, the page and the panel; Tab stops once
  per list and the arrows move inside it. `?` lists them all, as does "Keyboard
  shortcuts" in the palette. Terminals and the editor keep these keys.
- **Knowing a session needs you.** The tab title counts what waits on you and the
  favicon carries a dot. **Settings › Sounds** adds optional sounds for a finished turn,
  a request and a problem, chosen per device and off by default, with built-in sounds
  or your own file.
- **Command palette** (Cmd/Ctrl+K). Inside a project it searches that project, named
  by a token before the input; remove the token, or press the shortcut again, to
  search everywhere. It lists what waits on you first, runs the open session's
  actions (rename, archive, export, link a ticket), narrows with `>` for commands,
  `#` for tickets and `/` for files, and starts a session or a ticket from the text
  you typed.
- **Processes launched by Sillage.** On Linux, see what each agent and terminal has
  started, each command with its process tree, ports and originating conversation,
  plus the permanent apps agents run as `sillage-app-*` systemd units; stop them from
  the same page. Other systemd services and tmux sessions are excluded.
  [Detection and limits](services.md).
- **A board connected to GitHub.** Keep local cards alongside issues from a linked
  repository, with descriptions, comments, attachments and sessions. Choose whether
  new cards stay local or become issues; labels and issue state map to board columns.
  Any session in a project can edit its cards and leave notes through the built-in
  MCP server, as well as create cards and close or reopen linked issues. Link tickets
  as blockers, related work, duplicates, parent/sub-tickets or replacements from the
  interface or an agent. Relations appear in both directions and stay local to Sillage.
  Tags sort cards on the board; agents may create them unless the project owner turns
  that off. Attach a conversation to its card from the conversation, or let the agent
  do it with `attach_card`: the card appears in the sidebar, the header and a Card
  tab in the panel. Optional maintenance starts a session for a new
  issue and brings subsequent comments into that issue's session, using your
  instructions, CLI and worktree choice.
- **Sessions started from the board.** A Play button on each card opens a launch panel:
  CLI, model, effort, working directory and an optional instruction. The board stays on
  screen, and each card works in its own worktree by default. The panel reopens on your
  last launch's settings; several selected cards start together. Cards show the state of
  the worktrees their sessions work in. **More options** opens the full composer
  with an editable first message. There the card's existing worktree is selected,
  or the project folder if the card has none.
- **Topics.** A topic groups a project's sessions and cards under a name and a colour.
  Sessions without a topic stay at the top; drag a session under a topic or use **Move
  to**, and fold a topic to shorten the list. The board filters on a topic and shows it
  on its cards, and a session launched from a card starts under the card's topic. Anyone
  working in the project creates topics; agents file their own session with `set_topic`.
- **Sessions that coordinate.** Through the same server, a session can message
  another, ask to be notified when it finishes, or start a new one when you ask:
  "start a Codex session at max effort to fix this" opens a conversation that you
  can follow like any other, with its own CLI, model, effort and worktree. The new
  session starts with the project's default permissions.
- **Scheduled tasks.** A prompt replayed on a schedule, by interval, in time
  windows (“3 times a day, any time”, “5 times between 9:00 and 12:00”, or a
  frequency that changes with the hour), by cron expression or at a single date,
  each run in a fresh session of the CLI you chose,
  with the model, effort and permissions fixed on the task. The daemon fires it with
  nobody at the keyboard: the agent is told so, gets the date, link and last reply of
  the previous run, and is cut off after a maximum duration. Runs stay out of the
  session list and sit under their task on the project's automations page. An optional check script
  runs first, in any language: exit 0 wakes the agent with the script's output,
  exit 10 skips the run without opening a session, so a daily watch only costs
  tokens when something changed, and exit 11 sends what the script prints as a
  notification, with no session at all: a watch that only has to say “it is out”
  costs nothing. Agents can schedule too, through `schedule_task`,
  the durable equivalent of Claude's session-bound cron; a check script an agent
  writes waits for your approval before it runs. A task can also be **personal**,
  outside every project: only you see it, and it runs in a folder of its own,
  kept from one run to the next. The **Automations** space lists the personal
  tasks and every project's in one place, filtered by project.
- **Webhook automations.** Start a session when an issue gets a label, a pull
  request opens, CI fails, or another service sends an event. Inspect payloads,
  build conditions and prompts from their fields, and simulate a delivery without
  starting an agent. GitHub templates, an optional sandboxed JavaScript filter,
  delivery deduplication and hourly limits help keep triggers under control.
- **Decisions for autonomous work.** Enable decision requests on a schedule,
  webhook automation or GitHub maintenance rule. The agent can leave a question in
  **Decisions** and receive your answer back in its session, with an expiry and an
  optional fallback choice. This is separate from the CLI's permission requests
  and is off by default for each source.
- **Resume after a usage limit.** When a subscription limit stops a turn, Sillage
  notifies you once with the time it lifts. Enable automatic resume under
  **Settings › Usage limits** and the session gets a resume message after the
  reset, once per limit, unless someone wrote or interrupted it in between, or
  the limit lifts later than your threshold. Scheduled runs are only reported.
- **Resume after a restart.** Sessions a restart or a crash of Sillage cut mid-turn
  resume by themselves, a few at a time, told to check their work first. Desktop
  offers them in Activity instead, and so does a server that keeps crashing.
- **Shared instructions and memory.** One set of instructions and one project
  memory for all six CLIs, stored by Sillage rather than in your repository,
  editable from the interface, which agents can read and rewrite.
  [How it works](#instructions-and-memory).
- **Installable PWA with notifications.** In-app toasts for questions and decisions,
  push notifications on other devices, and silence while you already have the
  conversation open. Manage subscribed devices and send a test from Settings.
- **Notifications space.** A bell in the rail gathers the messages Sillage and your
  automations send you: a failing task, a full disk, a sign-in about to expire, a new
  release, a task's report. Its column lists them for 90 days, unread ones marked,
  including what your settings keep silent, and each opens in full with its text,
  files and buttons. The same message sent again folds into one row with a count,
  and you can delete a message, everything a task sent, or everything already read.
  What waits on your answer, a session's request or a decision, stays in Activity,
  where you answer it.
- **Buttons on notifications.** Answer a decision with one of its options, run a
  failing task again, sign the Claude CLI back in, or start the update a new
  release announces, from the toast or the message. A button pressed on a phone's
  system notification opens Sillage and asks before acting.
- **Rich notifications.** A notification can carry Markdown, with its card and
  session references as links, and up to five files: images show on the message and
  in the toast, other files are one click away. Each recipient keeps a copy for as long
  as the notification.
- **Messages from tasks and automations.** A scheduled task, an automation or the board
  maintenance can tell you something with `notify_user`, once per run: its own text,
  files from its working tree (a report, a build, a screenshot), links, and buttons
  running project actions you already approved. It arrives like any notification, and
  can be muted on its own in Settings › Notifications. A noisy task or automation can
  be silenced from its card, its page or one of its messages: they stay listed, without
  toast, push, sound or unread mark, and only for you.
- **Dictation** written in the message as you speak, then an optional correction by a
  chat model that knows the project's words: a lexicon read from the project itself, plus
  the current branch. A connection lost on the way costs no word. The browser's own
  recognition can listen instead, chosen per device in supported browsers.
  The Desktop app window lacks browser dictation.
- **Voice without an API key.** Install Parakeet on the machine running Sillage
  to transcribe speech there. Edge TTS can read the replies aloud by sending
  their text to Microsoft. [Voice setup and privacy](guide/en/voice.md).
- **Voice mode.** Talk to a session hands-free, while walking for instance: your words are
  written down as you say them, and the reply is read aloud as it streams, by an agent told
  that it is heard rather than read. Speak over it to interrupt, answer its permissions and
  questions by voice, lock the phone's screen in black for a pocket.
- **One key for both**, from ElevenLabs, Mistral or Google, each through its own API: live
  transcription, streamed speech, its own voices and their parameters. A model for each
  job, each with a recommended default, and any OpenAI-format server for the rest.
  The language you speak is not tied to the interface's, and the settings you want while
  talking open over the conversation.
- **Continue a conversation in another CLI.** From Claude Code to Codex, OpenCode or
  Grok Build, Google Antigravity or GitHub Copilot CLI and back: the new agent receives a budgeted selection of the thread, full messages rather
  than a summary, with references it can read back through the Sillage MCP server.
  [How the handoff is built](cli-handoff.md).
- **Dev-server previews.** When an agent's dev server listens, the conversation panel's
  **Preview** tab shows it, with the port to pick, reload, open in a tab and copy the address;
  ports in **Services** open it too. On Server, each preview gets a host of its own,
  `pv-<id>.<preview domain>`, never Sillage's address, so the app cannot act with your Sillage
  session. An administrator sets the domain under **Settings › Previews** and routes its
  `pv-*` hosts to the preview listener (loopback, main port + 1 by default, or
  `SILLAGE_PREVIEW_PORT`); the page shows a Caddy example. Viewers sign in through a link valid
  for a minute, and only reach ports they see in Services. The app receives requests for
  `localhost:<port>`, so Vite, Next or Django need no host configuration, and hot reload goes
  through. Desktop opens the loopback port directly; off Linux, name the port yourself.
  [Setting up previews](previews.md).
  On Server, **Demo link** in the preview's toolbar makes a public address for people without a
  Sillage account, valid for an hour, a day, a week or 30 days, and revocable. It serves the app
  only while the dev server still listens for its owner (checked at least every 30 seconds), and
  tells search engines not to index it.
  **Pick an element** (crosshair in the same toolbar) highlights what the pointer hovers in a
  preview opened from Sillage; a click adds the element to your message: page, CSS selector, text,
  size and position, and its HTML. Sillage injects a small script into the preview's HTML pages
  for this, never into demo links. Desktop's direct previews have no picker.
- **Mockups in the thread.** An HTML file an agent shows with the Markdown image syntax
  (`![Button, option A](<…/button-a.html>)`) renders live in its answer, for the design of one
  element: options written on consecutive lines share a card, shown one at a time, with light and
  dark, phone width, an enlarged view, the element picker, and a button that writes the choice in
  your message. The agent's instructions tell it when a mockup fits and when a dev server does.
  The file is copied as the message completes (`conversation-mockups/` in the data directory), so
  a thread keeps every version. The page runs in a sandboxed frame with an opaque origin: no
  Sillage session, nothing to fetch, and scripts, styles, fonts and images only from a short list
  of CDNs (`packages/protocol/src/mockups.ts`). It needs no preview domain, so Desktop has it too.
- **Choose the tools agents get.** Sillage's own tools come in families (history,
  board, coordination, schedules and automations, worktrees, project actions,
  instructions, project setup) plus extra tools such as the browser. An administrator
  sets the instance defaults under **Settings › Agent tools**, or during the first-run
  agents step; a project owner overrides any family in the project's **Agents** tab,
  next to "Act on my other projects". A family that is off leaves the session entirely:
  its tools are not listed or callable, and the startup context no longer mentions
  them. Codex, OpenCode, Grok, Antigravity and Copilot load every MCP tool description into
  context, so this shortens each of their sessions. Session title, project list and
  memory tools always stay. Changes apply when a session next starts its CLI.
- **A browser for agents, watched live.** Optional, under **Settings › Agent tools**
  (admin default, project owner override). Agents of every CLI get browser tools
  (Playwright MCP, installed on demand and pinned) driving a headless Chromium the
  daemon starts for their conversation: the machine's Chrome or Playwright cache is
  reused, otherwise Sillage downloads one. Nothing ships in the releases. Watch the page
  in the conversation's **Browser** panel tab, opened from any browser tool call in the
  thread, and **take over** to sign in or pass a challenge, then hand back. You can also open
  it yourself from that tab before the agent browses, to prepare a page for it (sign in, open
  a form) and then ask it to continue there: the agent is told to look for the tab you
  prepared. Beside the open button you choose the profile to open it in, which the agent
  then works in too; a badge in the toolbar names the profile, or says "No profile" for
  the session's own browser, and switches it. Close it from the panel when done: a
  profile's browser closes for everyone using it, after a warning when other sessions work
  in it, and its sign-ins stay. **Services ›
  Browsers** lists every open browser. A browser is one Chromium per conversation,
  isolated from the others, closed after ten minutes with neither the agent nor anyone
  watching. At most six run at once: the one unused for longest makes room for another,
  never one somebody watches, an agent works in, or holding the only copy of a sign-in. On
  Linux it runs outside Sillage's service cgroup. It quits with the daemon, even one that
  is killed, and a start closes whatever an earlier run left. A browser that does not open
  or stops by itself says why, to people and agents alike: another process on its data, a
  full disk, a blocked sandbox, a missing library, or Chromium's own words. So does a page
  that crashes while its browser goes on. **Settings › Agent tools** shows the engine's
  version and offers a more recent Chromium, or one that runs where the machine's does not.
  The Docker image has the libraries and fonts Chromium needs; where a container's options or
  Ubuntu refuse it its sandbox, the same screen gives the lines that allow it there.
- **Browser profiles, signed in by you.** A profile is a browser of its own that Sillage
  runs on the server (not a profile of your own browser, and no extension needed), which
  you open and sign in to yourself (LinkedIn, GitHub, Reddit…): **Settings › Sillage
  browsers** for your own, the project page's **Sillage browsers** tab for accounts that
  belong to a project (its owner creates them, members use them). Sign-ins survive
  restarts, session cookies included. One profile holds many sites, one account per site;
  a second account on a site takes a second profile. A profile's screen works like a
  desktop browser: tabs with their site icons, back, forward, reload and a home button
  (Google unless the profile names another home page, which new tabs open too), an
  address bar that suggests followed sites and pages opened before in the profile and
  completes hosts as you type, the followed sites as a bookmarks bar (a dot on one that
  needs you), and the page laid out at the size of the window. Ctrl or Cmd + C copies the
  page's selection to your own clipboard; Ctrl or Cmd + L, F5 and Alt + arrows (Cmd + [ and
  ] on a Mac) do what they do in a browser. The history keeps the pages people open, never
  an agent's, nor addresses carrying a sign-in code; the profile's window shows its size and
  clears it. Site icons are fetched by the server from public addresses only. The
  profile's editor can export its cookies as a Cookie-Editor file and import one (Cookie-Editor,
  EditThisCookie or Playwright), though a session opened elsewhere may be refused from the
  server's address. With the browser tools on, an agent sees the
  profiles it may use (its account's own and its project's), calls `use_browser_profile`,
  and its browser tools then act there, signed in as you, in tabs of its own: the
  profile's other tabs, yours or other sessions', stay hidden from it, and its tabs
  close when it disconnects. The conversation's **Browser** panel then shows the
  profile's browser with its home button and address suggestions, and its followed
  sites once you take over. A tab you open or drive from that panel is handed to the
  conversation's agent, which sees it beside its own, and it stays open when the agent
  leaves. The browser runs headless without announcing it, so sites
  treat it like a desktop Chrome, and Cloudflare's automatic check clears; its "Verify you
  are human" box needs a person. A profile is never opened with an older Chromium than its
  last one, which would silently erase its sign-ins: the launch is refused until an
  administrator updates the engine. When a profile does not open with nobody watching, its
  owner gets one notification. Deleting a profile erases its sign-ins.
- **Followed sites keep their sessions in view.** Signing in to a common site (GitHub,
  LinkedIn, Reddit, Google, X…) in a profile is enough: Sillage follows it by itself, and a
  site you stop following is not added back. Other sites whose cookies look like a sign-in
  show under **Detected**, to follow in one click. In a profile's **Followed sites** view,
  and unfolded under the profile in its list, each site shows whether the profile is
  still signed in, when it was last checked and when its session cookie expires, with a
  button to check now. Removing a site signs the profile out of it by default (its
  cookies and stored data deleted, so signing in again follows it anew); unticked, the
  profile stays signed in and only the checks stop. Sillage visits each at the
  chosen frequency (daily by default) from a tab nobody sees: on most sites the visit
  itself extends the session. A visit that fails is tried again every hour, five times at
  most. The session cookie is known for common sites (GitHub,
  LinkedIn, Reddit, Google…), otherwise found by comparing with an anonymous visit, and
  can be chosen by hand. When a site that was signed in signs the profile out, or a bot
  check stops the visit, its owner gets a notification with a link to sign in again;
  agents see the same statuses in `list_browser_profiles`.
- **MCP servers** declared once and handed to the agents that should get them.
  A server that was down when the session started can be reconnected from the MCP
  panel without restarting the session; Claude Code also retries failed servers at
  the start of each turn. Global servers live in the settings and project servers on
  the project page. An agent can propose a server in the conversation: nothing is
  written until you confirm the form and type its secrets yourself, and they never
  reach the journal or the model.
- **OAuth sign-in for MCP servers.** A remote HTTP server can use OAuth (Linear, Notion,
  Sentry, Cloudflare, Atlassian…): choose it under Authentication. Each account signs in
  with its own provider account, even on a global or project server. Tokens stay in
  Sillage, encrypted; agents reach the server through a local relay that adds a fresh
  token and renews it on expiry. On Server, the provider sends the browser back to the
  instance's public address, which some providers have to allow first.
- **Your own browser, through the Sillage extension.** Agents open tabs in your own
  Chrome, signed in to your accounts, while the switch in the extension's popup allows
  it; **Take back** returns a tab to you. **Link a browser** in **Settings › Your browser**
  downloads the extension already linked to your Sillage (Desktop writes it to a folder),
  to load in Chrome as an unpacked extension. Each linked browser has a name agents use
  to pick one, and an agent that needs a browser can offer the extension in the thread.
- **Benchmarks.** Under **Discussions**, run one prompt across models, effort levels
  and CLIs, with optional starting files and a check script. Runs start without
  personal memory or platform prompt, so every variant receives the same text.
  Compare measurements, outputs and pass rates, rate runs blind and comment on each
  result (a comment needs no stars), chart a measure,
  export CSV or JSON, and rerun a benchmark to follow it over time. Durations count
  working time, the same way for every CLI: the clock stops while a permission,
  question or plan waits for you and while a session sits idle between turns, and
  keeps running for background work the agent started. That wait has its own column
  and does not count towards the maximum duration either. A run waiting for you shows
  in **Activity**, on the rail and at the top of its benchmark. The creation form
  lists variants as compact rows to drag into order or sort by public list price,
  effort or CLI; the order is the one runs launch in and pages show. Save a lineup,
  its run settings and comparisons as a preset, or start from an existing benchmark.
  Continue a benchmark when a new model comes out: add variants, which run on the
  same prompt and files, rename, reorder or remove them (up to 24 variants, 12 added
  at a time). Variants are named after the model that answered, with its public
  name from models.dev. Compare two to four variants head to head, and keep the
  comparisons you care about with the benchmark. Input tokens
  include cache reads and writes across requests; cache columns are subsets of that
  total. Reported auxiliary model usage is included. Cost applies today's public API
  prices to the tokens of every CLI, as on the Consumption page, and stays blank for a
  model without a public price; a published share page keeps the prices of its day. Existing measurements are
  refreshed from their journals up to the run's finish time. Outputs of the same
  kind align side by side even when agents choose different filenames.
  A finished run can take a follow-up, the correction you would give the agent, sent
  to one run or several at once: it continues in the same session, its numbers add
  the extra work to the first attempt's, the check runs again, and the run carries a
  follow-up badge with the text, in the app as on shared pages and slides.
- **Sharing a benchmark.** A benchmark leaves Sillage as a page anyone can open: the
  prompt, each variant's production running live when it is made of plain files, the
  numbers with a chart, the final messages, and comparisons readers pick themselves.
  Beside it comes a slideshow made for screen sharing and video: one 16:9 slide per
  model with its production and a band of measures, the featured comparisons, one
  chart per measure and a podium, driven from the keyboard or a clicker, with a clean
  mode for recording and an optional "guess the model" reveal. Both go out as a public
  link on the Server edition (frozen until you refresh it under the same address) and
  as a zip in both editions; **Present** opens the slideshow live from the benchmark.
  Your comments can go out with them, under each production and on its slide; they
  stay private unless you tick them.
- **Consumption, at API prices.** **Monitoring › Consumption** shows the
  tokens the instance processed and what the same work would cost through the public
  APIs: totals for a period, a chart per day or month by CLI, and one breakdown at a
  time by CLI, model, project, account or session. Every turn records what each model
  consumed, auxiliary models and subagents included; turns from before the dashboard
  are read once from the journals. Prices come from the public lists of LiteLLM and
  models.dev, checked daily and on an administrator's request, with a copy shipped in
  each release for an instance that has not reached the network. They are applied when
  the page is read, so a corrected price also corrects the past. The figure is an
  equivalent, not an invoice: standard list rates, without long-context tiers, priority
  processing or per-request tools. Every account sees the whole instance.
- **Resources.** **Monitoring › Resources** shows processor, memory, disk and
  network with two minutes of history. On Linux it also says who uses what: each session
  counts its CLI and everything it started, next to apps, Sillage itself and, for
  administrators, the services outside Sillage and the folders that fill the disk.
- **A memory limit per session.** On Linux with a user systemd, a runaway test or build
  ends alone: each CLI and terminal has its own limit, and so do all of them together. The
  session's owner is told when it gets close and when a process was ended.
- **Storage.** **Settings › Storage** shows administrators the database's size, what
  fills it and its heaviest sessions. Images are kept as files, once each. Optional rules
  lighten archived sessions or delete them after a delay, both off by default, and
  administrators are notified when the database or the disk crosses its limit.
- **A shared skill library** for Claude Code, Codex, OpenCode, Grok Build, Google Antigravity and GitHub Copilot CLI, with global and
  project skills managed from the interface, with visible progress while searching,
  installing or updating. [Skill library](skill-library.md).
- **Skills proposed by agents.** An agent can search the installed skills, your
  sources' catalogs and skills.sh (`search_skills`), then propose one (`install_skill`):
  you read it and confirm in the thread. Global skills are for administrators, a
  project's for its owner.
- **One settings page per CLI.** Each CLI has its own entry under **Agents** in
  Settings, with tabs for its version against the recommended one (installed or updated
  by an administrator, with a dot on the entry when an update is due), the defaults its
  new conversations start with, and its accounts. OpenCode's page has **Providers** in
  place of accounts, plus **Endpoints** and **Models** tabs, all managed by
  administrators. On Claude Code's, turning off **Commit signature** stops
  Claude from adding its `Co-Authored-By` trailer to commits and its "Generated with
  Claude Code" line to pull requests, in the sessions you start afterwards.
- **Extra accounts.** Register other Claude subscriptions or API keys, other Codex
  subscriptions or API keys, other Grok subscriptions or xAI API keys, and other
  GitHub Copilot accounts from the interface, then pick one when creating
  a conversation or from its composer. Compare subscription usage before choosing;
  extra Claude subscriptions need a separate guided sign-in to enable their gauge.
  Added accounts belong to the Sillage user who registered them.
  [Extra accounts](accounts.md).
- **Renewing a host sign-in.** When the host's Claude Code, Codex, Grok Build or Copilot
  sign-in expires, an administrator renews it with **Sign in again**, from the
  **Accounts** tab of the agent's page in Settings or under the turn that failed, in
  Desktop too. Idle conversations pick up the new sign-in at their next turn.
  Antigravity and OpenCode are not covered.
- **Google Gemini through Antigravity.** Native commands, model-specific thinking levels,
  permissions, skills, MCP, account selection and history import. Google ACP has no
  native fork: Sillage starts a new session with portable context through the selected
  turn. Manual compaction and live steering are unavailable in this protocol.
  [Coverage and limitations](antigravity-integration.md).
- **GitHub Copilot CLI.** Its models, with Auto and its routing profile, its modes
  (Agent, Plan, Autopilot) and permissions, native commands, questions, sub-agents,
  background commands, to-do list, skills, MCP and the adoption of sessions started
  in a terminal. It works on the machine's own Copilot sign-in, or on extra
  accounts signed in by device code under **Settings › GitHub Copilot › Accounts**.
  Copilot has no native fork, so a fork starts a new session with portable context
  through the selected turn; a message sent during a turn waits in the queue.
  [Coverage and limitations](COPILOT.md).
- **A composer you can arrange.** Model and effort sit in one chip under the
  message box, with a slider for supported effort levels; pin the other settings you use next to it: permissions, speed,
  account, advisor or other controls supported by that CLI, and order them. Each
  CLI keeps its own layout; on a phone the chip stays and the rest lives in the
  settings panel.
- **Claude Code's Bash sandbox, per conversation.** The composer's **Bash sandbox**
  setting runs Claude's shell commands in the CLI's OS sandbox: writes only in the
  workspace, network through a filtering proxy, and no permission prompt for
  confined commands. It needs bubblewrap and socat on Linux, works natively on
  macOS and not on native Windows (WSL 2 only). Sillage asks the CLI whether the
  host can run it; when it cannot, the choice stays greyed out with the reason, and
  a reload button checks again once the packages are installed. A session asked to
  run confined never falls back to running unconfined.
- **Never ask in Claude Code.** This account-wide option is off by default.
  In **Allow everything**, it accepts remaining safety checks, including those
  for destructive removals. Explicit ask rules, hooks, questions and plans still
  wait for you. [Claude Code permissions](guide/en/connect-agents.md).
- **Work in progress.** The current step appears under the latest message.
  A computer also keeps it under the composer when you scroll up. Several
  activities can appear together above the field. [Read the status line](guide/en/composer-and-status-line.md).
- **A status line you choose.** Under the composer, one line shows what you want
  to watch: account quota as a bar, ring or text (the busiest window or all of
  them), context, session and last-turn tokens, API-equivalent cost, running
  sub-agents and background tasks, turn clock, actual model, CLI version,
  worktree state, files changed, tool calls and active previews. One layout per
  account for every CLI: an item a CLI does not report simply hides, and the
  settings preview shows each CLI's line. Hover a figure for its detail and click
  it to open its source; on a touch screen the line opens the full list. What
  does not fit goes behind "+N".
- **A task API for machines.** `/api/v1` speaks tasks rather than screens: open
  one in a project, follow its events, answer what it asks, steer or interrupt
  it, and take a webhook when it lands. Bearer tokens carry their own scopes and
  an optional list of allowed projects. They work only on the task API.
  For an added agent, a token must name that agent and have `tasks:autonomous`.
  Create projects with `POST /api/v1/projects` and the explicit `projects:write`
  scope on an unrestricted token. [Project creation API](api.md).
- **Sillage's MCP from your own tools.** Connect an external CLI to project history,
  boards, instructions and memory, and launch work across projects. Use stdio on
  the host or over SSH, or Streamable HTTP at `/api/v1/mcp` with an API token carrying
  the `mcp` scope and optional project restrictions. Session-to-session messaging
  stays inside Sillage. [MCP setup and scope](mcp.md).

The CLI versions this tree targets are kept in
[`packages/protocol/src/cli-versions.ts`](../packages/protocol/src/cli-versions.ts).
Sillage can install them from Settings and flags incompatible installed versions.

## Instructions and memory

Each CLI keeps its own context files: Claude Code reads `CLAUDE.md` and its auto
memory under `~/.claude`, Codex reads `AGENTS.md`, OpenCode and Grok Build read
`AGENTS.md` or `CLAUDE.md`. Sillage gives all four the same two things instead.

|  | Instructions | Memory |
| --- | --- | --- |
| What it holds | Rules you set: conventions, preferences, things to avoid | What agents learned while working: decisions, pitfalls, facts |
| Scope | One global part, one part per project | One per project, shared by all its worktrees |
| Who writes | You, in the interface; agents when you ask them | Agents, on their own; you can fix or delete notes |
| Claude Code | Appended to its system prompt | Its native auto memory, pointed at Sillage's folder (`autoMemoryDirectory`) |
| Codex | Added to its developer instructions | The index is given at startup; it reads notes from the folder and writes through MCP tools |
| OpenCode | Sent as the system prompt of each message | The index comes with each message; it reads notes from the folder and writes through MCP tools |
| Grok Build | Appended to its system prompt when the session is created (`rules`) | The index is given at creation; it reads notes from the folder and writes through MCP tools |
| Agent tools | `read_instructions` · `edit_instructions` · `write_instructions` | `read_memory` · `write_memory` · `delete_memory` |
| Edited from | Settings › Instructions (global), the project page, the conversation header | The project page |

**Where a project's instructions live** is chosen when the project is created, and
can be changed later:

- *In Sillage*: kept in Sillage's database, with no file written anywhere, and
  given to every CLI. The repository's `CLAUDE.md` and `AGENTS.md` are hidden from agents (`claudeMdExcludes` for Claude Code,
  `project_doc_max_bytes = 0` for Codex, `OPENCODE_DISABLE_PROJECT_CONFIG` for
  OpenCode, an agent profile without `agentsMd` for Grok Build) so nothing arrives twice. The files themselves are not touched.
  OpenCode has no finer switch: its project `opencode.json` and `.opencode/` folder
  are skipped too.
- *In the repository*: the project part is the workspace's `AGENTS.md` (or
  `CLAUDE.md`), which the CLIs read on their own; the interface edits that file.
  Only the global part comes from Sillage.

By default, a project whose folder already has one of those files stays on the
repository; existing projects keep working as before. Their instructions panel offers
to move the files' content into Sillage in one step.

**Memory** is the format Claude Code already uses: a `MEMORY.md` index and one note per
file, under `<data>/memory/projects/<id>`. On first launch, the memory Claude kept for
the project root is copied there; the original stays in place.

**When changes apply.** Claude Code and Codex read both when a session starts. A
session already running keeps what it received: Claude Code records its system
prompt on the first turn and replays it on resume, until the next compaction.
OpenCode receives them with every message, so an edit reaches it on the next one.
Grok Build receives them when a session is created, and keeps them for its whole life.

Details and the probes behind them: [docs/sillage-md.md](sillage-md.md).

