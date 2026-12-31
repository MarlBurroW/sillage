---
title: Give agents a browser
nav: Browsers
summary: Let agents browse the web in a headless browser you watch live, signed in to your sites through browser profiles, or in your own Chrome through the Sillage extension.
who: The browser tool family is switched on by an administrator for the instance, and by a project's owner for the project. Personal browser profiles and linked browsers belong to each account. A project's profiles are created by its owner and used by its members.
editions: [desktop, server]
where: ["{{ui:settings.title > settings.section.agentTools}} | /settings/outils-agents", "{{ui:project.settings.title > project.section.agents > agentTools.project.title}} | /p/:project?section=agents", "{{ui:tour.step.panel.title > panel.tab.browser}}", "{{ui:settings.title > browserProfiles.settings.title}} | /settings/navigateurs-sillage", "{{ui:project.settings.title > project.section.browsers}} | /p/:project?section=browsers", "{{ui:settings.title > userBrowser.settings.title}} | /settings/navigateur"]
keywords: [use a browser, chromium, playwright, headless, web, sign-in, cookies, login, linkedin, github, chrome extension, tabs, take over]
features: [agent-browser, user-browser]
related: [agent-tools, secrets-and-git, previews, projects, activity-and-notifications]
---

Agents can drive a web browser: open pages, click, fill forms, read the console, take
screenshots. Sillage offers three ways to do it, and you pick per conversation:

| Browser | Signed in to | Runs |
| --- | --- | --- |
| The conversation's own browser | Nothing: it is erased when it closes | On the Sillage host, one per conversation |
| A Sillage browser profile | The sites you signed in to in that profile | On the Sillage host, even with your computer off |
| Your own Chrome, through the extension | Your accounts, as in your daily browser | On your computer, while the extension allows it |

The first two are the same headless browser, which you watch from the conversation. The third
uses the Chrome you already have.

## Turn the browser tools on

The browser is a family of agent tools, off by default, so sessions carry no browser tools they
do not need.

1. An administrator opens {{ui:settings.title > settings.section.agentTools}} and switches on
   {{ui:agentTools.family.browser}} for the whole instance. For the extension, the family is
   {{ui:agentTools.family.userBrowser}}.
2. Sillage installs Playwright MCP (a few MB) by itself and reuses a Chrome, Chromium or Edge
   found on the machine. When there is none, an administrator downloads a Chromium (about 170 MB):
   under {{ui:agentTools.browser.own}} at the bottom of the same page, click
   {{ui:agentTools.browser.install}}, or click {{ui:browser.access.noEngine.action}} in a
   conversation's {{ui:panel.tab.browser}} tab. {{ui:agentTools.browser.readyShort}} appears once both
   parts are there. In a Docker container, the browser also needs
   [an option of the container](install-server.md#browsers-for-agents-in-a-container).
3. A project's owner can choose differently for one project, under
   {{ui:project.settings.title > project.section.agents > agentTools.project.title}}: each family
   follows the instance default, or is forced {{ui:agentTools.project.on}} or
   {{ui:agentTools.project.off}}.

A session gets the tools when it starts its CLI. One that was already running when they became
ready says so in its {{ui:panel.tab.browser}} tab: its owner clicks
{{ui:browser.access.apply.action}}. Claude receives them at once; other agents restart at the end
of their turn and keep the conversation.

The {{ui:panel.tab.browser}} tab always tells you when the agent cannot act in the browser it
shows, and why: tools being installed, no engine, strict MCP in this conversation, or the family off
for the project. {{ui:browser.access.why}} next to the message says who can fix it.

## Watch the browser live

When the family is on for the project, a conversation's panel has a
{{ui:panel.tab.browser}} tab. It shows the conversation's browser, with its tabs and an address
bar. You and the agent see the same tabs: those it opens and those you open from this panel. The
tab the agent works in carries its mark.

1. Open {{ui:tour.step.panel.title > panel.tab.browser}}. While no browser is open, click
   {{ui:browser.open}}. The agent opens it itself when it first browses.
2. Follow the agent. A tool call in the thread offers {{ui:toolcall.browser.view}}. While the agent
   is at work, a line under the page (above it on a phone) says so and the page ignores your clicks.
3. To sign in, pass a bot check or fill something in, act on the page, or click
   {{ui:browser.takeOver}} while the agent is at work. You have the hand: the agent's actions wait,
   and it is told why. It can still read the page.
4. The hand goes back to the agent when you click {{ui:browser.release}}, or with your next message
   to it.
5. {{ui:browser.close}} shuts the browser down. While the agent is using it, you are asked to
   confirm first: its tabs and sign-ins go with it.

A browser that nobody watches and no agent uses closes by itself after ten minutes. You can also
open a page yourself before the agent starts, to prepare it: sign in, open a form, then ask the
agent to continue there. It sees the page at once, and your next message tells it you prepared it;
it also learns when you closed its browser. The {{ui:services.tab.browsers}} tab of the {{ui:services.title}} view lists
the agent browsers running on the host that you can see (those of conversations you can read and of
profiles you can use), with {{ui:browsers.watch}}.

The host runs six agent browsers at most. When another one is needed, the one unused for longest
closes to make room: never one somebody is watching, one an agent used in the last ten minutes, or a
conversation's own browser you signed in to. When all six are in use, the new one does not open.

## Sign in once with a browser profile

A profile is a browser of its own that Sillage runs on the host: not a profile of your own
browser, and no extension needed. You sign in to it yourself, and its sign-ins last across
restarts, so agents reach those sites already signed in, even with your computer off. One profile
holds many sites, one account per site. For a second account on the same site, create a second
profile.

There are two kinds:

- **Personal profiles**, yours alone, administrators included. Create them in
  {{ui:settings.title > browserProfiles.settings.title}}.
- **Project profiles**, for accounts that belong to a project, such as a test account. The
  project's owner creates them in {{ui:project.settings.title > project.section.browsers}};
  members of the project use them and sign in to them, but do not change them.

To create and sign in to a profile:

1. Open {{ui:settings.title > browserProfiles.settings.title}}, or the project's
   {{ui:project.section.browsers}} section, and click {{ui:browserProfiles.add}}.
2. Give it a {{ui:browserProfiles.name}} and, if you like, a description, then click
   {{ui:browserProfiles.create}}.
3. Click {{ui:browserProfiles.open}}. The {{ui:browserProfiles.view.browser}} view starts the
   profile's browser and puts you in control. Sign in to the sites agents should use, typing or
   pasting as in any browser.
4. Leave. The browser closes by itself when nobody uses it, and keeps its sign-ins.

> [!NOTE]
> If the page says no browser engine is installed, an administrator installs it under
> {{ui:settings.title > settings.section.agentTools}}.

A profile can also take a {{ui:browserProfiles.homeUrl}}, and the address bar suggests pages from
its {{ui:browserProfiles.history}}, which you can clear. {{ui:browserCookies.import}} loads cookies
from a JSON file (Cookie-Editor, EditThisCookie or a Playwright storage state), and
{{ui:browserCookies.export}} saves them. A session opened elsewhere may be refused: some sites tie
it to the address or the device that signed in. {{ui:browserProfiles.delete}} erases a profile's
sign-ins.

What you type in the address bar goes to the page when it is an address (`localhost:3000` opens
over plain HTTP, like other local hosts), and otherwise to your search engine. Choose it under
{{ui:settings.title > browserProfiles.settings.title}}, in {{ui:browserProfiles.searchEngine}}: it
applies to every Sillage browser you drive, and new profiles take its page as their home page.

### Keep sign-ins alive

The {{ui:browserProfiles.view.sites}} view of a profile lists the sites Sillage follows. Signing in
to a common site (GitHub, LinkedIn, Reddit, Google, X and others) in the profile is enough to
follow it; other sites show under {{ui:browserSites.detected}} and you click
{{ui:browserSites.follow}}. You can also use {{ui:browserSites.add}}.

Sillage visits each followed site at the chosen frequency, from a tab nobody sees. On most sites
the visit extends the session, and the cookies read afterwards say whether you are still signed
in and until when. Each site shows {{ui:browserSites.status.signed_in}},
{{ui:browserSites.status.signed_out}}, {{ui:browserSites.status.challenge}} or
{{ui:browserSites.status.error}}. {{ui:browserSites.test}} checks one now. A visit that fails,
because the site or the browser did not respond, is tried again an hour later, up to five times in a
row. When a site signs you out or a bot check stops the visit, you get a notification with a link to
sign in again (see [activity and notifications](activity-and-notifications.md)). Some sites end
sessions after a fixed time whatever happens: you then sign in again.

{{ui:browserSites.remove}} stops following a site. Choose {{ui:browserSites.remove.signOut}} to
delete the profile's cookies and stored data for that site too.

## Choose the profile a conversation works in

1. Open the conversation's {{ui:panel.tab.browser}} tab.
2. Before the browser is open, pick a {{ui:browser.profile.label}} next to
   {{ui:browser.open}}: {{ui:browser.profile.none}}, one of your personal profiles, or one of the
   project's.
3. Once it is open, the profile badge in the tab's bar opens a menu to switch the browser, and the
   agent's, to another profile. Each profile shows the sites it is signed in to;
   {{ui:browser.profile.manage}} leads to the settings.

### Keep a sign-in made in the conversation's browser

You can sign in right in the conversation's own browser, without going to the settings first. A
badge then shows next to the profile, {{ui:browser.keep.chip.one}}:

1. Click it, or choose {{ui:browser.keep.menu}} in the profile menu.
2. Tick the sites to keep and choose the {{ui:browser.keep.target}}: an existing one, or
   {{ui:browser.keep.new}} with its name.
3. Click {{ui:browser.keep.submit}}. The conversation then works in that profile, on the same page,
   and its agent stays signed in there once this browser closes.

The sign-ins move with their cookies: a site that keeps its session elsewhere asks you to sign in
once more. Closing the conversation's browser while sign-ins are not kept asks you first.

The agent knows which profiles it can use, with their descriptions and the sites they are signed
in to, and can switch profile itself. It only reaches your own personal profiles and the
profiles of the conversation's project. Several conversations can share one profile's browser:
each panel shows its own conversation's tabs, and the profile's own screen shows them all, each
with its conversation. A conversation's tab is driven from that conversation's panel. Closing the
profile's browser closes their tabs there too, and you are asked to confirm. Your sign-ins stay.

A conversation working in your personal profile keeps that browser yours: other people who read the
conversation see a message instead of the page, and cannot drive it.

### When the agent needs you to sign in

On a login form, a company's single sign-on, a second factor or a bot check, the agent does not
ask for your password: it opens the page in its browser and posts a card in the conversation.
Click {{ui:browser.signin.open}}, sign in in the panel, then {{ui:browser.signin.done}}: the agent
gets the hand back and continues. {{ui:request.decline}} tells it to do without. Only the
conversation's owner answers.

## When a browser does not open

The {{ui:panel.tab.browser}} tab, or the profile's screen, says why in a sentence. When something
needs fixing on the server, {{ui:browser.error.details}} next to it names the version, the file or the
library at fault. The agent reads the same reason and can tell you. An administrator can fix these:

- **The profile was last opened with a more recent browser.** An older one could erase its sign-ins,
  so Sillage does not open it. Update the browser in {{ui:agentTools.browser.own}}, under
  {{ui:settings.title > settings.section.agentTools}}.
- **Another process uses the browser's data.** A browser was started on it outside Sillage: end that
  process on the server.
- **The server cannot write the browser's data.** Its disk, or its temporary folder, is full: free
  some space. Or the browser found on the machine may not write in Sillage's folder, which Ubuntu's
  own Chromium may not: the same screen offers Sillage's instead.
- **The server blocks the browser's sandbox**, which keeps the pages it opens away from the server.
  Docker does by default, and so do recent versions of Ubuntu. On the same screen,
  {{ui:agentTools.browser.sandbox.show}} gives the lines that allow it on this server, and
  {{ui:agentTools.browser.retry}} tries again once they are in place.
- **The server misses libraries.** The details name the first one, and the command that installs
  them. Sillage's Docker image has them all.

When a profile does not open while nobody is watching, for an agent's work or the visit of a site,
its owner gets one notification, and no other until it has opened again.

A page can also crash while its browser goes on, most often for lack of memory: the panel says so,
and {{ui:browser.reload}} brings it back.

A server that stops, even abruptly, leaves no browser behind: they quit with it, and any that did not
is closed when it starts again. Profiles keep their sign-ins.

## Lend your own Chrome to agents

With the Sillage extension for Chrome, agents open tabs in your own browser, signed in to your
accounts, while you allow it. They work in background tabs, framed in Sillage's colours. This
needs your computer on and Chrome open; for sites agents should reach with your computer off, use
a profile.

1. Make sure {{ui:agentTools.family.userBrowser}} is on (see above).
2. Open {{ui:settings.title > userBrowser.settings.title}} and click {{ui:userBrowser.settings.add}}.
3. Click {{ui:userBrowser.install.storeButton}} and add the extension to Chrome. Installed from the
   store, it updates itself.
4. Come back to the Sillage tab: it finds the extension on its own. Click
   {{ui:userBrowser.install.linkHere}}, check the address in the tab that opens and choose "Link".
5. In the Sillage popup, turn on the switch.
6. Fill in {{ui:userBrowser.install.name}} and click {{ui:userBrowser.install.done}}.

On Desktop, the app's window is not your Chrome. After installing the extension, click
{{ui:userBrowser.install.openInBrowser}}: Sillage's link page opens in your browser with a ticket
valid for 30 minutes, and the extension's page links once you confirm. {{ui:userBrowser.install.copyLink}}
gives the same page for a Chrome you open yourself. For a browser on another computer, open
Sillage in it through [remote access](remote-access.md) and link it from there.

**Several Sillage instances in the same Chrome profile.** From extension version 0.8.0,
click “Add a Sillage” or repeat the link steps from the other instance, including Desktop.
Each address has its own switch, initially off. Confirming the same address again replaces
only that link and turns its switch off.

You can enable several instances at once. They share the accounts signed in to Chrome.
A tab held by one instance disappears from the others’ lists until released. “Turn all off”
hands every tab back. Click an address to see its requests and tabs or forget it on this
browser. To revoke its key in Sillage, use {{ui:userBrowser.settings.remove}} in that instance’s settings.

Each linked browser shows its state: {{ui:userBrowser.state.available}},
{{ui:userBrowser.state.off}}, {{ui:userBrowser.state.offline}} or tabs in use. The switch in the
extension decides when agents may act. On a tab an agent opened, "Take back" returns it to you.
With several browsers, agents tell them apart by name; {{ui:userBrowser.settings.rename}} changes it
and {{ui:userBrowser.settings.remove}} cuts the link. An outdated extension shows
{{ui:userBrowser.settings.update}}.

When an agent runs JavaScript of its own in a page, Chrome shows its banner "“Sillage” started
debugging this browser" at the top of every window, until a minute after the agent's last such
call. Your pages are a little shorter while it shows, so a video feed such as YouTube Shorts can
move to another video when it comes and when it goes. Its Cancel button turns off access for all instances.

An agent that needs your browser can offer the extension in the conversation
({{ui:userBrowser.offer.title}}): {{ui:userBrowser.offer.install}} or {{ui:request.decline}}.
Only the conversation's owner can link a browser from that card.
