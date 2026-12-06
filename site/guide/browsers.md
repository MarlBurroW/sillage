# Give agents a browser

> Let agents browse the web in a headless browser you watch live, signed in to your sites through browser profiles, or in your own Chrome through the Sillage extension.

- Where: **Settings › Agent tools** (address in Sillage `/settings/outils-agents`)
- Where: **Project settings › Agents › Agent tools** (address in Sillage `/p/:project?section=agents`)
- Where: **The panel › Browser**
- Where: **Settings › Sillage browsers** (address in Sillage `/settings/navigateurs-sillage`)
- Where: **Project settings › Browsers** (address in Sillage `/p/:project?section=browsers`)
- Where: **Settings › Your browser** (address in Sillage `/settings/navigateur`)
- Who: The browser tool family is switched on by an administrator for the instance, and by a project's owner for the project. Personal browser profiles and linked browsers belong to each account. A project's profiles are created by its owner and used by its members.
- Editions: Desktop and Server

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

1. An administrator opens **Settings › Agent tools** and switches on
   **Browser** for the whole instance. For the extension, the family is
   **Your browser**.
2. At the bottom of the same page, under **Browser tools**, click
   **Install** if the tools are not ready. It downloads Playwright MCP (a few
   MB) and reuses a Chrome, Chromium or Edge found on the machine; when there is none, it also
   downloads a Chromium (about 170 MB). **Ready** appears once both parts
   are there.
3. A project's owner can choose differently for one project, under
   **Project settings › Agents › Agent tools**: each family
   follows the instance default, or is forced **On** or
   **Off**.

Changes apply when a session next starts its CLI; running sessions keep what they received.

## Watch the browser live

When the family is on for the project, a conversation's panel has a
**Browser** tab. It shows the page the agent is working on, with tabs and an address
bar.

1. Open **The panel › Browser**. While no browser is open, click
   **Open the browser**. The agent opens it itself when it first browses.
2. Follow the agent. A tool call in the thread offers **Watch the browser**.
3. To sign in, pass a bot check or fill something in for the agent, click **Take over**.
   Your clicks and keys go to the page. The agent can still act too.
4. Click **Hand back to the agent** when you are done.
5. **Close the browser** shuts the browser down.

A browser that nobody watches and no agent uses closes by itself after ten minutes. You can also
open a page yourself before the agent starts, to prepare it: sign in, open a form, then ask the
agent to continue there. The **Browsers** tab of the **Services** view lists
the agent browsers running on the host that you can see (those of conversations you can read and of
profiles you can use), with **Watch live**.

## Sign in once with a browser profile

A profile is a browser of its own that Sillage runs on the host: not a profile of your own
browser, and no extension needed. You sign in to it yourself, and its sign-ins last across
restarts, so agents reach those sites already signed in, even with your computer off. One profile
holds many sites, one account per site. For a second account on the same site, create a second
profile.

There are two kinds:

- **Personal profiles**, yours alone, administrators included. Create them in
  **Settings › Sillage browsers**.
- **Project profiles**, for accounts that belong to a project, such as a test account. The
  project's owner creates them in **Project settings › Browsers**;
  members of the project use them and sign in to them, but do not change them.

To create and sign in to a profile:

1. Open **Settings › Sillage browsers**, or the project's
   **Browsers** section, and click **New profile**.
2. Give it a **Name** and, if you like, a description, then click
   **Create**.
3. Click **Open the browser**. The **Browser** view starts the
   profile's browser and puts you in control. Sign in to the sites agents should use, typing or
   pasting as in any browser.
4. Leave. The browser closes by itself when nobody uses it, and keeps its sign-ins.

> [!NOTE]
> If the page says no browser engine is installed, an administrator installs it under
> **Settings › Agent tools**.

A profile can also take a **Home page**, and the address bar suggests pages from
its **Browsing history**, which you can clear. **Import cookies** loads cookies
from a JSON file (Cookie-Editor, EditThisCookie or a Playwright storage state), and
**Export cookies** saves them. A session opened elsewhere may be refused: some sites tie
it to the address or the device that signed in. **Delete** erases a profile's
sign-ins.

### Keep sign-ins alive

The **Followed sites** view of a profile lists the sites Sillage follows. Signing in
to a common site (GitHub, LinkedIn, Reddit, Google, X and others) in the profile is enough to
follow it; other sites show under **Detected in this profile** and you click
**Follow**. You can also use **Follow a site**.

Sillage visits each followed site at the chosen frequency, from a tab nobody sees. On most sites
the visit extends the session, and the cookies read afterwards say whether you are still signed
in and until when. Each site shows **Signed in**,
**Signed out**, **Check required** or
**Visit failed**. **Check now** checks one now. When a site signs you
out or a bot check stops the visit, you get a notification with a link to sign in again (see
[activity and notifications](activity-and-notifications.md)). Some sites end sessions after a
fixed time whatever happens: you then sign in again.

**Remove the site** stops following a site. Choose **Sign out and remove** to
delete the profile's cookies and stored data for that site too.

## Choose the profile a conversation works in

1. Open the conversation's **Browser** tab.
2. Before the browser is open, pick a **Profile** next to
   **Open the browser**: **No profile**, one of your personal profiles, or one of the
   project's.
3. Once it is open, the profile badge in the tab's bar opens a menu to switch the browser, and the
   agent's, to another profile.

The agent knows which profiles it can use, with their descriptions and the sites they are signed
in to, and can switch profile itself. It only reaches your own personal profiles and the
profiles of the conversation's project. Several conversations can share one profile's browser:
closing it closes their tabs there too, and you are asked to confirm. Your sign-ins stay.

## Lend your own Chrome to agents

With the Sillage extension for Chrome, agents open tabs in your own browser, signed in to your
accounts, while you allow it. They work in background tabs, framed in Sillage's colours. This
needs your computer on and Chrome open; for sites agents should reach with your computer off, use
a profile.

1. Make sure **Your browser** is on (see above).
2. Open **Settings › Your browser** and click **Link a browser**.
3. Click **Chrome Web Store** and add the extension to Chrome. Installed from the
   store, it updates itself.
4. Come back to the Sillage tab: it finds the extension on its own. Click
   **Link this browser**, check the address in the tab that opens and choose "Link".
5. In the Sillage popup, turn on the switch.
6. Fill in **Name of this browser** and click **Done**.

On Desktop, the app's window is not your Chrome. After installing the extension, click
**Open in your browser**: Sillage's link page opens in your browser with a ticket
valid for 30 minutes, and the extension's page links once you confirm. **Copy the link**
gives the same page for a Chrome you open yourself. For a browser on another computer, open
Sillage in it through [remote access](remote-access.md) and link it from there.

Each linked browser shows its state: **Available**,
**Switched off**, **Offline** or tabs in use. The switch in the
extension decides when agents may act. On a tab an agent opened, "Take back" returns it to you.
With several browsers, agents tell them apart by name; **Rename** changes it
and **Unlink** cuts the link. An outdated extension shows
**Update**.

An agent that needs your browser can offer the extension in the conversation
(**The agent offers to use your browser**): **Install the extension** or **Not now**.
Only the conversation's owner can link a browser from that card.
