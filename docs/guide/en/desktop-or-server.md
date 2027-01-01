---
title: Choose between Desktop and Server
nav: Desktop or Server
summary: Sillage comes in two editions with the same agents and project tools; this page says what differs, so you can pick one.
editions: [desktop, server]
where: ["{{ui:settings.title > settings.section.about}} | /settings/a-propos"]
keywords: [edition, compare, desktop app, self-hosted, accounts, password, push, pwa, webhook, which one, difference]
features: [desktop, server]
related: [getting-started, install-desktop, install-server, remote-access, users-and-permissions]
---

Both editions run the same Sillage: the same agents, conversations, projects, board, panel and settings. They differ in where Sillage lives and who can reach it.

- **Desktop** is an app for one person, installed on the computer where you code. It opens in its own window and bundles its own server.
- **Server** is a service on a host you control, reached from a browser, with accounts for the people you trust.

## Compare them

| Comparison | Desktop | Server |
| --- | --- | --- |
| Who it is for | One person | One person or several trusted people |
| Installed as | An app: macOS (Apple Silicon), Windows (x64), Linux (x64, arm64) | A service: one-line script on Linux or macOS (Apple Silicon), Docker, Kubernetes (Helm), WSL2 on Windows |
| Opened in | Its own window | A browser, from any device that can reach it |
| Sign-in | None. No password and no sign-in page: the launcher opens the single account | Password accounts. The first account is the administrator |
| Accounts | One | Several, created by an administrator in {{ui:settings.title > settings.section.accounts}} |
| Shared projects | No: nothing to share with | Yes: a project is {{ui:project.visibility.private}} or {{ui:project.visibility.shared}} |
| Network | The web interface listens on `127.0.0.1`. Linked machines can use a separate local connection | Loopback by default. A VPN or HTTPS proxy can serve the interface |
| Linked machines | Directly over the local network or Tailscale Serve | Directly over the local network, Tailscale Serve or public HTTPS |
| Remote access | {{ui:settings.title > settings.section.remoteAccess}} switch, through Tailscale ([remote-access](remote-access.md)) | Your own route: Tailscale, a VPN, a tunnel |
| Installable web app and push notifications | No | Yes, over HTTPS (see [remote-access](remote-access.md)) |
| Webhooks from the Internet, public conversation links, demo links for dev servers | No (the webhook test bench still works) | Yes |
| Previews of dev servers | Opens loopback ports directly, nothing to configure | Through a preview domain and listener, set up by an administrator |
| Updates | The app downloads them and restarts itself | An administrator updates from {{ui:settings.title > settings.section.about}}, by script or by pulling a new image |
| Data | In the app's own folder | In the install's data directory, or the Docker or Helm volume |

Desktop and Server keep separate data. A Server on the same machine has its own data and port.

## What stays the same

Agents use your own CLI sign-ins and settings on the machine, a session started in Sillage can be resumed in the CLI, and the project, board, worktree, terminal, scheduled task and benchmark features are in both. Agents pause when the host sleeps (Desktop keeps the computer awake while remote access is on), and on Desktop, quitting the app ends running sessions.

## How to choose

Pick **Desktop** to try Sillage, or when you work on one machine and only need to watch an agent there. Pick **Server** when agents should keep working while your laptop is closed, when you want to follow them from a phone with notifications, when several people use the same instance, or when automations need to be called from the Internet.

> [!WARNING]
> On Server, agents and terminals run under the host's system account, so a Sillage account can read and write what that account can. Create accounts only for people you trust with the machine.

Switching later does not move data: conversations stay with the edition that holds them.
