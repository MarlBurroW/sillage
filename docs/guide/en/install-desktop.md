---
title: Install Sillage Desktop
nav: Install Desktop
summary: Download the app for your system, get past the first-launch warning, and know where its data lives.
editions: [desktop]
where: ["{{ui:settings.title > settings.section.about}} | /settings/a-propos"]
keywords: [download, macos, dmg, windows, exe, linux, deb, appimage, install, smartscreen, gatekeeper, git, uninstall, apple silicon, arm64]
features: [desktop, desktop-updates]
related: [getting-started, desktop-or-server, updates-and-release-notes, remote-access, connect-agents]
---

Sillage Desktop is an app for one person: it bundles Sillage's server and its own Node, starts them when you open it, and shows the interface in its own window. There is no server to set up, no account to create and no password.

Download the package for your system from the [latest release](https://github.com/MarlBurroW/sillage/releases/latest) or from the [download page](https://usesillage.dev/download.html).

| System | Package |
| --- | --- |
| macOS, Apple Silicon (macOS 13 Ventura or later) | `Sillage-mac-arm64.dmg` (or `.zip`) |
| Windows 10 or 11, x64 | `Sillage-win-x64.exe` |
| Debian, Ubuntu (x64 or arm64) | `Sillage-linux-amd64.deb`, `Sillage-linux-arm64.deb` |
| Other Linux (x64 or arm64) | `Sillage-linux-x86_64.AppImage`, `Sillage-linux-arm64.AppImage` |

The one thing to install yourself is Git (the `.deb` pulls it in). The apps are not signed or notarized yet, so each system warns on the first launch.

## Install on macOS

1. Open the `.dmg` and drag Sillage into Applications. Keep it there: that is where it can update itself.
2. Open Sillage. macOS refuses it the first time: open System Settings, Privacy & Security, and click Open Anyway. From Terminal, `xattr -dr com.apple.quarantine /Applications/Sillage.app` does the same.
3. If Git is missing, run `xcode-select --install` for Apple's Command Line Tools.

## Install on Windows

1. Install [Git for Windows](https://git-scm.com/download/win). Sillage uses its Git and its Bash, which run project actions and scheduled-task checks; Claude Code needs it too.
2. Run `Sillage-win-x64.exe`. It installs for your user, without administrator rights.
3. SmartScreen warns on the first run: click More info, then Run anyway.

Terminals open in PowerShell (PowerShell 7 when installed).

## Install on Linux

On Debian and Ubuntu, use the `.deb`:

```bash
sudo apt install ./Sillage-linux-amd64.deb
```

It installs Git and the AppArmor profile that Ubuntu 24.04 and later require before the window's Chromium can start. The AppImage suits other distributions; on Ubuntu 24.04 and later it does not start without such a profile.

## First launch

The window opens at once on a startup page while the server boots, then the first run starts: what Sillage is and your agents, then a conversation with one of them that sets up the rest (appearance, permissions, your instructions, access from your other devices) and leads to your first project. Open a new one from {{ui:settings.title > settings.section.about > about.tour.welcome}}. See [getting-started](getting-started.md).

Install the agent CLIs you want from the app; it brings its own npm. It reads your login shell's environment at launch (your user environment on Windows), so CLIs installed with Homebrew, npm or nvm are found as in your terminal. See [connect-agents](connect-agents.md).

## What running the app means

- On macOS, closing the window leaves the app and its sessions running; quit with <kbd>⌘</kbd> <kbd>Q</kbd>. On Windows and Linux, closing the last window quits.
- Quitting ends running sessions and stops the server, which can take a few seconds with nothing on screen.
- Nothing runs while the computer sleeps. A scheduled task that came due during sleep runs once on wake. While remote access is on, the app keeps the computer from sleeping; the screen can still turn off.
- The window's header follows the app's theme. Windows and Linux keep native window buttons; a menu button opens application commands.

## Where the data lives

| System | Data folder |
| --- | --- |
| macOS | `~/Library/Application Support/Sillage` |
| Windows | `%LOCALAPPDATA%\Sillage` |
| Linux | `~/.config/Sillage` |

The database (projects, conversations, settings) and the files it refers to are in `data/`; the server log is `logs/server.log`. Your project folders stay where they are, outside this folder. Back up the folder to keep your conversations: see [storage-and-backup](storage-and-backup.md).

## Update

The app checks when it starts, then every four hours, downloads a new version in the background, and offers {{ui:about.desktop.install}} in {{ui:settings.title > settings.section.about}}. On macOS and with the AppImage, a downloaded version also installs when you quit. See [updates-and-release-notes](updates-and-release-notes.md).

## Uninstall

- macOS: quit Sillage, then delete `/Applications/Sillage.app` and `~/Library/Application Support/Sillage`.
- Windows: uninstall Sillage from Settings, Apps, then delete `%LOCALAPPDATA%\Sillage`.
- Linux: `sudo apt remove sillage`, or delete the AppImage, then delete `~/.config/Sillage`.

Deleting the data folder deletes your conversations.
