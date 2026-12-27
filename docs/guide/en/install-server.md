---
title: Install Sillage Server
nav: Install Server
summary: Put Sillage on a host you control with the one-line script, Docker, Kubernetes or WSL2, create the first administrator, and keep the service running.
who: Installing and updating the service is the host's administrator. The first account created in the browser becomes the Sillage administrator.
editions: [server]
where: ["{{ui:settings.title > settings.section.about}} | /settings/a-propos", "{{ui:settings.title > settings.section.accounts}} | /settings/comptes"]
keywords: [self-hosted server, install, script, docker, compose, kubernetes, helm, wsl2, macos, systemd, launchd, self-hosted, port 7317, first account, administrator, backup]
features: [server]
related: [getting-started, desktop-or-server, remote-access, users-and-permissions, updates-and-release-notes, storage-and-backup, connect-agents]
---

Sillage Server is a service on a machine you control: a Linux box, a Mac, a container or a cluster. You open it from a browser, and the agents run on that machine under its system account. By default it listens on the host's loopback interface, port 7317; to reach it from other devices see [remote-access](remote-access.md).

Pick the setup that fits the host. Each setup opens on the first run in the browser; with no account in the database, it creates the first one, and that account is the administrator. See [getting-started](getting-started.md).

## Linux, with the one-line script

Needs Linux x64 or arm64 with systemd, plus curl, tar and Git. In the host's terminal:

```bash
curl -fsSL https://raw.githubusercontent.com/MarlBurroW/sillage/main/install.sh | bash
```

The script installs under `~/.local/share/sillage`, sets up a systemd user service, enables lingering so the service survives logout, then checks that the server answers before it reports success. It uses the system's Node when that is 22.14 or newer; otherwise it downloads the current Node LTS for Sillage alone.

Open `http://localhost:7317` in a browser on that host (or through your own route to it).

- Logs: `journalctl --user -u sillage -f`.
- Memory of the sessions: each CLI and terminal has a limit, and all of them together may use 65% of the RAM. An administrator changes both in {{ui:settings.title > settings.section.sessions}}; see [services and resources](services-and-resources.md#limit-the-memory-of-sessions).
- Memory of the server alone: 1 GB, agents excluded; reaching it restarts Sillage. {{ui:resources.title}} shows the use and how to raise it. Installations older than this setting keep 256 MB until you run the script again: updating from the interface does not change it.

## macOS (Apple Silicon)

Run the same command in Terminal. Git must be present: if not, run `xcode-select --install` first. It installs under `~/.local/share/sillage` and runs Sillage as a launchd agent: it starts with your session and keeps running with Terminal closed, but nothing runs while the Mac sleeps. For an app in its own window, use [install-desktop](install-desktop.md) instead.

- Logs: `tail -f ~/.local/share/sillage/logs/sillage.log` (not rotated).
- Stop: `launchctl bootout gui/$(id -u)/io.github.marlburrow.sillage`. Running the script again starts it.

The process view ({{ui:services.title}}) is Linux only.

## Windows, with WSL2

Sillage runs inside WSL2 and you use it from your Windows browser.

1. In PowerShell as administrator, run `wsl --install`, and restart when asked. Ubuntu opens and asks for a Linux user name and password.
2. In the Ubuntu terminal, run the same one-line script. Under WSL it also enables systemd if needed, asks whether Sillage should start with Windows, and adds a Sillage entry to the Start menu that keeps WSL running and opens the browser.
3. Install and sign in the agents inside Ubuntu: Sillage drives the Linux CLIs, not the Windows ones.

Keep projects in the Linux file system (`~/projects`), not under `/mnt/c`: Windows drives are several times slower for Git and agents. See the [WSL2 guide](https://github.com/MarlBurroW/sillage/blob/main/docs/windows.md).

## Docker

The agent CLIs are not in the image: install the ones you use from the interface and they land in the data volume. Mount your credential directories to reuse sign-ins done on the host, and your projects. An [added agent](added-agents.md#keep-its-sign-in-with-docker) keeps its sign-in in a folder of its own, to mount too.

```bash
curl -fsSLO https://raw.githubusercontent.com/MarlBurroW/sillage/main/deploy/docker-compose.example.yml
mv docker-compose.example.yml docker-compose.yml   # then adjust the mounted paths
docker compose up -d
```

Without a browser at hand, create the first administrator from the command line:

```bash
docker compose exec -it sillage node /app/server/cli/user-create.js
```

### Browsers for agents in a container

The [agents' browsers](browsers.md) are off by default. Once they are on, the container needs one more option: Chromium opens pages in a sandbox, which Docker's default security profile forbids. Download Sillage's profile next to `docker-compose.yml`. It is Docker's own, plus what this sandbox needs:

```bash
curl -fsSLO https://raw.githubusercontent.com/MarlBurroW/sillage/main/deploy/sillage-seccomp.json
```

Add it to the service, then run `docker compose up -d`:

```yaml
services:
  sillage:
    security_opt:
      - seccomp=./sillage-seccomp.json
```

Where you cannot place a file, `seccomp=unconfined` works too, and lifts the whole profile. `--privileged` is not a shortcut: on Ubuntu, the host itself then refuses the sandbox.

## Kubernetes (Helm)

A chart builds on the same image and volumes as Compose.

```bash
helm install sillage ./deploy/helm/sillage \
  --namespace sillage --create-namespace \
  --set storage.data.storageClass=<a-block-storage-class> \
  --set ingress.enabled=true --set ingress.host=sillage.example.com
```

Open the ingress host: the first run creates the first account. Without a browser, `kubectl -n sillage exec -it deploy/sillage -- node /app/server/cli/user-create.js` does the same. Sillage runs as a single replica: its state is a SQLite database on a `ReadWriteOnce` volume, so give it a block storage class rather than NFS. The [chart README](https://github.com/MarlBurroW/sillage/blob/main/deploy/helm/sillage/README.md) covers ingress, WebSocket timeouts, egress, the agents' browsers where the cluster applies a seccomp profile, and what to back up.

## The first account

The first run's account step asks for a {{ui:onboarding.account.displayName}}, a {{ui:onboarding.account.username}} and a {{ui:onboarding.account.password}}. This account administers the instance. There is no open sign-up: an administrator creates other accounts in {{ui:settings.title > settings.section.accounts}}, with a temporary password that each person can replace at the start of their own first run, on first sign-in. See [users-and-permissions](users-and-permissions.md).

Agents and the terminal run under the host's system user, so whoever signs in can read and write that user's files. Use a strong password and keep Sillage behind a VPN or a protected HTTPS proxy rather than open on the Internet.

## Install the agents

The CLIs are optional at install time. Install and sign in the ones you want from the first run's {{ui:onboarding.step.agents}} step, or later from each CLI's page in {{ui:settings.title}}. On Server, installing CLIs is for administrators. See [connect-agents](connect-agents.md).

## Update

Sillage tells administrators when a release is out and what changed. Each setup updates its own way: see [updates-and-release-notes](updates-and-release-notes.md).

## Back up

Everything lives in the data directory: `~/.local/share/sillage` for the script and macOS installs, the data volume for Docker and Helm (mounted at `/home/node/.local/share/sillage` in the container). See [storage-and-backup](storage-and-backup.md) and the [install guide](https://github.com/MarlBurroW/sillage/blob/main/docs/install.md#back-up-and-restore).

For all setups in depth, see the [installation guide](https://github.com/MarlBurroW/sillage/blob/main/docs/install.md).
