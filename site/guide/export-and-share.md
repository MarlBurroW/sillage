# Export and share a conversation

> Build a self-contained copy of a conversation, check it for credentials and personal data, then download it or publish a public link.

- Where: **More › Export and share**
- Where: **More › Export and share › Shared links**
- Who: The conversation's owner exports and publishes. Public links exist on Server only and need a public address, set by an administrator.
- Editions: Desktop and Server

An export is a single HTML page that contains the conversation you selected, with its styles and the images you chose. It works offline, runs no JavaScript and does not change when the conversation continues: it is a frozen copy. Before it leaves, Sillage looks for credentials and personal information and lets you mask them. You can send the file yourself, or, on Server, publish it at a link for people without an account.

![The final preview of an export, with the button that creates a public link](https://usesillage.dev/screenshots/sharing-light.webp)

## Prepare an export

1. Open the conversation and click **Export and share** in the header's **More** menu (in the header itself if you keep it in view; also in the palette). The dialog opens on **Prepare an export**, in three steps: **Content**, **Privacy** and **Preview**.
2. In **Content**, fill **Title** (required), then if you like an **Introduction (optional)** and a **Pseudonym (optional)** to sign your messages (without one they are signed "Author"; your account name never appears). Choose the **Page language**.
3. Choose the range. Uncheck any message you want to leave out, and use **Start here** and **End here** to share a shorter passage; **Reset the range** restores the whole conversation. **Find an exchange** only filters the list: it does not change what is shared.
4. Under **Tool activity**, choose **Summarized activity** (the kind of action, without commands, paths, inputs or outputs), **No tools** or **Selected details** with **Include inputs** and **Include outputs**. **Customize this call** adjusts one call.
5. Images are optional: tick **Include this image** on those you want. They are included unchanged, and other attachments are excluded. A [mockup](previews.md#see-a-mockup-in-the-thread) leaves its name only, since an export runs no JavaScript.
6. Click **Check private information**.

The dialog counts what is included. It needs a title and at least one message or tool call. You can have two exports in preparation at once (eight on the whole instance), and a preparation expires after an hour. A page is limited to 50 MB.

## Review private information

**Detected secrets and personal information are masked by default. Check the context, keep false positives, or select text to add a mask. Detection may miss sensitive information.** The review finds four kinds of text: **Secret**, **Email address**, **IP address** and **Personal path**, using local rules and a secret scanner. Detection is not exhaustive: read what you share.

1. Under the "Detections" tab (with the number of findings), each finding shows its context. Leave **Mask** ticked to hide it, or untick it to keep a false positive; **Show original** shows the original. When the same text occurs several times, **Mask all matching occurrences** or **Keep all matching occurrences** decides for all of them.
2. To hide something the scan missed, open **Review and mask text** on a message, select the text and click **Mask selected text**. Or click **Mask a word or phrase** to mask every exact occurrence (case-sensitive) of a name or code.
3. **All text** lets you read every text field.
4. Under the images tab, open each image and tick **I checked this image for private information**. Detection does not inspect pixels or metadata, and you cannot continue until every selected image is reviewed.
5. Click **Open the final preview**.

If you go back and change the selection, Sillage checks the content again and keeps your choices wherever the text is unchanged.

## Preview, then download or publish

The **Preview** step shows the exact page you will download or publish; **Enlarge preview** makes it larger.

- Click **Download HTML** to save the HTML file. This works on Desktop and Server.
- On Server with a public address, click **Create public link**, choose the **Link expiration** (**In 30 days**, **Choose a date** or **No expiration**), and confirm. Copy the link with **Copy link**. Anyone with the link reads the copy without signing in.

On Desktop the dialog says to download the file to share it: there is no public link.

> [!WARNING]
> A published link serves a fixed copy. Later changes to the conversation stay private, and deleting the conversation invalidates its links, but copies someone already downloaded cannot be recalled.

### Set the public address

Without a public address, the dialog shows **A public URL is required to share a link**. An administrator sets it in a welcome conversation, on its address card: open one from **Settings › About › Open the welcome conversation** and ask the agent for the address. Use an address your readers can reach: a localhost address does not count. See [remote access](remote-access.md).

### Manage and revoke links

Open the **Shared links** tab of the same dialog. Each link of this conversation is listed with its status (**Active**, **Expired** or **Revoked**), its expiry and a copy button. **Revoke link** makes the page unavailable at once.
