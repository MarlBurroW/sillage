# Session row styles study

Standalone mockup of alternative presentations for session rows in the navigation column, to be
chosen in Settings › Appearance like the tool style. Nothing here is loaded by the app. Data is
fictional (`data.js`); interface strings are French only, since the mockup is read by one person
and never shipped.

## What every variant keeps

- The CLI mark on every row and the worktree state without hover, with WorktreeTag's glyphs and
  colours (rules in SILLAGE.md).
- Unread as bold ink plus the left rule, the open session as the accent rule and wash; left-edge
  cues keep right angles.
- Signals in their families' colours (`lib/signals.ts`): dots where space is short, the icon and
  label of the session tooltip where words fit.
- Topics, manual order, menus, drag and drop and the details tooltip are unchanged; only the row's
  inside changes.

## Information proposals (tab "Infos affichées")

The standard row, with more or less information and different kinds of it. A row shows a set of
fields; the title's line takes the age, card number and favourite, and up to three lines go under
it: A, state in words and Git (branch, commits ahead and behind, modified files, conflict, pull
request with its checks); B, organisation (card with its title, origin: automation, scheduled
task, handoff or fork, owner in shared projects, creation date); C, model and usage (model,
effort, account, cost, tokens, context gauge, turns); then two lines of the last message. State
dots give way to words when line A shows the state, and the worktree symbol moves from the right
into line A when the branch shows: it never leaves the row.

From the least to the most: Minimale, Standard, État en clair, Modèle et compte, Git, Usage,
Organisation, Dernier message, Complète. Presets only: ticking fields one by one was judged too
complex.

Rows of several lines must still read as one session each. The title leads, a size up, and the
lines under it are smaller and fainter; air parts one session from the next, more than the lines of
one session. The air is vertical padding inside the row (13 px), not a margin between rows: hover
and the open session's background take it in and rows still touch. Inset rules, faint tiles and
alternate bands were tried and set aside for it.

Data: everything comes from what the list already receives (status, metrics, worktree status,
config, card, origin, owner, `costUsd` and tokens), except the last message excerpt and the time
the session entered its current state, which the server would have to keep and push.

## Layout variants (tab "Mises en page")


- **A, Standard**: the shipped row, drawn by `sidebar.css` untouched.
- **B, Compact**: the same marks on 30 px rows (44 px on touch).
- **C, Detailed**: a second line with the state in words, then the worktree glyph and branch; at
  rest, the model and the number of turns. No new data.
- **D, Preview**: two lines of the last message under the title, the state chip first. Needs a new
  field: an excerpt of the last notable message, kept on the conversation and pushed with the
  status, like the metrics.
- **E, Badge**: the state as a presence dot on a tile around the CLI mark; tree and age on the
  right.
- **F, Cards**: one framed card per session, title on up to two lines, state and branch in the
  foot.
- **G, Labels**: one line; the state as a tinted label in words (running, waiting, error, loop,
  unread) in the place of the dots and the age; icon only under 250 px. On touch the label moves
  into the row, since the menu holds the age's place there.
- **H, Gauge**: a context gauge under each title, with ContextMeter's thresholds (75 %, 90 %), from
  `metrics.context`, which every row already receives.
- **I, Chat**: a round avatar tinted with the CLI's brand, presence at its edge, one line of the last
  message. Needs the same excerpt as D.
- **J, Columns**: a table with headings (Session, Branch or Project, Age); widths in container
  units; under 250 px the branch keeps only its glyph.
- **K, Comfort**: the standard row, larger (13.5 px titles, 18 px marks, 52 px rows).
- **L, Console**: fixed-width type, a prompt line with the state, the worktree glyph and branch.
- **M, Mosaic**: two tiles a row, title on two lines, worktree and age in the foot.

Lists spanning projects (Activity) name the project under the title (A, E, G, K), inline as its
mark (B, D, H, I, M), in the second line (C, F, L) or in the middle column (J).

The page shows one sidebar, as in the app, and the list of variants beside it: a click or the
left and right arrow keys change the sidebar. Options under the list switch the column (project or
Activity), its width (264 px, the app's default, then 360 and 440, within the 200 to 480 px the
column can be dragged to), a 125 % magnification of the sidebar alone, and the theme. On a phone
the drawer fills the screen and a bar under it steps through the variants. A link opens the
proposed group in Settings › Appearance, each option drawn with real rows.

## Preview

```bash
node docs/prototypes/session-row-styles/build.mjs /var/tmp/sillage-session-row-styles-preview
```

The export copies the app's `tokens.css` and `sidebar.css`, reads the CLI marks from
`packages/protocol/src/agent-marks.ts` (Node strips its types) and the logo from `Logo.tsx`.
`icons.js` holds the lucide icon nodes used here, generated once from `lucide-react` (ISC).
Query parameters open a given state: `?v=detailed&view=settings&col=activity&theme=light&w=440&zoom=125`.
