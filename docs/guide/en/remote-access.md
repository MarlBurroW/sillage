---
title: Reach Sillage from a phone or another computer
nav: Remote access
summary: Link Sillage installations, reach one from another device and set up push notifications.
who: Administrators manage local discovery, network sharing, the public address and Desktop remote access. Each account manages its links and notifications.
editions: [desktop, server]
where: ["{{ui:settings.title > features.machines}} | /settings/machines", "{{ui:settings.title > settings.section.remoteAccess}} | /settings/acces-distant", "{{ui:settings.title > settings.section.notifications}} | /settings/notifications", "{{ui:settings.title > settings.section.about > about.tour.welcome}} | /settings/a-propos"]
keywords: [linked machines, multiple instances, local network, pairing, remote CLI, remote activity, remote actions, remote dictation, remote session search, remote quotas, remote worktree, remote files, remote editor, remote attachments, remote Git, remote terminal, remote preview, mentions, mDNS, open on the go, use phone, resume on phone, phone, tablet, mobile, tailscale, serve, vpn, https, pwa, install app, home screen, push, notifications, qr code, cloudflare tunnel, wireguard, public address]
features: [remote-access, notifications, linked-machines]
related: [getting-started, desktop-or-server, install-server, install-desktop, activity-and-notifications, users-and-permissions]
---

Closing the browser does not stop an agent, so you can start a turn at your desk and follow it from your phone. What you need is a route from that device to the machine running Sillage, preferably over HTTPS. A VPN gives connectivity, not compute: if the host sleeps, Sillage is unavailable and agents stop.

How you get there depends on the edition.

## Link two Sillage installations

Open {{ui:settings.title > features.machines}} on both machines. Desktop and Server can each connect to the other directly. A link goes one way. The computer with your project runs the CLI and keeps its accounts, files and settings. It must stay awake with Sillage running. Repeat in the other direction if needed.

### On the same local network

1. On the machine with the project, open {{ui:machines.grants}} and turn on {{ui:machines.lan}}. Choose its private IPv4 address on a trusted network. Keep this tab open.
2. On the other machine, choose {{ui:machines.links > machines.connect > machines.local}}. Pick the computer from {{ui:machines.nearby}} or choose {{ui:machines.manual}} and enter its local name (for example `studio.local`) or private IPv4 address. Click {{ui:machines.request}}.
3. On the first machine, open {{ui:machines.verify}}. Compare all three groups on the two screens. Refuse an unexpected request or a different code. Name the device and choose all projects or select one or more. To open files as well, tick {{ui:machines.files.share}} before clicking {{ui:machines.approve}}. Access starts read-only unless you tick {{ui:machines.write}}.
4. On the other machine, confirm the matching code and click {{ui:machines.finish}} within three minutes.

A local link needs no Tailscale account. Network sharing and nearby discovery require an administrator. If macOS asks for local network access, allow it for Sillage. The computer advertises its name using mDNS. The encrypted connection uses TCP port 17319 on the selected address. Discovery may be blocked on guest networks.

If the local address changes on the same adapter and subnet, Sillage can select the new address and find the host again. If it cannot, check the selected address on the host. On the connecting machine, open {{ui:machines.links > machines.view > machines.changeAddress}} and enter the new private IPv4 address or local name. Sillage checks the certificate saved at pairing before using that address. A machine with the same name cannot take over the link.

### With an invitation

An invitation also works over HTTPS. On Desktop, turn on Tailscale remote access first. Both computers need a working Tailscale connection under the owner's login. On Server, use its public HTTPS name on port 443, or its Tailscale Serve name. The connecting computer must be able to reach it directly.

1. On the machine with the project, choose {{ui:machines.grants > machines.invite}}. Name the device, select the route if offered, choose the project scope and permissions, then click {{ui:machines.create}}.
2. Transfer the invitation privately. On the other machine, open {{ui:machines.links > machines.connect}}, select {{ui:machines.byCode}} if offered and paste the full code. It already contains the address. It works once and expires in ten minutes.

### Change what a machine can do

On the computer that runs the sessions, open {{ui:settings.title > features.machines > machines.grants}} and choose {{ui:machines.editAccess}} next to the device. You can change projects and tools without pairing again. Choose {{ui:apiTokens.projects.selected}} to share only the projects you select. {{ui:machines.everyProject}} includes future projects and personal discussions.

Choose {{ui:machines.write}} first if you need it. Switching from read-only clears the file and Git checkboxes so you can confirm the stronger access. Removing terminal access or removing a shared project closes shells opened through this link in the affected projects. Check what is running first.

### Follow a remote session

Look for a **small monitor on the project icon** in the rail or in the {{ui:phoneNav.projects}} strip on a phone. It marks a remote project. Choose it to see its sessions in the usual list. The computer name appears below the project name and at the top of the thread. If two projects have the same name, hover over the icons or open the project list to tell them apart.

Sillage initially shows the first three projects from each machine in the order set on that machine. Use **+** in the rail or {{ui:phoneNav.projects.add}} on a phone to find all shared projects. Search for a project or a machine, then choose which projects to keep at hand. This choice follows your account on this Sillage. You can hide them all by turning off {{ui:machines.show}} in {{ui:settings.title > features.machines}}. The {{ui:machines.view}} button beside each machine still works.

The list includes your unarchived sessions in projects you can still access. Sharing all projects includes future projects and personal discussions. To read those, open {{ui:discussions.title}} and choose the computer name. Welcome sessions, benchmark sessions and personal scheduled runs stay on their machine.

To start a personal discussion, choose {{ui:discussions.title}}, the computer, then {{ui:discussions.new}} (**+** at the top on a phone). This requires write access and sharing all projects. Pick a CLI and model on that computer. You can attach a file if the link allows it. The first message creates a folder on that computer, outside your projects. Older hosts may only offer existing discussions.

Open a session to follow replies as they arrive. **Read-only** access shows message text. With write access, you can also follow reasoning when the CLI provides it and expand tool calls to read the command and its available output. Sillage loads large results when you expand the call. If you see a preview, open the session on the host for the rest.

### Follow several computers at once

Open Activity. A small monitor and the computer name identify remote sessions. An open Sillage follows the linked machines while you work elsewhere. A question can bring up an alert that takes you to the right thread. Once the request is visible in Activity, the banner clears while the session keeps waiting. On a computer, open a tile over the wall and close it to return to the same view. On a phone, you can answer simple requests directly from Activity. A missing source indicator lets you retry a connection or identify a host that needs updating.

With write access, favorites and read markers follow the account on the host. Open the thread and reach the latest message to mark it read. The wall preview leaves it unread. The session menu lets you mark it read or change its star. Read-only links can show running and waiting sessions without sharing those personal markers. After waking your device, check Activity for changes. The link does not forward phone push notifications or copy notification history.

Use Ctrl + K (⌘ + K on Mac) to look up remote session titles. To also search **message text**, enter at least three characters and use the monitor icon, {{ui:machines.searchMessages}}. Pick one computer or {{ui:machines.searchAll}}. Only the chosen machines receive that search. Select a match to open its turn.

With {{ui:machines.organize}}, you can file a session under a project topic. In its menu choose {{ui:shell.topics.moveTo}}, then a topic on the host, {{ui:shell.topics.newFor}} or {{ui:shell.topics.none}}. On a phone, press and hold the session to open this menu. Other project members can see the topic.

The same menu lets you rename or archive a session on the host. A session must finish its work first. Archiving **permanently deletes its code checkpoints**. You can restore the conversation from {{ui:machines.archives}} in the project list.

### Control a remote turn

The machine name at the top of the thread tells you where the agent is working. Switching projects leaves it running there. Scroll up to read without new replies pulling you to the bottom. Sillage remembers where you were when you left the thread. Sending a message brings you back to the live end.

To find an answer, open {{ui:conversation.search}} (Ctrl + F or ⌘ + F) or pick {{ui:toolbar.tool.turns}} in {{ui:toolbar.more}}. Both use the part of the thread shared with this machine. On a computer, the ticks to the left of the thread take you to a turn. The toolbar follows your pinned choices. On a phone, find both commands under {{ui:toolbar.more}} at the top of the thread.

- Type in the usual field. While the agent works, {{ui:composer.send.queue}} saves a message for later. You can edit queued text, remove a message or deliver it with {{ui:composer.steer.aria}} when the CLI supports steering.
- On a computer, press the up arrow in the empty field to reach a pending request. Use the arrow keys to choose an option and Enter to reply. During a turn, Ctrl + Enter (⌘ + Enter on Mac) sends a correction with {{ui:composer.steer.aria}} when that button is available.
- Answer questions in the thread. Check a command before allowing it. You can also review a plan or fill in a form. Return to the host for secret questions, sign-in links or operations whose full details Sillage cannot show.
- When an agent delegates work, choose {{ui:toolcall.subagent.view}} on the call. The {{ui:panel.agents.title}} panel follows that work on the same machine. Open a nested agent there and go back one level at a time. Only the thread you open loads in detail. This requires a writable link.
- When the CLI supports it, {{ui:subagent.pane.stop}} stops just the sub-agent working in the background.
- Use {{ui:composer.stop}} to interrupt the current turn. On a computer you can also press Escape twice. Queued messages may start another turn. Remove them to clear the queue.

If the connection drops, leave the thread open. Sillage reconnects and checks which messages the host received. Reloading the same tab can recover a draft or an unconfirmed send for up to 24 hours if browser storage is available. If delivery is still uncertain, use {{ui:outbox.resend}} to retry with the same message identifier. Sillage never resends automatically on reload. Closing the tab or signing out can discard unsent text. Older hosts may show only completed messages and offer fewer controls.

Type `/` at the start of the field for the remote CLI's commands. A new session uses the selected account and worktree. An open session suggests the commands the CLI has published. On a supported idle session, {{ui:conversation.compact.action}} and `/compact` ask that CLI to summarize the context. A command with arguments or attachments goes to the CLI as a message.

Use {{ui:conversation.aside.open}} on the toolbar or in {{ui:toolbar.more}} to ask a question without interrupting the turn. It uses the remote account's quota. Only {{ui:conversation.aside.toComposer}} brings an answer into your draft. Closing the panel discards the exchange. This requires a session that already has context in a supported CLI.

Type `@@` to reference another session in the same project on the same computer. Pick its title or use **+**. The link in the thread opens the remote session. Your title search stays on the Sillage where you type.

Use the microphone to dictate into a draft or reply. The device where you type uses its own dictation settings. If you send while speaking, Sillage waits for the last words. An error leaves the draft for you to review.

Remote messages can contain up to 32,000 characters. If you paste more, the field keeps the entire text so you can shorten it or split it into several messages.

### Try a different approach on the same host

With write access, hover over one of your messages and choose {{ui:message.fork.action}}. On a phone, use the three dots beside the message. The branch opens with the earlier history and the text you chose in its composer. Rephrase it before sending. Attach files again if needed. The draft in the original conversation stays in place.

To switch CLIs, choose {{ui:conversation.handoff.menu}} in the toolbar or {{ui:toolbar.more}}. The target must have another CLI installed and enabled. Choose its model, account and context budget. The new conversation keeps the original project, worktree and topic. Open the source conversation to look back, write a new request or select {{ui:conversation.continuation.start}}. That button sends a separate request and leaves your draft alone. The transfer itself starts no turn.

### Set up the CLI for a remote session

With write access, open the remote project and choose {{ui:machines.new}} or the bottom **+** on a phone. The computer name stays at the top. If you choose Codex on your studio Mac, that Mac runs Codex against its own files.

1. Choose one of the CLIs available on that machine. Sillage selects the last one used in the project when available. Look above the message on a computer. On a phone, tap the CLI name near the field.
2. Compare accounts below the field. On a phone, tap the gauge under the project name or open the CLI list. Percentages show the share **already used**. When another account has more room, tap it to switch. Sillage leaves the choice to you.
3. Select the model to change it and adjust reasoning effort when available. On a phone, this button opens all settings. On a computer, {{ui:composer.settings.all}} beside the model opens the other CLI settings. For example, Claude Code offers {{ui:composer.setting.budget}} to cap spending in US dollars.
4. Choose a project worktree or topic near the field. With {{ui:machines.organize}}, open {{ui:draft.topic}} and choose {{ui:shell.topics.newFor}} to create a topic on the host. If your destination disappears before you send, Sillage asks you to review the choice and keeps your text.

To create a worktree, the host must also allow {{ui:machines.trees.create}}. In a Git repository with at least one commit, open {{ui:worktree.root.label}} and choose {{ui:worktree.new}}. Enter a branch name and, if needed, a starting point. The host creates the worktree when you confirm, before you send your message. Git reuses an existing branch and skips checkout hooks during creation. If the connection drops, check the list before trying again.

You can start writing while quotas load. Sillage uses free readings or the last limits the other machine saw. For a Claude subscription added with a token, this page never spends a model turn to refresh the gauge. Usage-based accounts, OpenCode and added ACP agents have no shared gauge.

A draft starts with the remote project or account defaults. Adjust them before sending the first message. Switch CLIs and come back to find the settings you chose for each one in this draft. For an existing session, the host saves each change as you make it. If the CLI needs a restart to apply a choice, the setting shows the value still in effect. Defaults for other sessions stay unchanged.

If the catalog is unavailable, the saved selection remains visible. Choose {{ui:machines.retry}} to reload it. If someone changed the draft defaults on the host in the meantime, you can use the new values and keep your text. An older host may omit gauges, the worktree selector or some CLI settings.

Sign-ins and account-wide settings stay on the host. Its owner can grant access to new terminals when pairing or in {{ui:machines.editAccess}}.

### Open files in a linked project

On the host, tick {{ui:machines.files.share}} when accepting a pairing request or creating an invitation. This option starts off. For an existing link, use {{ui:machines.grants > machines.editAccess}}. Shared folders may include hidden files such as sensitive configuration files.

- Open the {{ui:panel.tab.files}} panel in the linked project. Its header names the machine. Browse the project folder or the worktree selected for the session. At the root, search by file name. Listings contain only names and entry types.
- In the thread, click a recognized path to open the file at the cited line when specified. Open {{ui:machines.files.outputs}} to find files produced by this session. A personal discussion gives access to its outputs and attachments.
- Read-only links can also open and download files. Sillage displays PNG, JPEG, GIF and WebP images up to 20 MiB. For large files and other binary formats, choose {{ui:filetree.entry.download}}.

With {{ui:machines.write}}, edit existing UTF-8 text files up to 2 MiB. {{ui:editor.save}} writes to the other computer. If the agent changed the same file, use {{ui:editor.conflict.compare}} before choosing which version to keep. Your draft stays in memory while this page is open. Session outputs and sent attachments open read-only.

In the composer, type **@** and choose a project file or folder to mention it. Tab opens the selected folder. Use the paperclip in the panel to attach a copy of the saved file. The **+** menu in the composer, drag and drop and paste send files from your device to the host. You can attach up to five files of 20 MiB each, starting with the first message. Click a sent attachment in the thread to open it again.

To manage entries, the host must also enable {{ui:machines.workspace.entries}}. Use {{ui:machines.files.add}} for a new file or folder. Open the menu beside an entry to rename, move or delete it. Pick an existing destination inside the same project folder or worktree. Check the machine and path before confirming. Deleting a folder removes its contents. Save or discard edits under that path first.

### Run a project action

Ask the host to enable {{ui:machines.write}} and {{ui:panel.tab.actions}} for this link. Open **⚡** in the remote conversation toolbar or {{ui:toolbar.more}}. Run an approved action in the session workspace, stop a service or inspect the latest output for that action across the project. A proposal must be reviewed on the host. This permission shares commands and their output, even without interactive terminal access.

The tab that launched a task can alert you when it ends, even in another project. Open the alert for its output. Sillage shows the end of long logs.

### Use Git, a terminal and a preview on another machine

On the computer that hosts the project, choose each permission separately when pairing or under {{ui:machines.editAccess}}. All permissions start unchecked. The panel names the machine at the top. On a phone, choose a tool at the bottom. The corresponding tools must also be enabled in your own Sillage.

- **{{ui:panel.tab.git}}** shows the branch, changes, diffs and commit history from the project or session worktree. The folder must be a Git root. Even {{ui:machines.workspace.gitView}} reveals file content in diffs and history. With {{ui:machines.workspace.gitEdit}}, use **+** and **−** to include or remove paths. Review the branch and every staged file before committing, including files staged on the host. If the branch or staging area changed, refresh and check again. The commit stays on that machine. Branch management, conflict resolution and push remain outside this panel.
- **{{ui:panel.tab.terminals}}** opens a new shell in the selected directory. This link can reconnect to the shells it opened in this session. Closing the panel leaves the shell running. Close the terminal itself to end it. **Commands run with the operating system account's permissions, even outside the project.**
- **{{ui:panel.tab.preview}}** opens a private view of a running web app. In a session, start your development server from its linked terminal, for example with `pnpm dev`, then open the tab. If the list is empty and you have terminal access, choose {{ui:notifications.terminal.open}}. If the project is on macOS or Windows, allow terminals first when pairing to enable {{ui:machines.workspace.previewLinked}}. Servers started in a terminal outside Sillage stay off the list. Linux can also find servers started by this session's agent. Choose a server from the list. A Server installation displaying previews needs its [preview domain](previews.md) configured. Desktop sets up a private listener automatically. Use {{ui:preview.pick}} on compatible pages to add an element to your draft.

The preview supports forms and WebSockets for live reload. Interactions can change data on the host. Apps requiring their own sign-in cookies or authorization headers may not work. The link cannot publish a public demo or open an arbitrary port.

> [!WARNING]
> Write access includes reading tool inputs and output, approving operations and choosing an already connected account, budget and CLI permissions. Project selection limits the sessions shown. The CLI still runs as the host’s operating system user. Grant access only to your own trusted devices.

Choose {{ui:machines.revoke}} under {{ui:machines.grants}} on the host to end access. Turning off LAN sharing pauses local connections. {{ui:machines.forget}} on the connecting machine removes its saved link. Revocation closes the terminals opened through that grant and cuts the live connections. It leaves agent sessions running. Close any running shells first if you only forget the link.

Forgetting a link leaves the old grant on the host. You can revoke it there. To link the computers again on the local network, approve a new request on the host, then confirm the matching codes on the other computer. You can also use a fresh invitation.

## Desktop: turn on remote access

The Desktop web interface listens on `127.0.0.1` only. {{ui:settings.title > settings.section.remoteAccess}} opens it to your own devices through Tailscale Serve, with nothing opened on your router. The section is for administrators and exists on Desktop only.

1. Install [Tailscale](https://tailscale.com/download) on this computer and on your devices, and sign them into the same tailnet.
2. Open {{ui:settings.title > settings.section.remoteAccess}} and turn on {{ui:remoteAccess.toggle.title}}. The switch stays off while Tailscale is missing, not connected, or has HTTPS certificates disabled for the tailnet; the page says which.
3. Open the address shown under {{ui:remoteAccess.address.title}} on your phone, or scan its QR code. The icon beside the address copies it.

Sillage accepts only the Tailscale account that owns the machine. A device signed into that account is signed into Sillage at once, with no password. Others on the tailnet, and visitors through Funnel, are refused; if the page warns that Funnel is on, turn it off.

If Tailscale will not let Sillage configure Serve itself (on Linux this needs `sudo` unless your account is Tailscale's operator), the page prints the one command to run. While remote access is on, the app keeps the computer from sleeping, though the screen may turn off; quitting Sillage ends the access. Desktop has no push notifications and no installable app: the phone uses the page in a browser.

## Server: pick a route

Sillage Server listens on the host's loopback by default. Choose one way to reach it, and keep Sillage's own sign-in on top of it.

| Route | Best for |
| --- | --- |
| Tailscale with Serve (recommended) | Private access from your own devices |
| An existing VPN such as WireGuard | A private network you already run: add routing and an HTTPS reverse proxy |
| Cloudflare Tunnel with Access | Browser access with no client VPN: add an Access policy, the tunnel alone is not an identity check |

With Tailscale, install it on the host and on each device, sign into the same tailnet, then on the host run:

```bash
tailscale serve --bg --https=443 7317
tailscale serve status
```

Open the exact `https://<host>.<tailnet>.ts.net` address that Serve prints, not the numeric VPN address. Check it from the phone over mobile data. Serve stays private to your tailnet; Funnel would publish it, so do not use it. If port 443 already has a mapping, pick another HTTPS port. Windows with WSL2, macOS and Docker have their own details in the [remote access guide](https://github.com/MarlBurroW/sillage/blob/main/docs/remote-access.md).

> [!WARNING]
> Sillage accounts run agents and a terminal under the host's system account. Restrict access to people you trust with that machine.

### Set the public address

Sillage puts its address in notifications, webhook URLs and links it gives agents. An administrator confirms it in the welcome conversation, on its {{ui:welcome.address.title}} card, under {{ui:onboarding.address.public}}. It starts from the address your browser is using.

Once an address is saved, Sillage answers on that host only, plus its own local address on the host itself. Sillage checks that the new address responds, then takes you there to sign in again. An untouched local address is not saved. To set it later, open a welcome conversation from {{ui:settings.title > settings.section.about > about.tour.welcome}} and ask the agent for the address. The address can also be set as `public_url` in the `[server]` table of the configuration file; the one saved from the conversation takes precedence.

## Install Sillage as an app (Server)

An installable web app needs HTTPS. In the welcome conversation, the {{ui:welcome.address.title}} card ({{ui:welcome.address.title.member}} for other accounts) shows a QR code of the address and the way in:

- iPhone and iPad: Safari, Share, Add to Home Screen.
- Android: Chrome, menu, Install app.

It runs full screen with its own icon. On iPhone, this is a condition for notifications.

## Turn on push notifications (Server)

Notifications are per device and need HTTPS.

1. On the device, open the installed app (on iPhone, from the Home Screen icon).
2. Go to {{ui:settings.title > settings.section.notifications}}, tab {{ui:settings.notifications.tab.devices}}.
3. Click {{ui:push.enable}} ({{ui:push.enable.short}} on a computer).
4. Check it with {{ui:push.test.title}}: choose a delay, click {{ui:push.test.send}}, and close Sillage to see it arrive.
5. On the {{ui:settings.notifications.tab.alerts}} tab, the {{ui:push.prefs.column.devices}} column chooses what reaches your devices: decisions, agent requests, finished turns, usage limits, failing scheduled tasks and more. These choices apply to all your devices.

{{ui:push.devices.title}} lists each device, with a way to remove it. Nothing is sent to the device where Sillage is open in front of you: it shows a toast instead. A notification does not make an offline host reachable.

![Settings, Notifications: each kind of alert, in Sillage and on devices](screenshot:editions)

## When it does not work

| Symptom | Check |
| --- | --- |
| Works on the host, not on the phone | The host is awake and Sillage runs; both devices are on the VPN; your access rules allow the port |
| HTTPS error | The full hostname Serve printed; HTTPS enabled for the tailnet |
| Notifications or install unavailable | You are on HTTPS, the browser supports it, and on iPhone you opened the Home Screen app |
| A dev server preview does not open | It needs its own route: exposing Sillage does not expose other ports. See [previews](previews.md) |
