# Know when Sillage needs you

> See which sessions wait on you, answer questions and decisions from one list, read the messages that need no answer, and choose how Sillage alerts you on each device.

- Where: **The rail: your spaces › Activity** (address in Sillage `/wall`)
- Where: **The rail: your spaces › Notifications** (address in Sillage `/notifications`)
- Where: **Decisions** (address in Sillage `/decisions`)
- Where: **Settings › Sounds** (address in Sillage `/settings/sons`)
- Where: **Settings › Notifications** (address in Sillage `/settings/notifications`)
- Who: Each account sees and answers its own sessions, decisions and notifications. Sounds are set per device; push is turned on per device, and the alert switches apply to all your devices. Push notifications exist on Server only.
- Editions: Desktop and Server

Agents often work while you do something else. Sillage separates what needs your answer from what
only informs you, so you can leave and come back at the right moment.

| Where | What it holds |
| --- | --- |
| **Activity** | Sessions waiting on you (a permission, a question, a plan), decisions to make, sessions running, and conversations with unread changes. Everything with an answer button. |
| **Notifications** | Messages that wait on nobody: a result from a scheduled task, an update, a site that signed a browser profile out. |
| Tab title, favicon, sounds, push | The same events, outside the Sillage window. |

## See what waits on you in Activity

Choose **Activity** in the rail. Its column groups conversations across all
projects:

- **Needs input**: sessions blocked on a request, decisions to make, benchmark
  runs blocked on a request, and sessions a restart cut that you can resume. Answer from the conversation; the row leaves the list once handled.
- **Running**: sessions that are working. On a computer, the benchmarks at work have
  their own heading right under it.
- **Unread**: conversations that changed while you were elsewhere.
- **Favorites** and your saved **Views**.

Beside the column the page is the session wall: clicking a heading fills it with that section and
clicking a row opens its session over it. See [the session wall](session-wall.md). When nothing is
waiting, the column says so (**Nothing is waiting for you and no session is running.**).

The rail's Activity entry shows a badge with the number of sessions and decisions waiting on you, so you see it from any project. The Notifications entry shows a dot while messages are unread.

Activity also follows [linked computers](remote-access.md). A small monitor identifies each remote session. A question on another machine can alert you while Sillage is open. If a machine is missing, use **Missing activity sources** to check the connection. Phone push notifications and notification history stay on their original Sillage.

## Answer a decision

A scheduled task, a webhook automation or GitHub maintenance can ask you to decide while
unattended. The question shows as a toast (**Decision to make**) and as a row under
**To decide** in Activity. Click **Answer**, pick a suggested
answer or write your own, then **Send**. **Later** leaves it
pending. Clicking an answer directly opens the same window with that answer already chosen: nothing
leaves before **Send**. The history icon of the Activity column (**All decisions**) opens the
**Decisions** page, with **Pending** and **All**
(answered, expired, withdrawn). Setting them up is in [webhooks and issues](webhooks-and-issues.md#let-an-unattended-agent-ask-you).

## Read your notifications

Choose **Notifications** in the rail. A notification is a message that needs no
answer. The page lists them day by day. On a computer, its tabs sort them
(**All**, **Unread**,
**Messages**, **Alerts**) and the column says who speaks:
**Everything that comes in**, Sillage, then each task, session or browser profile. Choose one to keep
its messages only.

On a computer, a message that waits for you to close it stands at the top right, under the bars of the
page; a short confirmation shows in the bottom corner and goes.

Nothing opens by itself. Open a notification to read it, with its details, files the task attached and
links to the session or the task (**Open the session**,
**Open the task**); it shows beside the list, and <kbd>Escape</kbd> closes it. Some carry an
action button, such as **Update** or **Run again**.

- **Mark all as read** clears the unread count.
- A message that repeats (a check failing every hour, the same disk warning) merges into one entry
  that shows how many times it came (**Repeats**), instead of piling up.
- **Delete** removes one. **Delete read notifications** removes the ones you
  read, and an open notification can also delete everything from its source. Files go with them.
- On a task's card or its notification, **Mute its notifications** silences what it says to you, and
  **Turn its notifications back on** brings it back. Muted messages still reach the history.

Notifications are kept 90 days, even the ones your settings keep silent, and leave with their
project.

## The tab title and the favicon

The browser tab says what waits without opening it. The title starts with `(2)` when two sessions
wait on you, and a check mark when the conversation you have open finished while the tab was in
the background. The icon gets a coloured dot: amber for waiting, green for finished. Desktop shows
the same title in its window and ignores the icon.

## Play a sound

Sounds are off by default and set per device, so your phone and your desk keep their own. They play
for what happens away from the conversation you are looking at.

1. Open **Settings › Sounds** and switch on **Sounds on this device**.
2. Set the **Volume**.
3. Under **Events**, pick a sound for each event: **An agent finished**,
   **An agent needs you** and **Something went wrong**. Choose a built-in sound or
   **My own file…**, a short audio file under 512 KB kept in the browser.
   **Play this sound** plays it.

The command palette (<kbd>Ctrl</kbd>+<kbd>K</kbd>, then **Mute sounds**) turns every
sound off and on in one gesture.

## Get push notifications (Server)

On Server, installed as a web app, Sillage can notify you when the window is closed. Desktop has
no push: it keeps toasts and the sounds above.

1. Open Sillage over HTTPS. On iPhone and iPad, add it to the Home Screen first, then open it
   from its icon.
2. Open **Settings › Notifications**, tab
   **Devices**, click **Turn on on this device** (**Turn on** on a computer), then
   accept the browser's permission request.
3. On the **Alerts** tab, each kind has two switches, for all your
   devices: **In Sillage** for a toast while Sillage is open in front of you, and
   **Devices** for a notification on your subscribed devices. For example
   **Decisions to make**, **Agent requests**, **Finished turns**,
   **Usage limit reached**, **Scheduled task failing**, **Messages from tasks and automations** and
   **Terminal bells**. Administrators also get alerts about storage, the server's memory, updates and expiring
   CLI sign-ins. Turning an alert off loses nothing: messages stay in
   **Notifications**, questions in **Activity**.
4. Use **Send a test notification** to check, with a delay so you can close Sillage and lock your phone.
   **Subscribed devices** lists every device, and **Remove this device** drops one.

Nothing is sent while the conversation is open in front of you. The device where Sillage is open
shows a toast instead of a push. Tapping a notification opens its page in the Sillage already
running, and the number on the installed app's icon counts everything that waits for you.
