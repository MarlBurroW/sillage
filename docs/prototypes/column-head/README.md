# Project column head study

Standalone mockup of the top of a project's column: the identity row (mark, name, menu, fold) and
the block of project views above the session list (Board, Worktrees, Automations, Settings).

Nothing here is loaded by the app. Data is fictional (`data.js`); interface strings are French only,
since the mockup is read by one person and never shipped.

## Variants

The first series (1 Dec 2026) offered A, one figure per line; B, a bar of views; C, a project card.
B shipped; A and C remain in git history. The second series keeps two references and ten new heads:

- **Avant** (the four lines) and **B** (the view bar in production), for reference.
- **1, labelled bar**: B with each view's name under its icon.
- **2, text links**: the views as words with the figure as an exponent.
- **3, mini gauges**: three lines where a drawing replaces the sentence (board columns, one square
  per worktree, one dot per automation); settings as an icon in the head.
- **4, foldable block**: the full lines, folded from a chevron beside the name; folded, only the
  figures asking for action stay.
- **5, menu on the name**: the views move into the name's menu; the head fits on one line.
- **6, sessions in the bar**: Sessions becomes the bar's first cell and its heading goes.
- **7, search first**: a filter field always visible in place of the sessions heading.
- **8, new session first**: a New session button above the bar, no sessions heading.
- **9, bar at the foot**: views and archives in a bar at the bottom of the column.
- **10, banner**: the project on a gradient, name and folder large, the bar below. Shipped with the
  Halo gradient; Affichage › Dégradés compares the seven gradients tried, in the theme's hue.

Every proposal uses the rail's `ProjectMark` in the head, where main shows `ProjectAvatar` (a colour
dot), so a project without an image looks the same in the rail and in its column. No variant adds a
counter: they rearrange the figures the column already reads (navigation rule, SPEC §12.2).

The study controls (dashed panel) switch variant, show every variant in a grid with the height each
spends around the list and the session rows left readable, busy or calm project, column width and
theme.

## Preview

```bash
node docs/prototypes/column-head/build.mjs /var/tmp/sillage-column-head-preview
```

The export copies the app's `tokens.css` and `sidebar.css`, reads the CLI marks from
`packages/protocol/src/agent-marks.ts` (Node strips its types) and the logo from `Logo.tsx`.
`icons.js` holds the lucide icon nodes used here, generated once from `lucide-react` (ISC).
