---
title: Reach Sillage from a phone or another computer
nav: Remote access
summary: Give Sillage a private HTTPS address, open it from your other devices, install it as an app and turn on push notifications.
who: Setting the address and, on Desktop, remote access, is for administrators. Each account turns on notifications for its own devices.
editions: [desktop, server]
where: ["{{ui:settings.title > settings.section.remoteAccess}} | /settings/acces-distant", "{{ui:settings.title > settings.section.notifications}} | /settings/notifications", "{{ui:settings.title > settings.section.about > about.tour.welcome}} | /settings/a-propos"]
keywords: [open on the go, use phone, resume on phone, phone, tablet, mobile, tailscale, serve, vpn, https, pwa, install app, home screen, push, notifications, qr code, cloudflare tunnel, wireguard, public address]
features: [remote-access, notifications]
related: [getting-started, desktop-or-server, install-server, install-desktop, activity-and-notifications, users-and-permissions]
---

Closing the browser does not stop an agent, so you can start a turn at your desk and follow it from your phone. What you need is a route from that device to the machine running Sillage, preferably over HTTPS. A VPN gives connectivity, not compute: if the host sleeps, Sillage is unavailable and agents stop.

How you get there depends on the edition.

## Desktop: turn on remote access

Desktop listens on `127.0.0.1` only. {{ui:settings.title > settings.section.remoteAccess}} opens it to your own devices through Tailscale Serve, with nothing opened on your router. The section is for administrators and exists on Desktop only.

1. Install [Tailscale](https://tailscale.com/download) on this computer and on your devices, and sign them into the same tailnet.
2. Open {{ui:settings.title > settings.section.remoteAccess}} and turn on {{ui:remoteAccess.toggle.title}}. The switch stays off while Tailscale is missing, not connected, or has HTTPS certificates disabled for the tailnet; the page says which.
3. Open the address shown under {{ui:remoteAccess.address.title}} on your phone, or scan its QR code. The icon beside the address copies it.

Sillage accepts only the Tailscale account that owns the machine. A device signed into that account is signed into Sillage at once, with no password. Others on the tailnet, and visitors through Funnel, are refused; if the page warns that Funnel is on, turn it off.

If Tailscale will not let Sillage configure Serve itself (on Linux this needs `sudo` unless your account is Tailscale's operator), the page prints the one command to run. While remote access is on, the app keeps the computer from sleeping, though the screen may turn off; quitting Sillage ends the access. Desktop has no push notifications and no installable app: the phone uses the page in a browser.

## Server: pick a route

Sillage Server listens on the host's loopback by default. Choose one way to reach it, and keep Sillage's own sign-in on top of it.

| Route | Best for |
| --- | --- |
| Tailscale with Serve (recommended) | Private access from your own devices |
| An existing VPN such as WireGuard | A private network you already run: add routing and an HTTPS reverse proxy |
| Cloudflare Tunnel with Access | Browser access with no client VPN: add an Access policy, the tunnel alone is not an identity check |

With Tailscale, install it on the host and on each device, sign into the same tailnet, then on the host run:

```bash
tailscale serve --bg --https=443 7317
tailscale serve status
```

Open the exact `https://<host>.<tailnet>.ts.net` address that Serve prints, not the numeric VPN address. Check it from the phone over mobile data. Serve stays private to your tailnet; Funnel would publish it, so do not use it. If port 443 already has a mapping, pick another HTTPS port. Windows with WSL2, macOS and Docker have their own details in the [remote access guide](https://github.com/MarlBurroW/sillage/blob/main/docs/remote-access.md).

> [!WARNING]
> Sillage accounts run agents and a terminal under the host's system account. Restrict access to people you trust with that machine.

### Set the public address

Sillage puts its address in notifications, webhook URLs and links it gives agents. An administrator confirms it in the welcome conversation, on its {{ui:welcome.address.title}} card, under {{ui:onboarding.address.public}}. It starts from the address your browser is using.

Once an address is saved, Sillage answers on that host only, plus its own local address on the host itself. Sillage checks that the new address responds, then takes you there to sign in again. An untouched local address is not saved. To set it later, open a welcome conversation from {{ui:settings.title > settings.section.about > about.tour.welcome}} and ask the agent for the address. The address can also be set as `public_url` in the `[server]` table of the configuration file; the one saved from the conversation takes precedence.

## Install Sillage as an app (Server)

An installable web app needs HTTPS. In the welcome conversation, the {{ui:welcome.address.title}} card ({{ui:welcome.address.title.member}} for other accounts) shows a QR code of the address and the way in:

- iPhone and iPad: Safari, Share, Add to Home Screen.
- Android: Chrome, menu, Install app.

It runs full screen with its own icon. On iPhone, this is a condition for notifications.

## Turn on push notifications (Server)

Notifications are per device and need HTTPS.

1. On the device, open the installed app (on iPhone, from the Home Screen icon).
2. Go to {{ui:settings.title > settings.section.notifications}}, tab {{ui:settings.notifications.tab.devices}}.
3. Click {{ui:push.enable}} ({{ui:push.enable.short}} on a computer).
4. Check it with {{ui:push.test.title}}: choose a delay, click {{ui:push.test.send}}, and close Sillage to see it arrive.
5. On the {{ui:settings.notifications.tab.alerts}} tab, the {{ui:push.prefs.column.devices}} column chooses what reaches your devices: decisions, agent requests, finished turns, usage limits, failing scheduled tasks and more. These choices apply to all your devices.

{{ui:push.devices.title}} lists each device, with a way to remove it. Nothing is sent to the device where Sillage is open in front of you: it shows a toast instead. A notification does not make an offline host reachable.

![Settings, Notifications: each kind of alert, in Sillage and on devices](screenshot:editions)

## When it does not work

| Symptom | Check |
| --- | --- |
| Works on the host, not on the phone | The host is awake and Sillage runs; both devices are on the VPN; your access rules allow the port |
| HTTPS error | The full hostname Serve printed; HTTPS enabled for the tailnet |
| Notifications or install unavailable | You are on HTTPS, the browser supports it, and on iPhone you opened the Home Screen app |
| A dev server preview does not open | It needs its own route: exposing Sillage does not expose other ports. See [previews](previews.md) |
