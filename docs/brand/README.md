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

The home page preloads `art/lake.svg`. Load `wake.js` asynchronously after the
hero markup so a slow `main.js` cannot hold up the artwork. The sun and moon
control stays disabled until the theme handler is ready. Both palettes live in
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

The same lake is visible through the window in both rows of the cabin sheet.
Desktop is above Server, both on the home page and in the comparison table.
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
(macOS, Windows, Linux, Server). The kit sheet holds eight square icons in catalog
order across two rows. The guide reuses the kit and the small flow drawings.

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
relative links working at any depth). All pages use `style.css`. When the shared
header, footer or cache tags change, update all English pages, build the translations
and regenerate the guide in both languages.

The user guide adds one page per subject under `guide/` (and `fr/guide/`), generated by
`node scripts/site-guide.mjs` from `docs/guide/` (its README gives the format). Each page
takes the header and footer of `docs.html` in its language, so they are never written twice.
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

The same build writes `site/guide/search.json` and `site/fr/guide/search.json`.
On the index and in each article, `guide-search.js` loads just the current language
when the reader opens search (Ctrl or Cmd + K). It matches titles, headings, UI paths
and keywords locally. A heading result uses the table of contents anchor. Keep the
topic links available when scripts or the search index fail to load. The empty
finder suggests first steps on the index and related articles inside a topic.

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

Every capture that is a `button.shot[data-zoom]` opens the full image in the viewer
and shows a magnifier on hover or focus. A page with zoomable captures carries the
`data-zoom-dialog` markup. The home gallery pairs the computer and phone captures
of each view from 960 CSS pixels up. The page shows just the phone up to 600px
and just the computer in between. Keep both choices available in the viewer.
Changing devices keeps the selected view and changing views keeps the device.
The viewer opens the exact capture in a shared link such as `#preview-code-phone`,
including on a computer. A click or tap zooms around the point the reader chose.
At full size the viewer pans with the mouse, arrow keys or touch. Otherwise
horizontal swipes and arrow keys page through views. Closing the viewer returns
focus to the visible capture in the last tab viewed.

On pages without a hero, `main.js` gives each section's heading a `#` link to
itself. Cross-document view transitions keep the top bar still. The six logos
can move from the home page into the agent tabs when following a profile link.
The transition needs both sets of marks ready before the new page paints.
Restore the scroll position instantly while a transition is active so Back
lands on the same row of marks. Keep the progress boat inside the viewport
even before the first scroll frame. Otherwise the extra width cancels mobile
transitions. Without view transitions or with reduced motion the links work directly.

The home page shows real captures once, in the gallery under the hero. It does not line
them up section after section: with this many features, a few large screens reduce the
product to themselves. Breadth is shown by "From the first prompt to the merge.": the names of
every feature drifting in three currents (`scripts/site-currents.mjs` fills them from the
catalog, in each language; `site-i18n.mjs` calls it after a build), then a grid of
illustrated tiles, one per kind of work, each with a drawing, a title, one line and its
features as links to the catalog. The drawings are diagrams of an idea, with the agents'
own marks as characters (`#m-…` symbols in the page's sprite): never a picture of the
interface, a conversation, a diff or a control, which only real captures may show. They
are inline SVG styled from the theme tokens and fitted whole in their box. Each tells its
idea as a short loop (an agent drops commits along its branch, which merges back; a pulse
runs back to a checkpoint; a question crosses to the phone and the answer comes back), and
rests on the moment that sums it up, which is what reduced motion shows. Off screen the
drawings wait, and each starts once its tile is well in view: `main.js` sets `data-running`,
and without the script they simply play. The closing tile says how many features the catalog
holds and how many the tiles leave out: both are static in the HTML (the figure runs up from
zero once, in the browser), and the UI check compares them, and the currents, with the
catalog.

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

The install command wraps rather than scrolling, with break opportunities (`<wbr>`)
after the slashes of its address, so the whole address can be read before anyone runs
it; on phones the copy button keeps only its icon.

The Desktop panel filters packages, requirements and first-launch notes together.
`?platform=mac`, `?platform=windows` and `?platform=linux` preserve the choice along
with the Desktop anchor when sharing a link or changing languages. The Server
copy button points to `#install` without a platform filter. Only the home
and download pages request current release assets from GitHub. The comparison
keeps both editions visible on a phone. Rows that leave the site for the repository
carry the external-link mark.

The feature catalog combines an illustrated topic list, an edition filter and
word search. A topic or feature lives in the URL fragment. A feature link always
opens its details, even if a stale filter would hide it. Link each feature to the
guide article that lists its ID in `features`. When the link names a heading,
translate the full relative URL in the French catalog, including the heading slug.
The agent comparison is checked against `AGENT_CAPABILITIES` by the site UI test.
The two-agent view reuses the same table cells in the order encoded in
`agents.html?pair=claude,codex#compare`. Add `&diff=1` before the fragment to show
only the rows that differ. Keep these links working in both languages.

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

Prepare the story alongside the release notes. Start with something a person can
now do, tell the story of one or two design choices, and leave the full list of
changes in the changelog. The two pages link to each other by release tag. Publish
the site changes once the release is available, since a push to main deploys them.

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
playback checks in `scripts/site-ui-check.mjs`. Each language's copy
weighs just under 50 MB, the size above which GitHub warns about a file: that project's
`video/web-encode.sh` encodes it from the full-quality film in two passes at a set
bitrate, and writes the captions and the poster beside it.

`site/tour.js` adds a chapter list and a searchable transcript to the narrated
tour. Press `/` in the player to search and Enter to play the first match.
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
