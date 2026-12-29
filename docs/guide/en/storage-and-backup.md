---
title: Keep the database small and back up your workspace
nav: Storage and backups
summary: Read how much the database weighs, lighten or delete archived conversations, archive idle ones automatically, and back up and restore the whole workspace.
who: Storage, archiving and backups, an administrator (on Desktop, the only account is one). Anyone archives their own conversations by hand.
editions: [desktop, server]
where: ["{{ui:settings.title > settings.section.storage}} | /settings/stockage", "{{ui:settings.title > settings.section.archiving}} | /settings/archivage"]
keywords: [database, stored conversations, sqlite, disk, size, purge, compact, archive, retention, delete, images, backup, restore, copy, migrate]
features: [storage]
related: [find-your-work, users-and-permissions, updates-and-release-notes, install-server, install-desktop, activity-and-notifications]
---

Sillage keeps every conversation in one SQLite database, and it grows with use: long tool outputs and CLI data weigh the most. Two settings keep it in check: {{ui:settings.section.storage}}, which shows what fills the database and offers ways to lighten it, and {{ui:settings.section.archiving}}, which files away conversations nobody is using. Backing up is separate: you copy files yourself.

Both settings pages apply to the whole instance, so only administrators see them. On Desktop the single account is an administrator.

## Read how much space you use

Open {{ui:settings.title > settings.section.storage}}.

- {{ui:storage.database}} shows the size of the database file, beside the free space of the disk it lives on and what the {{ui:storage.archives}} weigh once measured. A warning sign joins the free space when it falls below the margin Sillage keeps.
- Click {{ui:storage.measure}} to see what fills the database: {{ui:storage.part.images}}, {{ui:storage.part.raw}}, {{ui:storage.part.tools}} and {{ui:storage.part.events}}. Hover a label for what it holds. Measuring can take a moment on a large database.
- {{ui:storage.heaviest}} lists the five heaviest sessions, each a link to the conversation.

## Lighten the database

The page holds one line per action, each with the space it would give back.

- **{{ui:storage.images}}.** Automatic. Each image becomes a file, kept once even if several sessions show it, and threads look the same. It waits when the disk is short of space and starts again once enough is free.
- **{{ui:storage.lighten}}.** Choose a delay: {{ui:storage.never}}, {{ui:storage.atArchive}}, or after 30 or 90 days. Archived sessions keep their messages and the beginning of each tool result; the full results and the CLI's raw data are removed. Exact diffs and forks of those sessions are lost. The row says how many sessions the next nightly pass touches; {{ui:storage.applyNow}} does it at once, after asking you. Off by default.
- **{{ui:storage.delete}}.** Choose {{ui:storage.never}}, or after 90 days, 180 days or a year. Archived sessions are erased for good. When some are already that old, Sillage tells you how many and asks before it turns the rule on. Cards, worktrees and project files are kept. Off by default.
- **{{ui:storage.compact}}.** SQLite keeps freed space inside its file. Compacting once shrinks the file and switches it to automatic mode: from then on, freed space goes back to the disk every night (new installations start in this mode). In the dialog, choose where Sillage writes a temporary copy of the database, which needs room for the copy, and when to run it: {{ui:storage.compact.whenIdle}} or {{ui:storage.compact.whenNow}}. Sillage restarts, copies the database and replaces the original only once the copy checks out. Where Sillage cannot restart itself, as on Desktop, the compaction runs at the next launch instead. Keep a backup anyway if you pick a location marked {{ui:storage.compact.memory}}: a machine stop during the copy would need it.

Under {{ui:storage.alerts}}, choose when administrators are notified, at most once a day: when the database passes a size, and when the disk nears full.

## Archive conversations

Archived conversations leave the main lists and keep their links. Anyone can archive a conversation by hand with {{ui:shell.conversation.archive}} in its menu in the navigation, and {{ui:shell.conversation.unarchive}} brings it back. Writing in an archived conversation also brings it back.

Sillage can also archive idle conversations for the whole instance. Open {{ui:settings.title > settings.section.archiving}}:

1. {{ui:archiving.on}} turns automatic archiving on or off (archiving by hand works either way). {{ui:archiving.after}} sets how many days of inactivity it waits for: 14 by default.
2. Choose {{ui:archiving.schedule.label}}: a preset ({{ui:archiving.preset.hourly}}, {{ui:archiving.preset.earlyMorning}}, {{ui:archiving.preset.midday}}, {{ui:archiving.preset.weekly}}) or a cron expression. The default is every day at 04:45. The next pass shows beneath, on your device's clock. Save your changes.
3. {{ui:archiving.run.title}} runs a pass immediately, by the same rules.

A conversation is only filed once its owner has read it through, and never while it is running, waiting on an answer, or still carrying background work. Favorites are archived like any other conversation and stay listed under the favorites in {{ui:shell.overview.heading}}.

## Back up and restore

Backups are yours to make. Everything lives in the data directory: `~/.local/share/sillage` for the script and macOS installs, the data volume in Docker and Helm (mounted at `/home/node/.local/share/sillage` in the container). The Desktop app keeps its own, in the `data` folder of `~/Library/Application Support/Sillage` on macOS, `%LOCALAPPDATA%\Sillage` on Windows and `~/.config/Sillage` on Linux.

Back up together the database (`sillage.db`), the encryption key for stored secrets and git credentials (`secret.key`: without it, secrets are unreadable even with the database), the push keys (`vapid.json`), the folders the database refers to (attachments, conversation media, memory, the skill library and worktrees) and the sign-ins of extra Codex, Grok, Antigravity and Copilot accounts.

> [!WARNING]
> Do not copy `sillage.db` while the server is writing to it: the copy can be torn. Stop Sillage first, or take an online copy with SQLite.

To restore, stop Sillage, put the files back in place (remove any `sillage.db-wal` and `sillage.db-shm` next to the restored database), then start it. Restore onto the release that made the backup or a newer one: an older release reports the database as migrated by a newer version.

The exact paths, the online-copy command and the restore steps are in the [install guide](https://github.com/MarlBurroW/sillage/blob/main/docs/install.md#back-up-and-restore).
