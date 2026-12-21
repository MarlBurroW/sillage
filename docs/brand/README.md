# The brand: L’écho

Three parallel waves extend a movement. This design was selected from the logo
proposals: it evokes the trace of work and continuity of exchanges.

## Sources

| File | Use |
| --- | --- |
| `docs/brand/symbol.svg` | Reference paths, no font, in `currentColor`. |
| `docs/brand/logo-{noir,blanc,couleur}.svg` | Exportable lockups, outlined Lato Bold lettering (license included). |
| `docs/brand/wordmark.svg` | README header with what the name means. |
| `apps/web/src/components/Logo.tsx` | App brand, follows the theme color. |
| `apps/web/public/favicon.svg` | Default app accent, dark variant. |
| `site/favicon.svg`, `site/index.html` | Site brand, follows its palette. |

Standalone SVG copies carry the same three paths and 100 × 100 view box.
Changing the design requires updating all of them.

## Color and placement

Indigo #535CDA, the app's default accent, is the color of the standalone lockup
and app icons. In interfaces, `currentColor` preserves the site's palette and
user-selected themes. Favicons follow the system light/dark preference.

Keep a margin of at least 10% of the symbol's width around it. Use the horizontal
lockup at 150 px and above; below that, prefer the symbol alone.

## Regenerating PNGs

From the repository root: `node scripts/brand-assets.mjs`.
The script uses Playwright, already included in development dependencies.

| File | Size | Detail |
| --- | --- | --- |
| `apps/web/public/icon-192.png` | 192 × 192 | Rounded tile, manifest and notifications. |
| `apps/web/public/icon-512.png` | 512 × 512 | Rounded tile, manifest. |
| `apps/web/public/icon-maskable-512.png` | 512 × 512 | Solid background; symbol within the 80% safe circle. |
| `apps/web/public/apple-touch-icon.png` | 180 × 180 | Solid background; iOS applies its own mask. |
| `apps/web/public/og.png`, `site/og.png` | 1200 × 630 | Social sharing thumbnail, one image for the site and the app. Drawn by `scripts/site-social-image.mjs` from `site/screenshots/hero-light.webp`: regenerate it after new screenshots. |

Product screenshots in `site/screenshots` are regenerated with
`scripts/screenshots.mjs` on an isolated demo instance. Set `SILLAGE_SHOT_FORMAT=webp`
for the website and the README; PNG remains the script's default. Each view
is captured twice, at 1x and with `SILLAGE_SHOT_SCALE=2` (`<name>-2x-<theme>.webp`),
and the pages offer both through `srcset`.
For the home gallery on phones, use
`SILLAGE_SHOTS=hero-mobile,board-mobile,panel-git-mobile,wall-mobile,consumption-mobile`.
These views show the actual 480 × 712 mobile layout. Capture both scales in each theme.
For the French handoff dialog, use `SILLAGE_SHOTS=handoff SILLAGE_SHOT_LOCALE=fr`
with the same WebP and scale settings. This writes to `site/screenshots/fr/`.
The agent page and the guide pick up the localized capture in both themes. Leave the
English files in place for untranslated views.

The website uses self-hosted Archivo for headings and body copy, with JetBrains Mono
for code and film timings. Both licenses are in `site/fonts`. Indigo marks actions and
selection. The orange sail is the focal point of the lake, echoed in the diagrams.

The Tracé illustrations use contour lines, indigo branches and a single orange
accent. Edit `scripts/site-art.mjs` and run `node scripts/site-art.mjs` to rebuild
the light and dark SVGs in `site/art/`. The two themes start with the same seed so
the terrain stays put when the reader switches themes. The website check runs
`node scripts/site-art.mjs --check` to catch stale drawings.

The home and 404 pages share the 1000 × 660 lake. The horizon is at y = 380 and
the mast near x = 538. Keep the crop in `style.css` and the pivots in `wake.js`
aligned with the hull. The canvas covers the bottom 34% of the lake. The 404
and the home page without scripts use the complete drawing as a CSS background.

Load `wake.js` asynchronously after the hero markup so a slow `main.js` cannot
hold up the artwork. The script fetches `art/lake.svg` relative to its own URL.
Avoid a second preload in the page head, which WebKit may download separately.
The sun and moon control stays disabled until the theme handler is ready. Both palettes live in
the drawing so the boat keeps moving during a theme change. The inline SVG follows `data-theme`. For backgrounds and social cards
use `lake.svg#wake-night` to select the same night palette by fragment.
Each of the three branches starts with an absolute M.
When space permits, the script extends these paths to the six agent links in
pairs. Hover or focus shows the agent name in the legend, lights its branch
and borrows the link's own mark for the sail. The selected branch stays visible
under reduced motion. A tap on the boat sends a gust through the rigging. The sun and moon share the theme
switch in the header. Their focusable target sits outside the decorative SVG.
Keep it centred on (364, 206) if the lake changes. With view transitions the
new theme spreads out from that point in three rings. Keep scrolling clear,
stop drawing at rest or out of sight, and skip motion under `prefers-reduced-motion`.
Run `node scripts/site-ui-check.mjs` to check the connections and fallback.

The download comparison uses `cabin-{light,dark}.svg`, with Desktop above
Server. On the home page they share a window onto the lake. In
`scripts/site-art-studio.mjs`, `studio.svg` and its `#night` view have four
1800 × 420 rows. The first is a panorama. The others pair two 900 × 420 frames
for the machines, the screen and closed lid, and the two phone states.
Keep the hinge at (450, 317) in the frame and at 75.476% in the stylesheet.
Fold the screen to the hinge before showing the projected lid. In software
rendering WebKit can paint both sides of the plane at once.

Each radio in `#get` describes both editions through `aria-describedby`.
Keep the matching answers in radio order. Links to `#get-phone` and
`#get-sleep` target the radios themselves, so the language switch can keep
the situation in view. The comparison works without scripts and switches
directly to the final poses under reduced motion. Both window scenes use
a lighter version of the hero's contours at their smaller display size.

At the foot of the home page the same boat reaches the lighthouse. The three
rows in `harbour-{light,dark}.svg` hold the shore, beam and boat. The beam turns
about the lamp at (740, 129) in a 1000 × 540 frame. Keep the end of the animation
aligned with the pier so the still and the landing agree. On browsers with scroll
timelines a small boat in the header tracks progress through the page.

The menu uses a two-column sheet in reading order (features, agents, docs,
download, changelog, security). In `scripts/site-art-pages.mjs`, keep the first
three rows of `signs` in the same order. The last three hold each scene's moving
subject. Each cell has a 600 × 400 view box. The compass needle and the selected
agent's mark use the same coordinates in the page. Keep them aligned with the
foreground during the entrance and in the stills from `scripts/site-social-image.mjs`.
The four drawings in `scripts/site-art-systems.mjs` follow the download options
(macOS, Windows, Linux, Server). The same script draws the first-launch steps
in a three-by-three sheet, `setup-{light,dark}.svg`. The top row holds folder,
Git and notice, the middle row chip, parcel and portable, the bottom row host,
account and devices. Use `data-drawing` to reuse a step across platforms.
The kit sheet holds eight square icons in catalog order across two rows. The
guide reuses the kit and the small flow drawings.

For "Where your code lives.", `scripts/site-art-route.mjs` pairs a 1440 × 300
shoreline with four 360 × 300 subjects on a second row. On wide screens the boat
in `index.html` follows a horizontal course. Keep the four stops centred below
their subjects. Phones stack the four slices and a marker follows the reader
along the dotted route. On the home page `main.js` loads the sheets as the reader
approaches them. Without JavaScript the stylesheet loads them directly.

Run `node scripts/site-social-image.mjs` to refresh the cards and posters.
The home card uses the same lake, font, logo and real product capture as the landing
page. Other cards in `site/og/<page>.png` (French in `site/og/fr/`) pair each title
and description with the page's illustration. Keep release numbers off the cards.
The same script renders the film stills (`site/film/poster-{light,dark}.jpg`) and
`docs/images/film-poster.jpg`, the dark still with a play pill that the README links
to the film on the site.
It also renders the narrated tour's still, `site/film/tour-{light,dark}.jpg`: the brand,
the developer who narrates it (`docs/brand/narrator.jpg`, the portrait and the spelling of
the film's own opening card) with a voice meter, and the Activity capture. It carries no
translatable words, so both languages share it.

The README reuses the site's 2x captures through `<picture>`. Keep a themed
`<picture>` out of links there: GitHub wraps its image in a link of its own, which
breaks both the theme switch and the outer link.

The public site consists of static pages, `index.html`, `features.html`,
`agents.html`, `download.html`, `docs.html`, `devblog.html`, `changelog.html` and `security.html`,
plus `404.html`, which GitHub Pages serves at any missing address (its `<base>` keeps
relative links working at any depth). All pages use `style.css`. The gallery, feature
drawings, finder and films use `home.css` on the home page only. Keep the style for
controls shared with the guide in `style.css`. When the shared header, footer or cache
tags change, update all English pages, build the translations and regenerate the guide
in both languages.

The user guide adds one page per subject under `guide/` (and `fr/guide/`), generated by
`node scripts/site-guide.mjs` from `docs/guide/` (its README gives the format). Each page
takes the header, development-version notice and footer of `docs.html` in its language.
Only the Docs landing page preloads the illustrated first session on small screens.
A link tagged `data-docs-only` stays out of the generated articles. Both guide
directories redirect to the index on their respective Docs page.
A band of water carries the title and, floating on it like the site's other sheets, the card
saying where the feature lives, who may change it and which editions have it: what a reader
comes for, and the page's one strong element. Below, three columns: the guide's list (short
labels, each section folding, the current one open), the reading column, and its sections,
which follow the reading. Interface labels are ink on a faint tint, like a control at rest, so
the wake's colour stays for links; a label as long as a sentence wraps, a short one never does.
Numbered lists are procedures, each step a filled stop on a thin line; callouts are light sheets
with a square edge mark. A generated region of `docs.html` groups direct article links
by topic below six steps for a first session. The root `llms.txt` points agents to the
Markdown copy of each page.

Edit the guide illustrations in `scripts/site-art-journey.mjs` and regenerate
them with `node scripts/site-art.mjs`. The FAQ and download page fold up the
three layers of `guidebook.svg`. The same `sailboat.svg` can travel from the
book to the guide with a cross-document view transition. Keep the receiving
`pagereveal` handler inside the main element of `docs.html` so it runs before
the first snapshot and stays out of individual articles. Intro drawings must
fit the viewport even during their entrance or Chromium can drop the transition.

The six tabs on `docs.html#start` follow the six landings on `journey.svg` in
reading order. The sky and reflection stay still while the two mountain and
shoreline strips move at different speeds. All three SVGs use the `#night`
fragment in dark mode. Keep the steps addressable by fragment in both languages.
With reduced motion the scene changes immediately. Without scripts the six
descriptions and links stay visible together.

The same build writes `site/guide/search.json` and `site/fr/guide/search.json`.
On the index and in each article, `guide-search.js` loads just the current language
when the reader opens search (Ctrl or Cmd + K). It matches titles, headings, UI paths
and keywords locally. The guide and feature catalog share question parsing with the
home finder. Add common search terms to the corresponding guide front matter or
feature keywords in both languages. A heading result uses the table of contents anchor. Keep the
topic links available when scripts or the search index fail to load. The empty
finder suggests first steps on the index and related articles inside a topic.
It tries the full query before stripping common words from English and French
questions. Browse by topic uses the same index and opens on the article's own
section. The topic list and its articles sit side by side on desktop and open
one at a time on phones. Keep the input unfocused when opening this view by
touch so the reader has the full height of the screen.

On small screens the guide list, section outline and search stay above the article.
The security and extension privacy pages share the section tracker, with a native
chapter picker on phones. Fenced examples in the guide use the install page's copy
control. The language and the button sit outside the text copied to the clipboard.
On phones a wide table repeats the column headers alongside each answer, so the
entire row can be read in one direction. Keep column labels short.

GitHub Pages serves the site at `https://usesillage.dev`, a custom domain set in the
repository's Pages settings (the deployment comes from a workflow, so a `CNAME` file
would be ignored). Its DNS records at Cloudflare are not proxied: GitHub has to reach
the domain itself to issue and renew the certificate. The earlier address,
`marlburrow.github.io/sillage`, redirects there.

The footer gives the brand its line, the latest release as a badge (`<!-- release-badge -->`,
filled by `site-changelog.mjs` in each language), three columns of links, then a base line
with the copyright, the languages (`data-lang-menu`, rebuilt per page and language by
`site-i18n.mjs`: each language named in its own language), the no-cookies note and a way
back up. Below it, the name as wide as the content (sized in `cqi` on its container), faint,
sinking under the page's edge; the word is drawn by CSS (`data-word`), so audits and screen
readers treat it as the decoration it is. No water rows in the footer: an earlier version
had them and they were dropped.

Every composition of a heading beside its text uses `--cols` (5/12 then 7/12, with a
4rem gap), so second columns start on the same vertical line down a page; give a new
section the same split rather than a ratio of its own. The current page carries a
short wake-coloured rule under its link, and a square mark on its left edge in the
phone menu. On phones the five gallery tabs have icons above short labels and
the six agents share a row. The gallery selection slides between tabs without
moving their hit areas. Disclosures animate their height where the browser supports
`interpolate-size`, and never under reduced motion.

Every `button.shot[data-zoom]` opens a real capture. Keep the standard
`data-zoom-dialog` markup in `agents.html` and `features.html` in sync.
The devblog and the user guide take their viewer from the Agents page.
The viewer uses the last `srcset` descriptor to reserve the full width before
the high-resolution image arrives, so keep candidates in ascending order.
The home gallery pairs the computer and phone captures
of each view from 960 CSS pixels up. The page shows just the phone up to 600px
and just the computer in between. Keep both choices available in the viewer.
Changing devices keeps the selected view and changing views keeps the device.
The viewer opens the exact capture in a shared link such as `#preview-code-phone`,
including on a computer. A click or tap zooms around the point the reader chose.
At full size the viewer pans with the mouse, arrow keys or touch. Otherwise
horizontal swipes and arrow keys page through views. Closing the viewer returns
focus to the visible capture in the last tab viewed.

Each gallery view has three landmarks. A link such as `index.html#spot-files`
in the feature catalog opens one in context. Keep the IDs stable in both
languages. When replacing a screenshot, check its `data-computer` and
`data-phone` values on each landmark. They give the crop's left, top, width
and height, then the pin's center x and y, all as percentages of the actual
image without its frame. Place the pin beside the detail it explains.
If one capture scrolls differently, an attribute named after that file
(e.g. `data-hero-mobile-dark`) overrides just its coordinates.
`gallery.js` uses that same image for the magnified crop. Check both themes,
the narrow view and the link to the relevant heading in the guide.

On pages without a hero, `main.js` gives each section's heading a `#` link to
itself. Cross-document view transitions keep the top bar still. The six logos
can move from the home page into the agent tabs when following a profile link.
The transition needs both sets of marks ready before the new page paints.
Restore the scroll position instantly while a transition is active so Back
lands on the same row of marks. Keep the progress boat inside the viewport
even before the first scroll frame. Otherwise the extra width cancels mobile
transitions. Without view transitions or with reduced motion the links work directly.

The fleet below the gallery shares its boats with the handoff on the Agents
page. `scripts/site-art-fleet.mjs` draws a shore 1800 units wide in the first
row of `site/art/fleet.svg`. The two rows below use 300-unit squares for the
boats and their orange sails. The last row holds reflections and the two
shared drawings from the first session. Keep the rig order and the sail
positions in `style.css` aligned with the sheet. Use the actual SVG marks in
the page for the sail logos so the browser can carry them into the table.

The home page shows real captures once, in the gallery under the hero. The
section “From the first prompt to the merge.” uses ten drawings to show the
kinds of work Sillage can do. Leave the interface, conversations, diffs and
controls to the real captures. The drawings use a shared sheet of ten plates
(`scripts/site-art-capabilities.mjs`, built by `node scripts/site-art.mjs` into
`site/art/work.svg`). The night version uses the same SVG with the fragment
`#night`. Append a new plate at the end of the sheet and give it the next
`--plate` step in `home.css`; draw its ridges through `steady()` so the sheets
generated after it keep theirs. The opening tile spans both columns of the
two-column layout, so its plate fills the whole sheet width; the grid has no
gap at three, two or one columns. The pull request tile (`.tile-full`) takes a
row of its own at every width and, with three columns, lies down: its drawing
across two columns, its words in the third. Its plate fills the sheet too, and
its `--frame` of 480 with the SVG's `viewBox="80 0 480 224"` crops only scenery
on narrow screens. Draw moving parts in the matching inline SVG in `site/index.html`,
using the agent symbols from its sprite. Each scene plays once as it comes
into view and settles on the frame used for reduced motion.

Keep the groups of catalog links in the ten `.tile-tools` disclosures. Each
featured entry belongs to a single group. Without JavaScript, the links
open the corresponding rows on `features.html`. With it, `site/finder.js`
opens a group, or the whole catalog from the search field or Cmd/Ctrl + K.
The buttons preview the first two links in each group. The three rows of
names above the drawings follow scrolling and stay still when reading.
On touch screens they scroll independently. Each name opens the same entry
as a search result. Only the first
request for a preview fetches the localized catalog for its search terms,
descriptions, editions, guide links and gallery destinations. Following any of
those links saves the query and selected feature on the current history entry.
Back restores the same preview and keyboard focus, even if the page reloaded.

Run `node scripts/site-currents.mjs` after changing English catalog titles,
feature IDs or video timings. It writes the names and their IDs into both
home pages. The translation build also refreshes the French rows. Update
both counts on the closing tile when the number of entries or links
changes. The site check compares the links, names and counts with the catalog.

Each page sets a `js` class on `<html>` from an inline script in its head, and takes it
back if `main.js` cannot load (`onerror`). The stylesheet uses it to lay out, from the first
paint, what the scripts will arrange: one panel per tab group, the folded phone menu, the
gallery's horizontal tabs, the search and filter controls. So nothing jumps when the script
arrives, and the captures of hidden panels are not fetched. Rules for readers without
scripts are written `html:not(.js) …`; do not show or hide such things from a script.
The UI check measures the layout shift of three pages and the fallback without `main.js`.

Cards lie flat: their surface and their border set them apart from the page. `--lift`
is a one-pixel hairline in the light theme and nothing in the dark one. Never derive a
shadow from `--ink`: it turns light in the dark theme, and the shadow becomes a white glow.
Captures keep their own shadow (`--shadow`), which is black in both themes.

The theme spreads from the toggle in a same-document view transition. The header
mark ripples under the pointer. The boat visits each stop on the lake. Captures
and tiles rise into view as the reader scrolls. A line under the top bar tracks
progress on long pages. Use `@supports` for scroll timelines and make all content
available without motion. The UI check only awaits finite, time-based animations: scroll-driven
ones follow the reader and never finish. A scroll-driven animation follows its nearest
scroll container: a section that only needs to clip its content uses `overflow: clip`,
since `overflow: hidden` makes it a scroller and freezes the animation. A dash that travels
along a path in a drawing has a gap longer than the path, or it shows a second time at the
far end. The 404 page reuses the home page's hero and
wake.

The install command wraps at the slashes of its address (`<wbr>`) so people
can read the whole command before running it. On phones the copy button keeps
its icon beside the code. At 24em and below the button and its label sit
under the command to leave it the full width, including with larger text.

The Desktop panel filters packages, requirements and first-launch notes together.
`?platform=mac`, `?platform=windows` and `?platform=linux` open the corresponding
instructions and preserve the choice when sharing a link or changing languages.
A plain click on a package also opens its instructions. On the home page,
match `data-guide-for` to the package's `data-asset` so the setup link leads
directly to the corresponding section. Let the browser handle the download,
including cancellation. The Server share button points to
`#install` without a platform filter. Only the home and download pages request
current release assets from GitHub. Both editions stay in view side by side
on phones with standard text sizes. Rows that lead to the repository carry
the external-link mark.

The feature catalog combines an illustrated topic list, an edition filter and
word search. The catalog and the home page rank matches by feature ID, keywords,
title and body. Put common search terms in each row's `data-keywords` and
translate them in the French catalog. The build keeps the English terms too,
so someone can search with the vocabulary of their CLI.

A topic or feature lives in the URL fragment. A feature link always
opens its details, even if a stale filter would hide it. Link each feature to the
guide article that lists its ID in `features`. When the link names a heading,
translate the full relative URL in the French catalog, including the heading slug.
The agent comparison is checked against `AGENT_CAPABILITIES` by the site UI test.
The two-agent view reuses the same table cells in the order encoded in
`agents.html?pair=claude,codex#compare`. Add `&diff=1` before the fragment to show
only the rows that differ. The home fleet (`index.html?pair=claude,codex#agents`)
and `agents.html?pair=claude,codex#handoff` use the same order. The first
agent hands work to the second. Keep these links working in both languages.
When traversing history from Agents, the home page gives the deferred scripts a
short head start to pair the boats before the first frame. Following a regular
link home or using reduced motion skips that wait.
`agents.js` takes the six IDs and visible names from the profile links. Keep
the handoff example labelled with the pair in the real capture, even when
the reader is looking at a different pair. Both this page and the guide use
`data-zoom-crop="handoff"` to show the dialog first and let readers pan across
the full screenshot after zooming. When replacing this capture, check the
crop in `style.css` against the light and dark screenshots for both languages.

`changelog.html` is filled by `node scripts/site-changelog.mjs` from the GitHub
releases, between `<!-- changelog:… -->` markers. The same run writes the latest
version wherever a page has `<!-- latest-release -->` markers, the release count in
`<!-- release-count -->`, the package sizes in `data-asset-size` spans and the
`softwareVersion` of the home page's structured data. The Pages workflow runs it
before every deployment, and again when release notes are edited (`gh release edit`,
which is how notes are written): the site follows the releases without a commit, and
the committed pages are the fallback. Releases whose notes were first written in
French, or without notes, take their English notes from `scripts/site-changelog/<tag>.md`.
Run it locally with `--releases <file>` to work from a saved `/releases` response.

### A devblog article for each release

Prepare the story alongside the release notes. Use the approved release inventory
to pair each major change with a concrete example and a visual. Lead with the most
useful new workflow. Leave the exhaustive list to the changelog. Both pages link
to each other by tag. Publish the site once the release is available, since a push
to main deploys it.

**What each chapter should show**

Start with a situation the reader recognizes and the friction they used to face.
Walk through the action using the real control names, show the result and explain
one detail that changes how someone would use it. If a design choice needs an
explanation, check the implementation or the original discussion before attributing
a reason. Mention relevant Desktop, Server, permission or CLI differences where
they affect the example. Link directly to the guide section for the full procedure.

For example, show a refactor in progress and ask a side question about the files
it touches. Show where the answer appears, what stays out of the conversation and
how to quote a useful part back into the composer. Two useful views here are the
answer above the composer and the quote ready to send.

**Illustrate the article itself**

- Put a distinct visual beside each major change. For a release with several major
  features, include at least three visuals in the body. The cover is separate.
  Show the starting point and the result when one image cannot explain both.
  A small fix can be covered by one focused example. Count different moments,
  regardless of how many themes, translations or crops each one has.
- Capture real UI from the release on a disposable demo instance. Reuse an existing
  shot only if it shows the right state. If none does, capture it. Use a short
  recording when timing matters, or an original Tracé diagram to explain invisible
  behavior such as which data persists. The home page gallery limits apply only
  to the home page.
- In the v0.61.0 source, copy the `figure.guide-shot` pattern for zoomable images.
  Keep the relevant detail legible at reading width and offer the full view on
  zoom. Supply both themes, localized alt text and a caption that points out
  what changed. Translate the capture itself when reading its text is essential.

**Build and review**

1. Copy `scripts/site-devblog/v0.61.0.html` to `scripts/site-devblog/<tag>.html`.
   Keep the header's publication date, title, lead and picture together. Use plain
   text for the title and lead. A `section` with a stable `id` and an `h2` adds a
   chapter. The article inherits the navigation and footer of `site/devblog.html`.
2. Draw the cover for both themes with `scripts/site-art-devblog.mjs` and register
   it in `scripts/site-art.mjs`. Run `node scripts/site-art.mjs`. The 1000 × 600
   picture doubles as the index illustration and supplies the artwork for sharing.
3. If a recording helps, put it in `site/film/`. Use a native player in the
   article body with controls, a poster, and a short description of the action.
   For narration, supply captions and place the French files with the same names
   under `site/film/fr/`. The translation build selects them automatically.

   ```html
   <figure class="guide-shot">
     <video controls playsinline preload="none" width="1280" height="720"
       poster="film/example.webp" src="film/example.mp4">
       <track kind="captions" src="film/example.vtt" srclang="en" label="English">
     </video>
     <figcaption>Opening a conversation over the Activity wall.</figcaption>
   </figure>
   ```

4. Run `node scripts/site-i18n.mjs --extract` and translate the new entries as
   described below. Run `node scripts/site-i18n.mjs` to build the articles, lists,
   Atom feeds and sitemap. Commit the generated pages, including `site/devblog-v*.html`,
   with the sources. The Pages workflow runs the same build.
5. Run `node scripts/site-guide.mjs`, `node scripts/site-changelog.mjs` and
   `node scripts/site-social-image.mjs --devblog` to refresh the guide index,
   localized release links and share cards. Check with `node scripts/site-ui-check.mjs`.
6. Read both rendered articles on desktop and phone, switching themes. Check the
   images against their captions, try zoom and any video, and follow the guide
   links. Compare the result with the approved inventory. In the release report,
   name the illustrated workflows and flag any missing coverage.

### Translations

The site is in English and French. The English pages in `site/` are the source; the
French ones in `site/fr/` are built by `node scripts/site-i18n.mjs` and must never be
edited by hand. The build reads `scripts/site-i18n/fr/<page>.json` (and `_shared.json`):
each key is an English text, the content of an element that holds only text and inline
markup, with its inline tags reduced to numbered placeholders (`<0>…</0>`, `<1/>`) and
generated regions written `{name}`; the value is its translation. After changing English
text, run `node scripts/site-i18n.mjs --extract` (new texts appear with an empty value,
unused ones are dropped), translate the empty values, then run the build. The French copy
uses "tu", like the application's French interface, and the application's own labels
(`apps/web/src/lib/i18n/catalog-fr.ts`); the build adds French no-break spaces. Each page
names its translation through `hreflang` links and the EN/FR switch in the header, and a
missing address under `/fr/` gets the French 404 page. The Pages workflow builds the French
pages before deploying, keeping English for any text not translated yet; the UI check
(`--check`) is where a missing translation fails. French changelog notes come from
`scripts/site-changelog/fr/<tag>.md`, or from the release itself when it was published in
French; English notes for the releases first published in French live in
`scripts/site-changelog/en/`. A release without French notes shows its English ones,
marked as such, until its translation is added.

Pages checks local resources with `node scripts/site-assets.mjs` before rebuilding
and again before upload. This runs on Node 22 without installing the workspace.
Commit the complete bilingual output, including the latest releases. If GitHub
cannot return its releases, Pages restores that copy in its disposable checkout.
Otherwise a fresh translation could leave English release notes in French pages.

The application bundles these files too: the window it shows after an update reads its notes
from `scripts/site-changelog/{en,fr}/<tag>.md` (the newest twelve), so it works offline and in
French. From v0.52.0 on, the commit that prepares a release adds both files, the English one
holding the notes published on GitHub: a release whose files are missing shows a link to GitHub
in that window. Features worth a slide in it are listed in `apps/web/src/lib/whats-new-highlights.ts`,
with captures made by `node scripts/whats-new-shots.mjs`.

French runs longer than English: check new copy at phone widths in both languages. On
phones (≤480px) the header's call to action gives way so the bar keeps one row, and between
851 and 1080px the French bar drops it too. Above the menu breakpoint, a visible
install button replaces the duplicate download link. The mobile menu uses the six
icons from the nav sheet and the app's GitHub mark. It scrolls on its
own in short windows. The French social cards
are in `site/og/fr/`, rendered with the English ones by `scripts/site-social-image.mjs`.

On the changelog and catalog, "/" focuses the search and Escape clears the text.
Both keep the query in `?q=`, match all words and highlight terms of at least two
characters with the CSS Custom Highlight API where available. Changing language
keeps the filters and drops the search words. The changelog normally unfolds the
three newest releases. Search opens matching notes and redraws the monthly counts
and daily bars from their publication dates. `?since=vX.Y.Z` shows releases newer
than that version, in publication order.

The film's poster loads only when the film opens (`data-poster`), so the home
page does not fetch it on every visit.

The home page has two films, played in one dialog (`main.js`, `data-film`): the narrated
tour, which the hero and the band lead with (`#tour`), and the two-minute film, a quieter
link beside it (`#film`, the address the README uses). The tour exists in each language of
the site: `site/film/tour.mp4`, its captions `tour.vtt` and its player poster
`tour-poster.jpg` in English, the same names under `site/film/fr/` in French. The English
page names the English files; `site-i18n.mjs` swaps in the file of the same name from the
language's folder when there is one, and gives the captions track that language. Videos
are encoded in limited range, BT.709 (`yuv420p`): a full-range file, which Remotion writes
by default, has its blacks crushed by Chromium. The tour is made in
`~/projects/sillage-demo-video` (its README says how); the durations written on the page
and in its French catalog are the films' own, to update with them. Chapter buttons
seek to the visible minute and second in their first span. When the narration
changes, use each language's captions to find its own times and update the
playback checks in `scripts/site-ui-check.mjs`. In `scripts/site-currents.mjs`,
`tourStarts` pairs each featured passage with the first second of the
relevant caption, English first and French second. The finder starts the
tour there on request. Closing the player restores the same search and
selection. Each language's copy
weighs just under 50 MB, the size above which GitHub warns about a file: that project's
`video/web-encode.sh` encodes it from the full-quality film in two passes at a set
bitrate, and writes the captions and the poster beside it.

`site/tour.js` adds a chapter list and a searchable transcript to the narrated
tour. Captions start when the player first opens. Subsequent visits on the
same page keep the viewer's choice. Press `/` in the player to search and Enter to
play the first match. Keep the text description below the short film's link in
sync with that film's scenes.
Use the browser's own WebVTT track so searching and following the narration
work with the same timing and language as the native captions. The time
button copies the address of the current second, e.g. `/fr/#tour=170`. Such
links open paused. Wait for the first metadata before seeking on WebKit.

After replacing a narration, choose a representative moment within each
chapter in `scripts/site-tour-samples.mjs`, then run
`node scripts/site-tour-samples.mjs` with FFmpeg, libx264 and libwebp.
Commit the four silent cuts, four chapter stills and the voice waveform
next to each film. These MP4s only play on a deliberate hover or keyboard
focus. Leave them unloaded with reduced motion or data saving enabled.
Keep the original file at `tour.mp4` and the captions at `tour.vtt`.

`favicon-32.png` is the fallback for browsers that ignore SVG favicons.
Render it again from `favicon.svg` when the mark changes.

`security.html` says which version its claims were checked against. Its table of the
requests Sillage makes on its own, and its statements about storage, sign-in and
updates, describe the code: check them again when a change touches those areas, and
update the version it names.

`wake.js` adds a short shimmer and pointer ripples to the water. It stops drawing
after the last ripple, while offscreen and in a hidden tab. Reduced motion leaves
a still reflection. The application's sign-in page has its own water simulation
in `apps/web/src/components/login/LoginWater.tsx`.
`main.js` owns shared navigation, theme, release links and accessible dialogs.
Show the product only with real application screenshots or recordings. Do not
reconstruct conversations, tool runs, diffs or other application controls for
the website. Captures use an example project, and illustrative usage is labeled.
Every section follows the selected light or dark theme; do not alternate them.
Keep feature claims aligned with `docs/features.md` and the edition capabilities.

Run `node scripts/site-ui-check.mjs` to check every page at desktop and mobile
sizes, in both themes, with keyboard navigation and without JavaScript. The check
starts its own temporary server at the root of an address, as the site is served at
`usesillage.dev` (answering missing addresses with `404.html`, as Pages does) and checks internal links, theme
consistency, paired screenshot viewers, chapter navigation, transcript
search and shared times, catalog filters, integration details, downloads, the changelog, and that every link into the repository names a file and
heading that exist.
