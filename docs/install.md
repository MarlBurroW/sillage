# Install Sillage Server

[Back to the overview](../README.md) · [Looking for the desktop app?](desktop.md)

Choose the setup that fits the machine where your agents will run:

- [Docker](#docker)
- [Linux with systemd](#one-line-script-linux-no-docker)
- [macOS with Apple Silicon](#macos-apple-silicon)
- [Windows with WSL2](#windows-wsl2)
- [Kubernetes with Helm](#kubernetes-helm)
- [From source](#from-source-development)

For access from another device, follow the [remote access guide](remote-access.md).
The server listens on the host’s loopback interface by default; use a VPN or a
protected HTTPS reverse proxy to reach it remotely.

## Docker

The agent CLIs are not in the image: install the ones you use from the UI and
they land in the data volume. Mount your credential directories to reuse the
authentication done on the host, and your projects:

```bash
curl -fsSLO https://raw.githubusercontent.com/MarlBurroW/sillage/main/deploy/docker-compose.example.yml
mv docker-compose.example.yml docker-compose.yml   # then adjust the mounted paths
docker compose up -d
```

An agent [added by an administrator](guide/en/added-agents.md) is installed in the data
volume too, but signs in and keeps its sessions in a folder of its own under `/home/node`,
which no volume of the example keeps: `.config/goose` for goose, `.kimi-code` for Kimi
Code, `.qwen` for Qwen Code. Create it on the host for the user 1000, then add it to
`volumes`, as in `~/.config/goose:/home/node/.config/goose`. A key saved as a secret in
Sillage needs none of this. The image has no `uv`, which a few of these agents need.

Then open Sillage in your browser: with no account yet, it starts on the first-run
tour, which creates the first account (admin) and walks you through agents,
permissions, where instructions and memory live, your general instructions and
remote access, then leads to your first project. Without a browser at hand,
the command line does the same:

```bash
docker compose exec -it sillage node /app/server/cli/user-create.js   # first account, admin
```

Update by pulling a newer image tag. The UI tells you when a release is available
and what changed.

### The agents' browsers in a container

[Browsers for agents](guide/en/browsers.md) are off by default. The image has the
libraries and fonts they need, and Sillage downloads the Chromium itself into the data
volume when you ask for it. One option is missing: Chromium opens pages in a sandbox, and
Docker's default seccomp profile forbids the user namespaces it is made of. Download
Sillage's profile next to `docker-compose.yml`:

```bash
curl -fsSLO https://raw.githubusercontent.com/MarlBurroW/sillage/main/deploy/sillage-seccomp.json
```

Then add it to the service, and run `docker compose up -d`:

```yaml
services:
  sillage:
    security_opt:
      - seccomp=./sillage-seccomp.json
```

[That profile](../deploy/sillage-seccomp.json) is Docker's own plus three rules, for the
calls the sandbox makes ([`scripts/docker-seccomp.mjs`](../scripts/docker-seccomp.mjs)
writes it). They apply to everything in the container, agents included, which is why the
example leaves them out. Where you cannot place a file, `seccomp=unconfined` works as well,
and lifts the whole profile. Do not use `--privileged` or `apparmor=unconfined` for this: on
Ubuntu the host itself then refuses the sandbox. Sillage never starts a browser without one.

## Kubernetes (Helm)

A chart lives in [`deploy/helm/sillage`](../deploy/helm/sillage), built on the same
image and the same volumes as the Compose setup.

```bash
helm install sillage ./deploy/helm/sillage \
  --namespace sillage --create-namespace \
  --set storage.data.storageClass=<a-block-storage-class> \
  --set ingress.enabled=true --set ingress.host=sillage.example.com
```

Open the ingress host: the first-run tour creates the first account. Or from a
terminal:

```bash
kubectl -n sillage exec -it deploy/sillage -- node /app/server/cli/user-create.js
```

Sillage runs as a single replica with a `Recreate` strategy: the state is a SQLite
database in WAL mode on a `ReadWriteOnce` volume, and two pods writing to it means
corruption. Give the data volume a block storage class rather than NFS, whose file
locks SQLite cannot rely on. Leaving the class empty is not neutral either: when a
cluster has several default StorageClasses, Kubernetes picks the most recent one
without a word.

The [chart README](../deploy/helm/sillage/README.md) covers the rest: ingress and
WebSocket timeouts, egress the pod needs, the agents' browsers on clusters that apply a
seccomp profile, and what to back up.

## One-line script (Linux, no Docker)

Requires Linux x64/arm64 with systemd. The agent CLIs are optional here too:
Sillage installs the ones you want from the UI, you authenticate them yourself.

```bash
curl -fsSL https://raw.githubusercontent.com/MarlBurroW/sillage/main/install.sh | bash
```

This installs under `~/.local/share/sillage`, sets up a systemd user service and
enables lingering (so the service survives logout). It then checks that the server
actually answers before reporting success. Open Sillage in your browser: the
first-run tour creates the first account and sets the instance up. Later
updates happen from the web UI (Settings > About) or by re-running the script.

Logs go to the journal: `journalctl --user -u sillage -f`. Each line is JSON and names
the part of the server that wrote it (`subsystem`); the first, `starting`, lists the
settings in effect. `SILLAGE_LOG_LEVEL=debug` in a drop-in gives more. Every variable the
server reads is listed in [the specification](SPEC.md#15-deployment).

Each agent CLI and each terminal runs in a systemd scope of its own, with a memory limit
that covers everything it starts: past it, the kernel ends the largest process of that
session, and Sillage and the other sessions go on. By default each may use a fifth of
the RAM (at least 8 GB, at most half of it), and all of them together 65%. Administrators
change both in **Settings › Sessions**. The scopes sit in a slice per instance:
`systemctl --user status 'sillage-*.slice'` shows them, `systemd-cgtop --user` what they use.

Where the user systemd cannot give such limits (no memory controller delegated), sessions
share the service's memory, as they did before: the unit's `MemoryHigh=75%` then slows
everything down past that share of the RAM, the server included. `systemctl --user edit sillage`
changes it, and the override survives reinstalls.

The server process has its own limit on top, for its JavaScript memory alone: 1024 MB in
the service, the launchd agent and the Docker image. It is a ceiling, not a reservation. A
server that reaches it is restarted, and the administrators get a notification. **Resources**
shows the current use and the exact change for your setup: `SILLAGE_HEAP_MB` in the unit
(`Environment=SILLAGE_HEAP_MB=2048` in a drop-in), in the container's environment, or passed
to the script on macOS (`curl … | SILLAGE_HEAP_MB=2048 bash`). Linux and macOS installations
made before this variable existed keep 256 MB until the script runs again: the in-app update
does not rewrite the service.

The service uses the system's Node when it is 22.14 or newer. Otherwise the
installer downloads the current Node LTS under `~/.local/share/sillage/node`, for
Sillage alone, and refreshes it on each run. Any Node from 22.14 up works: every
native module ships as an N-API prebuild, which does not depend on the Node ABI, and
22.14 brings N-API 10, which better-sqlite3 needs.
The installer checks they load and rebuilds them if they do not, which then needs
a compiler (`build-essential` and `python3` on Debian/Ubuntu).

## macOS (Apple Silicon)

The same script installs Sillage Server on Macs with Apple Silicon, as a background
service your other devices can reach. For an app in its own window, see
[the desktop app](../README.md#install-the-desktop-app). Run it from Terminal:

```bash
curl -fsSL https://raw.githubusercontent.com/MarlBurroW/sillage/main/install.sh | bash
```

It needs git: if the Command Line Tools are missing, run `xcode-select --install`
first. As on Linux it installs under `~/.local/share/sillage`, fetches Node if the
system has none recent enough, then opens Sillage on port 7317 on the first-run
tour, which creates the first account. The service is a launchd agent: it starts with your session
and keeps running with Terminal closed, but nothing runs while the Mac sleeps.

- Logs: `tail -f ~/.local/share/sillage/logs/sillage.log`. The file is not rotated.
- Stop: `launchctl bootout gui/$(id -u)/io.github.marlburrow.sillage`. Re-running
  the script starts it again.
- Uninstall: stop it, then delete
  `~/Library/LaunchAgents/io.github.marlburrow.sillage.plist` and
  `~/.local/share/sillage`, which holds the database.

The process view (Services) is Linux only.

## Windows (WSL2)

Sillage runs inside WSL2, the Linux built into Windows 10 and 11, and you use it
from your Windows browser. Nothing to install beforehand but WSL itself, not even
Node.

1. In PowerShell, as administrator, install WSL and Ubuntu, then restart Windows
   when asked. Ubuntu opens and asks for a Linux user name and password:

   ```powershell
   wsl --install
   ```

2. In the Ubuntu terminal, run the same installer as on Linux:

   ```bash
   curl -fsSL https://raw.githubusercontent.com/MarlBurroW/sillage/main/install.sh | bash
   ```

   Under WSL it also enables systemd when the distribution lacks it, asks whether
   Sillage should start with Windows, and adds a **Sillage** entry to the Start
   menu. That entry keeps WSL running once the terminal is closed, starts
   Sillage if WSL was stopped, and opens Sillage on port 7317 in the Windows
   browser.

3. Install and sign in to the agents inside Ubuntu: Sillage drives the Linux
   `claude`, `codex`, `opencode` and `grok` (and the Antigravity and Copilot CLIs), not the Windows ones.

   ```bash
   curl -fsSL https://claude.ai/install.sh | bash && claude
   ```

Keep your projects in the Linux file system (`~/projects`), not under `/mnt/c`:
Windows drives are several times slower for git and the agents. The
[WSL2 guide](windows.md) covers Codex sign-in, how Sillage stays up, everyday
commands, troubleshooting and uninstalling. Tested on Windows 11 with WSL 3.0.1,
Ubuntu 26.04 and 24.04.

## From source (development)

Clone the repository and run these commands from its root.

Requires Node 22.14+ and pnpm 9, plus at least one agent CLI, from the host or
installed from the UI:

```bash
NODE_ENV=development pnpm install
pnpm db:generate          # only after changing packages/db/src/schema.ts
NODE_ENV=development pnpm dev  # API on :7317, Vite UI on :5317 with /api proxy
pnpm user:create          # optional: the first account from a terminal rather than the tour
```


## Back up and restore

Everything lives in the data directory: `~/.local/share/sillage` for the script
and macOS installs, the data volume in Docker and Helm (mounted at
`/home/node/.local/share/sillage` in the container). The desktop app keeps
its own, listed in the [desktop guide](desktop.md). Back these up together:

| Path | What it holds |
|---|---|
| `sillage.db` | conversations, journals, projects, cards, settings, and the encrypted Claude account sign-ins |
| `secret.key` | the key encrypting stored secrets and git credentials: without it they are unreadable, even with the database |
| `vapid.json` | the push notification keys: losing it unsubscribes every device |
| `attachments/`, `conversation-outputs/`, `memory/`, `skill-library/`, `worktrees/` | files the database refers to |
| `codex-accounts/`, `grok-accounts/`, `antigravity-accounts/`, `copilot-accounts/` | sign-ins of additional Codex, Grok, Antigravity and Copilot accounts |
| `acp-agents/` | agents installed from the ACP registry: without it, install them again from their page |

Do not copy `sillage.db` while the server writes to it: the copy can be torn.
Either stop the server first, or take an online copy with SQLite, which is
consistent and does not block Sillage:

```bash
sqlite3 ~/.local/share/sillage/sillage.db ".backup '/backups/sillage.db'"
```

To restore, stop the server, put the files back in place (remove any
`sillage.db-wal` and `sillage.db-shm` left next to the restored database), then
start it. Restore onto the release that made the backup, or a newer one: an
older release reports the database as migrated by a newer version.

## Align installed CLIs on deployment

On an installer-managed Server, the operator can put the absolute Sillage data directory
on one line in `$SILLAGE_INSTALL_DIR/align-installed-clis`. Remove that file to opt out.
After the new release starts listening, it checks the built-in CLIs once for that release
directory. Only an installed CLI with its standard executable name and a known older version
on the same major is eligible. A different major can require a data migration. Disabled,
custom and missing CLIs are skipped. The package goes into Sillage's managed directory.

During unattended Grok upgrades on Unix, the npm postinstall receives a temporary
`GROK_HOME` so its launcher and channel changes stay out of the signed-in account.

The same queue as Settings waits for each CLI to be idle and verifies the installed version.
Pending installs stand down if the operator switches releases or removes the opt-in file.
Check the service log for the result. `last-cli-alignment` records the release after the
queue settles, so a restart while a CLI is busy repeats the check. Cancelling a queued
job ends its wait. Retry a failed installation in Settings. Desktop, Docker and
source checkouts ignore this file.
