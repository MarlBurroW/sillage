# Dev-server previews

[Back to the feature reference](features.md)

When an agent starts a dev server (Vite, Next, Django…), Sillage shows it in the conversation
panel's **Preview** tab, can make a public **demo link** to it, and lets you **pick an element** of
the page to describe it to the agent. This page explains what an instance needs for that, and how
to set it up.

## What you need, by edition

| | Preview tab | Demo links | Element picking |
| --- | --- | --- | --- |
| **Desktop** | Works out of the box: the frame loads `127.0.0.1:<port>` directly | No (no public address) | No |
| **Server** with a preview domain | Yes | Yes | Yes |
| **Server** without one | The tab explains previews are not set up | No | No |

For local projects on Desktop outside Linux, type the port in the Preview tab.

### Linked sessions

A [linked machine](remote-access.md) must explicitly grant preview access.
Servers identified as belonging to this session on Linux are eligible, as are
servers started in this link's session terminals on Linux, macOS and Windows.
Only identified loopback listeners can be opened. The viewer chooses an opaque
target from the list. There is no general port-forwarding endpoint.

The displaying Server instance needs its own configured preview domain. The
machine running the app does not need a public preview route. A Desktop viewer
starts a private loopback listener on demand. Each viewer, link, session and
target receives a separate preview origin with the usual short-lived sign-in
and host-only cookie. Linked previews have no public share button.

Each HTTP request uses an authenticated machine channel. The relay streams the
body, limits requests to 20 MiB, checks origins on form submissions and
WebSocket upgrades, and never forwards browser cookies, Authorization or
Set-Cookie. A WebSocket upgrade supports live reload. A compatible HTML page
also gets the private element picker. Apps that require their own login
cookies, arbitrary request headers or external redirects may need a separate
deployment. A preview is interactive and can write data on the host.

## In the conversation thread

When the agent has something for you to look at, it presents the server with the `describe_preview`
tool, and the thread gets a card at its bottom: the agent's title (“Mockup of the new sidebar”), the
preview's address, which opens the app in a browser tab (signed in on the way), a button that opens
the Preview tab, and buttons to stop the server, copy the address or make a demo link. The agent can
point at a page (`/settings/profile`), which the card, the Preview tab and the address all land on.

Servers the agent does not present get no card: agents start many that are not for you (test
instances, fixtures, APIs, workers), and a card for each buried the one that mattered. They stay in
the Preview tab's list. Whether the agent presents a server is up to the model, which the tool's
description and Sillage's instructions ask to do; one that forgets leaves you the Preview tab. The
choice belongs to the conversation and the port, so it survives the agent restarting its server; it
is deleted with the conversation.

When a server the agent presented stops, its card becomes a line saying so, which stays until it is dismissed or the
server listens again. Sillage learns a server ran when someone lists previews (the thread does every
few seconds) or when the agent describes it while it listens; it never sends the app requests of its
own to find out. 
## Stopping a server

The card's stop button, and the same button in the Preview tab, stop a dev server once you are done
with it, with the rights **Services** gives you. The Preview tab then moves on to the next server,
so forgotten demos can be cleared one after another. A server you stop leaves no line in the thread.

What stopping does depends on how the agent started the server:

- an app unit (`sillage-app-*`) is stopped through systemd. A unit enabled to start with your session
  comes back at the next restart; `systemctl --user disable` it to remove it for good;
- a Claude Code background command is stopped through Claude Code itself, which reports it as
  stopped and does not wake the agent. Killed from outside, the CLI would report a failure and the
  agent would start investigating, or restart the server;
- any other command gets `SIGTERM`, as in Services.

## Why previews need a domain of their own

A preview runs the app's own code in your browser. If it were served under Sillage's address
(say `sillage.example.com/preview/5173`), that code would share Sillage's origin and could call
Sillage's API with your session. So each preview gets a **host of its own**:

```
https://pv-3f9a1c2b7d4e.preview.example.com/
        └── id ───────┘ └── preview domain ──┘
```

Sillage never creates DNS records or certificates. It relies on three things you set up once:

1. **A wildcard DNS record** `*.<preview domain>` pointing at your server, so any `pv-…` name
   reaches it.
2. **A wildcard TLS certificate** for `*.<preview domain>` (Let's Encrypt issues these through a
   DNS-01 challenge), so every preview is served over HTTPS.
3. **A reverse proxy rule** sending `pv-*` hosts to Sillage's **preview listener**: a second port,
   the main port + 1 (`7318` by default), or `SILLAGE_PREVIEW_PORT`, or `[previews] port` in
   `config.toml`. It listens on the same interface as Sillage (`SILLAGE_HOST`).

Then, as an administrator, enter the domain under **Settings › Previews** and press **Check**:
Sillage requests a preview host through your public address and says which link fails.

A dedicated subdomain (`preview.example.com`) keeps the wildcard away from your other services.
Reusing your main domain (`example.com`, hosts `pv-…example.com`) also works when its wildcard
already exists: only `pv-*` hosts must reach the preview listener.

## Reverse proxy examples

### Caddy

With a wildcard certificate obtained through your DNS provider's plugin:

```caddyfile
*.preview.example.com {
	tls {
		dns cloudflare {env.CLOUDFLARE_API_TOKEN}
	}
	reverse_proxy 127.0.0.1:7318
}
```

If a `*.example.com` block already serves other subdomains, add the rule inside it instead:

```caddyfile
*.example.com {
	@sillage_preview header_regexp Host ^pv-[a-f0-9]+\.example\.com$
	handle @sillage_preview {
		reverse_proxy 127.0.0.1:7318
	}
	handle {
		# your other subdomains
	}
}
```

Caddy proxies WebSockets (hot reload) without extra configuration.

### nginx

```nginx
server {
    listen 443 ssl;
    server_name ~^pv-[a-f0-9]+\.preview\.example\.com$;
    ssl_certificate     /etc/ssl/wildcard.preview.example.com.crt;
    ssl_certificate_key /etc/ssl/wildcard.preview.example.com.key;

    location / {
        proxy_pass http://127.0.0.1:7318;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-Proto $scheme;
        # Hot reload uses WebSockets.
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_read_timeout 1h;
    }
}
```

The proxy must keep the original `Host` header and send `X-Forwarded-Proto`: Sillage reads the
host to find the preview, and the scheme to set its cookie.

### Docker Compose

The image exposes `7318` next to `7317`. Publish it on the host's loopback, like the main port,
and point your reverse proxy at it ([example](../deploy/docker-compose.example.yml)):

```yaml
ports:
  - "127.0.0.1:7317:7317"
  - "127.0.0.1:7318:7318"
```

Previews show servers that agents start **inside the container**.

### Kubernetes (Helm)

The chart exposes the preview port on its Service. Enable the preview Ingress, which routes
`*.<domain>` to it:

```yaml
previews:
  enabled: true
  domain: preview.example.com
  tls:
    enabled: true
    secretName: sillage-previews-tls   # a kubernetes.io/tls Secret for *.preview.example.com
```

Wildcard certificates need a DNS-01 issuer (cert-manager) or a secret you create yourself.

## How access works

- Opening a preview from Sillage hands your browser a sign-in link valid for one minute, which
  sets a cookie on that preview host only. Previews only reach ports you see in **Services**:
  never Sillage itself, another account's private project, or whatever else listens on the
  machine.
- The app receives requests for `localhost:<port>`, so dev servers accept them without any
  allowed-hosts setup, and hot reload goes through.
- Apps that refuse frames (`X-Frame-Options`, or a `frame-ancestors` policy, as Django, Rails,
  helmet or Sillage itself send) still show in the Preview tab: for previews opened from Sillage,
  the origin of the Sillage page that opened it is added to the app's `frame-ancestors`, and
  `X-Frame-Options` becomes the equivalent `frame-ancestors`. The rest of the app's policy stays,
  so a foreign page still cannot frame it. Demo links relay the app's headers unchanged. Desktop,
  whose frame loads the port directly, applies the same rewrite in its window, to loopback frames
  of the interface only (`apps/desktop/src/preview-frames.ts`).
- **Demo links** need no sign-in. They expire (an hour to 30 days), can be revoked, and serve the
  app only while its dev server still runs for its owner (checked at least every 30 seconds).
  Responses ask search engines not to index them.
- **Element picking** works through a small script Sillage adds to HTML pages of previews opened
  from Sillage, never to demo links.

## Troubleshooting

**Settings › Previews › Check** reports one of these:

| Result | Meaning | Fix |
| --- | --- | --- |
| Works | A preview host reached this Sillage | — |
| Name not found | No wildcard DNS record | Add `*.<preview domain>` (A/AAAA or CNAME) |
| Certificate refused | TLS failed | Issue a wildcard certificate for `*.<preview domain>` |
| Unreachable | Nothing answered on 443, or it timed out | Check the firewall and that the reverse proxy runs |
| Proxy cannot reach Sillage | The proxy answered 502/503/504 | Point the `pv-*` rule at the preview port (7318), published from the container if any |
| Not routed to Sillage | Something else answered | Add the `pv-*` rule, before any catch-all |
| Listener down | The preview port is taken | Free it, or set `SILLAGE_PREVIEW_PORT` |

The check runs from the server itself. A server that cannot reach its own public address (some
NAT setups) may report a failure while browsers succeed: open a preview to confirm.
