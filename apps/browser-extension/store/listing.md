# Chrome Web Store listing

What the developer dashboard asks for, field by field, for item `jlbaifpkndkgaefdmfojadbonjdlmpjd`.
The package comes from `pnpm --filter @sillage/browser-extension package:store`. The store shows the
name and the summary from the manifest (`_locales/*/messages.json`, `extName` and `extDescription`).
The images are on the website, in `site/extension/` (https://usesillage.dev/extension/).

## Filling the dashboard

The dashboard has no API for these pages, and Chrome lets no extension act on them. Two scripts, generated
from this file, fill them from the page's own console (F12):

- `node apps/browser-extension/scripts/store-fill.mjs --listing` for the Store listing page. It fills
  the description of the language being edited, the category and the links, and uploads the images from
  https://usesillage.dev/extension/, skipping those already there. Run it once per language.
- `node apps/browser-extension/scripts/store-fill.mjs --privacy` for the Privacy practices page.

Neither saves anything: they print what they filled, and the page is saved by hand.

## Store listing

**Category:** Developer Tools.
**Languages:** English (default) and French. Add French with the language menu at the top of the
Store listing tab.

### Description (English)

```text
Sillage is a self-hosted workspace for coding agents such as Claude Code, Codex and GitHub Copilot. This extension lets the agents of your own Sillage use this browser: open a page, read it, click, type, fill in a form, with the accounts you are signed in to.

You stay in control:
• Link several Sillage instances at once. Each has its own switch, off by default. Turn one off to take back its tabs, or turn them all off at once.
• Agents work in tab groups named after their session, and a frame marks each tab they use, with a button to take it back.
• The extension talks only to the Sillage addresses you link it to. It sends nothing anywhere else: no analytics, no third party.
• Agents read pages through their accessibility tree and act with ordinary page events, in the background. Only when an agent runs JavaScript of its own does Chrome show its debugging banner, until a minute after the agent’s last such call.

You need a Sillage instance: https://usesillage.dev/
In Sillage, open Settings › Your browser and choose “Link a browser”: Sillage finds the extension and links it after you confirm its address. If Sillage is already open in this browser, the extension’s button offers it in one click.
```

### Description (French)

```text
Sillage est un espace de travail auto-hébergé pour les agents de code comme Claude Code, Codex ou GitHub Copilot. Cette extension permet aux agents de ton propre Sillage d’utiliser ce navigateur : ouvrir une page, la lire, cliquer, taper, remplir un formulaire, avec les comptes auxquels tu es connecté.

Tu gardes la main :
• Lie plusieurs instances Sillage en même temps. Chacune a son interrupteur, désactivé par défaut. Coupe une instance pour récupérer ses onglets, ou toutes à la fois.
• Les agents travaillent dans des groupes d’onglets au nom de leur session, et un cadre marque chaque onglet qu’ils utilisent, avec un bouton pour le reprendre.
• L’extension ne parle qu’aux adresses Sillage auxquelles tu la lies. Elle n’envoie rien ailleurs : ni statistiques, ni tiers.
• Les agents lisent les pages par leur arbre d’accessibilité et agissent par des événements de page ordinaires, en arrière-plan. Le bandeau de débogage de Chrome n’apparaît que lorsqu’un agent exécute son propre JavaScript, jusqu’à une minute après son dernier appel de ce genre.

Il te faut une instance Sillage : https://usesillage.dev/fr/
Dans Sillage, ouvre Réglages › Ton navigateur et choisis « Lier un navigateur » : Sillage trouve l’extension et la lie après que tu as confirmé son adresse. Si Sillage est déjà ouvert dans ce navigateur, le bouton de l’extension te le propose en un clic.
```

### Images

| Field | File |
|---|---|
| Store icon, 128 × 128 | `icon-128.png` |
| Screenshots, 1280 × 800, in this order | `screenshot-1-agent-tab.png`, `screenshot-2-link.png`, `screenshot-3-settings.png` |
| Small promo tile, 440 × 280 | `promo-small-440x280.png` |

`node scripts/store-images.mjs` (after `build.mjs`) renders all of them but the Settings screenshot,
which is `settings-desktop.png` from `scripts/user-browser-ui-check.mjs`, scaled to 1280 × 800.

## Privacy practices

**Single purpose**

```text
Let the coding agents of the user's own self-hosted Sillage use tabs of this browser, while the user's switch in the extension is on: open, read and act in pages for them.
```

**Permission justifications**

| Permission | Justification |
|---|---|
| `debugger` | Runs the JavaScript an agent asks to evaluate in a tab it holds (`Runtime.evaluate`), attached until a minute after the agent’s last such call, so that Chrome’s banner does not come and go with every call, and detached at once when the tab goes back to the user; Chrome shows its debugging banner meanwhile. Nothing else uses it. |
| `scripting` | Injects the page engine packaged in the extension into the tabs an agent holds, to read the page's accessibility tree and act with page events, and draws the frame that marks those tabs. |
| `tabs` | Lists the user's tabs for their agent (title and address), opens tabs for it in the background, and follows their loading. |
| `tabGroups` | Groups the tabs each agent session holds under its name and colour, so the user sees at a glance which tabs an agent uses. |
| `storage` | Keeps, in this browser only, each Sillage link with its own switch, browser name, colours and held tabs. |
| `alarms` | Wakes the extension periodically to reconnect to the user's Sillage after it restarts or the network drops. |
| Host permission `<all_urls>` | Agents act on whatever site the user asks them to, with the user's accounts. The extension only touches the tabs an agent opened or the user handed over, and only while the switch is on. |

**Remote code:** Yes.

```text
When an agent asks to evaluate JavaScript in a page (its browser_evaluate tool), the code runs through the chrome.debugger API (Runtime.evaluate), in a tab the agent holds while the user's switch is on, with Chrome's debugging banner shown until a minute after the agent's last such call. Everything else uses the page engine packaged in the extension: the user's Sillage only sends the name of an action from a fixed list (open, read, click, hover, type, select, press a key, upload a file) and its arguments.
```

**Data usage**

- Website content: the text and structure of the pages an agent reads, sent to the user's own Sillage.
- Web history: the titles and addresses of the browser's tabs, listed for the user's agent.
- Certify: not sold or transferred to third parties; not used or transferred for purposes unrelated to
  the single purpose; not used to determine creditworthiness or for lending.

**Privacy policy:** https://usesillage.dev/extension-privacy.html

## Distribution

**Visibility:** Unlisted for the first version (decision pending with the user): Sillage's link dialog
holds the store link, and people without a Sillage instance do not come across it.
**Regions:** All regions.
