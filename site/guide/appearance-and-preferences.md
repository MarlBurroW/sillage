# Set your appearance and personal preferences

> Change the interface language, the time zone, the theme, fonts, conversation width, session list and tool display, sounds, the radio and news feeds.

- Where: **Settings › General** (address in Sillage `/settings/general`)
- Where: **Settings › Appearance** (address in Sillage `/settings/apparence`)
- Where: **Settings › Sounds** (address in Sillage `/settings/sons`)
- Where: **Settings › Radio** (address in Sillage `/settings/radio`)
- Where: **Settings › News** (address in Sillage `/settings/veille`)
- Who: Each account sets its own. The interface language and the sounds belong to each device.
- Editions: Desktop and Server

Most of Sillage's look and behaviour is yours to set, and the settings follow your account, so another person on the same instance keeps their own. Two are tied to the device instead: the interface language and the sounds. This page walks through them. Notifications have their own page: see [activity-and-notifications](activity-and-notifications.md).

## Language, time zone and time format

Open **Settings › General**.

- **Language** offers English and Français, each named in its own language. It applies to the interface only: agents keep answering in theirs, and the language you speak is [set apart](voice.md#speak-another-language-than-the-interface). The choice is made on each device.
- **Time zone** follows the device by default. Choose a city to read every date on its clock wherever you are, for instance home's while you travel. The time windows of the [tasks you schedule](scheduled-tasks.md#runs-in-time-windows) start from it too.
- **Time format**: **24 h**, **12 h**, or **Automatic**, which writes times as the interface language does. The current time shows beside it.

## Appearance

Open **Settings › Appearance**. Six tabs split the page: **Interface**, **Reading**, **Fonts**, **Animations**, **Code** and **Agent**. Your visual choices follow your account on all your devices. On a computer, one preview stays beside the settings, whichever tab you are in: the list of sessions and a short conversation, in your colours.

### From the rail

The **Appearance** entry of the rail opens a short panel over the page, so you see each change on the conversation behind it. It waits in the rail's **More** menu, just above **Settings**, unless you keep it in view ([interface-tour](interface-tour.md#choose-what-stays-in-view)); chosen from the menu, the panel opens beside it. It holds the theme, the **Hue**, **Tint** and **Brightness**, the **Text size** and **Conversation width**, the tool display, the thinking display and the activity indicator. **All appearance settings** opens the full page for the rest.

On a phone, the entry is in **More**, or in the bar at the bottom when you keep it there, and opens the panel at the bottom of the screen, with the page still visible above. The width is left out there, since a phone is narrower than the narrowest conversation. Close the panel with **Close**.

### Interface: theme and session list

- **Theme.** **Theme and colors** offers **Light**, **Dark** and **High contrast dark**. For the light and dark themes, pick an **Ambience** under **Colours**, or set the **Hue** (it drives surfaces and the accent), the **Tint** and the **Brightness** yourself. On a phone, these three are under **Fine-tune colors**. The high contrast theme is neutral by design: only brightness changes it.
- **Session list.** **Session list** chooses what each session shows in the navigation column. Pick one of nine presets: **Minimal**, **Standard** (the default), **Status in words**, **Model and account**, **Git**, **Usage**, **Organization**, **Last message** and **Complete**. The preview shows what each one gives.

### Reading: width and comfort

This tab sets the **Conversation width** (the maximum width of messages and the composer), the **Text size**, the **Line height**, the **Text softness** and the **Message contrast**. **Reset** appears once one of them has moved.

Focus mode hides the navigation and secondary controls and keeps the conversation, the composer and temporary file panels. Use the **Enter focus mode** button at the right of a conversation's header, or the command palette. **Exit focus mode** restores the previous layout with your draft and reading position.

### Fonts

Pick the **Interface font** (menus, buttons and messages) and the **Code font** (code, tool calls, diffs, the editor and the terminal). Fonts ship with Sillage: nothing is fetched from Google, and they work offline. Choose **System** to use your system's own.

### Animations

**Activity indicator** picks the animation shown while the agent thinks, writes or uses tools: **Sillage**, **Wave**, **Orbit**, **Ink**, **Constellation** or **Breath**.

### Code

**Syntax highlighting** picks the colour theme of code in the thread, tool calls, diffs and the editor. The high contrast theme keeps its own palette.

### Agent: tools and thinking

- **Tools in conversations** chooses how tools appear: **Discreet lines** (the default), **Timeline**, **By purpose**, **Useful previews**, **Compact console**, **Classic** or **Minimal**. Completed sequences fold when the agent speaks again, without interrupting your reading. See [tool-activity](tool-activity.md).
- Under **Thinking**, **Folded** keeps one line per thought with its duration. **Live** follows the text as it arrives, then keeps the opening words when the agent replies, starts a tool or finishes the turn. Click a line to read it in full. **Hidden** removes thinking from the thread. Past thinking returns when you switch back.

If you told the welcome conversation you are not technical, you start from **Minimal** and **Hidden** until you choose; a choice made here stays, even one matching the default.

## Sounds

Open **Settings › Sounds** and switch on **Sounds on this device**. They are off by default and set for this device only. Choose the **Volume**, then a sound for each event: **An agent finished**, **An agent needs you** and **Something went wrong**. Each choice is a built-in sound (**Chime**, **Bell**, **Pop**, **Two tones**, **Falling notes**), **No sound**, or **My own file…**, a short audio file of up to 512 KB. Play any choice with **Play this sound**.

Sounds play for what happens away from the conversation you are looking at. **Mute sounds** in the command palette (<kbd>Ctrl</kbd>+<kbd>K</kbd>) turns them off and back on in one gesture.

## Radio

The radio switch of the rail, in its **More** menu unless you keep it in view, plays Claude FM, a live music stream, until you switch it off. While the radio plays from the menu, a dot marks **More**. To play something else, open **Settings › Radio**, paste a YouTube video or live link (youtube.com/watch, youtube.com/live or youtu.be) and save. **Back to Claude FM** brings Claude FM back. To remove the radio altogether, turn it off in [features](features.md).

## News while agents work

News is off until you turn it on. Open **Settings › News**:

1. In the **Sources** tab, switch on **Show during turns**. One headline shows every 12 seconds while a turn runs, and pauses when you hover it or focus it with the keyboard.
2. Click **Add a source**, paste the public address of an RSS or Atom feed, check it with **Test feed**, then add it with **Add source**. You can have up to 20 sources, on any topic.
3. Turn a source on or off with its switch, or remove it, in the same tab.

If you choose **Cancel** after typing a feed address on your phone, choose **Keep editing** to keep editing it or **Discard** to close without adding the source.

Enabled sources are checked hourly while news is on, and **Recent articles** lists articles from the last 30 days. On a headline, **Pause news** and **Next article** control the rotation, and **Hide for this turn** hides the news for the current turn.

## Voice and dictation

The language you speak, the voice that reads replies and dictation are under **Settings › Voice**: see [voice mode](voice.md).
