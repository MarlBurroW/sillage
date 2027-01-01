# Pick up Sillage from another device

Give your agents a machine to work on, then connect to that same Sillage instance
from your laptop, tablet or phone. An always-on server is the recommended home;
a desktop or laptop also works while it stays awake and online.

Closing the browser does not stop a running agent. Sleeping or shutting down the
host makes Sillage unavailable and prevents agents from continuing their work.
A VPN supplies connectivity, not compute: it does not keep the host awake, move
sessions to another machine, or synchronise installations. Saved conversation
history is distinct from a running process; do not assume interrupted work will
resume automatically after a shutdown.

**Sillage Desktop** has this built in: turn on **Settings › Remote access** and the app
configures Tailscale Serve and signs your own devices in by itself; see the
[Desktop guide](desktop.md#remote-access). Both editions also support linking
installations. The [network setup](#set-up-tailscale) below covers Server.

## Linked machines

These are direct links between Sillage processes, including two Desktop installations.
The browser always talks to its own Sillage. Remote projects appear alongside local
ones in the rail and on the phone, with a monitor on their icons. Selecting one opens
its sessions in the same interface. Link each direction separately. For the steps,
see [the user guide](guide/en/remote-access.md).

### Connection and consent

- Local sharing is off until an administrator selects a private IPv4 interface. This
  opens a separate HTTPS listener on TCP 17319 and advertises the computer name via
  mDNS (`_sillage._tcp.local`, UDP 5353). Discovery runs from the Sillage host when
  its administrator opens the local pairing form. It can miss isolated Wi-Fi clients
  and bridged containers. A private IPv4 address or a host name resolving to
  private IPv4 addresses can be entered directly. The link keeps the IP. Use a
  trusted network. The setting persists across launches. The listener checks
  the saved interface periodically. It can rebind after DHCP renewal on the
  same adapter and subnet when exactly one new address matches the binding.
  Otherwise sharing stays inactive until the address returns or is selected again.
- An administrator's linked Sillage can rediscover a host after a failed LAN
  read. It checks a bounded set of same-name candidates against the saved
  certificate before sending a credential. It adopts a unique match only after
  reading the host's catalog with the existing grant. The link owner can also
  supply a new local address under `PUT /api/machines/links/:id/address`.
  The same certificate and grant checks apply. No write operation is replayed.
- The dedicated listener accepts only the machine protocol from private IPv4 peers.
  The first contact, `POST /api/machine/v1/pair`, sends an empty request with no
  credentials over TLS 1.3. Trust has yet to be established. Each endpoint displays
  the first six bytes of that connection’s [TLS exporter channel binding](https://www.rfc-editor.org/rfc/rfc9266.html#section-2).
  The comparison string is public and grants no access. Check all three groups on
  both screens before accepting. A pending request lives in memory for three minutes.
  The host must approve it for a specific account and scope before the other end
  can redeem its single-use ticket on a new connection pinned to the host certificate.
- A private invitation is an alternative. It conveys the origin, a random single-use
  secret valid for ten minutes and, for LAN access, the pinned certificate. Protect
  it like a password. Public HTTPS and Tailscale Serve use the normal web listener
  on port 443 with certificate and hostname verification. A public name must resolve
  to public addresses, a `.ts.net` name to Tailscale addresses. There is no redirect
  or interactive sign-in through a proxy. Desktop still enforces the Serve login.
- `POST /api/machine/v1/claim` exchanges the invitation for a new random credential.
  `POST /api/machine/v1/activity` accepts the operations in `machineActionSchema`.
  Each operation has its own reply schema in `machineReplies`.
  Both require an `Authorization: SillageMachine …` header. The web and LAN listeners
  reject each other’s grants. Cookies and public API keys never authorize these calls.
  Only a digest is kept on the host. The connecting account’s credential and the
  LAN private key are encrypted with the local instance key. Revoking on the host
  blocks further calls. Forgetting on the client removes the saved credential.
  Existing sessions keep running. Disabling sharing closes the listener without
  deleting grants. A changed certificate requires a fresh pairing.

### What a link can do

Every link belongs to one account on each end. The granting account can share
its own sessions in selected accessible projects, or its current and future
projects including personal discussions. Migration 0113 adds the grant's
`project_ids` column. A null value (`projectIds: null` in the API) explicitly
shares all projects. A nonempty array never grants personal discussions, even
if every selected project disappears. Access is checked again for each
operation. The receiving Sillage cannot pass this link on through another link.
A host can change a claimed grant with `PUT /api/machines/grants/:id/access`.
The request includes `writable`, `files`, `access`, the current `accessVersion`
and optionally `projectIds`. A stale version is rejected. The host checks a
grant again after asynchronous work, drops incomplete transfers on a change,
closes affected channels and terminates shells that lost access. The client
updates its saved permissions from a newer authenticated list response.
The navigation requests a project directory on changes and every 45 seconds in the foreground
(`list` with `catalog: true`). The directory includes colors and activity counts.
It omits session titles, agent names and host paths. The first three projects per
link appear until the receiving account picks its pins. Pins belong to the link and
are removed with it. An explicit empty list shows only the open project.

Each remote route, cache entry and draft includes the link and project identifier.
A discussion uses a null project identifier. The host checks both the session id
and the expected project on every read and send, even for an all-project grant.
Lists have 50 sessions per page. They refresh every 15 seconds and the selected
row follows the open thread. Worktree status may be unknown until the host
computes it. A disconnected machine does not block the others. Remote projects,
CLI accounts and journals stay on their hosts. For external sessions, the
list and activity feed include only the launch transport (MCP, REST or unknown).
The connection label and token ID stay on the host.

Read-only links show main-thread message text by default. Write access adds
session creation, per-session CLI choices, reasoning, tool previews, the queue,
structured answers and turn control. This includes approving operations using
the granting account. A pending project move blocks writes. Project selection
limits Sillage operations. It does not sandbox a CLI running as the host's OS
user. Tool and message text can include sensitive data. Grant write access only
to trusted devices.

### Activity across machines

- A link advertising `follow: 1` offers a scoped, paginated activity feed.
  Each non-archived session keeps its host ID on the wire. The UI prefixes
  it with the link and project for wall positions, shortcuts, tabs and toasts.
  Only writable grants get personal read markers, mute flags, usage figures
  and favorites. A `mark` request sets a favorite or advances the host's read
  position up to a known journal sequence. Tile previews never mark a read.
- The signed-in WebSocket at `/api/machines/links/:id/watch` relays only
  `sync` and `alive` from the linked Sillage. It coalesces changes to visible
  conversations, titles, list membership and personal markers. After a burst,
  wake or reconnect, the browser reads fresh summaries and updates any open
  list. A foreground polling fallback covers a missing socket. The open thread
  uses its own journal cursor. The wall loads small, independent previews on
  demand so HTTP connection slots stay available for decisions.
- The browser signals requests in other threads while the app is open.
  Toast preferences and the host's mute flag apply. A completion appears
  among unread sessions. History and push registrations stay on their hosts.
- `directory: 1` additionally supports `follow` with `directory: 'titles'` for
  the palette or `'wall'` for a custom view. Unchanged pages may be reused by
  tag after checking current visibility. A `find` request searches the host's
  message index only when the user explicitly picks the receiving machines.
  The project and account constraints apply before limiting search results.
- Writable links can see a session's topic. The optional `organize`
  permission adds `topics` for the project's choices and immediate creation
  on the host. The draft advertises this with `newTopic: 1`. Refiling an
  existing session compares the previous topic and checks that the new
  one belongs to the project. Choosing a new name creates it only after
  that comparison. Names and colours are shared within the host project.
- The same permission enables rename, archive, archived listings and
  restore on writable links. Archive checks the last sequence
  and refuses ongoing work. It removes code checkpoints just like a local
  archive. No host files or credentials move to the client.

### Live turns

The session list advertises `timeline: 1` when the host can project live turns.
Older peers keep using `thread`, a four-second refresh of completed text. Both
paths go through the authenticated machine channel. The browser never opens
the other installation's signed-in web API.

- `timeline` reads the host's materialized thread, ordered by journal position.
  Use `before` to prepend older messages and `after` to request changed rows.
  A CLI can reuse an ID or finish an earlier tool, so updates replace a position.
  With `wait` and an up-to-date cursor the host subscribes to the session for up
  to 3.5 seconds. Closing the reader cancels the subscription. The host checks
  the grant, account and project after each wait. If the projection is building,
  a reader waits for the current batch, up to 700 ms. A null page keeps the
  last view intact. A failed projection falls back to text.
- With write access and `continuations: 1`, `fork` names a projected user
  message by position and sequence. Its prefix is copied on the host. A
  native fork or a portable continuation follows the same rules as a local
  branch. The client places the visible text in a new draft.
- `targets` describes other installed, enabled CLIs for a handoff. `handoff`
  supplies a source cursor, target CLI, settings revision and changes, and
  an 8k, 16k, 32k or 64k token budget. The host checks access and current
  defaults again before creating a conversation. A fork also checks its
  grant in the transaction that reveals the journal copy. Both operations
  bind a request UUID to the same selection for an explicit retry. The CLI
  starts on the next send. The prepared instruction block stays on the host.
  The empty timeline can include a source link and budget when the grant
  still covers both conversations in the same project.
- A writable page with `subagents: 1` supports a second `timeline` reader
  while the agent panel is open. It carries a `parent` with the native tool
  ID and the journal position of an Agent or Task call. The host checks
  the chain of calls to the root, rejects orphans and bounds the rows by
  the next use of the same ID. Nested threads have their own history and
  cursor. They include text, tools and a summary of the spawning call.
  The main queue, decisions and downloads stay outside the child view.
  Detached tasks can update a call after the tool itself returns. Only
  when the CLI supports stopping that task does the host offer a
  `stopAgent` target. It rechecks the parent, task, run and turn before
  asking the runner to stop it. A stale target never stops the main turn.
- Timeline and file requests can reuse separate TLS connections. The client pools by operation, origin,
  checked IP, grant and pinned certificate. Each read is authenticated again.
  LAN sockets accept consecutive reads from the same grant, without pipelining,
  for up to 128 requests. Claims, commands and pairing use fresh connections.
  The client gives a poll seven seconds before reporting a lost connection.
- The host sends a new page when a patch exceeds 200 items or 512 KiB. Pages
  normally cover six user messages. Older pending requests remain available.
  Responses are capped at 2 MiB. The protocol projects a subset of display rows
  and strips media, local navigation and actions. Tool bodies are bounded and
  structured credential fields are masked. If a running command fills the
  preview, its latest output replaces older lines. Never approve a partial or masked
  request. Secret questions and URL elicitations remain on the host.
- `toolBody` loads a larger input or result only when the user expands a tool
  on a writable link. The host checks the same parent scope, row position and field
  revision against its projection, then resolves the stored block itself.
  It never restores media. Fields over 512 KiB retain their small preview,
  and sanitized bodies over 256 KiB are shortened and flagged as excerpts.
- `control` targets a session and project. Stop, steer and steering a queued
  message include the last explicit turn boundary. Decisions include the kind,
  request ID and journal position. The host rejects obsolete commands and uses
  its own session manager, prompt handlers and stop webhooks. Queue recovery
  also checks its recovery token. Steering requires the active CLI's support.
- `commands` fetches suggestions on request. Drafts ask the selected CLI in
  the chosen project, worktree and account. A running session reads its latest
  published list. The query stays in the client. The host returns at most
  1,000 entries and signals any omitted commands. An idle session can accept
  a `compact` control bound to a specific turn, cursor and settings revision.
  The host checks again after resuming a cold CLI.
- `aside` asks the existing CLI context a question without appending to the
  thread. The client sends up to 20 earlier exchanges held by the panel.
  Requests exceeding 210,000 bytes for the serialized body are rejected.
  The host checks that the context still belongs to this session before
  delivering the question and returning the answer. Closing the panel
  cancels the request. The client never retries it automatically.
- The web client uses the local thread renderer, scroll controller, request
  components, composer controls and outgoing message overlay with a linked
  transport. Thread search and the turn picker load earlier pages of this
  projection on demand. They never query the host's global search index.
  The local reading-position store keeps a message number and
  pixel offset under a link-specific ID, never the text of the thread.
  Drafts and pending deliveries can survive reloading the same tab for up to
  24 hours. Each map stores at most 48 destinations in session storage scoped
  to the signed-in account. Outgoing text, selections and attachment references
  can be recovered. The drafts do not contain file bytes or incoming transcripts.
  With `receipts: 1`, the client checks the original client message ID against
  the host's delivery records after an uncertain launch or send. Reloading
  never submits it. A manual retry uses the original ID. Long pastes remain
  intact. Submission and steering share a 32,000-character limit.
  With `references: 1`, the title directory accepts an exact project scope.
  An `@@` choice resolves to a session ID on that host. The composer filters
  titles locally. Links in the thread only resolve inside the same grant and
  project. An unknown reference stays plain text.
  Dictation uses the receiving Sillage's configuration and no remote project
  identifier. Only the resulting message goes through the link.

### Linked project files

File access is off by default. The host can enable it independently for
each grant at pairing or later. The activity
list advertises `files: 1` to an authorized link. Clients request file blocks
in the timeline explicitly. Older peers keep their text-only projection.

The `file` action identifies the expected project and either the owning
session or a draft's selected worktree. The host resolves these on every
request, checks membership and rechecks the grant before returning data
or committing a write. The session, when present, chooses its own worktree.
A personal discussion exposes only its own output files and sent attachments.
The allowed project root includes dotfiles. Git internals, private Sillage
storage outside the selected worktree, links escaping that root, arbitrary
outside paths and other sessions' outputs are excluded. As for local tools,
the OS account and agents on the host are trusted.

- `list` pages one directory, 250 names and entry types at a time. `search`
  uses the host's filename and mention indexes and checks the results against
  the current workspace. `check` resolves up to 50 paths from the transcript
  without sending the contents. A recognized path is a button. It never
  directs the browser to the host's web API or loads remote media silently.
- `open` returns the first block for a preview, only metadata for a large
  archive, or an unchanged version on revalidation. The foreground view
  refreshes when a turn ends. `read` continues a version in 768 KiB blocks.
  `GET /api/machines/links/:id/download` streams the chosen version as an
  attachment through the signed-in Sillage with backpressure.
- Write access adds `write` for existing UTF-8 project files up to 2 MiB.
  The host stages a file in its own directory, checks the version again
  and renames it into place. A conflict keeps the browser edit for review.
  Unsaved file edits live in memory per destination. Outputs and sent files are read-only.
- `upload` and `write` use 144 KiB blocks. Incomplete transfers expire
  after a minute of inactivity and share a 64 MiB reservation limit. `cancel`
  releases the reservation. `attach` copies a saved file directly on the
  host. `discard` removes an unclaimed selection.
- `postFiles` carries a launch, send or steer with selected relative mentions
  and up to five attachment IDs (20 MiB per file). The host verifies a proof
  for each selection bound to the grant, project and session or draft. The
  normal message receipt includes the attachment IDs and mentions. A retry
  after a lost response keeps that identity. Session and attachment storage
  stay on the host. Only display metadata travels in a thread.

### Workspace tools on a linked machine

The `access` list on a grant and saved link starts empty. Both ends check
each command. The viewer's Git, terminal and preview feature switches also
control visibility.

- `actions` requires a writable grant. It is independent of permission to
  start an interactive shell. The host lists its project commands and
  approval status. It can run approved actions and stop services using
  the normal runner. A revision ties the command, approval, working directory
  and previous run to what was displayed. The host rechecks it before acting.
  Each action's latest output is limited to the end of the project log. The
  viewer monitors only runs started in the current tab for completion notices.
  Approval, editing, service links and terminal input stay on the host.

- `entries` requires files and write access. In the project or session worktree,
  `file.inspect` returns the entry type and version used in a later move or
  delete. Renaming is a move within one directory. The host rechecks the
  source and the destination directory and rejects collisions. A directory's
  stamp describes the directory entry, not every file within it. Deletion is
  recursive. The viewer warns about unsaved edits below the selected path.
  Outputs and sent attachments remain read-only.
- `git` is independent of files and can reveal file content in patches and
  commit history. The directory must itself be a checkout root. Status, history
  in pages of 50 and patches on demand are available in read-only mode. Write
  access adds single-path stage and unstage plus a commit of the reviewed
  index. A revision covers the branch reference, HEAD and raw index changes.
  The host serializes these operations with local Git mutations, refuses stale
  reviews and blocks writes during conflicts or an operation in progress.
  This API never pushes, switches branches or discards working files.
- `terminal` requires write access and an explicit open. Shell IDs belong to
  one grant, project, session or draft and working directory. Listing and
  reattaching cannot expose other shells on the host. A panel close releases
  the viewer. A terminal close or grant revocation ends the corresponding
  shells. Commands run as the host's operating system user with access outside
  the project. Forgetting the client link alone cannot stop a remote shell.
- `preview` requires write access and a shared session. Linux can attribute
  service and process ports to a session. The host also follows linked shell
  process trees on Linux, macOS and Windows. Where process attribution is
  limited to linked shells, the pairing form enables previews only after
  the host has explicitly allowed terminals. The host drops a preview grant
  that lacks that prerequisite. Each target has an opaque identity bound
  to the grant, session, location, process or service, address and port.
  Linux also binds the socket inode. The host rechecks the target on every
  request. See [previews](previews.md).

The host accepts WebSocket upgrades at `/api/machine/v1/channel` over the
same HTTPS or pinned LAN transport. Reverse proxies must pass upgrades there
as well as for the normal Sillage sockets. Browsers never receive the peer
secret. Their authenticated Sillage bridges `/api/machines/links/:id/terminal`
to a shell stream, and `POST /api/machines/links/:id/preview` signs in to an
isolated preview origin. A channel carries only a terminal ID or a validated
session preview request. A revoked grant or forgotten link also cuts the
corresponding open channels.

### Session settings on a linked machine

The local and remote composers build the same controls from a host-specific
environment. The local adapter reads the signed-in account’s hooks. The linked
adapter uses the following operations on the private machine protocol.

- A writable project list advertises `composer: 1`. Older hosts keep the existing
  `start` and `send` flow. The project directory never starts a CLI probe.
- `draft: 1` adds a new-session page. Only that page requests `draft` for one
  project. It reads CLI availability, versions, the grant owner's most recent
  activity by CLI there, active worktree names and topic names and colours.
  Paths, account credentials and topic authors stay on the host. An older host
  can still offer `settings` without these operations.
- `personalDraft: 1` allows a writable link covering all projects to request a
  `draft` with a null project ID. The last-used CLI comes from the granting
  account's personal discussions. A personal `launchIn` keeps the project,
  worktree and topic IDs null. The host creates the managed workspace on the
  first send. With file access the client can stage and discard uploads before
  that send, but cannot browse a disk or refer to a workspace path. Receipts
  use the same client message ID across retries. A link restricted to project
  IDs never gains access to discussions, even if it includes every project.
- The optional `worktrees` permission requires write access and is independent
  of Git, files and terminals. On a project rooted at a Git repository with a
  first commit, `draft.treeBase` advertises the current branch or `HEAD`.
  `worktree` takes the project ID, branch name and base ref. The host uses
  Sillage's worktree service and the granting account, skips checkout hooks,
  rechecks the grant before Git writes, and returns a tree ID or a short
  failure code. The name is unique in the project. A branch that already
  exists keeps its history. After a lost reply the client rereads the list
  without replaying creation. The normal `launchIn` check still applies.
- `usage` reads one quota on that page, independently of other accounts, the
  message and the model catalog. The host resolves the signed-in account,
  checks for a subscription and consults the same quota board as its local UI.
  Only free readings can trigger a probe. Subscription tokens that require a
  model turn use the last known windows, even when those figures are old.
  The reply includes plan, windows and reading time. Credits and quota resets
  stay on the host. The request has no force-refresh flag.
- `launchIn` carries a chosen worktree or topic with the same checks as `launch`.
  It uses a distinct action so an older host cannot silently start a session in
  the project root. Both choices must still belong to the requested project.
- `settings` takes the project, CLI and optional session ID. It returns the
  project or account defaults for a draft, or the selected and applied values
  for a session. The host supplies its model catalog, effort levels, account
  labels, skill and sandbox availability, scoped MCP names and ACP choices.
  Catalog refresh uses the same host cache as the local UI. A missing catalog
  leaves the saved values and static controls available.
- `launch` takes the first message, a revision and a delta from the advertised
  defaults. A separate operation prevents an older host silently dropping a
  budget or permission choice. Existing sessions keep their CLI. `configure`
  updates one session via the same live reload as a local edit.
- The host validates edits against a per-CLI field list, native configuration
  schemas and the selected account’s choices. It checks access after asynchronous
  work and rejects stale revisions. A writable thread supplies its revision so
  the client can refresh settings and detect changes before sending. Message
  retries never overwrite a later configuration.
- The settings response excludes login credentials, billing history, MCP commands,
  transports or additional directory paths. A linked client cannot modify
  project or account defaults. Added agents use names and options from this
  host, even when the connecting Sillage has a different agent under the same key.

## Choose your connection

| Route | Best fit | What to configure |
| --- | --- | --- |
| **Tailscale + Serve (recommended)** | Private access from your own devices | Tailscale on the host and clients, then an HTTPS proxy to Sillage |
| **An existing VPN, such as WireGuard** | You already manage a private network | VPN routing, private DNS, firewall rules and an HTTPS reverse proxy |
| **Cloudflare Tunnel + Access** | Browser access without installing a VPN on clients | A tunnel, hostname and an Access policy restricting who can sign in |

A commercial VPN subscription for browsing the Internet is not necessarily a
network connecting your own devices. You need a route from your phone to the
machine running Sillage.

Sillage accounts can run agents and a terminal under the host's system account.
Keep access restricted to people you trust with that machine, and retain Sillage's
login. A reverse proxy alone does not restrict who can reach the application.

## Set up Tailscale

### 1. Connect the host and your devices

Follow the [official installation guide](https://tailscale.com/docs/install) for
the Sillage host and each client, including your phone. Sign them into the same
private Tailscale network (tailnet), and check that the host appears connected.
Your tailnet's access rules must allow the intended clients to reach it.

- **Linux:** install Tailscale on the machine running Sillage.
- **macOS:** install the app and enable its connection. If `tailscale` is absent
  from your terminal, follow the [macOS CLI instructions](https://tailscale.com/docs/reference/tailscale-cli?tab=macos).
  Serve can proxy ports with the macOS app; the restrictions on serving files do
  not prevent this setup.
- **Windows / WSL2:** install Tailscale on **Windows** and run Serve from
  PowerShell. First check that Windows can reach Sillage's port with
  `Test-NetConnection -ComputerName 127.0.0.1 -Port 7317` while Sillage is running.
  This uses [WSL's Windows-to-Linux forwarding](https://learn.microsoft.com/en-us/windows/wsl/networking).
  If that check fails, resolve WSL forwarding before configuring Serve. Use the
  Windows node's hostname. Tailscale [recommends against running both Windows
  and WSL clients simultaneously](https://tailscale.com/docs/install/windows/wsl2).
- **Docker:** install Tailscale on the host and publish Sillage's port on the
  host loopback interface, for example `127.0.0.1:7317:7317`.

Keep the host awake during remote use. On Windows, WSL must also remain running;
see the [Windows guide](windows.md). On macOS, the Sillage launch agent starts
with your user session. Screen locking is compatible with remote use; system
sleep is not. Do not assume closing a laptop lid leaves it available.

### 2. Give Sillage a private HTTPS address

Keep Sillage's default loopback listener and run on its host:

```bash
# Keep Sillage private while providing an HTTPS address to other devices.
tailscale serve --bg --https=443 7317
tailscale serve status
```

On Windows, run these commands in PowerShell; on Linux and macOS, use the host
terminal. Use `sudo` if your Linux Tailscale installation requires it. If your Sillage port
is different, replace `7317`. Follow the command's setup link if HTTPS needs to
be enabled in your tailnet. If port 443 already has a Serve mapping, inspect it
first and choose another available HTTPS port instead of replacing it.

Open the **exact HTTPS address printed by Serve** on your other device, with
Tailscale connected, then sign in to Sillage. Use the full `.ts.net` hostname,
not the machine's numeric VPN address: HTTPS certificates and host routing depend
on the hostname. No public domain or router port forwarding is needed for this
route. Serve remains private to your tailnet; **Funnel is a different feature
that exposes services publicly**.

Background mode keeps the proxy configuration active; it does not start Sillage
or keep a sleeping computer awake. See [Serve setup](https://tailscale.com/docs/features/tailscale-serve)
and the [command reference](https://tailscale.com/docs/reference/tailscale-cli/serve).

### 3. Verify from the phone

With Wi-Fi disabled and Tailscale connected, open the address over mobile data.
Check that you can sign in, open a conversation and see updates. This tests the
actual remote path rather than only your home network.

Use HTTPS for the installed PWA and browser features such as push notifications
and microphone access. Availability and permission prompts also depend on the
browser and operating system. On iPhone/iPad, add Sillage to the Home Screen and
open it there to enable supported web push notifications; see
[Apple’s requirements](https://developer.apple.com/documentation/usernotifications/sending-web-push-notifications-in-web-apps-and-browsers). A notification does
not make an offline host reachable.

To remove only the mapping created above:

```bash
tailscale serve --https=443 off
```

## Teach agents to share reachable preview links

Access to Sillage and access to an app created by an agent are separate. A preview
running on port 5173 needs its own route; exposing Sillage on port 7317 does not
expose other ports. The browser runs on **your device**, while the agent's server
runs on **the Sillage host**. A loopback link points at the wrong machine when
opened from your phone.

In Sillage, open **Settings → Instructions** (`/settings/consignes`) as an
administrator to set defaults for all projects. Use a project's instructions
panel for exceptions or project-specific ports. In repository mode, those project
instructions live in `AGENTS.md` or `CLAUDE.md`; see [how instructions work](sillage-md.md).

Copy this template after replacing the hostname and confirming the port allocation.
The hostname is a placeholder, not a working address. Use the host running the
preview; a separate VM or container may need additional routing.

```text
Remote browser and preview links

The user opens Sillage from another device over Tailscale.
The full VPN hostname of this development machine is: REPLACE_WITH_REAL_HOSTNAME.
Sillage's own HTTPS mapping on port 443 is reserved; do not change it.
Preview HTTPS ports 8443–8449 may be used when free.

When starting a web preview:
- Bind its backend to 127.0.0.1 on an available local port. For Docker, publish
  on 127.0.0.1 too.
- Inspect `tailscale serve status` and existing listeners before choosing ports.
  Never overwrite another project's mapping or stop its process.
- Expose the preview privately with Tailscale Serve, for example:
  `tailscale serve --bg --https=8443 5173`.
- Give the user the exact HTTPS hostname and port returned by Serve. Never
  offer localhost, 127.0.0.1, 0.0.0.0 or a container address as a remote link.
- Configure the app's allowed hosts, WebSocket/HMR URL and browser-facing API
  URLs for that address. Prefer same-origin API requests. Do not disable host
  checks or allow every origin to make the preview work.
- Check the returned URL with curl and confirm it serves the expected app,
  not just an HTTP 200. State when access from the user's device is unverified.
- Keep the preview process alive for review, and report its service name or PID
  and the mapping's cleanup command. Remove only mappings you created.
- Do not enable Funnel, publish a public tunnel or open public firewall ports
  for a private preview. If networking permissions are missing, explain the
  required setup instead of replacing the URL with a local-only link.
```

For agents running inside WSL with Tailscale on Windows, add that distinction to
these instructions: manage Serve through the Windows `tailscale.exe` CLI if WSL
interop and permissions allow it, otherwise ask the user to run the supplied
PowerShell command. Verify that each preview port is reachable from Windows
before publishing it. Do not install a second VPN client inside WSL to work around
missing access.

Start a **new conversation** after editing to ensure the agent receives the new
instructions. Existing sessions may retain an older prompt. These instructions
are guidance, not an automatic VPN configuration or a network access control.

For a Vite preview behind Serve on HTTPS port 8443, adapt the existing configuration:

```js
server: {
  host: '127.0.0.1',
  port: 5173,
  strictPort: true,
  allowedHosts: ['REPLACE_WITH_REAL_HOSTNAME'],
  hmr: {
    host: 'REPLACE_WITH_REAL_HOSTNAME',
    protocol: 'wss',
    clientPort: 8443,
  },
},
```

The hostname fields contain only the full DNS name, without a scheme or port.
The HMR port is the external HTTPS port, while 5173 is the backend port. Other
frameworks have their own host and origin settings; consult their documentation.
See [Vite server options](https://vite.dev/config/server-options).

After stopping that preview's process, remove its proxy with:

```bash
tailscale serve --https=8443 off
```

## Other VPNs and browser-only access

**Existing WireGuard or another private VPN.** Keep your established VPN rather
than adding Tailscale just for Sillage. Configure a route to the host and an HTTPS
reverse proxy listening on its VPN interface, forwarding to Sillage's loopback
port. Restrict ingress to the intended VPN clients and use a certificate trusted
by their browsers. A VPN encrypts network traffic, but plain HTTP does not become
an HTTPS browser context. Replace the template's Tailscale commands with your
actual proxy procedure and private hostname. [WireGuard quick start](https://www.wireguard.com/quickstart/).

**Cloudflare Tunnel + Access.** This is an alternative when client VPN software
is undesirable. Configure an Access application and an explicit allow policy for
your users before making the route available. The tunnel alone is not an identity
gate. Keep the Sillage login too, and test live conversation updates and terminal
connections through the proxy. This path introduces Cloudflare into the traffic
path. [Cloudflare private web application guide](https://developers.cloudflare.com/cloudflare-one/setup/secure-private-apps/private-web-app/).

## Troubleshooting

| Symptom | Check |
| --- | --- |
| Works on the host, not the phone | Host awake, Sillage running, both devices connected to the VPN, access rules allowing the chosen port |
| Sillage opens, but the app preview does not | Separate Serve mapping and a running preview process |
| Host rejected or page opens without live reload | Exact allowed hostname and external WebSocket/HMR port |
| HTTPS error | Full hostname printed by Serve, HTTPS enabled, correct port; do not bypass certificate validation |
| PWA, microphone or notifications unavailable | HTTPS, browser support, installation requirements and permissions |
| Works until logout, sleep or restart | Host power settings and startup of Sillage, VPN and, if applicable, WSL |

A successful request from the host does not prove the phone's VPN permissions or
connectivity. Always complete the check from the device you intend to use.
