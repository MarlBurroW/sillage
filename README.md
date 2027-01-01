<p align="center">
  <a href="https://usesillage.dev/"><img src="docs/brand/wordmark.svg" alt="Sillage" width="280" height="72"></a>
</p>

<h1 align="center">Your coding agents, in one workspace.</h1>

<p align="center">
  Run Claude Code, Codex, OpenCode, Grok Build, Antigravity, GitHub Copilot CLI and other ACP agents.<br>
  Review their changes and pick up any session from your computer or your phone.
</p>

<p align="center">
  <a href="https://usesillage.dev/"><b>Website</b></a> ·
  <a href="https://usesillage.dev/features.html">Features</a> ·
  <a href="https://usesillage.dev/agents.html">Agents</a> ·
  <a href="https://usesillage.dev/download.html">Download</a> ·
  <a href="docs/features.md">Documentation</a>
</p>

<p align="center">
  <a href="https://github.com/MarlBurroW/sillage/releases/latest"><img src="https://img.shields.io/github/v/release/MarlBurroW/sillage" alt="Latest release"></a>
  <a href="https://github.com/MarlBurroW/sillage/actions/workflows/ci.yml"><img src="https://github.com/MarlBurroW/sillage/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue.svg" alt="License: MIT"></a>
</p>

<picture>
  <source srcset="site/screenshots/hero-2x-dark.webp" media="(prefers-color-scheme: dark)">
  <img src="site/screenshots/hero-2x-light.webp" alt="A Sillage conversation: Claude Code edits a project, runs its tests and reports what changed, with the project's sessions listed on the left">
</picture>

Sillage is free and open source, as a desktop app or on a server you host. There is
no Sillage subscription: you bring the accounts, subscriptions or API keys your
agents need.

<p align="center">
  <a href="#install-the-desktop-app"><b>Get the desktop app</b></a> ·
  <a href="#install-the-server"><b>Host your own server</b></a> ·
  <a href="https://usesillage.dev/#film"><b>Watch the 54-second film</b></a>
</p>

## The agents stay themselves

Sillage doesn't wrap a model behind its own agent. It drives each vendor's CLI, so
plans, permissions, models and limits are the ones you know.

| Agent | From | You sign in with |
|---|---|---|
| **Claude Code** | Anthropic | A Claude subscription or an API key |
| **Codex** | OpenAI | Your ChatGPT account or an API key |
| **OpenCode** | Open source | The providers you configured in OpenCode, local models included when the provider supports them |
| **Grok Build** | xAI | A Grok subscription or an xAI API key |
| **Antigravity** | Google | A Google account or a Gemini API key |
| **GitHub Copilot CLI** | GitHub | A GitHub Copilot plan, through the machine’s sign-in or extra accounts, Auto model routing included |

Start a task with one agent and continue it with another. The next agent receives
the conversation's context, and the project's instructions, memory and skills are
there for all of them.

[What each integration supports](https://usesillage.dev/agents.html) ·
[Antigravity's native limitations](docs/antigravity-integration.md) ·
[GitHub Copilot CLI](docs/COPILOT.md)

## What you can do

### Work on another computer from this one

Open **Settings → Linked machines** on both computers. Compare the code
and share just the projects you need. A small screen marks the remote
projects in the rail. Open one to answer a question or review a diff, with
the files and CLI still on the other computer. Desktop and Server can
connect directly. [Link two installations](https://usesillage.dev/guide/remote-access.html#link-two-sillage-installations)

### Give an MCP client access to one project

On Server, paste the MCP address into a compatible app and sign in through
your browser. Check the destination, choose a project and decide which CLIs
the app can start. You can change or revoke its access later.
[Connect with OAuth](https://usesillage.dev/guide/api-and-external-mcp.html#connect-an-mcp-client-with-oauth)

### Set a goal for Codex

After your first message in a local Codex conversation, describe a result
and set an optional token budget. The goal starts paused. Start it when
ready and follow each turn in the thread. Codex checks the budget at
the end of each turn, so the final turn can go over.
[Set a goal](https://usesillage.dev/guide/conversations.html#set-a-codex-goal)

### Move between your phone and computer

Choose the places in the bottom bar on your phone. Open a list, tap a row and
swipe back to the same spot. On a computer, the column stays beside the work.
[Find your way around](https://usesillage.dev/guide/interface-tour.html)

### Review pull requests across repositories

Open Pull requests to see who needs a review. Read the checks, comment on
lines and send one verdict to GitHub. Give an agent a worktree to test the
change, or link it to a card for later.
[Review a pull request](https://usesillage.dev/guide/review-pull-requests.html)

### Follow a guided review

Choose one of the six built-in CLIs to walk you through a turn, a worktree or a
pull request. The reader chooses the order. Git supplies the lines. Mark each
step as read and check any files the reader skipped.
[Start a guided review](https://usesillage.dev/guide/files-editor-git.html#review-a-change-step-by-step)

<picture>
  <source srcset="site/screenshots/devblog-064/guided-dark.webp" media="(prefers-color-scheme: dark)">
  <img src="site/screenshots/devblog-064/guided-light.webp" width="800" alt="Example guided review of a sign-in change, with a question on the line that sets the lockout duration">
</picture>

### Read the diff while the agent is still working

The panel beside the conversation holds the files, the branches and the commit
history. You see what a turn changed without switching to a terminal.

<picture>
  <source srcset="site/screenshots/panel-git-2x-dark.webp" media="(prefers-color-scheme: dark)">
  <img src="site/screenshots/panel-git-2x-light.webp" alt="The Git panel docked beside a conversation: uncommitted changes, the diff of a file and the commit history">
</picture>

- Stage, commit and push from the same panel.
- Turn on checkpoints to inspect or undo what a turn changed.
- A file explorer, an editor and terminals sit next to the thread.
- Attach related folders to a project, such as an experiment beside the
  repository, and browse them in the same explorer.

### Run several tasks, each in its own worktree

Start a session on a branch Sillage creates for it. Activity lines the sessions up
side by side and brings forward the ones that are waiting for you.

<picture>
  <source srcset="site/screenshots/wall-2x-dark.webp" media="(prefers-color-scheme: dark)">
  <img src="site/screenshots/wall-2x-light.webp" alt="Two sessions side by side in Activity: one waits for a permission, the other is writing its reply">
</picture>

- Sessions are grouped by state: needs input, running, unread.
- Each worktree says whether its branch has been merged, and finished ones are
  cleaned up in one confirmation.
- Type `@@` in a message to point an agent at an earlier conversation.
- Sub-agents, workflow agents and background shells each have a thread in the
  Agents pane, so you can see what they are doing and stop a background one.

### Let the session that opened a PR see it through

Ask an agent to open a pull request and Sillage keeps watching it. A failed CI
check, a merge conflict or a request for changes wakes the session that wrote the
code, which fixes, tests and pushes to the same branch. You decide when it merges.

- The project owner chooses, event by event, whether Sillage ignores it, tells
  you or wakes the session, and how far agents may go, from a diagnosis to
  handing eligible PRs to GitHub's merge.
- Automations › Watched PRs lists every watch with its history. Pause or stop
  one at any time.
- Server keeps watching with your browser closed, Desktop while it runs. All six
  CLIs can use it, with a GitHub token on your account.

### Ask a working session on the side

Ask « where are you at? » or « why this choice? » while the agent works. The
answer comes from what the session already knows and stays in a small panel: the
turn goes on, and the exchange never enters the thread or the agent's context.

- Turn an answer into a quote in the composer when it calls for a correction.
- Claude Code, Codex, OpenCode 2 and Grok Build answer side questions.

### See what the agent is building

When an agent starts a dev server, the conversation shows a card for it and the
panel's Preview tab opens the running app, with hot reload. Vite, Next or Django
need no host setting: the app receives its requests as if they came from
localhost.

- On Server, each preview gets an address of its own, and you can pick an element
  in the page to add its selector, text and HTML to your next message.
- A demo link lets someone without a Sillage account try the app, for an hour up
  to 30 days. It needs Server and a public address.
- Turn on the agent browser and watch the page an agent drives, or take over to
  sign in, then hand it back.

[Setting up previews](docs/previews.md)

### Answer from your phone

A permission request doesn't have to wait until you are back at your desk. Open the
same conversation on a phone, read what the agent did, then allow, deny or reply.

<p align="center">
  <picture>
    <source srcset="site/screenshots/hero-mobile-2x-dark.webp" media="(prefers-color-scheme: dark)">
    <img src="site/screenshots/hero-mobile-2x-light.webp" width="280" alt="The same conversation opened on a phone, with the agent's reply and the message composer">
  </picture>
</p>

- Server keeps sessions running after you close the browser.
- Push notifications tell you when a session needs you, on Server over HTTPS.
- Desktop can be reached privately through Tailscale while the app is open.
- Queue your next request or steer the current turn from wherever you are.

Claude Code and Codex wrote most of Sillage this way: from inside Sillage, often
from a phone.

### Turn a discussion into a project

Start with a personal discussion. Move the same thread, link and attachments
to a new or existing project. Members of a shared project can read the entire
history. To share only a brief, create a project with a separate session.
[Move a discussion](https://usesillage.dev/guide/personal-discussions.html#turn-a-discussion-into-a-project)

### Add an agent over ACP

An administrator can install a registry entry or enter a local command such
as `goose acp`. Each added agent has one sign-in for everyone on the instance.
Back up before adding the first one. After you use it, versions through 0.63.1
can no longer display several lists, even after removal.
[Connect an agent](https://usesillage.dev/guide/added-agents.html)

### Dictate without an API key

Dictate in a compatible browser or install Parakeet on the machine running
Sillage. To hear the answers, Edge TTS sends the reply text to Microsoft.
A local Piper or Kokoro server can read it instead.
[Set up voice](https://usesillage.dev/guide/voice.html#talk-without-a-subscription)

### Resume interrupted conversations

After a restart, Server picks up eligible conversations automatically.
Desktop lists them in Activity so you decide which ones to resume. After
repeated crashes, Server waits for your choice too.
[See what resumes](https://usesillage.dev/guide/updates-and-release-notes.html#after-a-restart-or-a-crash)

### Limit the memory a build can take

On Linux with user systemd, set a memory limit for each CLI or terminal and
another for all of them together. The limit includes the processes they start.
The owner sees a warning as the session approaches its limit.
[Set memory limits](https://usesillage.dev/guide/services-and-resources.html#limit-the-memory-of-sessions)

### Plan on a board the agents can read

Each project has a board. A card keeps the branch and the sessions that work on it,
and agents can open cards, move them and leave notes as the work advances.

<picture>
  <source srcset="site/screenshots/board-2x-dark.webp" media="(prefers-color-scheme: dark)">
  <img src="site/screenshots/board-2x-light.webp" alt="A project board with cards in To do, In progress, To review, Done and Abandoned">
</picture>

- Link the board to a GitHub repository to work from its issues.
- Tag cards, link related ones, and attach a conversation to its card.

### Leave the routine to a schedule

Run a prompt at an interval, on a cron schedule, or when a webhook fires. A small
check script can decide whether there is anything to do before an agent starts.

- The Automations entry in the rail lists every project's tasks, with their
  state and next run, and opens each one on its own page.
- Personal automations belong to no project: a morning digest, a watch on a
  website, a reminder. Only you see them, and each keeps a folder of its own
  from one run to the next.
- An unattended agent can leave you a question and pick up your answer.
- Work resumes after a subscription limit resets.
- Webhook triggers need Server and a reachable address.

### Give every agent the same context

Instructions hold your rules and preferences. Memory keeps project decisions,
useful facts and pitfalls across conversations and worktrees, whichever agent wrote
them. Skills and MCP servers are installed once and shared too.

Manage them in Sillage, or keep project instructions in your existing `AGENTS.md`
or `CLAUDE.md`. [How shared context works](docs/features.md#instructions-and-memory)

- Choose which of Sillage's own tools agents get, for the whole instance or one
  project. A tool family you turn off leaves the session's context entirely.
- Let a project's sessions search, read and start work in your other projects,
  when its owner turns that on.

### Keep track of tokens and cost

A status line under the composer shows what you choose to watch: the account's
quota, the context, the session's cost and the model that actually answered.
Hover a session in the list for its cost, tool calls and context size.
Consumption adds everything up by agent, model, project or account. Costs are
estimates at public API list prices, so subscription work stays comparable.

Benchmarks run one prompt across agents, models and effort levels. Compare the
outputs side by side, send a run the correction you would give the agent, then
share the results as a page or present them as a slideshow.

### Start with a conversation

The first time you open Sillage, an agent sets it up with you. It asks what kind
of user you are, then goes through the look, how much agents ask before acting,
the features worth turning on and a first draft of your personal instructions,
pointing at the parts of the screen it talks about. Every choice can be changed
later, and a new welcome conversation is one click away in Settings › About.

### Keep the buttons you use in view

The rail and the conversation's toolbar keep a short set of buttons in view and
put the rest in a « More » menu. Pin what you use, put away what you don't and
reorder them: the layout belongs to your account and follows you to every device.

### And the rest

The website lists 100 features, each one written down, with what works in Desktop,
in Server or in both.

| Chapter | What it covers |
|---|---|
| [Conversations](https://usesillage.dev/features.html#conversations) | Queue and steer, side questions, references, command palette, keyboard shortcuts, status line, sub-agents |
| [Code and worktrees](https://usesillage.dev/features.html#code) | Explorer, editor, Git, checkpoints, terminals, dev-server previews, GitHub access for agents |
| [Projects and planning](https://usesillage.dev/features.html#projects) | Boards, GitHub issues, sessions started from a card, topics, work across projects |
| [Context and tools](https://usesillage.dev/features.html#context) | Shared instructions, memory, skills, MCP servers with OAuth sign-in, agent tools, the agents' browser and your own |
| [Automation](https://usesillage.dev/features.html#automation) | Schedules, personal automations, pull request follow-up, webhooks, decisions, an API for tasks |
| [Activity and insights](https://usesillage.dev/features.html#insights) | Activity wall, token consumption, session cost, model benchmarks, machine resources, storage |
| [Export and sharing](https://usesillage.dev/features.html#sharing) | Offline exports, masked secrets, public links, demo links, slideshows |
| [Editions and access](https://usesillage.dev/features.html#editions) | Desktop, Server, remote access, notifications, the welcome conversation, release notes |

The [feature reference](docs/features.md) in this repository has the details.

## Sillage in 54 seconds

From a conversation on a computer to a decision taken on a phone. The film plays on
the website, with sound.

<a href="https://usesillage.dev/#film"><img src="docs/images/film-poster.jpg" alt="Watch the Sillage film on the website"></a>

## Server or desktop

**Desktop** is the app for your own computer. **Server** runs on a machine that
stays on, so you can reach it from your phone, tablet or another computer.
Both share the same interface and agent integrations.

Each edition keeps its own data. Trying Desktop and later setting up Server means
starting a separate workspace.
[Compare the two](https://usesillage.dev/download.html#compare)

### Install the desktop app

Download the app and follow the first run. It checks your agents, then a welcome
conversation with one of them sets Sillage up with you and leads to your first project.

| Your computer | Download |
|---|---|
| Windows · x64 | [Windows installer](https://github.com/MarlBurroW/sillage/releases/latest/download/Sillage-win-x64.exe) |
| macOS · Apple Silicon | [macOS app](https://github.com/MarlBurroW/sillage/releases/latest/download/Sillage-mac-arm64.dmg) |
| Debian / Ubuntu | [x64 .deb](https://github.com/MarlBurroW/sillage/releases/latest/download/Sillage-linux-amd64.deb) · [arm64 .deb](https://github.com/MarlBurroW/sillage/releases/latest/download/Sillage-linux-arm64.deb) |
| Other Linux | [x64 AppImage](https://github.com/MarlBurroW/sillage/releases/latest/download/Sillage-linux-x86_64.AppImage) · [arm64 AppImage](https://github.com/MarlBurroW/sillage/releases/latest/download/Sillage-linux-arm64.AppImage) |

The app is not yet signed on Windows or notarized on macOS, so your system may ask
you to allow it on first launch. Windows also needs Git for Windows; on macOS,
install the Command Line Tools if Git is missing. On Ubuntu, use the `.deb`.
The [desktop guide](docs/desktop.md) walks through these steps and troubleshooting.

The app downloads updates in the background. Install a ready update from Settings >
About, or quit the app to install it automatically (except `.deb`, which asks for
administrator permission). On macOS, keep Sillage in the Applications folder.

### Install the server

Install Sillage on a machine that stays on, then connect through your browser.
The first run creates your account, then a welcome conversation with your agent
sets Sillage up with you.

On **Linux with systemd** or **macOS with Apple Silicon**:

```bash
curl -fsSL https://raw.githubusercontent.com/MarlBurroW/sillage/main/install.sh | bash
```

The installer sets up a background service. Use the
[remote access guide](docs/remote-access.md) to connect from other devices through
a private connection or protected HTTPS address.

There are also guides for [Docker](docs/install.md#docker),
[Windows / WSL2](docs/windows.md) or [Kubernetes](deploy/helm/sillage/README.md).
The [server installation guide](docs/install.md) also covers prerequisites,
updates, logs and running from source.

### Your first project

1. Install the CLIs you want from Settings and sign in with your agent accounts.
   You can reuse existing sign-ins on the host.
2. Open an existing repository or create a project in the folder you want to use,
   then start a conversation with the agent of your choice.
3. Try “Explain how this project is organized” or
   “Help me fix this bug.” Review the files and changes alongside the reply.

[Account setup](docs/accounts.md) covers sign-in and additional accounts.

## Why I built Sillage

> I wanted one place, on a server I own, where I could pick up a project from my
> phone, without carrying a laptop or keeping track of a dozen terminals.

I also wanted to keep the agents I already used. Sillage runs their native tools
and permission flows, and gives them a shared workspace: projects, a board,
instructions and memory. A session can look up an earlier decision and leave
context for the next agent, even when I switch CLIs.

The tool and the way I work on it grew together. *Sillage* is French for the wake
a boat leaves on the water.

[MarlBurroW](https://github.com/MarlBurroW), creator of Sillage

## Go further

| I want to… | Guide |
|---|---|
| Explore all the features | [Feature catalog](https://usesillage.dev/features.html) · [Feature reference](docs/features.md) |
| Use Sillage and agent preview links from my phone | [Remote access](docs/remote-access.md) |
| Preview the apps my agents run | [Previews](docs/previews.md) |
| Switch between agent accounts | [Accounts](docs/accounts.md) |
| Continue a conversation with another agent | [CLI handoff](docs/cli-handoff.md) |
| Share skills between agents | [Skill library](docs/skill-library.md) |
| Connect my own tools | [MCP](docs/mcp.md) · [Task API](docs/api.md) |
| See and stop processes started by agents on Linux | [Services](docs/services.md) |
| Report a bug or ask for something | [Issues](https://github.com/MarlBurroW/sillage/issues) |

## Security model

Sillage is designed for you and people you trust. Agents and terminals run under
the host's system account and can access its files; Sillage accounts do not isolate
users at the operating-system level. Extra agent accounts are selectable only by
the Sillage user who added them, but their files share that same host account.

Desktop opens its interface on loopback without a Sillage password. Server
also listens on loopback by default. Use a VPN or a protected HTTPS reverse
proxy for remote access. Local sharing in Linked machines opens a separate
listener for machine requests on the private address you choose. Only link
computers you trust. Do not expose either port directly to the Internet.
[Set up remote access](docs/remote-access.md)

[Security and privacy](https://usesillage.dev/security.html) lists what
stays on your machine, what Sillage contacts, and how to report a vulnerability
([SECURITY.md](SECURITY.md)).

## Working on Sillage

The project uses TypeScript, React, Fastify, SQLite and Electron.

To run it from source, start with the [development setup](docs/install.md#from-source-development).
[ARCHITECTURE.md](docs/ARCHITECTURE.md) is the map of the code: processes, packages, how a CLI
plugs in, the journal, the data directory and the tests. The [specification](docs/SPEC.md) keeps
the locked decisions and invariants, with dated amendments where the product moved on. Each CLI
other than Claude Code has its own document in [docs/](docs/).

<details>
<summary>Repository layout</summary>

```text
apps/web                    React interface and PWA
apps/server                 Daemon: API, journal, agent supervision and the CLI adapters
apps/desktop                Electron desktop app
apps/browser-extension      Extension that lets agents use tabs of your own browser
packages/protocol           Schemas and types shared by the server and its clients
packages/db                 Database schema and migrations
packages/codex-bindings     Codex app-server types, generated (pnpm codex:types)
packages/opencode-bindings  OpenCode server types, generated from its OpenAPI (pnpm opencode:types)
deploy/                     Docker, Helm and service templates, and the runtime lock
docs/                       Technical references, and the user guide's sources (docs/guide)
scripts/                    UI checks, type generators, build and site tooling
site/                       Public website and screenshots
.agents/skills/             Skills for agents working on Sillage (integrate-cli)
.github/                    CI, desktop, release and website workflows
.githooks/                  commit-msg and pre-commit hooks, enabled by pnpm install
```

</details>

## Releases

Get the latest apps, server archives and release notes on
[GitHub Releases](https://github.com/MarlBurroW/sillage/releases/latest). The
[changelog](https://usesillage.dev/changelog.html) on the website lists
every release since the first one.
Each agent CLI has its own page in Settings (Settings > Claude Code, Settings > Codex
and so on), whose General tab shows the installed and recommended versions. You can
install or update managed CLIs there; Sillage waits for active sessions before
replacing a binary and refreshes the available models afterward.

Sillage checks for updates in Settings. Installer-based Server setups can update
from the interface; Docker users pull a newer image, and Desktop downloads updates
in the background and lets you install them from About. Settings > Release notes
shows what each recent version brings, so you can read an update before installing
it; the installed version and those not installed yet are marked.

## License

[MIT](LICENSE). Free to use, modify and self-host. Sillage is independent and not
affiliated with the agent providers.
