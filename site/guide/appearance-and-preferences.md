# Set your appearance and personal preferences

> Change the interface language, the time zone, the theme, fonts, conversation width, session list and tool display, sounds, the radio, news feeds and dictation.

- Where: **Settings › General** (address in Sillage `/settings/general`)
- Where: **Settings › Appearance** (address in Sillage `/settings/apparence`)
- Where: **Settings › Sounds** (address in Sillage `/settings/sons`)
- Where: **Settings › Radio** (address in Sillage `/settings/radio`)
- Where: **Settings › News** (address in Sillage `/settings/veille`)
- Where: **Settings › Dictation** (address in Sillage `/settings/dictee`)
- Who: Each account sets its own. The interface language and the sounds belong to each device. The dictation provider is global, so an administrator sets it; anyone dictates.
- Editions: Desktop and Server

Most of Sillage's look and behaviour is yours to set, and the settings follow your account, so another person on the same instance keeps their own. Two are tied to the device instead: the interface language and the sounds. This page walks through them. Notifications have their own page: see [activity-and-notifications](activity-and-notifications.md).

## Language, time zone and time format

Open **Settings › General**.

- **Language** offers English and Français, each named in its own language. It applies to the interface only: agents keep answering in theirs. The choice is made on each device.
- **Time zone** follows the device by default. Choose a city to read every date on its clock wherever you are, for instance home's while you travel. The time windows of the [tasks you schedule](scheduled-tasks.md#runs-in-time-windows) start from it too.
- **Time format**: **24 h**, **12 h**, or **Automatic**, which writes times as the interface language does. The current time shows beside it.

## Appearance

Open **Settings › Appearance**. Six tabs split the page: **Interface**, **Reading**, **Fonts**, **Animations**, **Code** and **Agent**. Your visual choices follow your account on all your devices.

### From the rail

The **Appearance** entry in the rail, above **Settings**, opens a short panel over the page, so you see each change on the conversation behind it. It holds the theme, the **Hue**, **Tint** and **Brightness**, the **Text size** and **Conversation width**, the tool display, the thinking display and the activity indicator. **All appearance settings** opens the full page for the rest.

On a phone, the entry sits in the drawer's rail: it closes the drawer and opens the panel at the bottom of the screen, with the conversation still visible above. The width is left out there, since a phone is narrower than the narrowest conversation. Close the panel with **Close**.

### Interface: theme and session list

- **Theme.** **Theme and colors** offers **Light**, **Dark** and **High contrast dark**. For the light and dark themes, pick a colour preset, or open **Fine-tune colors** to set the **Hue** (it drives surfaces and the accent), the **Tint** and the **Brightness**. The high contrast theme is neutral by design: only brightness changes it.
- **Session list.** **Session list** chooses what each session shows in the navigation column. Pick one of nine presets: **Minimal**, **Standard** (the default), **Status in words**, **Model and account**, **Git**, **Usage**, **Organization**, **Last message** and **Complete**. A preview shows your latest sessions as the list will display them.

### Reading: width and comfort

**Reading comfort** sets the **Conversation width** (the maximum width of messages and the composer), the **Text size**, the **Line height**, the **Text softness** and the **Message contrast**. A live preview sits beside the controls.

Focus mode hides the navigation and secondary controls and keeps the conversation, the composer and temporary file panels. Use the **Enter focus mode** button at the right of a conversation's header, or the command palette. **Exit focus mode** restores the previous layout with your draft and reading position.

### Fonts

Pick the **Interface font** (menus, buttons and messages) and the **Code font** (code, tool calls, diffs, the editor and the terminal). Fonts ship with Sillage: nothing is fetched from Google, and they work offline. Choose **System** to use your system's own.

### Animations

**Activity indicator** picks the animation shown while the agent thinks, writes or uses tools: **Sillage**, **Wave**, **Orbit**, **Ink**, **Constellation** or **Breath**.

### Code

**Syntax highlighting** picks the colour theme of code in the thread, tool calls, diffs and the editor. The high contrast theme keeps its own palette.

### Agent: tools and thinking

- **Tools in conversations** chooses how tools appear: **Discreet lines** (the default), **Timeline**, **By purpose**, **Useful previews**, **Compact console**, **Classic** or **Minimal**. Completed sequences fold when the agent speaks again, without interrupting your reading. See [tool-activity](tool-activity.md).
- **Thinking** chooses how the agent's thinking appears: **Folded** keeps one line per thought with its duration, which you click to read; **Live** opens it while the agent writes it and folds it once the answer starts; **Hidden** removes it from the thread. Only the display changes, so past reasoning returns when you switch back.

## Sounds

Open **Settings › Sounds** and switch on **Sounds on this device**. They are off by default and set for this device only. Choose the **Volume**, then a sound for each event: **An agent finished**, **An agent needs you** and **Something went wrong**. Each choice is a built-in sound (**Chime**, **Bell**, **Pop**, **Two tones**, **Falling notes**), **No sound**, or **My own file…**, a short audio file of up to 512 KB. Play any choice with **Play this sound**.

Sounds play for what happens away from the conversation you are looking at. **Mute sounds** in the command palette (<kbd>Ctrl</kbd>+<kbd>K</kbd>) turns them off and back on in one gesture.

## Radio

The radio switch in the rail plays Claude FM, a live music stream, until you switch it off. To play something else, open **Settings › Radio**, paste a YouTube video or live link (youtube.com/watch, youtube.com/live or youtu.be) and save. **Back to Claude FM** brings Claude FM back.

## News while agents work

News is off until you turn it on. Open **Settings › News**:

1. Switch on **Show news during turns**. One headline shows every 12 seconds while a turn runs, and pauses when you hover it or focus it with the keyboard.
2. Under **Add an RSS or Atom feed**, paste the public address of an RSS or Atom feed, check it with **Test feed**, then click **Add source**. You can have up to 20 sources, on any topic.
3. Turn individual sources on or off, or remove them, in **Sources**.

Enabled sources are checked hourly while news is on, and **Recent articles** lists articles from the last 30 days. On a headline, **Pause news** and **Next article** control the rotation, and **Hide for this turn** hides the news for the current turn.

## Dictation

Dictation lets you speak a prompt: the composer's microphone button, **Dictate a message**, records, Sillage transcribes the recording and puts the text in the message box at the cursor. It needs a transcription provider, which is one setting for the whole instance, so an administrator sets it up: the first click on the microphone opens **Set up dictation**, where they pick a provider, paste its API key and click **Turn on**.

**Settings › Dictation** (administrators only) shows the provider in use, with **Test the connection**, **Change** and the **Advanced** fields. See [the composer](composer-and-status-line.md) for the steps.

Recordings go from the browser to the Sillage server, which forwards them to the provider with a short glossary of the project, so names and technical terms come out right.
