---
title: Export and share a conversation
nav: Export and share
summary: Build a self-contained copy of a conversation, check it for credentials and personal data, then download it or publish a public link.
who: The conversation's owner exports and publishes. Public links exist on Server only and need a public address, set by an administrator.
editions: [desktop, server]
where: ["{{ui:toolbar.more > export.title}}", "{{ui:toolbar.more > export.title > export.tab.links}}"]
keywords: [share, export, html, download, offline, redact, mask, privacy, secrets, public link, publish, revoke, pseudonym]
features: [conversation-export, export-review, public-links]
related: [conversations, secrets-and-git, remote-access, find-your-work]
---

An export is a single HTML page that contains the conversation you selected, with its styles and the images you chose. It works offline, runs no JavaScript and does not change when the conversation continues: it is a frozen copy. Before it leaves, Sillage looks for credentials and personal information and lets you mask them. You can send the file yourself, or, on Server, publish it at a link for people without an account.

![The final preview of an export, with the button that creates a public link](screenshot:sharing)

## Prepare an export

1. Open the conversation and click {{ui:export.title}} in the header's {{ui:toolbar.more}} menu (in the header itself if you keep it in view; also in the palette). The dialog opens on {{ui:export.tab.prepare}}, in three steps: {{ui:export.step.content}}, {{ui:export.step.privacy}} and {{ui:export.step.preview}}.
2. In {{ui:export.step.content}}, fill {{ui:export.document.title}} (required), then if you like an {{ui:export.document.introduction}} and a {{ui:export.document.author}} to sign your messages (without one they are signed "Author"; your account name never appears). Choose the {{ui:export.document.language}}.
3. Choose the range. Uncheck any message you want to leave out, and use {{ui:export.range.beginHere}} and {{ui:export.range.endHere}} to share a shorter passage; {{ui:export.range.reset}} restores the whole conversation. {{ui:export.search}} only filters the list: it does not change what is shared.
4. Under {{ui:export.tools}}, choose {{ui:export.tools.summary}} (the kind of action, without commands, paths, inputs or outputs), {{ui:export.tools.hidden}} or {{ui:export.tools.details}} with {{ui:export.tools.input}} and {{ui:export.tools.output}}. {{ui:export.tools.override}} adjusts one call.
5. Images are optional: tick {{ui:export.images.select}} on those you want. They are included unchanged, and other attachments are excluded. A [mockup](previews.md#see-a-mockup-in-the-thread) leaves its name only, since an export runs no JavaScript.
6. Click {{ui:export.analyze}}.

The dialog counts what is included. It needs a title and at least one message or tool call. You can have two exports in preparation at once (eight on the whole instance), and a preparation expires after an hour. A page is limited to 50 MB.

## Review private information

{{ui:export.privacy.hint}} The review finds four kinds of text: {{ui:export.kind.secret}}, {{ui:export.kind.email}}, {{ui:export.kind.ip}} and {{ui:export.kind.path}}, using local rules and a secret scanner. Detection is not exhaustive: read what you share.

1. Under the "Detections" tab (with the number of findings), each finding shows its context. Leave {{ui:export.privacy.mask}} ticked to hide it, or untick it to keep a false positive; {{ui:export.privacy.reveal}} shows the original. When the same text occurs several times, {{ui:export.privacy.maskAll}} or {{ui:export.privacy.keepAll}} decides for all of them.
2. To hide something the scan missed, open {{ui:export.privacy.showText}} on a message, select the text and click {{ui:export.privacy.add}}. Or click {{ui:export.privacy.addPhrase}} to mask every exact occurrence (case-sensitive) of a name or code.
3. {{ui:export.privacy.textTab}} lets you read every text field.
4. Under the images tab, open each image and tick {{ui:export.images.reviewed}}. Detection does not inspect pixels or metadata, and you cannot continue until every selected image is reviewed.
5. Click {{ui:export.preview.create}}.

If you go back and change the selection, Sillage checks the content again and keeps your choices wherever the text is unchanged.

## Preview, then download or publish

The {{ui:export.step.preview}} step shows the exact page you will download or publish; {{ui:export.preview.expand}} makes it larger.

- Click {{ui:export.download}} to save the HTML file. This works on Desktop and Server.
- On Server with a public address, click {{ui:export.publish}}, choose the {{ui:export.expiry}} ({{ui:export.expiry.30}}, {{ui:export.expiry.custom}} or {{ui:export.expiry.never}}), and confirm. Copy the link with {{ui:export.copy}}. Anyone with the link reads the copy without signing in.

On Desktop the dialog says to download the file to share it: there is no public link.

> [!WARNING]
> A published link serves a fixed copy. Later changes to the conversation stay private, and deleting the conversation invalidates its links, but copies someone already downloaded cannot be recalled.

### Set the public address

Without a public address, the dialog shows {{ui:export.publish.requiresUrl}}. An administrator sets it in a welcome conversation, on its address card: open one from {{ui:settings.title > settings.section.about > about.tour.welcome}} and ask the agent for the address. Use an address your readers can reach: a localhost address does not count. See [remote access](remote-access.md).

### Manage and revoke links

Open the {{ui:export.tab.links}} tab of the same dialog. Each link of this conversation is listed with its status ({{ui:export.links.active}}, {{ui:export.links.expired}} or {{ui:export.links.revoked}}), its expiry and a copy button. {{ui:export.revoke}} makes the page unavailable at once.
