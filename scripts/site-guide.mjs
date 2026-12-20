#!/usr/bin/env node
/*
 * Builds the user guide from its Markdown sources (docs/guide/<lang>/<page>.md, order and sections
 * in docs/guide/sections.json; docs/guide/README.md describes the format). One source feeds three
 * readers:
 *
 *   - people, on the website: site/guide/<page>.html and site/fr/guide/<page>.html, wrapped in the
 *     docs page's own header and footer so the chrome never drifts from the rest of the site;
 *   - agents on the web: site/guide/<page>.md beside each page, site/llms.txt and site/llms-full.txt;
 *   - agents inside Sillage: site/guide/index.json, which the server bundles and the `sillage` MCP
 *     server reads (`search_guide`, `read_guide`), so an agent reads the guide of the installed
 *     version, offline, in Desktop as in Server.
 *
 * Interface labels are written as references to the app's i18n catalog ({{ui:settings.section.mcp}},
 * a path as {{ui:a > b}}) and resolved per language: the French page names the French button, and a
 * renamed key fails the build instead of leaving a stale instruction.
 *
 *   node scripts/site-guide.mjs           build every output
 *   node scripts/site-guide.mjs --check   fail when a source is invalid, a translation is stale or
 *                                         an output differs from what the sources produce
 *   node scripts/site-guide.mjs --stamp <page>
 *                                         record that docs/guide/fr/<page>.md matches the current
 *                                         English source (after translating it)
 *   node scripts/site-guide.mjs --lint [page…]
 *                                         report errors in the given pages (or all present ones)
 *                                         without writing anything; pages not written yet are skipped
 *   node scripts/site-guide.mjs --allow-missing
 *                                         build what exists, skipping listed pages not written yet
 *   node scripts/site-guide.mjs --index   refill only the docs page's index, in each language, from
 *                                         the committed site/guide/index.json; no dependencies, for
 *                                         the Pages workflow after site-i18n.mjs rebuilt fr/docs.html
 *
 * The full build needs markdown-it (a dependency of apps/server); --index needs nothing.
 */
import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import vm from 'node:vm'

const root = new URL('../', import.meta.url)
const guideSources = new URL('docs/guide/', root)
const site = new URL('site/', root)
const ORIGIN = 'https://usesillage.dev/'
const REPOSITORY = 'https://github.com/MarlBurroW/sillage'
const LANGUAGES = ['en', 'fr']
const EDITIONS = ['desktop', 'server']
const CALLOUTS = ['NOTE', 'TIP', 'WARNING']
const FIELDS = new Set(['title', 'nav', 'summary', 'who', 'editions', 'where', 'keywords', 'features', 'related', 'source'])

/* Words of the guide's own chrome. Everything else on a page comes from its source or the docs shell. */
const STRINGS = {
  en: {
    docs: 'Docs',
    guide: 'User guide',
    guideNav: 'Guide pages',
    onThisPage: 'On this page',
    copy: 'Copy',
    where: 'Where',
    whereTitle: 'Where to find it',
    who: 'Who',
    editions: 'Editions',
    both: 'Desktop and Server',
    only: (edition) => `${edition} only`,
    related: 'Related',
    previous: 'Previous',
    next: 'Next',
    markdown: 'Markdown for agents',
    edit: 'Edit this page',
    colon: ': ',
    appPath: 'address in Sillage',
    untranslated: '',
    callout: { NOTE: 'Note', TIP: 'Tip', WARNING: 'Watch out' },
    menu: 'Guide',
    enlarge: (alt) => `Enlarge: ${alt}`,
    titleSuffix: 'Sillage guide',
  },
  fr: {
    docs: 'Docs',
    guide: 'Guide d’utilisation',
    guideNav: 'Pages du guide',
    onThisPage: 'Sur cette page',
    copy: 'Copier',
    where: 'Où',
    whereTitle: 'Où le trouver',
    who: 'Qui',
    editions: 'Éditions',
    both: 'Desktop et Server',
    only: (edition) => `${edition} seulement`,
    related: 'Voir aussi',
    previous: 'Précédent',
    next: 'Suivant',
    markdown: 'Markdown pour les agents',
    edit: 'Modifier cette page',
    colon: '\u00a0: ',
    appPath: 'adresse dans Sillage',
    untranslated: 'Cette page n’est pas encore traduite : voici sa version anglaise.',
    callout: { NOTE: 'Note', TIP: 'Astuce', WARNING: 'Attention' },
    menu: 'Guide',
    enlarge: (alt) => `Agrandir\u00a0: ${alt}`,
    titleSuffix: 'guide de Sillage',
  },
}

const args = process.argv.slice(2)
const mode = args.includes('--check') ? 'check' : args.includes('--index') ? 'index' : args.includes('--stamp') ? 'stamp' : args.includes('--lint') ? 'lint' : 'build'
const allowMissing = mode === 'lint' || args.includes('--allow-missing')

const escapeHtml = (value) => String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const sha = (text) => createHash('sha256').update(text).digest('hex').slice(0, 12)
const slugify = (text) => text.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/<[^>]+>/g, '').replace(/&[a-z]+;/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'section'
// Sets: the same page is resolved several times (each language, HTML and Markdown).
const errors = new Set()
const warnings = new Set()
const fail = (file, message) => errors.add(`${file}: ${message}`)

/* Sources */

async function readSections() {
  const config = JSON.parse(await readFile(new URL('sections.json', guideSources), 'utf8'))
  const listed = new Set(config.sections.flatMap((section) => section.pages))
  // While pages are being written, the ones without an English source yet stay out of the build;
  // links and `related` still accept them.
  const present = (slug) => !allowMissing || existsSync(new URL(`en/${slug}.md`, guideSources))
  const sections = config.sections.map((section) => ({ ...section, pages: section.pages.filter(present) })).filter((section) => section.pages.length)
  const order = []
  for (const section of sections) for (const slug of section.pages) order.push({ slug, section })
  return { sections, order, listed }
}

/**
 * The front matter is a small, strict subset of YAML: `key: value`, a value being a plain string,
 * a quoted string or an inline list `[a, "b c"]`. Strict on purpose: no dependency, and a typo in
 * a key fails instead of being ignored.
 */
function parseFrontMatter(text, file) {
  const match = /^---\n([\s\S]*?)\n---\n?/.exec(text)
  if (!match) {
    fail(file, 'missing front matter (--- … ---)')
    return { data: {}, body: text }
  }
  const data = {}
  for (const line of match[1].split('\n')) {
    if (!line.trim() || line.trimStart().startsWith('#')) continue
    const field = /^([a-z]+):\s*(.*)$/.exec(line)
    if (!field) {
      fail(file, `front matter line not understood: ${line}`)
      continue
    }
    const [, key, raw] = field
    if (!FIELDS.has(key)) fail(file, `unknown front matter field “${key}”`)
    data[key] = raw.startsWith('[') ? parseList(raw, file) : unquote(raw.trim())
  }
  return { data, body: text.slice(match[0].length) }
}

function unquote(value) {
  if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) return value.slice(1, -1).replace(/\\"/g, '"')
  return value
}

function parseList(raw, file) {
  if (!raw.endsWith(']')) {
    fail(file, `list not closed: ${raw}`)
    return []
  }
  const items = []
  const inner = raw.slice(1, -1)
  let current = ''
  let quote = null
  for (const char of inner) {
    if (quote) {
      if (char === quote) quote = null
      else current += char
    } else if (char === '"' || char === "'") quote = char
    else if (char === ',') {
      items.push(current.trim())
      current = ''
    } else current += char
  }
  if (current.trim()) items.push(current.trim())
  return items
}

/* The app's i18n catalogs, read without TypeScript: each is one object literal (plus the export dialog's). */

function loadCatalog(lang) {
  const dir = new URL('apps/web/src/lib/i18n/', root)
  const objectIn = (text, marker) => {
    const start = text.indexOf('{', text.indexOf(marker))
    const end = text.indexOf('\n}', start)
    return text.slice(start, end + 2)
  }
  const capital = lang[0].toUpperCase() + lang.slice(1)
  const exported = vm.runInNewContext(`(${objectIn(readFileSync(new URL(`export-${lang}.ts`, dir), 'utf8'), `export const export${capital}`)})`)
  const catalog = objectIn(readFileSync(new URL(`catalog-${lang}.ts`, dir), 'utf8'), `export const ${lang}`)
  return vm.runInNewContext(`(${catalog.replace(`...export${capital}`, '...__exported')})`, { __exported: exported })
}

/* Interface references */

const UI_REFERENCE = /\{\{ui:([^}]+)\}\}/g

function labelsOf(reference, catalog, file) {
  return reference.split('>').map((part) => part.trim()).map((key) => {
    if (key.startsWith('"') && key.endsWith('"')) return key.slice(1, -1)
    const label = catalog[key]
    if (typeof label !== 'string') {
      fail(file, `unknown interface label {{ui:${key}}}`)
      return key
    }
    if (/\{[a-zA-Z]+\}/.test(label)) fail(file, `{{ui:${key}}} has parameters (“${label}”): pick a label without them`)
    return label.replace(/\s*[:：]$/, '')
  })
}

function resolveUi(text, catalog, file, format) {
  return text.replace(UI_REFERENCE, (_, reference) => {
    const labels = labelsOf(reference, catalog, file)
    if (format === 'markdown') return `**${labels.join(' › ')}**`
    if (format === 'text') return labels.join(' › ')
    // Short labels stay on one line like a button; a sentence-long one wraps like text.
    return `<span class="ui-path">${labels.map((label) => `<span class="ui${label.length > 28 ? ' ui-long' : ''}">${escapeHtml(label)}</span>`).join('<span class="ui-sep" aria-hidden="true">›</span>')}</span>`
  })
}

/* Screenshots: the website's own captures, in both themes, opened in its viewer. */

function imageSize(url) {
  const buffer = readFileSync(url)
  if (url.pathname.endsWith('.png')) return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) }
  const chunk = buffer.toString('ascii', 12, 16)
  if (chunk === 'VP8X') return { width: 1 + buffer.readUIntLE(24, 3), height: 1 + buffer.readUIntLE(27, 3) }
  if (chunk === 'VP8 ') return { width: buffer.readUInt16LE(26) & 0x3fff, height: buffer.readUInt16LE(28) & 0x3fff }
  if (chunk === 'VP8L') {
    const bits = buffer.readUInt32LE(21)
    return { width: 1 + (bits & 0x3fff), height: 1 + ((bits >> 14) & 0x3fff) }
  }
  throw new Error(`unknown WebP layout: ${url.pathname}`)
}

// [ \t]* rather than \s*: the blank line after the capture must survive, or the next block joins it.
const SCREENSHOT_LINE = /^!\[([^\]]*)\]\(screenshot:([\w-]+)\)[ \t]*$/gm

/** Only use a local capture if the reader can switch themes without changing languages. */
function screenshotSource(id, lang) {
  for (const name of lang === 'en' ? [id] : [`${lang}/${id}`, id]) {
    for (const format of ['webp', 'png']) {
      const bothThemes = (density) => ['light', 'dark'].every((theme) =>
        existsSync(new URL(`screenshots/${name}${density}-${theme}.${format}`, site)))
      if (bothThemes('')) return { name, format, has2x: bothThemes('-2x') }
    }
  }
  return null
}

function screenshotHtml(alt, id, prefix, strings, file, lang) {
  const shot = screenshotSource(id, lang)
  if (!shot) {
    fail(file, `no screenshot site/screenshots/${id}-{light,dark}.{webp,png}`)
    return ''
  }
  const { name, format, has2x } = shot
  const { width, height } = imageSize(new URL(`screenshots/${name}-light.${format}`, site))
  const set = (theme) => `${prefix}screenshots/${name}-${theme}.${format} ${width}w${has2x ? `, ${prefix}screenshots/${name}-2x-${theme}.${format} ${width * 2}w` : ''}`
  const sizes = '(max-width: 900px) 100vw, 46rem'
  const crop = id === 'handoff' ? ' data-zoom-crop="handoff"' : ''
  return `<figure class="guide-shot"><button class="shot" type="button" data-zoom${crop} disabled aria-label="${escapeHtml(strings.enlarge(alt))}"><picture><source srcset="${set('dark')}" sizes="${sizes}" media="(prefers-color-scheme: dark)"><img src="${prefix}screenshots/${name}-light.${format}" srcset="${set('light')}" sizes="${sizes}" width="${width}" height="${height}" alt="${escapeHtml(alt)}" loading="lazy" decoding="async"></picture></button><figcaption>${escapeHtml(alt)}</figcaption></figure>`
}

/* Markdown */

function createRenderer(MarkdownIt) {
  const md = new MarkdownIt({ html: true, linkify: false, typographer: false })

  // GitHub's alert syntax (> [!TIP]) becomes a callout: the same source reads well on GitHub.
  md.core.ruler.push('guide_callouts', (state) => {
    const tokens = state.tokens
    for (let index = 0; index < tokens.length; index++) {
      if (tokens[index].type !== 'blockquote_open') continue
      const inline = tokens[index + 2]
      const marker = inline?.type === 'inline' ? /^\[!([A-Z]+)\]\s*/.exec(inline.content) : null
      if (!marker || !CALLOUTS.includes(marker[1])) continue
      const kind = marker[1]
      inline.content = inline.content.slice(marker[0].length)
      const first = inline.children[0]
      if (first?.type === 'text') {
        first.content = first.content.replace(/^\[![A-Z]+\]\s*/, '')
        if (!first.content && inline.children[1]?.type === 'softbreak') inline.children.splice(0, 2)
      }
      let depth = 0
      for (let close = index; close < tokens.length; close++) {
        if (tokens[close].type === 'blockquote_open') depth++
        if (tokens[close].type === 'blockquote_close' && --depth === 0) {
          tokens[close].tag = 'aside'
          break
        }
      }
      tokens[index].tag = 'aside'
      tokens[index].attrSet('class', `callout callout-${kind.toLowerCase()}`)
      tokens[index].attrSet('data-label', state.env.strings.callout[kind])
    }
  })

  // Headings get stable ids and a link to themselves; the h2 list becomes "On this page".
  md.core.ruler.push('guide_headings', (state) => {
    const used = new Set()
    for (let index = 0; index < state.tokens.length; index++) {
      const token = state.tokens[index]
      if (token.type !== 'heading_open') continue
      if (token.tag === 'h1') fail(state.env.file, 'the page title comes from the front matter: no # heading in the body')
      const text = state.tokens[index + 1].children.filter((child) => child.type === 'text' || child.type === 'code_inline').map((child) => child.content).join('')
      let id = slugify(text)
      while (used.has(id)) id += '-2'
      used.add(id)
      state.env.ids.add(id)
      token.attrSet('id', id)
      if (token.tag === 'h2') state.env.toc.push({ id, text: state.tokens[index + 1].content.replace(/<[^>]+>/g, '') })
    }
  })

  const defaultHeadingClose = md.renderer.rules.heading_close || ((tokens, idx, options, env, self) => self.renderToken(tokens, idx, options))
  md.renderer.rules.heading_close = (tokens, idx, options, env, self) => {
    const open = tokens[idx - 2]
    const id = open.attrGet('id')
    const anchor = id && open.tag !== 'h4' ? `<a class="anchor" href="#${id}" aria-label="${escapeHtml(env.anchorLabel)}">#</a>` : ''
    return anchor + defaultHeadingClose(tokens, idx, options, env, self)
  }

  const defaultLinkOpen = md.renderer.rules.link_open || ((tokens, idx, options, env, self) => self.renderToken(tokens, idx, options))
  md.renderer.rules.link_open = (tokens, idx, options, env, self) => {
    const token = tokens[idx]
    token.attrSet('href', env.rewriteHref(token.attrGet('href')))
    return defaultLinkOpen(tokens, idx, options, env, self)
  }

  // Keep the command itself separate from the language and clipboard controls.
  const defaultFence = md.renderer.rules.fence
  md.renderer.rules.fence = (tokens, idx, options, env, self) => {
    const id = `guide-snippet-${idx}`
    const language = tokens[idx].info.trim().split(/\s+/)[0]
    const body = defaultFence(tokens, idx, options, env, self).replace('<pre>', `<pre id="${id}">`)
    const copy = `<button class="copy-button" type="button" data-copy="#${id}" hidden>${ICONS.copy}<span data-copy-label>${escapeHtml(env.strings.copy)}</span></button>`
    return `<div class="guide-snippet"><div><span>${escapeHtml(language)}</span>${copy}</div>${body}</div>\n`
  }

  // Wide tables stack by row on phones. Repeat the translated headers for sighted
  // readers only. The original columns and row headers still describe the cells.
  md.renderer.rules.table_open = (tokens, idx, options, env) => {
    env.columns = []
    for (let i = idx + 1; i < tokens.length && tokens[i].type !== 'thead_close'; i++) {
      if (tokens[i].type === 'inline') env.columns.push(tokens[i].children.map((child) => child.content).join(''))
    }
    env.column = -1
    const stack = env.columns.length > 2 ? ' class="stack-rows"' : ''
    return `<div class="table-scroll"><table${stack}>\n`
  }
  md.renderer.rules.td_open = (tokens, idx, options, env, self) => {
    env.column = (env.column + 1) % env.columns.length
    if (!env.column) return '<th scope="row">'
    const open = self.renderToken(tokens, idx, options)
    if (env.columns.length === 2) return open
    return `${open}<div class="column-label" aria-hidden="true">${escapeHtml(env.columns[env.column])}</div><div>`
  }
  md.renderer.rules.td_close = (tokens, idx, options, env) => {
    if (!env.column) return '</th>\n'
    return env.columns.length === 2 ? '</td>\n' : '</div></td>\n'
  }
  md.renderer.rules.table_close = () => '</table></div>\n'
  return md
}

/* Pages */

function readPage(lang, slug) {
  const file = `docs/guide/${lang}/${slug}.md`
  const url = new URL(`${lang}/${slug}.md`, guideSources)
  if (!existsSync(url)) return null
  const text = readFileSync(url, 'utf8')
  const { data, body } = parseFrontMatter(text, file)
  return { file, text, data, body }
}

function validatePage(page, context) {
  const { file, data } = page
  if (!data.title) fail(file, 'missing title')
  if (!data.summary) fail(file, 'missing summary')
  for (const edition of data.editions ?? []) if (!EDITIONS.includes(edition)) fail(file, `unknown edition “${edition}”`)
  for (const feature of data.features ?? []) if (!context.features.has(feature)) fail(file, `no feature “${feature}” in site/features.html`)
  for (const slug of data.related ?? []) if (!context.slugs.has(slug)) fail(file, `related page “${slug}” is not in sections.json`)
  for (const entry of data.where ?? []) {
    const [, path] = entry.split(' | ')
    if (path !== undefined && !path.startsWith('/')) fail(file, `where “${entry}”: the app path must start with /`)
  }
}

function whereEntries(data, catalog, file) {
  return (data.where ?? []).map((entry) => {
    const [label, path] = entry.split(' | ').map((part) => part.trim())
    return { label, path: path || null, text: resolveUi(label, catalog, file, 'text'), html: resolveUi(label, catalog, file, 'html') }
  })
}

function editionText(editions, strings) {
  const list = editions?.length ? editions : EDITIONS
  if (list.length === EDITIONS.length) return strings.both
  return strings.only(list[0] === 'desktop' ? 'Desktop' : 'Server')
}

/** Markdown for agents: interface labels in bold, screenshots and site links absolute. */
function agentMarkdown(body, catalog, file, lang) {
  return resolveUi(body, catalog, file, 'markdown')
    .replace(SCREENSHOT_LINE, (_, alt, id) => {
      const shot = screenshotSource(id, lang)
      return shot ? `![${alt}](${ORIGIN}screenshots/${shot.name}-light.${shot.format})` : alt
    })
    .trim()
}

function markdownDocument(entry, lang) {
  const strings = STRINGS[lang]
  const lines = [`# ${entry.title}`, '', `> ${entry.summary}`, '']
  for (const where of entry.where) lines.push(`- ${strings.where}${strings.colon}**${where.text}**${where.path ? ` (${strings.appPath} \`${where.path}\`)` : ''}`)
  if (entry.who) lines.push(`- ${strings.who}${strings.colon}${entry.who}`)
  lines.push(`- ${strings.editions}${strings.colon}${entry.editionText}`)
  lines.push('', entry.body, '')
  return lines.join('\n')
}

/* The docs page's header and footer, reused around every guide page. */

function shellOf(lang, slug) {
  const file = lang === 'en' ? 'docs.html' : `${lang}/docs.html`
  const html = readFileSync(new URL(file, site), 'utf8').replace(/^<!-- Built by [^\n]*\n/m, '')
  // Articles share the docs shell, but never render the first-session panorama.
  const head = html.slice(0, html.indexOf('<main id="main">')).replace(/^  <link [^>]+ data-docs-only>\n/gm, '')
  const tail = html.slice(html.indexOf('</main>') + '</main>'.length)
  const ownSwitch = lang === 'en' ? 'fr/docs.html' : '../docs.html'
  const otherSwitch = lang === 'en' ? `fr/guide/${slug}.html` : `../guide/${slug}.html`
  // One level deeper than the docs page: every relative address climbs one more directory.
  const rebase = (part) => part
    .replaceAll(`href="${ownSwitch}"`, `href="${otherSwitch}"`)
    .replace(/\b(href|src)="(?![a-z]+:|#|\/)([^"]*)"/g, '$1="../$2"')
  const version = html.match(/<p class="guide-version">.*?<\/p>/)?.[0]
  if (!version) throw new Error(`Missing guide version notice in ${file}`)
  return { head: rebase(head), tail: rebase(tail), version: rebase(version) }
}

function pageHead(head, entry, lang) {
  const path = lang === 'en' ? `guide/${entry.slug}.html` : `${lang}/guide/${entry.slug}.html`
  const title = entry.title + STRINGS[lang].colon + STRINGS[lang].titleSuffix
  const description = escapeHtml(entry.summaryText)
  return head
    .replace(/<title>[^<]*<\/title>/, `<title>${escapeHtml(title)}</title>`)
    .replace(/(<meta name="description" content=")[^"]*(")/, `$1${description}$2`)
    .replace(/(<meta property="og:description" content=")[^"]*(")/, `$1${description}$2`)
    .replace(/(<meta property="og:title" content=")[^"]*(")/, `$1${escapeHtml(entry.title)}$2`)
    .replace(/(<link rel="canonical" href=")[^"]*(">)/, `$1${ORIGIN}${path}$2\n  <link rel="alternate" type="text/markdown" href="${entry.slug}.md">`)
    .replace(/(<meta property="og:url" content=")[^"]*(")/, `$1${ORIGIN}${path}$2`)
    .replace(/(hreflang="en" href=")[^"]*(")/, `$1${ORIGIN}guide/${entry.slug}.html$2`)
    .replace(/(hreflang="fr" href=")[^"]*(")/, `$1${ORIGIN}fr/guide/${entry.slug}.html$2`)
    .replace(/(hreflang="x-default" href=")[^"]*(")/, `$1${ORIGIN}guide/${entry.slug}.html$2`)
}

const icon = (path) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${path}</svg>`
const ICONS = {
  copy: icon('<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V6a2 2 0 0 1 2-2h9"/>'),
  // The wake's three strokes, small: marks the card that says where a feature lives.
  wake: '<svg viewBox="0 0 100 100" fill="currentColor" aria-hidden="true"><path d="M4 79C28 79 20 21 46 21H59C35 21 43 79 17 79Z"/><path d="M23 79C47 79 39 21 65 21H78C54 21 62 79 36 79Z"/><path d="M42 79C66 79 58 21 84 21H97C73 21 81 79 55 79Z"/></svg>',
  previous: icon('<path d="M15 6l-6 6 6 6"/>'),
  next: icon('<path d="M9 6l6 6-6 6"/>'),
  markdown: icon('<path d="M4 6h16v12H4z"/><path d="M7 15V9l2.5 3L12 9v6M15.5 9v6m0 0 2-2m-2 2-2-2"/>'),
  edit: icon('<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="M13.5 6.5l4 4"/>'),
}

function navHtml(context, lang, current, outline) {
  const strings = STRINGS[lang]
  // Each section folds; the current page's section starts open, so the list stays short.
  const groups = context.sections.map((section) => {
    const open = section.pages.includes(current) ? ' open' : ''
    const links = section.pages.map((slug) => {
      const entry = context.entries[lang].get(slug)
      const attributes = slug === current ? ' aria-current="page"' : ''
      return `<li><a href="${slug}.html"${attributes}>${escapeHtml(entry.nav)}</a></li>`
    }).join('')
    return `<details class="guide-nav-group"${open}><summary>${escapeHtml(section.title[lang])}</summary><ul>${links}</ul></details>`
  }).join('')
  // The same list twice: a column on wide screens, a fold above the page on narrow ones. CSS picks
  // one, so neither depends on a script or on the fold's open state.
  const sections = outline
    ? `<details class="guide-section-fold" name="guide-menu"><summary>${escapeHtml(strings.onThisPage)}</summary>${outline}</details>`
    : ''
  return `<nav class="guide-nav" aria-label="${escapeHtml(strings.guideNav)}">
        <div class="guide-search-slot"></div>
        <details class="guide-nav-fold" name="guide-menu"><summary>${escapeHtml(strings.menu)}</summary><div class="guide-nav-groups">${groups}</div></details>
        ${sections}
        <div class="guide-nav-groups guide-nav-side">${groups}</div>
      </nav>`
}

// Keep deep links when changing languages. Fall back to the article if the
// two outlines diverge, instead of pointing to an unrelated section.
function articleBody(context, entry, lang) {
  const other = context.entries[lang === 'en' ? 'fr' : 'en'].get(entry.slug)
  // A Markdown cross-reference can use the slug as shorthand. Resolve
  // only those labels, preserving descriptive link text and fragments.
  const body = entry.html.trim().replace(/<a href="([a-z0-9-]+)\.html(#[^"]+)?">\1<\/a>/g,
    (link, slug, hash = '') => {
      const target = context.entries[lang].get(slug)
      return target ? `<a href="${slug}.html${hash}">${escapeHtml(target.nav)}</a>` : link
    })
  const headings = /<(h[234]) id="([^"]+)">/g
  const peer = [...other.html.matchAll(headings)]
  const local = [...body.matchAll(headings)]
  if (local.length !== peer.length || local.some((match, i) => match[1] !== peer[i][1])) return body
  const ids = new Map(local.map((match, i) => [match[2], peer[i][2]]))
  return body.replace(headings, (_, tag, id) => `<${tag} id="${id}" data-alternate="${ids.get(id)}">`)
}

function pageHtml(context, entry, lang) {
  const strings = STRINGS[lang]
  const shell = shellOf(lang, entry.slug)
  const index = context.order.findIndex((item) => item.slug === entry.slug)
  const previous = context.order[index - 1] && context.entries[lang].get(context.order[index - 1].slug)
  const next = context.order[index + 1] && context.entries[lang].get(context.order[index + 1].slug)
  const section = context.order[index].section
  // The card beside the title: where the feature lives, who may change it, which editions have it.
  const onlyOne = entry.editions.length === 1
  const card = `<aside class="guide-card" aria-label="${escapeHtml(strings.whereTitle)}">
          <button type="button" class="guide-card-toggle" aria-expanded="false" aria-controls="guide-facts">${ICONS.wake}<span>${escapeHtml(strings.whereTitle)}</span><span>${escapeHtml(entry.editionText)}</span></button>
          <div id="guide-facts">
          ${entry.where.length ? `<div class="guide-card-where"><p class="guide-card-title">${ICONS.wake}${escapeHtml(strings.whereTitle)}</p><ul>${entry.where.map((where) => `<li>${where.html}</li>`).join('')}</ul></div>` : ''}
          <dl class="guide-card-meta">${entry.whoHtml ? `<div><dt>${escapeHtml(strings.who)}</dt><dd>${entry.whoHtml}</dd></div>` : ''}<div><dt>${escapeHtml(strings.editions)}</dt><dd${onlyOne ? ' class="guide-card-only"' : ''}>${escapeHtml(entry.editionText)}</dd></div></dl>
          </div>
        </aside>`
  const outline = entry.toc.length > 1
    ? `<ol>${entry.toc.map((item) => `<li><a href="#${item.id}">${escapeHtml(item.text)}</a></li>`).join('')}</ol>`
    : ''
  const toc = outline
    ? `<aside class="guide-toc" aria-labelledby="toc-title"><div class="guide-toc-inner" data-guide-toc><p id="toc-title">${escapeHtml(strings.onThisPage)}</p>${outline}</div></aside>`
    : '<aside class="guide-toc" aria-hidden="true"></aside>'
  const relatedPages = entry.related.filter((slug) => context.entries[lang].has(slug))
  const related = relatedPages.length
    ? `<section class="guide-related" aria-labelledby="related-title"><h2 id="related-title">${escapeHtml(strings.related)}</h2><div class="guide-related-list">${relatedPages.map((slug) => {
      const other = context.entries[lang].get(slug)
      return `<a href="${slug}.html"><strong>${escapeHtml(other.title)}</strong><span>${escapeHtml(other.summaryText)}</span></a>`
    }).join('')}</div></section>`
    : ''
  const pager = `<nav class="guide-pager" aria-label="${escapeHtml(strings.previous)} / ${escapeHtml(strings.next)}">${previous ? `<a class="guide-pager-previous" href="${previous.slug}.html" rel="prev"><span>${ICONS.previous}${escapeHtml(strings.previous)}</span><strong>${escapeHtml(previous.title)}</strong></a>` : '<span></span>'}${next ? `<a class="guide-pager-next" href="${next.slug}.html" rel="next"><span>${escapeHtml(strings.next)}${ICONS.next}</span><strong>${escapeHtml(next.title)}</strong></a>` : '<span></span>'}</nav>`
  const sourceLang = entry.untranslated ? 'en' : lang
  const tools = `<p class="guide-tools"><a href="${entry.slug}.md" type="text/markdown">${ICONS.markdown}${escapeHtml(strings.markdown)}</a><a href="${REPOSITORY}/blob/main/docs/guide/${sourceLang}/${entry.slug}.md">${ICONS.edit}${escapeHtml(strings.edit)}</a></p>`
  const notice = entry.untranslated ? `<p class="guide-untranslated" lang="${lang}">${escapeHtml(strings.untranslated)}</p>` : ''
  const main = `<main id="main">
    <header class="guide-hero" data-section="${section.id}"${entry.untranslated ? ' lang="en"' : ''}>
      <div class="guide-hero-inner wrap">
        <div class="guide-heading">
          <p class="guide-crumbs"><a href="../docs.html">${escapeHtml(strings.docs)}</a><span aria-hidden="true">/</span><a href="../docs.html#guide-${section.id}">${escapeHtml(section.title[lang])}</a></p>
          <h1>${escapeHtml(entry.title)}</h1>
          <p class="lede">${entry.summaryHtml}</p>
          ${shell.version}${notice ? '\n          ' + notice : ''}
        </div>
        ${card}
      </div>
    </header>
    <div class="guide-page wrap">
      ${navHtml(context, lang, entry.slug, outline)}
      <article class="guide-article"${entry.untranslated ? ' lang="en"' : ''}>
        <div class="guide-body">
${articleBody(context, entry, lang)}
        </div>${entry.html.includes('data-copy=') ? '\n        <p id="copy-status" class="sr-only" role="status" aria-live="polite"></p>' : ''}
        <footer class="guide-footer">
          ${related}
          ${pager}
          ${tools}
        </footer>
      </article>
      ${toc}
    </div>
  </main>`
  const tail = entry.hasScreenshots ? shell.tail.replace('</body>', `\n${context.viewers[lang]}\n</body>`) : shell.tail
  const content = lang === 'fr' ? typesetFrench(main) : main
  return `<!-- Built by scripts/site-guide.mjs from docs/guide/${sourceLang}/${entry.slug}.md: edit the source, not this file. -->\n${pageHead(shell.head, entry, lang)}${content}${tail}`
}

/**
 * French typography, as site-i18n.mjs sets it on the other pages: a narrow no-break space before
 * ; ! ?, a no-break space before : and », and after «. Text only: tags, code and preformatted
 * blocks keep their characters.
 */
function typesetFrench(html) {
  let verbatim = 0
  return html.split(/(<[^>]*>)/).map((part) => {
    if (part.startsWith('<')) {
      if (/^<(code|pre)\b/i.test(part)) verbatim++
      else if (/^<\/(code|pre)>/i.test(part)) verbatim = Math.max(0, verbatim - 1)
      return part
    }
    if (verbatim) return part
    return part.replace(/ ([;!?])/g, '\u202f$1').replace(/ ([:»])/g, '\u00a0$1').replace(/« /g, '«\u00a0')
  }).join('')
}

/* The docs page's index of the guide, filled in each language. */

function indexHtml(index, lang) {
  const groups = index.sections.map((section) => {
    const pages = section.pages.map((slug) => index.pages.find((page) => page.slug === slug)).map((page) => {
      const entry = page[lang] ?? page.en
      return `<a class="guide-entry" href="guide/${page.slug}.html">${escapeHtml(entry.title)}${ICONS.next}</a>`
    }).join('')
    const id = `guide-${section.id}`
    return `<section class="guide-group" data-section="${section.id}" id="${id}" aria-labelledby="${id}-title">
            <h2 id="${id}-title">${escapeHtml(section.title[lang])}</h2>
            <div class="guides-list">${pages}</div>
          </section>`
  }).join('\n          ')
  return `\n          ${groups}\n        `
}

// The in-browser finder only needs the reader's language and the headings
// already linked by the table of contents, not both guides in full.
function searchIndex(context, lang) {
  const pages = context.order.map(({ slug, section }) => {
    const entry = context.entries[lang].get(slug)
    return {
      slug, title: entry.title, section: section.id, topic: section.title[lang], summary: entry.summary,
      terms: [entry.nav, ...entry.keywords, ...entry.where.map((where) => where.text)].join(' '),
      headings: entry.toc.map(({ id, text }) => ({ id, text: text.replaceAll('`', '') })),
    }
  })
  return pages.map((page) => JSON.stringify(page)).join(',\n')
}

function fillRegion(html, name, content, file) {
  const pattern = new RegExp(`(<!-- ${name} -->)[\\s\\S]*?(<!-- /${name} -->)`)
  if (!pattern.test(html)) {
    fail(file, `no <!-- ${name} --> region`)
    return html
  }
  return html.replace(pattern, (_, open, close) => `${open}${content}${close}`)
}

async function docsPages(index) {
  const outputs = new Map()
  for (const lang of LANGUAGES) {
    const file = lang === 'en' ? 'docs.html' : `${lang}/docs.html`
    const url = new URL(file, site)
    if (!existsSync(url)) continue
    const html = indexHtml(index, lang)
    outputs.set(url.href, fillRegion(await readFile(url, 'utf8'), 'guide-index', lang === 'fr' ? typesetFrench(html) : html, `site/${file}`))
  }
  return outputs
}

/* llms.txt: the index agents look for at a site's root, and the whole guide in one file. */

function llms(index) {
  const lines = [
    '# Sillage',
    '',
    '> Sillage is a self-hosted workspace for coding agents: it runs the native CLIs of Claude Code, Codex, OpenCode, Grok Build, Google Antigravity and GitHub Copilot, with conversations that persist, worktrees, a project board, shared instructions and memory, MCP servers, schedules and automations. It comes as Sillage Desktop (an app for one person on their computer) and Sillage Server (a service reachable from a browser and a phone).',
    '',
    'The user guide below explains what Sillage can do and where each setting lives in its interface. Each page states where to find the feature, who may change it and which editions offer it. Inside Sillage, agents read the same guide with the `sillage` MCP server\'s `search_guide` and `read_guide` tools, matched to the installed version. This website also covers features in development. See https://usesillage.dev/fr/docs.html#guides for the French guide.',
    '',
  ]
  for (const section of index.sections) {
    lines.push(`## ${section.title.en}`, '')
    for (const slug of section.pages) {
      const page = index.pages.find((candidate) => candidate.slug === slug)
      lines.push(`- [${page.en.title}](${ORIGIN}guide/${slug}.md): ${page.en.summary}`)
    }
    lines.push('')
  }
  lines.push('## Optional', '', `- [Feature catalog](${ORIGIN}features.html): every feature in one list`, `- [Agents](${ORIGIN}agents.html): what each CLI supports in Sillage`, `- [Security and privacy](${ORIGIN}security.html)`, `- [Changelog](${ORIGIN}changelog.html)`, `- [Source code](${REPOSITORY})`, '')
  return lines.join('\n')
}

function llmsFull(index) {
  const parts = ['# Sillage user guide', '', `Every page of ${ORIGIN}docs.html in one file, in English. Paths such as \`/settings/mcp\` are addresses inside a Sillage instance.`, '']
  for (const section of index.sections) {
    for (const slug of section.pages) {
      const page = index.pages.find((candidate) => candidate.slug === slug)
      parts.push(page.en.markdown.replace(/^# /, '## ').replace(/\n(#{2,5}) /g, '\n#$1 '), '')
    }
  }
  return parts.join('\n')
}

/* Sitemap: the guide's pages, between markers, with their translation. */

function sitemap(xml, index) {
  const rows = index.pages.flatMap((page) => LANGUAGES.map((lang) => {
    const location = `${ORIGIN}${lang === 'en' ? '' : `${lang}/`}guide/${page.slug}.html`
    const alternates = LANGUAGES.map((other) => `<xhtml:link rel="alternate" hreflang="${other}" href="${ORIGIN}${other === 'en' ? '' : `${other}/`}guide/${page.slug}.html"/>`).join('')
    return `  <url><loc>${location}</loc>${alternates}</url>`
  }))
  return fillRegion(xml, 'guide', `\n${rows.join('\n')}\n  `, 'site/sitemap.xml')
}

/* Build */

async function build() {
  const MarkdownIt = createRequire(new URL('apps/server/package.json', root))('markdown-it')
  const md = createRenderer(MarkdownIt)
  const { sections, order, listed } = await readSections()
  const slugs = listed
  const features = new Set([...readFileSync(new URL('features.html', site), 'utf8').matchAll(/<details class="feature-row" id="([^"]+)"/g)].map((match) => match[1]))
  const catalogs = Object.fromEntries(LANGUAGES.map((lang) => [lang, loadCatalog(lang)]))
  // Match the devblog: one viewer template for every real capture, already translated.
  const viewers = Object.fromEntries(LANGUAGES.map((lang) => {
    const file = lang === 'en' ? 'agents.html' : `${lang}/agents.html`
    const dialog = readFileSync(new URL(file, site), 'utf8').match(/  <dialog class="zoom-dialog"[\s\S]*?<\/dialog>/)
    if (!dialog) throw new Error(`Missing screenshot viewer in ${file}`)
    return [lang, dialog[0]]
  }))
  const context = { sections, order, slugs, features, viewers, entries: {} }
  // Anchors are slugs of the target's headings in the same language: checked once every page is read.
  const anchors = []

  for (const lang of LANGUAGES) {
    const existing = existsSync(new URL(`${lang}/`, guideSources)) ? (await readdir(new URL(`${lang}/`, guideSources))).filter((name) => name.endsWith('.md')) : []
    for (const name of existing) if (!listed.has(name.slice(0, -3))) fail(`docs/guide/${lang}/${name}`, 'not listed in docs/guide/sections.json')
  }

  for (const lang of LANGUAGES) {
    const strings = STRINGS[lang]
    context.entries[lang] = new Map()
    for (const { slug } of order) {
      const english = readPage('en', slug)
      if (!english) {
        fail(`docs/guide/en/${slug}.md`, 'listed in sections.json but missing')
        continue
      }
      let page = lang === 'en' ? english : readPage(lang, slug)
      let untranslated = false
      if (!page) {
        warnings.add(`docs/guide/${lang}/${slug}.md: missing, the English page stands in`)
        page = english
        untranslated = true
      } else if (lang !== 'en') {
        if (page.data.source !== sha(english.text)) warnings.add(`docs/guide/${lang}/${slug}.md: translated from an older English source (run --stamp ${slug} once it matches)`)
        for (const key of ['editions', 'features', 'related']) {
          if (JSON.stringify(page.data[key] ?? []) !== JSON.stringify(english.data[key] ?? [])) fail(page.file, `“${key}” differs from the English page`)
        }
        if ((page.data.where ?? []).length !== (english.data.where ?? []).length) fail(page.file, '“where” lists a different number of places than the English page')
      }
      validatePage(page, context)
      // An English page standing in for a missing translation names the English buttons too.
      const sourceLang = untranslated ? 'en' : lang
      const catalog = catalogs[sourceLang]
      const prefix = lang === 'en' ? '../' : '../../'
      let hasScreenshots = false
      const source = page.body.replace(SCREENSHOT_LINE, (_, alt, name) => {
        hasScreenshots = true
        return screenshotHtml(alt, name, prefix, strings, page.file, sourceLang)
      })
      const env = {
        file: page.file,
        strings,
        toc: [],
        ids: new Set(),
        anchorLabel: lang === 'fr' ? 'Lien vers cette section' : 'Link to this section',
        rewriteHref: (href) => {
          if (!href) return href
          const guideLink = /^([a-z0-9-]+)\.md(?:#([\w-]*))?$/.exec(href)
          if (guideLink) {
            if (!slugs.has(guideLink[1])) fail(page.file, `link to unknown guide page ${href}`)
            if (guideLink[2]) anchors.push({ file: page.file, lang, slug: guideLink[1], anchor: guideLink[2] })
            return `${guideLink[1]}.html${guideLink[2] ? `#${guideLink[2]}` : ''}`
          }
          if (href.startsWith('#')) anchors.push({ file: page.file, lang, slug, anchor: href.slice(1) })
          if (href.startsWith(ORIGIN)) {
            // A site page in the page's own language: ../ is that language's root, where the
            // translated page exists; assets and untranslated files sit at the site's root.
            const path = href.slice(ORIGIN.length).replace(/^fr\//, '')
            if (lang === 'en') return `../${path}`
            return existsSync(new URL(`${lang}/${path.split(/[?#]/)[0]}`, site)) ? `../${path}` : `../../${path}`
          }
          if (!/^(https?:|mailto:|#)/.test(href)) fail(page.file, `link “${href}”: use another page’s file name (page.md), ${ORIGIN}… or a full URL`)
          return href
        },
      }
      const html = md.render(resolveUi(source, catalog, page.file, 'html'), env)
      const where = whereEntries(page.data, catalog, page.file)
      const entry = {
        slug,
        title: resolveUi(page.data.title ?? slug, catalog, page.file, 'text'),
        nav: page.data.nav || resolveUi(page.data.title ?? slug, catalog, page.file, 'text'),
        summaryText: resolveUi(page.data.summary ?? '', catalog, page.file, 'text'),
        summaryHtml: resolveUi(escapeHtml(page.data.summary ?? ''), catalog, page.file, 'html'),
        who: page.data.who ? resolveUi(page.data.who, catalog, page.file, 'text') : '',
        whoHtml: page.data.who ? resolveUi(escapeHtml(page.data.who), catalog, page.file, 'html') : '',
        editions: page.data.editions ?? [],
        editionText: editionText(page.data.editions, strings),
        where,
        keywords: page.data.keywords ?? [],
        features: page.data.features ?? [],
        related: page.data.related ?? [],
        body: agentMarkdown(page.body, catalog, page.file, sourceLang),
        html,
        toc: env.toc,
        ids: env.ids,
        hasScreenshots,
        untranslated,
      }
      entry.summary = entry.summaryText
      context.entries[lang].set(slug, entry)
    }
  }
  for (const link of anchors) {
    const target = context.entries[link.lang].get(link.slug)
    if (target && !target.ids.has(link.anchor)) fail(link.file, `no heading #${link.anchor} in ${link.slug}${link.lang === 'en' ? '' : ` (${link.lang})`}: anchors follow the heading text of each language`)
  }
  if (errors.size) return null

  const outputs = new Map()
  const index = { sections: sections.map(({ id, title, summary, pages }) => ({ id, title, summary, pages })), pages: [] }
  for (const { slug, section } of order) {
    const record = { slug, section: section.id }
    for (const lang of LANGUAGES) {
      const entry = context.entries[lang].get(slug)
      const directory = lang === 'en' ? 'guide/' : `${lang}/guide/`
      outputs.set(new URL(`${directory}${slug}.html`, site).href, pageHtml(context, entry, lang))
      const markdown = markdownDocument(entry, lang)
      outputs.set(new URL(`${directory}${slug}.md`, site).href, markdown)
      record[lang] = {
        title: entry.title,
        summary: entry.summary,
        who: entry.who,
        editions: entry.editions.length ? entry.editions : EDITIONS,
        where: entry.where.map(({ text, path }) => ({ label: text, path })),
        keywords: entry.keywords,
        features: entry.features,
        related: entry.related,
        translated: !entry.untranslated,
        markdown,
      }
    }
    index.pages.push(record)
  }
  for (const lang of LANGUAGES) {
    const directory = lang === 'en' ? 'guide/' : `${lang}/guide/`
    // Keep /guide/ and /fr/guide/ usable for readers as well as clients
    // requesting the machine index explicitly at /guide/index.json.
    const label = escapeHtml(STRINGS[lang].guide)
    outputs.set(new URL(`${directory}index.html`, site).href, `<!doctype html>
<html lang="${lang}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta http-equiv="refresh" content="0;url=../docs.html#guides">
  <link rel="canonical" href="${ORIGIN}${lang === 'en' ? '' : lang + '/'}docs.html">
  <title>${label} · Sillage</title>
</head>
<body><a href="../docs.html#guides">${label}</a></body>
</html>
`)
    outputs.set(new URL(`${directory}search.json`, site).href, `[\n${searchIndex(context, lang)}\n]\n`)
  }
  outputs.set(new URL('guide/index.json', site).href, `${JSON.stringify(index, null, 1)}\n`)
  outputs.set(new URL('llms.txt', site).href, llms(index))
  outputs.set(new URL('llms-full.txt', site).href, llmsFull(index))
  for (const [href, html] of await docsPages(index)) outputs.set(href, html)
  const sitemapUrl = new URL('sitemap.xml', site)
  outputs.set(sitemapUrl.href, sitemap(await readFile(sitemapUrl, 'utf8'), index))
  // The docs pages and the sitemap must carry their regions: a missing one is an error too.
  return errors.size ? null : outputs
}

async function generatedFiles() {
  const files = []
  for (const directory of ['guide/', ...LANGUAGES.filter((lang) => lang !== 'en').map((lang) => `${lang}/guide/`)]) {
    const url = new URL(directory, site)
    if (!existsSync(url)) continue
    for (const name of await readdir(url)) files.push(new URL(name, url).href)
  }
  return files
}

const relative = (href) => href.slice(root.href.length)

if (mode === 'index') {
  const index = JSON.parse(await readFile(new URL('guide/index.json', site), 'utf8'))
  for (const [href, html] of await docsPages(index)) {
    await writeFile(new URL(href), html)
    console.log(`Filled the guide index in ${relative(href)}`)
  }
} else if (mode === 'stamp') {
  const slug = args[args.indexOf('--stamp') + 1]
  const english = readPage('en', slug)
  const lang = 'fr'
  const url = new URL(`${lang}/${slug}.md`, guideSources)
  if (!english || !existsSync(url)) {
    console.error(`docs/guide/en/${slug}.md and docs/guide/${lang}/${slug}.md must both exist`)
    process.exit(1)
  }
  const text = readFileSync(url, 'utf8')
  const stamp = `source: ${sha(english.text)}`
  const next = /^source: .*$/m.test(text.split('\n---')[0]) ? text.replace(/^source: .*$/m, stamp) : text.replace(/^---\n/, `---\n${stamp}\n`)
  await writeFile(url, next)
  console.log(`docs/guide/${lang}/${slug}.md now matches the English source`)
} else {
  const outputs = await build()
  if (mode !== 'lint') for (const warning of warnings) console.warn(`warning: ${warning}`)
  if (!outputs && mode !== 'lint') {
    for (const error of errors) console.error(`error: ${error}`)
    console.error(`${errors.size} error(s): nothing written`)
    process.exit(1)
  }
  if (mode === 'lint') {
    const pages = args.slice(args.indexOf('--lint') + 1).filter((arg) => !arg.startsWith('--'))
    const mine = (message) => !pages.length || pages.some((page) => message.includes(`/${page}.md`))
    const shown = [...errors].filter(mine)
    for (const warning of [...warnings].filter(mine)) console.warn(`warning: ${warning}`)
    for (const error of shown) console.error(`error: ${error}`)
    console.log(shown.length ? `${shown.length} error(s)` : 'No errors')
    process.exit(shown.length ? 1 : 0)
  }
  if (mode === 'check') {
    const stale = []
    for (const [href, content] of outputs) {
      const current = existsSync(new URL(href)) ? await readFile(new URL(href), 'utf8') : null
      if (current !== content) stale.push(relative(href))
    }
    for (const href of await generatedFiles()) if (!outputs.has(href)) stale.push(`${relative(href)} (no longer produced)`)
    if (stale.length) console.error(`Out of date, run node scripts/site-guide.mjs:\n  ${stale.join('\n  ')}`)
    if (warnings.size) console.error(`${warnings.size} translation warning(s) above`)
    process.exit(stale.length || warnings.size ? 1 : 0)
  }
  for (const href of await generatedFiles()) if (!outputs.has(href)) await rm(new URL(href))
  let written = 0
  for (const [href, content] of outputs) {
    const url = new URL(href)
    await mkdir(new URL('./', url), { recursive: true })
    const current = existsSync(url) ? await readFile(url, 'utf8') : null
    if (current === content) continue
    await writeFile(url, content)
    written++
  }
  const count = (await readSections()).order.length
  console.log(`Guide: ${count} pages in ${LANGUAGES.length} languages, ${written} file(s) written`)
}
