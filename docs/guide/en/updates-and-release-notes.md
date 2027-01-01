---
title: Keep Sillage up to date and read what changed
nav: Updates and release notes
summary: How Server and Desktop learn about and apply an update, and where to read what each version brings.
who: Updating Server is for administrators. Everyone reads the release notes.
editions: [desktop, server]
where: ["{{ui:settings.title > settings.section.about}} | /settings/a-propos", "{{ui:settings.title > settings.section.releaseNotes}} | /settings/notes-de-version"]
keywords: [update, upgrade, version, changelog, what's new, release, restart, docker pull, helm upgrade, installer]
features: [release-notes, desktop-updates, restart-resume]
related: [install-server, install-desktop, connect-agents, storage-and-backup, getting-started]
---

Sillage tells you when a new version is out, updates itself where it can, and shows what each version brings. The versions of the agent CLIs are a separate matter: see [connect-agents](connect-agents.md).

## See your version and check for updates

Open {{ui:settings.title > settings.section.about}}. The top of the page gives your version, whether a newer one exists, and the build date. Administrators can click {{ui:about.check.now}}. When a newer release exists, the page names it with the button that brings it, a dot marks {{ui:settings.section.about}} in the list of settings and, for administrators, {{ui:settings.title}} in the rail. On Desktop, the rail's dot waits until the new version is downloaded and ready.

On Server, Sillage checks every hour. Administrators receive one notification per new version; for a script or macOS install, it has a button leading to the update.

## Update Server

How you update depends on how Sillage was installed. {{ui:settings.title > settings.section.about}} knows which, and shows the right action.

- **Script or macOS install**: an administrator clicks {{ui:about.confirm.action}} (the button named "Update to <version>" on a phone) and confirms. Sillage downloads and switches to the new version, then restarts; the page reloads itself once the new version answers. The dialog tells you how many sessions are working right now. Running conversations are interrupted, then [resume by themselves](#after-a-restart-or-a-crash), and the service is unavailable for a few seconds. If it fails, the page shows the log and {{ui:about.retry}}. Re-running the install script works too.
- **Docker**: the page shows the pull command, `docker pull ghcr.io/marlburrow/sillage:<version>`; pull the new image, then recreate the container.
- **Kubernetes**: the chart runs the same image, so the page shows the Docker instructions. Upgrade the chart instead, with `helm upgrade sillage ./deploy/helm/sillage --reuse-values --set image.tag=<version>`. Migrations run at startup.
- **Other installs** (a checkout, a manual layout): get the new version from GitHub. The page says so.

Accounts that are not administrators see {{ui:about.update.askAdmin}}.

> [!TIP]
> Back up the data directory before a big jump, and restore onto the same release or a newer one: an older release opens a database a newer one migrated, but may not read everything in it. See [storage-and-backup](storage-and-backup.md).

On Server managed by the installer, an operator can opt in to [updating the installed CLIs on deployment](https://github.com/MarlBurroW/sillage/blob/main/docs/install.md#align-installed-clis-on-deployment). Sillage waits until each CLI is idle. It only upgrades enabled, built-in CLIs with a standard installation and an older version in the same major series. For example, OpenCode 2.6 can move to 2.7. OpenCode 1 stays on version 1.

## Update Desktop

The app checks for updates when it starts and then every four hours, and downloads a new version in the background. {{ui:settings.title > settings.section.about}} shows the download, then the version that is ready. If a newer release comes out while a version waits, the app downloads it in its place: it keeps checking every four hours, and right away when {{ui:settings.title > settings.section.about}} lists a newer release. Click {{ui:about.desktop.install}} and confirm: Sillage closes, installs and reopens. Running conversations are interrupted, and Sillage [offers to resume them](#after-a-restart-or-a-crash); your data stays where it is.

- **Windows**: the version installs only from this button, not when you quit, behind a visible installer window.
- **macOS**: Sillage replaces itself in the Applications folder. Run from the disk image or another folder, it cannot, and the page says so. If macOS refuses, allow Sillage under System Settings, Privacy & Security, App Management.
- **Linux**: the AppImage is replaced in place. The `.deb` is installed only when you click {{ui:about.desktop.install}}, because it asks for your administrator password.

On macOS and with the AppImage, a downloaded version also installs when you quit Sillage.

If the app cannot update itself, the page links to the new version on GitHub: download it and install over the current one. If a release was published but its package is not on GitHub yet, the page says so; try again a few minutes later.

## After a restart or a crash

A restart stops the agents with Sillage. What happens to a session cut in the middle of its work depends on the edition:

- **Server** resumes it by itself, starting about 15 seconds after the restart, a few sessions at a time. The agent is told what happened and checks the state of its work first, so it does not run a finished command again. If it was waiting for your answer, it asks again. The thread shows {{ui:restartResume.notice}}.
- **Desktop** asks first, so that opening the app does not spend your quota: {{ui:shell.overview.heading}} shows the sessions to resume. Pick them one by one, or click {{ui:restartResume.resumeAll}}. {{ui:restartResume.dismiss}} removes them from the list.

Server asks in the same way, instead of resuming, when:

- you turned {{ui:features.restartResume}} off under {{ui:settings.title > features.title}};
- Sillage crashed at least twice within half an hour;
- Sillage had already resumed the session after a crash, crashed again, and nobody wrote in it in between.

Once Sillage receives {{ui:composer.stop}}, it won't resume that turn or offer to resume it, even if it restarts before the agent confirms. You can still send a new message in the same conversation.

Scheduled runs, benchmark runs and tasks started through the API are not resumed: they are reported as failed. A message the agent had not received yet stays in the queue until you send it.

## Reload an open page

On Server, after an update, a page you left open still runs the previous version. A card says {{ui:update.title}} with {{ui:update.reload}}; {{ui:update.later}} folds it to one line. An unsent message survives the reload. On a phone or a tablet, the page switches to the new version by itself while Sillage is in the background and nothing is in progress; the card only shows if no such moment comes.

## Read what a version brings

{{ui:settings.title > settings.section.releaseNotes}} lists recent versions, most recent first. Versions newer than yours and the installed one open in full; older ones fold to their first sentence. When a newer version exists, a notice at the top has {{ui:releaseNotes.update.open}}, leading to {{ui:settings.title > settings.section.about}}. {{ui:releaseNotes.older}} leads to GitHub. The notes themselves are published in English.

After an update, the first time you open the new version, Sillage shows a {{ui:whatsNew.title}} window with its highlights, in your language. Use {{ui:whatsNew.next}} or swipe on a phone. In a long list, select the page number to jump to a feature by name or go straight to the notes. A patch release without highlights only shows a toast, {{ui:whatsNew.toast.title}}, with {{ui:whatsNew.toast.open}}. On the release notes page you can reopen the window with the "See what's new in <version>" button and switch it off with {{ui:whatsNew.settings.show}}.
