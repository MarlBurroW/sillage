# Storage settings study

Mockup of Settings › Storage: an admin tool to see what the database holds, lighten it and give
the space back to the disk. Nothing here is loaded by the app; strings are French only.

Built like `../resources-tab`, with the app's own components. Scenario "today" is marldev on
30 Nov 2026 (database size, a sort-free pass over `events`, `journal_bytes`, and a read-only dry
run of moving images out: 26,655 unique images, 14 GB of files, 31 GB less in the database). The
other steps are derived from it.

## What it shows

- **The database today**: file size, free pages inside it, images stored as files, the disk, the
  content split (images, raw CLI lines, tool outputs, the rest) and bytes added per month.
- **Heaviest sessions**, with their share of images.
- **Lighten**, safest first: images out of the database (automatic, lossless), retention on old
  sessions (off by default, loses exact diffs and forks), deleting archived sessions (never by
  default), orphan files.
- **Give the space back**: SQLite never shrinks a file by itself. A one-time conversion to
  `auto_vacuum = incremental` (a full copy, written where there is room, `/dev/shm` offered on
  Server) after which every purge returns its space at night without stopping Sillage.
- **Watch**: alerts in Activity on database size and disk margin, nightly run with archiving.

## Preview

```bash
node docs/prototypes/storage-settings/serve.mjs   # PORT=7504, 127.0.0.1 only
node docs/prototypes/storage-settings/check.mjs   # from apps/web; screenshots in /var/tmp/sillage-storage-settings-check
```
