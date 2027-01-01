---
title: Set your appearance and personal preferences
nav: Appearance and preferences
summary: Change the interface language, the time zone, the theme, fonts, conversation width, session list and tool display, sounds, the radio and news feeds.
who: Each account sets its own. The interface language and the sounds belong to each device.
editions: [desktop, server]
where: ["{{ui:settings.title > settings.section.general}} | /settings/general", "{{ui:settings.title > settings.section.appearance}} | /settings/apparence", "{{ui:settings.title > sounds.title}} | /settings/sons", "{{ui:settings.title > radio.settings.title}} | /settings/radio", "{{ui:settings.title > news.title}} | /settings/veille"]
keywords: [change the theme, theme, dark, light, contrast, quick settings, font, language, french, english, time zone, timezone, clock, 12-hour, 24-hour, sound, volume, radio, claude fm, rss, atom, feed, focus mode, concentration, syntax]
features: [reading, news]
related: [features, voice, activity-and-notifications, composer-and-status-line, tool-activity, conversations, users-and-permissions]
---

Most of Sillage's look and behaviour is yours to set, and the settings follow your account, so another person on the same instance keeps their own. Two are tied to the device instead: the interface language and the sounds. This page walks through them. Notifications have their own page: see [activity-and-notifications](activity-and-notifications.md).

## Language, time zone and time format

Open {{ui:settings.title > settings.section.general}}.

- {{ui:settings.language.title}} offers English and Français, each named in its own language. It applies to the interface only: agents keep answering in theirs, and the language you speak is [set apart](voice.md#speak-another-language-than-the-interface). The choice is made on each device.
- {{ui:settings.timeZone.title}} follows the device by default. Choose a city to read every date on its clock wherever you are, for instance home's while you travel. The time windows of the [tasks you schedule](scheduled-tasks.md#runs-in-time-windows) start from it too.
- {{ui:settings.clock.title}}: {{ui:settings.clock.24h}}, {{ui:settings.clock.12h}}, or {{ui:settings.clock.auto}}, which writes times as the interface language does. The current time shows beside it.

## Appearance

Open {{ui:settings.title > settings.section.appearance}}. Six tabs split the page: {{ui:appearance.category.interface}}, {{ui:appearance.category.reading}}, {{ui:appearance.category.fonts}}, {{ui:appearance.category.motion}}, {{ui:appearance.category.code}} and {{ui:appearance.category.tools}}. Your visual choices follow your account on all your devices. On a computer, one preview stays beside the settings, whichever tab you are in: the list of sessions and a short conversation, in your colours.

### From the rail

The {{ui:settings.appearance.title}} entry of the rail opens a short panel over the page, so you see each change on the conversation behind it. It waits in the rail's {{ui:toolbar.more}} menu, just above {{ui:settings.title}}, unless you keep it in view ([interface-tour](interface-tour.md#choose-what-stays-in-view)); chosen from the menu, the panel opens beside it. It holds the theme, the {{ui:appearance.hue.title}}, {{ui:appearance.tint.title}} and {{ui:appearance.lift.title}}, the {{ui:appearance.readingSize.title}} and {{ui:appearance.conversationWidth.title}}, the tool display, the thinking display and the activity indicator. {{ui:quickAppearance.all}} opens the full page for the rest.

On a phone, the entry is in {{ui:toolbar.more}}, or in the bar at the bottom when you keep it there, and opens the panel at the bottom of the screen, with the page still visible above. The width is left out there, since a phone is narrower than the narrowest conversation. Close the panel with {{ui:common.close}}.

### Interface: theme and session list

- **Theme.** {{ui:settings.theme.title}} offers {{ui:theme.light}}, {{ui:theme.dark}} and {{ui:theme.darkContrast}}. For the light and dark themes, pick an {{ui:appearance.ambience.title}} under {{ui:appearance.colours.group}}, or set the {{ui:appearance.hue.title}} (it drives surfaces and the accent), the {{ui:appearance.tint.title}} and the {{ui:appearance.lift.title}} yourself. On a phone, these three are under {{ui:appearance.advanced}}. The high contrast theme is neutral by design: only brightness changes it.
- **Session list.** {{ui:sessionRows.title}} chooses what each session shows in the navigation column. Pick one of nine presets: {{ui:sessionRows.minimal}}, {{ui:sessionRows.standard}} (the default), {{ui:sessionRows.status}}, {{ui:sessionRows.model}}, {{ui:sessionRows.git}}, {{ui:sessionRows.usage}}, {{ui:sessionRows.organisation}}, {{ui:sessionRows.message}} and {{ui:sessionRows.complete}}. The preview shows what each one gives.

### Reading: width and comfort

This tab sets the {{ui:appearance.conversationWidth.title}} (the maximum width of messages and the composer), the {{ui:appearance.readingSize.title}}, the {{ui:appearance.readingLeading.title}}, the {{ui:appearance.readingSoftness.title}} and the {{ui:appearance.messageContrast.title}}. {{ui:appearance.reset}} appears once one of them has moved.

Focus mode hides the navigation and secondary controls and keeps the conversation, the composer and temporary file panels. Use the {{ui:concentration.enter}} button at the right of a conversation's header, or the command palette. {{ui:concentration.exit}} restores the previous layout with your draft and reading position.

### Fonts

Pick the {{ui:fonts.sans.title}} (menus, buttons and messages) and the {{ui:fonts.mono.title}} (code, tool calls, diffs, the editor and the terminal). Fonts ship with Sillage: nothing is fetched from Google, and they work offline. Choose {{ui:fonts.system}} to use your system's own.

### Animations

{{ui:settings.typingIndicator.title}} picks the animation shown while the agent thinks, writes or uses tools: {{ui:typingIndicator.sillage}}, {{ui:typingIndicator.wave}}, {{ui:typingIndicator.orbit}}, {{ui:typingIndicator.ink}}, {{ui:typingIndicator.constellation}} or {{ui:typingIndicator.breath}}.

### Code

{{ui:settings.syntax.title}} picks the colour theme of code in the thread, tool calls, diffs and the editor. The high contrast theme keeps its own palette.

### Agent: tools and thinking

- {{ui:toolStyle.title}} chooses how tools appear: {{ui:toolStyle.inline}} (the default), {{ui:toolStyle.timeline}}, {{ui:toolStyle.intent}}, {{ui:toolStyle.cards}}, {{ui:toolStyle.console}}, {{ui:toolStyle.classic}} or {{ui:toolStyle.sober}}. Completed sequences fold when the agent speaks again, without interrupting your reading. See [tool-activity](tool-activity.md).
- Under {{ui:thinkingDisplay.title}}, {{ui:thinkingDisplay.folded}} keeps one line per thought with its duration. {{ui:thinkingDisplay.live}} follows the text as it arrives, then keeps the opening words when the agent replies, starts a tool or finishes the turn. Click a line to read it in full. {{ui:thinkingDisplay.hidden}} removes thinking from the thread. Past thinking returns when you switch back.

If you told the welcome conversation you are not technical, you start from {{ui:toolStyle.sober}} and {{ui:thinkingDisplay.hidden}} until you choose; a choice made here stays, even one matching the default.

## Sounds

Open {{ui:settings.title > sounds.title}} and switch on {{ui:sounds.enabled}}. They are off by default and set for this device only. Choose the {{ui:sounds.volume}}, then a sound for each event: {{ui:sounds.event.done}}, {{ui:sounds.event.attention}} and {{ui:sounds.event.problem}}. Each choice is a built-in sound ({{ui:sounds.preset.chime}}, {{ui:sounds.preset.bell}}, {{ui:sounds.preset.pop}}, {{ui:sounds.preset.twoTone}}, {{ui:sounds.preset.descend}}), {{ui:sounds.choice.off}}, or {{ui:sounds.choice.custom}}, a short audio file of up to 512 KB. Play any choice with {{ui:sounds.test}}.

Sounds play for what happens away from the conversation you are looking at. {{ui:sounds.palette.mute}} in the command palette (<kbd>Ctrl</kbd>+<kbd>K</kbd>) turns them off and back on in one gesture.

## Radio

The radio switch of the rail, in its {{ui:toolbar.more}} menu unless you keep it in view, plays Claude FM, a live music stream, until you switch it off. While the radio plays from the menu, a dot marks {{ui:toolbar.more}}. To play something else, open {{ui:settings.title > radio.settings.title}}, paste a YouTube video or live link (youtube.com/watch, youtube.com/live or youtu.be) and save. {{ui:radio.settings.reset}} brings Claude FM back. To remove the radio altogether, turn it off in [features](features.md).

## News while agents work

News is off until you turn it on. Open {{ui:settings.title > news.title}}:

1. In the {{ui:news.sources}} tab, switch on {{ui:news.enabled.short}}. One headline shows every 12 seconds while a turn runs, and pauses when you hover it or focus it with the keyboard.
2. Click {{ui:news.sources.add}}, paste the public address of an RSS or Atom feed, check it with {{ui:news.test}}, then add it with {{ui:news.addSource}}. You can have up to 20 sources, on any topic.
3. Turn a source on or off with its switch, or remove it, in the same tab.

If you choose {{ui:common.cancel}} after typing a feed address on your phone, choose {{ui:sheet.discard.keep}} to keep editing it or {{ui:sheet.discard.confirm}} to close without adding the source.

Enabled sources are checked hourly while news is on, and {{ui:news.recent}} lists articles from the last 30 days. On a headline, {{ui:news.pause}} and {{ui:news.next}} control the rotation, and {{ui:news.hide}} hides the news for the current turn.

## Voice and dictation

The language you speak, the voice that reads replies and dictation are under {{ui:settings.title > settings.section.voice}}: see [voice mode](voice.md).
