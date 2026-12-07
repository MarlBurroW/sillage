# Keep Sillage up to date and read what changed

> How Server and Desktop learn about and apply an update, and where to read what each version brings.

- Where: **Settings › About** (address in Sillage `/settings/a-propos`)
- Where: **Settings › Release notes** (address in Sillage `/settings/notes-de-version`)
- Who: Updating Server is for administrators. Everyone reads the release notes.
- Editions: Desktop and Server

Sillage tells you when a new version is out, updates itself where it can, and shows what each version brings. The versions of the agent CLIs are a separate matter: see [connect-agents](connect-agents.md).

## See your version and check for updates

Open **Settings › About**. The **Version** group shows the **Installed** version, the **Latest released** one and the build date. Administrators can click **Check now**. When a newer release exists, **Update available** shows up, a dot marks **About** in the list of settings and, for administrators, **Settings** in the rail. On Desktop, the rail's dot waits until the new version is downloaded and ready.

On Server, Sillage checks every hour. Administrators receive one notification per new version; for a script or macOS install, it has a button leading to the update.

## Update Server

How you update depends on how Sillage was installed. **Settings › About** knows which, and shows the right action.

- **Script or macOS install**: an administrator clicks the button named "Update to <version>" and confirms with **Update**. Sillage downloads and switches to the new version, then restarts; the page reloads itself once the new version answers. The dialog tells you how many sessions are working right now. Running conversations are interrupted and resume with the next message, and the service is unavailable for a few seconds. If it fails, the page shows the log and **Retry**. Re-running the install script works too.
- **Docker**: the page shows the pull command, `docker pull ghcr.io/marlburrow/sillage:<version>`; pull the new image, then recreate the container.
- **Kubernetes**: the chart runs the same image, so the page shows the Docker instructions. Upgrade the chart instead, with `helm upgrade sillage ./deploy/helm/sillage --reuse-values --set image.tag=<version>`. Migrations run at startup.
- **Other installs** (a checkout, a manual layout): get the new version from GitHub. The page says so.

Accounts that are not administrators see **Ask an administrator to perform the update.**.

> [!TIP]
> Back up the data directory before a big jump, and restore onto the same release or a newer one: an older release refuses a database a newer one migrated. See [storage-and-backup](storage-and-backup.md).

## Update Desktop

The app checks for updates when it starts and then every four hours, and downloads a new version in the background. **Settings › About** shows the download, then the version that is ready. If a newer release comes out while a version waits, the app downloads it in its place: it keeps checking every four hours, and right away when **Settings › About** lists a newer release. Click **Restart and update** and confirm: Sillage closes, installs and reopens. Running conversations are interrupted and resume with the next message; your data stays where it is.

- **Windows**: the version installs only from this button, not when you quit, behind a visible installer window.
- **macOS**: Sillage replaces itself in the Applications folder. Run from the disk image or another folder, it cannot, and the page says so. If macOS refuses, allow Sillage under System Settings, Privacy & Security, App Management.
- **Linux**: the AppImage is replaced in place. The `.deb` is installed only when you click **Restart and update**, because it asks for your administrator password.

On macOS and with the AppImage, a downloaded version also installs when you quit Sillage.

If the app cannot update itself, the page links to the new version on GitHub: download it and install over the current one. If a release was published but its package is not on GitHub yet, the page says so; try again a few minutes later.

## Reload an open page

On Server, after an update, a page you left open still runs the previous version. A card says **Sillage has been updated** with **Reload**; **Later** folds it to a pill. If you have an unsent message, the card warns it would be lost on reload.

## Read what a version brings

**Settings › Release notes** lists recent versions, most recent first. Versions newer than yours and the installed one open in full; older ones fold to their first sentence. When a newer version exists, a card at the top has **Go to update**, leading to **Settings › About**. **Older versions on GitHub** leads to GitHub. The notes themselves are published in English.

After an update, the first time you open the new version, Sillage shows a **What’s new** window with its highlights, in your language. A patch release without highlights only shows a toast, **Update installed**, with **See the notes**. On the release notes page you can reopen the window with the "See what's new in <version>" button and switch it off with **Show what’s new after an update**.
