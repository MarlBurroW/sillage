---
title: Talk to an agent in voice mode
nav: Voice mode
summary: Speak to a conversation and hear its replies read aloud, hands-free, on a phone in the street as well as at a desk.
who: Anyone, in their own conversations. Each account sets the language it speaks, the voice it hears and how that voice sounds. Providers, keys and models are global, so an administrator chooses them.
editions: [desktop, server]
where: ["{{ui:voice.open}}", "{{ui:settings.title > settings.section.voice}} | /settings/voix"]
keywords: [hands free, hands-free, voice, speech, talk, speak, spoken language, tts, text to speech, speech to text, read aloud, walking, pocket, headphones, interrupt, accent, clone, stability, mistral, voxtral, elevenlabs, scribe, google, gemini, tone, quota, kokoro, whisper, groq, parakeet, free, offline]
features: [dictation]
related: [composer-and-status-line, conversations, remote-access, secrets-and-git]
---

In voice mode the microphone stays open. Sillage transcribes your words and sends the message when you finish speaking. You hear the agent’s reply as it arrives. The agent knows you are listening and keeps replies to a few sentences. Everything also lands in the thread, where you can read it later.

## Start talking

1. Open a conversation, or a new one, and click {{ui:voice.open}} (the sound waves next to the microphone). On a phone, look for the waves in an empty field between turns. While typing or during a turn, use **+** ({{ui:composer.insert.trigger}}) in the full composer.
2. Wait for {{ui:voice.state.listening}} and speak. Depending on the provider, your words appear as you speak or when you finish your sentence.
3. Pause. The message goes out and the agent starts working; a soft sound now and then tells you it still is.
4. Listen to the reply, then speak again when {{ui:voice.state.listening}} comes back.

In a new conversation, your first sentence creates it.

The logo moves with both voices: outward when the agent speaks, inward when you do. Tapping it does the useful thing of the moment: {{ui:voice.tap.hush}} while the agent speaks, {{ui:voice.tap.answer}} while you do.

## Interrupt, stop, answer

- **Interrupt the voice**: speak over it. The voice stops and what you say is sent, into the current turn when the CLI can take it there, otherwise right after it.
- **Silence it**: say "quiet". The agent goes on working.
- **Stop the work**: say "stop", or press the stop button.
- **Leave**: say "stop the voice mode", or press {{ui:voice.close}}.
- **Permissions and questions** are read aloud. Answer yes or no, or name an option or its number. A yes covers that one action; "yes, but…" is not taken for a yes, and the question is asked again.
- Plans, forms and secrets need the screen: the voice says so, and the thread comes back into view.

Sillage understands these phrases in the language you speak, and in English.

## Use it while walking

{{ui:voice.pocket}} turns the screen black and ignores touches until you press and hold. Sillage keeps the screen awake while you talk, because a phone that locks itself cuts the microphone: use this mode instead of the lock button.

When the network drops, what you said is kept and sent once it is back.

Over a loudspeaker, if the agent interrupts itself, turn off {{ui:voice.option.interrupt}}. Headphones avoid the question.

## See the thread at the same time

{{ui:voice.collapse}} folds the conversation into a strip above the composer. You can read, scroll and type while it goes on. {{ui:voice.expand}} brings it back. Leaving the page ends it and closes the microphone.

## Adjust the voice as you talk

{{ui:voice.options}}, at the top right, opens the settings you are most likely to want during a conversation. What you change is heard in the next sentence.

- {{ui:voice.option.voice}}: search by name, language, accent or style, and listen to a voice before you pick it. Your own clones come first, then the voices that speak your language.
- {{ui:voice.option.speed}}.
- What the voice model lets you tune: {{ui:voice.tuning.stability}}, {{ui:voice.tuning.similarity}}, {{ui:voice.tuning.style}} or {{ui:voice.tuning.cloneStrength}} with ElevenLabs, {{ui:voice.tuning.expressiveness}} with Mistral. {{ui:voice.tuning.auto}} keeps the voice's own setting.
- {{ui:voice.option.tone}}, with Google: how to speak, in a few words of your own, such as "warm and calm".
- {{ui:voice.option.model.speaking}}, for administrators.
- {{ui:voice.option.language}}, {{ui:voice.option.pause}} and {{ui:voice.option.interrupt}}. {{ui:voice.option.pause.long}} leaves time to think aloud.

{{ui:voice.option.listen}} reads a sentence with your current settings. You can also try voices in {{ui:settings.title > settings.section.voice}} as soon as a text-to-speech provider is connected, even before setting up transcription.

{{ui:voice.options.all}} leads to {{ui:settings.title > settings.section.voice}}, tab {{ui:voice.tab.mode}}. That page adds the {{ui:voice.option.cues}}, the transcription model and the providers. Your choices follow your account on every device.

## Speak another language than the interface

Sillage can be read in one language and spoken to in another. {{ui:voice.option.language}} sets the one you talk and dictate in: English, French, German, Spanish, Italian, Dutch or Portuguese. Until you choose, it is the interface's.

It also decides which voice is picked when you chose none: one made in that language, when the provider has one.

## Set it up

Voice mode needs someone to listen and someone to speak. ElevenLabs, Mistral, Google, Deepgram, Cartesia and xAI each do both, and [dictation](composer-and-status-line.md#dictate-a-prompt), with a single key. Google's reads few replies a day until you pay for it: see [its limits](#what-a-google-key-allows).

1. Click {{ui:voice.open}}. While nothing is connected, it opens {{ui:voice.connect.title.mode}} for an administrator; other accounts are told to ask one.
2. Keep the [free choice](#talk-without-a-subscription), or pick a provider. If it needs a key, follow the link to create one and paste it under {{ui:voice.connect.key}}. If you restrict an ElevenLabs key, give it access to Text to Speech, Voices and Speech to Text.
3. Click {{ui:voice.connect.submit}}. Sillage tests the connection before saving it and encrypts any key. If the provider only does one job, set up the other in the same window.

On a server, open Sillage over HTTPS: browsers do not give the microphone to plain HTTP addresses. See [remote access](remote-access.md).

### Choose who does what

Open {{ui:settings.title > settings.section.voice}}, then {{ui:voice.tab.providers}}. {{ui:voice.jobs.title}} shows the provider in charge of each job: {{ui:voice.job.listening}}, which writes down what you say in voice mode and when you dictate, and {{ui:voice.job.speaking}}, which reads the replies. One can listen while the other speaks. Pick a provider that is not connected yet and Sillage checks the connection before assigning the job.

The {{ui:voice.provider.live}} label means the text appears as you speak. All six providers that do both jobs offer this, as does OpenAI, which only listens. Parakeet, Groq and whisper.cpp transcribe each turn when you finish speaking, or the whole dictation when you stop.

{{ui:voice.option.cleanup}} has a chat model set technical terms and punctuation right in a dictated text, once you are done. It shows when Mistral or Google is connected, or when the server that listens has a chat model.

{{ui:voice.keys.title}} is where you connect a provider, change its key or disconnect it: on a computer, the menu at the end of its line. What a disconnected provider did goes to another one, if one is connected.

### Choose the voice model

Each provider speaks with the model Sillage recommends, a compromise between price, delay and quality; as long as you keep it, Sillage's updates follow its successors. ElevenLabs and Google have several: pick another with {{ui:voice.option.model.speaking}} in {{ui:voice.tab.mode}}. The listening model appears there too.

### What a Google key allows

Google counts the requests each of its voice models takes in a day. It publishes the figures only in AI Studio, under Rate Limit; at the end of 2026, its users report about ten a day with a free key, and a hundred with a paid one until you have paid a hundred dollars in all. What you say is not held back this way: listening works well with a free key.

Sillage saves these requests by reading several sentences in each. Trying a key takes one, and so does listening to a voice, since Google's come without a recording. Once the limit is reached, Sillage shows what Google says about it, and the replies still arrive in the thread. The other {{ui:voice.option.model.speaking}} has a count of its own.

With a free key, Google may use what is said and read to improve its products, and people may look at it. That does not apply in the European Economic Area, Switzerland and the United Kingdom, where its terms ask for a paid key when you open Sillage to other people.

### Talk without a subscription

On first setup, Sillage suggests **Parakeet** for {{ui:voice.job.listening}} and **Edge TTS** for {{ui:voice.job.speaking}}: free, with no key or account. Click {{ui:voice.parakeet.install}}. Sillage downloads about 650 MB once, tries the model, then connects it. You can close the window meanwhile. If the download is cut off or Sillage restarts, click {{ui:voice.parakeet.install}} again to go on from where it stopped.

Parakeet runs on the machine Sillage runs on: the server on Server, your computer on Desktop. The audio never goes to a transcription service. It understands 25 European languages, recognizes the one you speak by itself, and works without a graphics card. The text arrives once you finish speaking. It uses about 1.2 GB of memory, given back after ten minutes without speech, so Sillage only offers it on Linux, macOS and Windows machines with at least 3 GB. {{ui:voice.parakeet.remove}}, under {{ui:voice.keys.title}}, frees the disk.

Edge TTS sends the text of the replies to Microsoft. This unofficial service may change or stop working.

If your machine is too small, **Groq** listens with a [free quota](https://console.groq.com/docs/rate-limits) and a key to create. To keep the replies at home too, start **Piper** (HTTP server with a voice in your language) or **Kokoro** (Kokoro FastAPI), pick it in {{ui:voice.jobs.title}} and check its {{ui:voice.server.baseUrl}}. **whisper.cpp** (whisper-server with a multilingual model) can listen the same way. Sillage does not install these three. To keep dictation local, turn off {{ui:voice.option.cleanup}}.

### Use another server

Any server that speaks OpenAI's audio format can take a job. Add it with {{ui:voice.servers.add}}, under {{ui:voice.servers.title}} (on a phone, pick {{ui:voice.provider.custom.title}} in {{ui:voice.jobs.title}}). Give the {{ui:voice.server.baseUrl}}, the model and, for the voice, its name. Such a server writes your words only once you are done, each sentence in voice mode and the whole text when you dictate, and its voices cannot be tuned.

## What leaves your server

Your voice goes to the provider that listens, unless it is Parakeet, which runs on the same machine, and the agent's replies to the one that speaks, both through the Sillage server, which holds the keys. The listening provider may also receive the branch name and project terms. When correction is on, its model receives the transcript and context from project files. Sillage records no sound. A small detector in your browser decides when someone speaks, so silence stays there, and most street noise with it.
