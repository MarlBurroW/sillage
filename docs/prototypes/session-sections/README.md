# Session sections study

Standalone mockup of named sections (now called topics) inside a project's session list, asked for by a user who works
on several repositories for one subject and wants to group sessions by topic.

Nothing here is loaded by the app. Data is fictional (`data.js`); interface strings are French only,
since the mockup is read by one person and never shipped.

## What every variant shares

- Sessions outside any section stay first, without a heading, so a project without sections looks
  as it does today. The study can move them last, under a "Sans section" heading.
- A folder-plus icon in the Sessions heading creates a section, named in place.
- A session moves through its menu ("Déplacer vers", which also creates a section) or by dragging it
  onto a heading or between two rows. Touch has no drag: the menu covers it.
- A heading folds its section. Folded, it keeps what asks for attention (waiting, working, unread) in
  the row signals' colours, and the open session stays visible under it.
- A section's menu starts a session in it, renames it, moves it up or down, and deletes it; its
  sessions then return outside any section, never deleted.
- The filter keeps the headings of sections with matches and hides the others.

## Variants

- **A, label**: a chevron in the CLI marks' column, the name small and bold, the count.
- **B, rule**: the name in small capitals followed by a rule; the chevron shows on hover or folded.
  Its colour setting places the topic's colour as a small square before the name, on the rule, on
  the name, or square and tinted rule; "Couleurs B" compares them. The board shows the topic in the
  same small capitals, which a tag chip never uses. B came out ahead of D: D's bold heading reads
  like an unread session.
- **C, folder**: a row-high heading with a folder in place of the CLI mark; sessions indented along a
  guide.
- **D, colour**: a swatch chosen per section in front of the name.
- **E, filter chips**: no headings; a row of chips filters the list to one section, and a new
  session goes to the section shown.

## Board (option B)

The view bar's Board cell, or "Voir ses cartes" in a topic's menu, opens the board in the main
area. It is drawn with the components' own utility classes, styled by the app's built stylesheet.

- A card has at most one topic, changed from a menu beside its column badge in the card panel.
- The toolbar gets a Topics filter beside Tags; filtered, tiles drop their topic and a new card
  takes it.
- Launching a card (tile ▶ or the panel) proposes the card's topic and can change it for that
  launch; the session appears under that topic in the list.
- A session moved to another topic keeps its card; the panel's Sessions tab shows where it went.
- Deleting a topic frees its cards and sessions, never deletes them.
- A study control places the topic in the tile's foot, its head, or nowhere.

## Preview

```bash
node docs/prototypes/session-sections/build.mjs /var/tmp/sillage-session-sections-preview
```

The board needs a web build (`apps/web/dist`); from a worktree without one, point
`SILLAGE_WEB_DIST` at another tree's `apps/web/dist`.

The export copies the app's `tokens.css` and `sidebar.css`, reads the CLI marks from
`packages/protocol/src/agent-marks.ts` (Node strips its types) and the logo from `Logo.tsx`.
`icons.js` holds the lucide icon nodes used here, generated once from `lucide-react` (ISC).
