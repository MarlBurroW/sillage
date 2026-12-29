# Keep the database small and back up your workspace

> Read how much the database weighs, lighten or delete archived conversations, archive idle ones automatically, and back up and restore the whole workspace.

- Where: **Settings › Storage** (address in Sillage `/settings/stockage`)
- Where: **Settings › Archiving** (address in Sillage `/settings/archivage`)
- Who: Storage, archiving and backups, an administrator (on Desktop, the only account is one). Anyone archives their own conversations by hand.
- Editions: Desktop and Server

Sillage keeps every conversation in one SQLite database, and it grows with use: long tool outputs and CLI data weigh the most. Two settings keep it in check: **Storage**, which shows what fills the database and offers ways to lighten it, and **Archiving**, which files away conversations nobody is using. Backing up is separate: you copy files yourself.

Both settings pages apply to the whole instance, so only administrators see them. On Desktop the single account is an administrator.

## Read how much space you use

Open **Settings › Storage**.

- **Database** shows the size of the database file, beside the free space of the disk it lives on and what the **Archives** weigh once measured. A warning sign joins the free space when it falls below the margin Sillage keeps.
- Click **Measure the content** to see what fills the database: **Images**, **CLI raw data**, **Tool results** and **Messages**. Hover a label for what it holds. Measuring can take a moment on a large database.
- **Heaviest sessions** lists the five heaviest sessions, each a link to the conversation.

## Lighten the database

The page holds one line per action, each with the space it would give back.

- ****Images out of the database**.** Automatic. Each image becomes a file, kept once even if several sessions show it, and threads look the same. It waits when the disk is short of space and starts again once enough is free.
- ****Lighten archives**.** Choose a delay: **Never**, **When archived**, or after 30 or 90 days. Archived sessions keep their messages and the beginning of each tool result; the full results and the CLI's raw data are removed. Exact diffs and forks of those sessions are lost. The row says how many sessions the next nightly pass touches; **Apply now** does it at once, after asking you. Off by default.
- ****Delete archives**.** Choose **Never**, or after 90 days, 180 days or a year. Archived sessions are erased for good. When some are already that old, Sillage tells you how many and asks before it turns the rule on. Cards, worktrees and project files are kept. Off by default.
- ****Compact the database**.** SQLite keeps freed space inside its file. Compacting once shrinks the file and switches it to automatic mode: from then on, freed space goes back to the disk every night (new installations start in this mode). In the dialog, choose where Sillage writes a temporary copy of the database, which needs room for the copy, and when to run it: **When calm** or **Now**. Sillage restarts, copies the database and replaces the original only once the copy checks out. Where Sillage cannot restart itself, as on Desktop, the compaction runs at the next launch instead. Keep a backup anyway if you pick a location marked **memory**: a machine stop during the copy would need it.

Under **Alerts**, choose when administrators are notified, at most once a day: when the database passes a size, and when the disk nears full.

## Archive conversations

Archived conversations leave the main lists and keep their links. Anyone can archive a conversation by hand with **Archive** in its menu in the navigation, and **Unarchive** brings it back. Writing in an archived conversation also brings it back.

Sillage can also archive idle conversations for the whole instance. Open **Settings › Archiving**:

1. **Archive inactive conversations** turns automatic archiving on or off (archiving by hand works either way). **After** sets how many days of inactivity it waits for: 14 by default.
2. Choose **When the pass runs**: a preset (**Every hour**, **Early morning**, **Midday**, **Monday morning**) or a cron expression. The default is every day at 04:45. The next pass shows beneath, on your device's clock. Save your changes.
3. **Archive now** runs a pass immediately, by the same rules.

A conversation is only filed once its owner has read it through, and never while it is running, waiting on an answer, or still carrying background work. Favorites are archived like any other conversation and stay listed under the favorites in **Activity**.

## Back up and restore

Backups are yours to make. Everything lives in the data directory: `~/.local/share/sillage` for the script and macOS installs, the data volume in Docker and Helm (mounted at `/home/node/.local/share/sillage` in the container). The Desktop app keeps its own, in the `data` folder of `~/Library/Application Support/Sillage` on macOS, `%LOCALAPPDATA%\Sillage` on Windows and `~/.config/Sillage` on Linux.

Back up together the database (`sillage.db`), the encryption key for stored secrets and git credentials (`secret.key`: without it, secrets are unreadable even with the database), the push keys (`vapid.json`), the folders the database refers to (attachments, conversation media, memory, the skill library and worktrees) and the sign-ins of extra Codex, Grok, Antigravity and Copilot accounts.

> [!WARNING]
> Do not copy `sillage.db` while the server is writing to it: the copy can be torn. Stop Sillage first, or take an online copy with SQLite.

To restore, stop Sillage, put the files back in place (remove any `sillage.db-wal` and `sillage.db-shm` next to the restored database), then start it. Restore onto the release that made the backup or a newer one: an older release reports the database as migrated by a newer version.

The exact paths, the online-copy command and the restore steps are in the [install guide](https://github.com/MarlBurroW/sillage/blob/main/docs/install.md#back-up-and-restore).
