// Author one English fragment per release. The translation build wraps it in
// the site's real navigation and derives the index and feed in each language.
import { readFile, readdir, writeFile } from 'node:fs/promises'

const site = new URL('../site/', import.meta.url)
const folder = new URL('./site-devblog/', import.meta.url)
const origin = 'https://usesillage.dev/'
const read = (file) => readFile(new URL(file, site), 'utf8')
const check = process.argv.includes('--check')

export async function articleFiles() {
  const files = await readdir(folder)
  return files.filter((file) => /^v\d+\.\d+\.\d+\.html$/.test(file)).map((file) => {
    const tag = file.slice(0, -5)
    return { file, tag, page: `devblog-${tag.replaceAll('.', '-')}.html` }
  })
}

async function emit(file, html) {
  if (!check) return writeFile(new URL(file, site), html)
  const current = await read(file).catch(() => '')
  if (current !== html) throw new Error(`site/${file} is stale. Run node scripts/site-i18n.mjs`)
}

function field(html, pattern) {
  const match = html.match(pattern)
  if (!match) throw new Error(`Missing devblog field: ${pattern}`)
  return match[1]
}

export async function buildArticles() {
  const index = await read('devblog.html')
  const pages = []
  for (const { file, tag, page } of await articleFiles()) {
    const source = await readFile(new URL(file, folder), 'utf8')
    const header = field(source, /<header>([\s\S]+?)<\/header>/)
    const { title, summary, cover } = storyFields(header)
    const date = field(header, /<time datetime="([\d-]+)">/)
    const body = source.slice(source.indexOf('</header>') + '</header>'.length).trim()
    const time = field(header, /(<time [^>]+>.+?<\/time>)/)
    const chapters = [...body.matchAll(/<section id="([\w-]+)">\s*<h2>([^<]+)<\/h2>/g)]
    const links = chapters.map(([, id, text]) => `<li><a href="#${id}">${text}</a></li>`).join('')
    const main = `<main id="main">
    <article class="devblog-article wrap">
      <header class="devblog-feature">
        <div>
          <a class="link" href="devblog.html">All articles</a>
          <div class="devblog-meta"><span>${tag}</span>${time}</div>
          <h1>${title}</h1>
          <p class="lede">${summary}</p>
        </div>
        ${cover.replaceAll('\n', '\n      ')}
      </header>
      <div class="devblog-reading">
        <aside>
          <nav data-devblog-toc aria-label="In this article">
            <ul>${links}</ul>
          </nav>
          <a class="link" href="changelog.html#${tag}">Release notes</a>
        </aside>
        <div class="devblog-prose">
          ${body.replaceAll('\n', '\n          ').replaceAll(/ +\n/g, '\n')}
          <div class="devblog-end"><a class="link" href="changelog.html#${tag}">Full release notes</a><a class="link" href="download.html">Get Sillage</a></div>
        </div>
      </div>
    </article>
  </main>`
    const dialog = body.includes('data-zoom')
      ? '\n' + field(await read('agents.html'), /(  <dialog class="zoom-dialog"[\s\S]*?<\/dialog>)/) : ''
    const content = index
      .replace('<!doctype html>', `<!doctype html>\n<!-- Generated from scripts/site-devblog/${file} by scripts/site-i18n.mjs -->`)
      .replace(/<title>.*?<\/title>/, () => `<title>${title} · Sillage ${tag}</title>`)
      .replace(/(<meta (?:name="description"|property="og:description") content=")[^"]+/g, (_, open) => open + summary.replaceAll('"', '&quot;'))
      .replace('<meta property="og:title" content="Devblog">', () => `<meta property="og:title" content="${title.replaceAll('"', '&quot;')}">`)
      .replace(/(<meta property="og:image:alt" content=")[^"]+/, (_, open) => open + field(cover, /<img [^>]*alt="([^"]+)"/))
      .replace('content="website"', 'content="article"')
      .replace('</head>', `  <meta property="article:published_time" content="${date}">\n</head>`)
      .replaceAll('/devblog.html"', `/${page}"`)
      .replace('og/devblog.png', `og/${page.replace('.html', '.png')}`)
      .replace(/<main id="main">[\s\S]*?<\/main>/, () => main + dialog)
    await emit(page, content)
    pages.push({ page, tag, date })
  }
  return pages.sort((a, b) => b.date.localeCompare(a.date) || b.tag.localeCompare(a.tag, 'en', { numeric: true }))
}

function storyFields(header) {
  return {
    title: field(header, /<h1>([^<]+)<\/h1>/),
    summary: field(header, /<p class="lede">([^<]+)<\/p>/),
    cover: field(header, /(<picture class="devblog-cover">[\s\S]*?<\/picture>)/),
  }
}

export async function readStory(file) {
  const header = field(await read(file), /<header class="devblog-feature">([\s\S]*?)<\/header>/)
  return { ...storyFields(header), meta: field(header, /(<div class="devblog-meta">.*?<\/div>)/) }
}

export async function buildDevblog(posts) {
  for (const language of ['en', 'fr']) {
    const dir = language === 'en' ? '' : 'fr/'
    const home = origin + dir
    const label = language === 'en' ? 'Read the article' : 'Lire l’article'
    const cards = []
    const entries = []
    for (const { page, tag, date } of posts) {
      const { title, summary, meta, cover } = await readStory(dir + page)
      const url = home + page
      cards.push(`      <article class="devblog-feature">
        <div>
          ${meta}
          <h2><a href="${page}">${title}</a></h2>
          <p class="lede">${summary}</p>
          <span class="devblog-read" aria-hidden="true">${label}<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12h17m-6-6 6 6-6 6"/></svg></span>
        </div>
        ${cards.length ? cover.replace('<img ', '<img loading="lazy" ') : cover}
      </article>`)
      entries.push(`  <entry>
    <id>${url}</id>
    <title>${title} · Sillage ${tag}</title>
    <link href="${url}"/>
    <updated>${date}T00:00:00Z</updated>
    <summary>${summary}</summary>
  </entry>`)
    }
    const index = dir + 'devblog.html'
    const template = await read(index)
    await emit(index, template.replace(/<!-- devblog:posts -->[\s\S]*?<!-- \/devblog:posts -->/, () =>
      `<!-- devblog:posts -->\n${cards.join('\n')}\n      <!-- /devblog:posts -->`))
    await emit(dir + 'devblog.atom', `<?xml version="1.0" encoding="utf-8"?>
<feed xmlns="http://www.w3.org/2005/Atom" xml:lang="${language}">
  <id>${home}devblog.html</id>
  <title>Sillage · Devblog</title>
  <author><name>MarlBurroW</name></author>
  <link href="${home}devblog.html"/>
  <link rel="self" href="${home}devblog.atom"/>
  <updated>${posts[0].date}T00:00:00Z</updated>
${entries.join('\n')}
</feed>
`)
  }

  const rows = ['devblog.html', ...posts.map(({ page }) => page)].flatMap((page) => {
    const alternates = `<xhtml:link rel="alternate" hreflang="en" href="${origin}${page}"/><xhtml:link rel="alternate" hreflang="fr" href="${origin}fr/${page}"/>`
    return ['', 'fr/'].map((dir) => `  <url><loc>${origin}${dir}${page}</loc>${alternates}</url>`)
  })
  const sitemap = await read('sitemap.xml')
  await emit('sitemap.xml', sitemap.replace(/<!-- devblog -->[\s\S]*?<!-- \/devblog -->/, `<!-- devblog -->\n${rows.join('\n')}\n  <!-- /devblog -->`))
}
