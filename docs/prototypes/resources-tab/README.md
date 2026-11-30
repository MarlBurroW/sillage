# Resources tab study

Mockup of a "Ressources" tab in the Services page: machine resources, the Sillage cgroup's memory
ceiling, and which session, app or service uses what. Nothing here is loaded by the app.
Interface strings are French only, since the mockup is read by one person.

Built like `../status-bar`: React rendered by the web app's own Vite and Tailwind, importing the
app stylesheet and real components (`Tabs`, `Segmented`, `Banner`, `Badge`, `Tooltip`,
`AgentIcon`, `formatBytes`).

## Data

`data.ts` scenario "now" is a real reading of marldev on 30 Nov 2026 (cgroup v2 `memory.stat`,
`cpu.stat`, `memory.high`, `/proc`, `df`, `du`). "Pressure", "calm" and the Desktop variant are
invented. The page wobbles values every 2 s to look live.

## What it shows

- **Machine tiles**: CPU with per-thread bars, memory split held / cache / free plus swap, disk
  with the margin the hourly backup needs, network in and out. Two-minute sparklines with a
  crosshair.
- **Sillage envelope**: `anon` + cache of `sillage.service` against `memory.high`, CPU, process
  count and memory pressure (PSI `some avg10`). Server edition only.
- **Who uses what**: one list (sessions, apps, services outside Sillage) sorted by memory or CPU,
  folded after ten rows. CPU is a share of the whole machine everywhere, so rows and tiles agree.
  Memory is `anon` (held); cache is in the tooltip, because counting it would put a 9 GB
  page-cached app first.
- **Disk detail** (admin): largest folders in a dialog, Sillage-owned places marked.
- **Scope**: admins see everything; a member sees their own sessions and apps, the rest folds into
  one line. Desktop has no cgroup: no envelope, other programs in one row.

## Preview

```bash
node docs/prototypes/resources-tab/serve.mjs   # PORT=7503 by default, 127.0.0.1 only
node docs/prototypes/resources-tab/check.mjs   # run from apps/web; screenshots in /var/tmp/sillage-resources-tab-check
```
