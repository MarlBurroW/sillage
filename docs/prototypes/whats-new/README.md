# What's new after an update

Standalone mockup of the window an account sees the first time it opens Sillage after an update:
highlighted features as slides (a capture, a title, two sentences, an optional button that leads to
the feature), then "Et aussi", the notes of every release since the last one this account saw.

Nothing here is loaded by the app. Strings are French only, since the mockup is read by one person
and never shipped. The captures in `media/` are real ones, cropped from UI checks (extension popup
check, topics check, OAuth MCP check); the topics and OAuth ones exist in light only, and the
backdrops behind the window are captures of the app. The 0.50.0 and 0.51.0 notes are the published
French notes, 0.52.0 is a draft from the commits since v0.51.0, and 0.52.1 is invented.

## Cases

- **Mises en avant** (0.51 → 0.52): two slides, then the 0.52 notes.
- **Versions sautées** (0.49 → 0.52): slides of every release in the range, newest first, each with
  its version; the notes list every release, the newest open and the others folded to their first
  sentence.
- **Notes seules** (0.50 → 0.51): a release without highlights opens a smaller window with its notes.
- **Correctif** (0.52.0 → 0.52.1): a patch release only shows a toast where the app's toasts appear;
  "Voir les notes" opens the notes window.

Closing (×, Escape, the overlay, "C'est noté", a slide's button or "Toutes les notes de version")
marks the version as seen for the account on every device. Settings › Release notes would offer
"Revoir les nouveautés".

## Layouts

- **A**, image on top, copy underneath.
- **B**, image on the left, copy on the right, in a wider window.

On phones both become a full-screen sheet with the image on top; slides swipe (scroll snap) and
"Précédent" gives way to the swipe.

## Preview

```bash
node docs/prototypes/whats-new/build.mjs /var/tmp/sillage-whats-new-preview
```

The export copies the app's `tokens.css` and its built stylesheet (for the primary button's rim);
from a worktree without a web build, point `SILLAGE_WEB_DIST` at another tree's `apps/web/dist`.
The study's choices stay in the address (`?s=skipped&l=side&d=phone&t=light`).
