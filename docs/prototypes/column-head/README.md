# Project column head study

Standalone mockup of the top of a project's column: the identity row (mark, name, menu, fold) and
the block of project views above the session list (Board, Worktrees, Automations, Settings).

Nothing here is loaded by the app. Data is fictional (`data.js`); interface strings are French only,
since the mockup is read by one person and never shipped.

## Variants

- **Actuel**: main as of e7ff3be02f, for reference.
- **A, one figure per line**: three lines, each showing the one figure that asks for something
  (cards to review, finished trees), otherwise the plain total; the breakdown moves to the line's
  tooltip. Settings becomes an icon in the head, so the line without a figure goes.
- **B, view bar**: the four views as one row of icons with their figure; names in tooltips.
  Gives the most height back to the sessions.
- **C, project card**: the head names the project folder, then four tiles (figure, worktree state
  squares in the conversation bar's colours, next automation run, visibility).

Every proposal uses the rail's `ProjectMark` in the head, where main shows `ProjectAvatar` (a colour
dot), so a project without an image looks the same in the rail and in its column. No variant adds a
counter: they rearrange the figures the column already reads (navigation rule, SPEC §12.2).

The study controls (dashed panel) switch variant, compare all four side by side with each head's
height and the number of fully visible session rows, busy or calm project, column width and theme.

## Preview

```bash
node docs/prototypes/column-head/build.mjs /var/tmp/sillage-column-head-preview
```

The export copies the app's `tokens.css` and `sidebar.css`, reads the CLI marks from
`packages/protocol/src/agent-marks.ts` (Node strips its types) and the logo from `Logo.tsx`.
`icons.js` holds the lucide icon nodes used here, generated once from `lucide-react` (ISC).
