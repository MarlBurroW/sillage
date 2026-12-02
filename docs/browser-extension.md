# Use a personal Chrome profile with Sillage

Each Chrome profile registers once to an account on one Sillage instance. A private conversation can then ask its agent to find a tab on any available device, work in it, or release it. Each device accepts one controller at a time.

## Set up

1. Open **Settings → My browsers → Add a browser**. Download and extract the extension ZIP. In Chrome's extensions manager, enable Developer mode, select **Load unpacked**, and choose the extracted folder.
2. On Server, open the extension from the Sillage settings tab to register this profile. On Desktop, generate a connection link and open it in your system browser, then click the extension there. A link expires after five minutes. Treat it as a credential until it expires or is used.
3. Give each profile a recognizable name. Turn on its availability switch when agents may use it. Enabling it makes regular web tabs discoverable by title and site and allows an agent to select and operate any of them without another prompt. Incognito tabs, internal browser pages, the connected Sillage origin, and Chrome Web Store pages are excluded.
4. Enable **Personal browsers** in the agent tool settings, globally or for the project. Its default is off. Install the browser tools if prompted. Existing CLI connections may need a new turn to pick up changed tool lists.

**Multiple devices.** Repeat registration on each computer using the same account and instance. With Sillage Desktop on the host computer, other computers can reach its HTTPS address through **Settings → Remote access** via Tailscale. Keep the Desktop app running. Two independent Desktop installations maintain separate device lists.

**Control.** Ask the agent to list your tabs or to work on a particular page. The agent can switch devices by selecting a different tab. The selected tab gets a visible indicator. Turn availability off in Chrome to terminate control and withdraw this profile's tabs. Disconnecting or closing the tab ends the grant. Device registration survives new conversations. Remove a profile permanently in **Settings → My browsers**.

**Privacy.** Discovery returns tab titles and sites for online, available devices. Page content, screenshots and tool results from the selected tab can appear in the conversation and be sent to the model provider. Access is available in personal discussions and the owner's private projects. Shared project transcripts have other readers and cannot browse the account inventory. Software can use the site's existing signed-in account. Local file uploads and browser-wide cookie operations are outside the tab interface.

**Older extensions.** Version 0.1.2 used a per-conversation grant. Its registration does not give access to the rest of the profile. After updating, enroll the profile with the account flow and turn on availability yourself.

## Development

The Chromium Manifest V3 extension is in `apps/browser-extension/public`. Build the downloadable archive using `pnpm build:browser-extension`; the normal server build also ships it. The device opens an outbound authenticated WebSocket to Sillage. Short-lived enrollment codes are redeemed for a hashed-at-rest device credential. Desktop's native window opens a one-time enrollment link in an external browser with no need to transfer Electron's cookie.

Run `pnpm test:browser-extension-unit` for extension checks, `pnpm test:browser-extension` for the agent-to-browser integration and `pnpm test:personal-browser-ui` for the account settings flow. For the Desktop server profile, set `SILLAGE_CHECK_PROFILE=desktop`. The real toolbar popup layout check is `xvfb-run -a pnpm test:browser-extension-popup` on headless Linux.
