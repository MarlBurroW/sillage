---
title: Preview what an agent builds
nav: Previews
summary: Open an agent's dev server in the panel with hot reload, pick an element of the page to send to the agent, and on Server give people without an account a demo link.
who: Anyone sees and opens the dev servers of projects they can open. Demo links are each account's own. The preview domain is set by an administrator.
editions: [desktop, server]
where: ["{{ui:tour.step.panel.title > panel.tab.preview}}", "{{ui:settings.title > settings.section.previews}} | /settings/apercus"]
keywords: [website, site, dev server, vite, next, django, hot reload, iframe, localhost, port, share, public link, wildcard, dns, certificate, reverse proxy, element picker, selector, mockup, design, HTML, button, tailwind]
features: [previews, demo-links]
related: [terminals-and-actions, services-and-resources, remote-access, install-server, coordinate-sessions]
---

When an agent starts a dev server (Vite, Next, Django and the like), you can look at the running app without leaving the conversation. The panel's {{ui:panel.tab.preview}} tab shows it live, reloads it as the code changes, and lets you point at an element to describe it to the agent. For a single button or menu, the agent can also [show a mockup in the thread](#see-a-mockup-in-the-thread), without any server.

How it works depends on the edition:

| Feature | Desktop | Server, preview domain set | Server, no domain |
| --- | --- | --- | --- |
| {{ui:panel.tab.preview}} tab | Works at once, on the loopback address | Works | Explains that previews are not set up |
| Element picking | No | Yes | No |
| Demo links | No | Yes | No |

## Look at the running app

When the agent presents its dev server, the thread gets a card at its bottom with the agent's title and the app's address. On the card:

- Click the address to open the app in a browser tab (you are signed in on the way).
- Click {{ui:preview.activity.open}} to show it in the {{ui:panel.tab.preview}} tab.
- Copy the address ({{ui:preview.copy}}), make a demo link ({{ui:preview.share}}, Server) or stop the server ({{ui:preview.stop}}).

The agent can point at a page, such as `/settings/profile`, and the card, the tab and the address all land on it. Servers the agent did not present get no card, since agents start many that are not meant for you (tests, fixtures, APIs); they stay in the tab's list. When a server the agent presented stops, its card turns into a line saying so, which you can dismiss.

The {{ui:panel.tab.preview}} tab appears in the panel while a dev server of the project listens (always, on Desktop). In a conversation without a project, it shows the servers of that conversation. Its toolbar, with its {{ui:toolbar.more}} menu, offers:

- the port list: servers of this project, those of the current conversation first;
- {{ui:preview.reload}};
- {{ui:preview.openTab}} and {{ui:preview.copy}};
- {{ui:preview.pick}} and {{ui:preview.share}}, on Server;
- {{ui:preview.stop}}: the tab then moves to the next server, so forgotten demos can be cleared one after another.

The app receives requests addressed to `localhost`, so Vite, Next or Django need no allowed-hosts setting, and hot reload works. On Server, previews load through a host of their own, never Sillage's address, so the app's code cannot act with your Sillage session. Apps that refuse to be framed (Django, Rails, Sillage itself) still show in the tab, on Server and Desktop alike: Sillage adds itself to the sites their frame policy accepts, and demo links keep the app's policy unchanged. Only ports you see under [services](services-and-resources.md) can be previewed.

On Desktop outside Linux, Sillage cannot list listening ports: type the port in {{ui:preview.manual}} and click {{ui:preview.manual.open}}.

### Stop a server

{{ui:preview.stop}} stops the dev server the way {{ui:services.title}} would: a permanent app (`sillage-app-*`) through systemd, a Claude Code background command through Claude Code itself, anything else with SIGTERM. A permanent app enabled at startup comes back after a reboot until you disable it with `systemctl --user disable`. You need the same rights as on the Services page: anyone who can open the project stops its servers.

## Pick an element and tell the agent

1. In the {{ui:panel.tab.preview}} tab, click {{ui:preview.pick}}. The button appears once the page has loaded.
2. Click the element in the page. {{ui:preview.pick.stop}} or <kbd>Esc</kbd> cancels.
3. Sillage writes into your message the element's selector, its text, its size and position, and its HTML. Add what you want changed and send.

Picking works through a small script Sillage adds to the pages of previews opened from Sillage, never to demo links.

## See a mockup in the thread

Ask for the design of one element ("a button to add a favorite, three options") and the agent can show it inside its answer, live: hover it, click it, open its menus. This needs no dev server and no preview domain, so it works the same on Desktop and on every Server.

The agent decides between the two: a mockup for one element or a small block with invented data, a dev server for a whole page or anything that uses your project's real code. You can ask for the other one.

Several options share one card, shown one at a time at their real size. On the card:

- {{ui:mockup.previous}} and {{ui:mockup.next}}, or the arrow keys, go through the options.
- {{ui:mockup.choose}} writes your choice in your message. Nothing is sent: add what you want changed, then send.
- {{ui:mockup.pick}} works as in the {{ui:panel.tab.preview}} tab: click a part of the mockup to describe it to the agent.
- {{ui:mockup.light}} or {{ui:mockup.dark}} switches the mockup's theme, when it has both.
- {{ui:mockup.phone}} narrows it, and {{ui:mockup.enlarge}} shows it full screen.
- Click the name to open its file.

Each message keeps the mockup as it was when the agent showed it, so earlier options stay comparable after the agent reworks the file. {{ui:mockup.current}} means no copy was kept (a file outside the conversation's folders, for example) and the card shows the file as it is now.

A mockup is a drawing in HTML, not your component: it imitates your project's styles, and the agent still has to write the real code. It runs apart from Sillage, without access to your session. It can load libraries, fonts and images from a few public CDNs (Tailwind, jsDelivr, unpkg, cdnjs, esm.sh, Google Fonts) and nothing else, so it may lose its styles when you are offline.

## Give a demo link to someone without an account

Server only, once a preview domain is set.

1. Click {{ui:preview.share}} on the card or in the tab toolbar.
2. Choose {{ui:previewShare.lifetime}}: 1 hour, 1 day, 1 week or 30 days.
3. Click {{ui:previewShare.create}}, then {{ui:previewShare.copy}} and send the link.

Anyone with the link sees the app as it is, with its data, and needs no sign-in. The link serves the app only while its dev server still runs for you, asks search engines not to index it, and expires on its date. {{ui:previewShare.revoke}} ends it sooner. {{ui:previewShare.active}} and {{ui:previewShare.ended}} (kept for a week) list your links; each account sees and revokes its own.

> [!WARNING]
> A demo link exposes the app and the data it holds to whoever has it. Revoke it when the demo is over.

## Set up previews on Server

Previews need a domain of their own, because an app served under Sillage's own address could call Sillage's API with your session. Each preview gets a host such as `pv-3f9a1c2b7d4e.preview.example.com`.

An administrator sets this up once:

1. Create a wildcard DNS record `*.<preview domain>` pointing at the server.
2. Get a wildcard TLS certificate for the same name (Let's Encrypt issues them with a DNS challenge).
3. Add a reverse proxy rule sending `pv-*` hosts to Sillage's preview port: the main port plus one (7318 by default), or `SILLAGE_PREVIEW_PORT`. Keep the original `Host` header and send `X-Forwarded-Proto`; WebSockets must pass for hot reload.
4. Open {{ui:settings.title > settings.section.previews}} (administrators only, Server only), type the {{ui:previewSettings.domain.label}} and save. Sillage then checks it, and again each time you open the page or click {{ui:previewSettings.check}}: it requests a preview host through your public address and names the link that fails: name not found, certificate refused, unreachable, proxy cannot reach Sillage, not routed to Sillage, or listener down.

Leave the domain empty to turn previews off. Until it is set, members see a message saying an administrator must set it, and administrators get a link to the settings. Caddy, nginx, Docker Compose and Kubernetes examples are in the [setup guide](https://github.com/MarlBurroW/sillage/blob/main/docs/previews.md).

> [!NOTE]
> The check runs from the server itself. A server that cannot reach its own public address may report a failure while browsers succeed: open a preview to confirm.
