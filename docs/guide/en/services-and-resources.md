---
title: See what runs on the host and what it costs
nav: Services and resources
summary: The Services page lists the processes Sillage started, with their ports, and lets you stop them; the Resources page shows processor, memory, disk and network, and which sessions use them.
who: Every account sees and stops the entries of the projects it can open (its own and shared ones) and of its personal discussions. Entries of unknown origin, processes outside Sillage and folder sizes are for administrators.
editions: [desktop, server]
where: ["{{ui:supervision.title > services.title}} | /services", "{{ui:supervision.title > resources.title}} | /resources"]
keywords: [process, port, kill, stop, systemd, sillage-app, memory, cpu, processor, disk, network, load, swap, monitoring, out of memory, ceiling, limit, killed, 137, detached]
features: [services, resources, session-memory]
related: [terminals-and-actions, previews, storage-and-backup, consumption, worktrees]
---

Agents start dev servers, test runs and background commands, and some outlive their conversation. Two tabs of the {{ui:supervision.title}} page show what that costs: {{ui:services.title}} for the processes and their ports, {{ui:resources.title}} for the machine's load and who causes it. Both read the host, so they are complete on Linux. Elsewhere, Services shows {{ui:services.unsupported}} and Resources shows the machine figures the host provides, without the per-session breakdown.

{{ui:supervision.title}} waits in the rail's {{ui:toolbar.more}} menu unless you keep it in view ([interface-tour](interface-tour.md#choose-what-stays-in-view)). The entry reopens the tab you viewed last in the same browser tab. The third tab, {{ui:consumption.title}}, is described in [consumption](consumption.md). A tab shows only while its feature is on in {{ui:settings.title > features.title}}, and with all three off the entry leaves the rail. Each page keeps its address (`/services`, `/resources`, `/consumption`), and the command palette opens it directly.

## See and stop what Sillage started

Open the {{ui:services.title}} tab of {{ui:supervision.title}}. The page refreshes every five seconds ({{ui:services.refresh}} forces it) and has a project filter, set to {{ui:services.allProjects}} by default. The {{ui:services.tab.processes}} tab holds three lists:

- **{{ui:services.apps.title}}**: systemd user units named `sillage-app-*`, which agents create for what must stay online. They survive conversations and Sillage restarts. Each shows its state (running, starting, failed with its cause, stopped), ports, folder, memory, start time and whether it starts with the machine.
- **{{ui:services.launchers.title}}**: every agent and terminal Sillage runs, with the commands each started. A command is one entry with its whole process tree folded in (`npm run dev` and its ten workers make one line), with the number of processes, listening ports and memory. An agent's MCP servers are counted as tools, never listed as commands and never stopped here.
- **{{ui:services.detached.title}}**: commands whose launcher has ended but which the Sillage service still holds.

An entry shows a shortened command line, elapsed time, memory, ports, and a link to the project's conversation or terminal that started it ({{ui:services.conversation}}). On a computer, click a line for the whole command, the process ID, the folder and the log. Command lines are reduced for reading: the CLI's wrapping is removed, and values that look like secrets (tokens, passwords, authorization headers) are masked.

The {{ui:services.tab.browsers}} tab lists the browsers agents have open, with their profile, tabs and conversation: {{ui:browsers.watch}} shows one, {{ui:browser.close}} closes it. See [browsers](browsers.md).

### Stop something

- On a command, click {{ui:services.stop}}: it sends SIGTERM to the command and to every process under it. If the entry stays in the list, it is still running, since a process can ignore SIGTERM or a watcher can restart its child.
- On a permanent app, use {{ui:services.app.stop}}, {{ui:services.app.restart}} or {{ui:services.app.start}}, and {{ui:services.app.reset}} to clear a failed one.

> [!NOTE]
> A permanent app marked {{ui:services.app.enabled}} comes back after a reboot even if you stop it here; run `systemctl --user disable <unit>` to prevent that.

Entries marked {{ui:services.readOnly}} cannot be stopped from here: their origin is not known to Sillage (a permanent app of unknown origin can still be managed by an administrator). Launchers and tools cannot be stopped here either: stop the conversation or close the terminal instead. Closing the browser stops nothing.

### What is listed

The view follows process ancestry, not folders: only descendants of the Sillage server appear, plus the `sillage-app-*` units. Services started on their own, processes under tmux or screen and other systemd units are not shown. A project's members stop its entries; an entry of unknown origin is for administrators; a private project's entries are never shown to someone who cannot open the project, administrators included. Ports are information only: Sillage does not expose or proxy them. To look at a dev server, see [previews](previews.md).

## See what the machine is doing

Open the {{ui:resources.title}} tab of {{ui:supervision.title}}. The page says the figures are live, with their interval, or warns that the connection was lost and figures may be stale.

- **{{ui:resources.machine}}**: gauges for {{ui:resources.cpu.title}}, {{ui:resources.memory.title}} (used, cache, free, swap), disk and {{ui:resources.network.title}} (received and sent), each with two minutes of history. Hover a graph for the value under the pointer.
- **{{ui:resources.envelope.sessions}}**: what the CLIs, the terminals and everything they start hold together, against [their limit](#limit-the-memory-of-sessions). A banner warns when it is close. Without a user systemd, the server shares one memory envelope with them and the block is called {{ui:resources.envelope.title}}: near its ceiling, the system slows everything inside, the server included.
- **{{ui:resources.heap.title}}**: the memory of the server itself, without the agents, against the limit that restarts it. If Sillage ran out of it, a banner tells administrators when, and {{ui:resources.heap.raise}} gives the exact change for your installation, ready to copy. Desktop sets no limit of its own, so it only shows the figure.
- **{{ui:resources.consumers.title}}**: each session counts its CLI and everything it started (shells, tests, browsers), next to apps, terminals and Sillage itself. Filter by {{ui:resources.consumers.sessions}}, {{ui:resources.consumers.apps}} or {{ui:resources.consumers.outside}}, and sort by clicking the {{ui:resources.consumers.memory}} or {{ui:resources.consumers.cpu}} column. The order waits until the pointer leaves the list: {{ui:resources.consumers.resort}} puts it in order at once.

A banner warns when the disk is almost full: keep room, since logs, backups and builds fail below the margin shown. Administrators get {{ui:resources.disk.see}}, which measures what fills the disk (Sillage's database, worktrees, attachments, installed CLIs, the largest folders of the home) and links to storage management; see [storage and backup](storage-and-backup.md).

## Limit the memory of sessions

On Linux with a user systemd (the one-line installation, and Desktop on most distributions), each CLI and each terminal has a memory limit, which covers everything it starts: tests, builds, dev servers. Past it, the system ends the process using the most memory in that session. The agent sees a command that stopped with code 137; Sillage and the other sessions go on. All the sessions together have a limit too, which keeps room for Sillage and the rest of the machine.

The owner of the session gets a notification when it is close to its limit and when a process was ended, and the thread then says why. {{ui:push.prefs.sessionMemory}}, in the [notification settings](activity-and-notifications.md), turns the alert off.

An administrator changes the two limits in {{ui:settings.title > settings.section.sessions}}: {{ui:sessions.memory.each}} and {{ui:sessions.memory.total}}. Empty fields follow the machine: a fifth of its memory for each session, 8 GB when that is less but never over half of it, and 65% together. A change applies at once, to running sessions too.

Docker, macOS and Windows have no such limits, and {{ui:settings.section.sessions}} does not offer them. Permanent apps (`sillage-app-*`), agents' browsers and Docker containers run apart and are not counted.

Per-session figures need Linux. Everyone sees the sessions and apps of projects they can open; {{ui:resources.consumers.outside}} (services of the host that Sillage did not start) and disk analysis are for administrators.
