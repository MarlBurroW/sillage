import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import { articleFiles, readStory } from './site-devblog.mjs'

const root = new URL('../', import.meta.url)

const homeCard = {
  en: { title: 'Your coding agents,<br>in one workspace.', line: 'Open source · Desktop and Server', files: ['site/og.png', 'apps/web/public/og.png'] },
  fr: { title: 'Tes agents de code,<br>au même endroit.', line: 'Open source · Desktop et Server', files: ['site/og/fr/home.png'] },
}

/** Render the social card from the same local brand and product assets. The site and the app share the English one, so a link to either previews the same product. */
export async function renderSiteSocialImage(browser, language = 'en') {
  const card = homeCard[language]
  const [symbol, font, screenshot, lake] = await Promise.all([
    readFile(new URL('docs/brand/symbol.svg', root), 'utf8'),
    readFile(new URL('site/fonts/archivo-latin.woff2', root)),
    readFile(new URL('site/screenshots/hero-light.webp', root)),
    readFile(new URL('site/art/lake.svg', root)),
  ])
  const page = await browser.newPage({ viewport: { width: 1200, height: 630 }, deviceScaleFactor: 1 })
  try {
    await page.setContent(`<!doctype html><html lang="${language}"><head><style>
      @font-face { font-family: Archivo; src: url(data:font/woff2;base64,${font.toString('base64')}); font-weight: 100 900; font-stretch: 62% 125%; }
      * { box-sizing: border-box; }
      body { margin: 0; width: 1200px; height: 630px; overflow: hidden; background: #f7f9fd; color: #101e38; font-family: Archivo, sans-serif; }
      .brand { position: absolute; top: 52px; left: 64px; display: flex; align-items: center; gap: 12px; font-size: 30px; font-weight: 680; font-stretch: 112%; letter-spacing: -0.9px; }
      .brand svg { width: 42px; height: 42px; color: #354bd4; }
      .lake { position: absolute; right: -24px; top: 54px; width: 690px; mask-image: linear-gradient(90deg, transparent, #000 24%); }
      h1 { position: absolute; left: 64px; top: 146px; margin: 0; font-size: 64px; line-height: 1.03; letter-spacing: -2.35px; font-weight: 690; font-stretch: 102%; }
      p { position: absolute; left: 64px; top: 304px; margin: 0; font-size: 25px; color: #384b64; }
      .product { position: absolute; top: 398px; left: 64px; width: 680px; background: #fff; border: 1px solid #d3d9e3; border-radius: 12px; box-shadow: 0 24px 60px -18px #0c1a2b40; overflow: hidden; }
      .product img { display: block; width: 100%; }
    </style></head><body>
      <img class="lake" src="data:image/svg+xml;base64,${lake.toString('base64')}" alt="">
      <div class="brand">${symbol}<span>Sillage</span></div>
      <h1>${card.title}</h1>
      <p>${card.line}</p>
      <div class="product"><img src="data:image/webp;base64,${screenshot.toString('base64')}" alt=""></div>
    </body></html>`)
    await page.evaluate(() => document.fonts.ready)
    await page.evaluate(() => Promise.all([...document.images].map((image) => image.decode())))
    const image = await page.screenshot()
    await Promise.all(card.files.map(async (path) => {
      await mkdir(dirname(fileURLToPath(new URL(path, root))), { recursive: true })
      await writeFile(fileURLToPath(new URL(path, root)), image)
    }))
  } finally {
    await page.close()
  }
}

const posterThemes = {
  light: { paper: '#f7f9fd', ink: '#101e38', line: '#d3d9e3', wake: '#354bd4', foam: '#dfe4fb', shadow: '#0c1a2b40' },
  dark: { paper: '#081327', ink: '#e9eef6', line: '#223049', wake: '#a2baff', foam: '#1a2548', shadow: '#000c' },
}

// Still rows of water with one V-shaped wake, the site's motif, as SVG paths.
function posterWater(theme) {
  const tip = { x: 1500, y: 250 }
  const calm = []
  const stirred = []
  for (let rowY = 60; rowY < 1080; rowY += 20) {
    let previous = null
    for (let x = 0; x <= 1920; x += 10) {
      const behind = tip.x - x
      // Distance to the nearer arm of a V that opens at about 20 degrees.
      const arm = Math.abs(rowY - tip.y) - behind * 0.36
      // The envelope, not the height, decides the colour: a wave keeps it through its zero crossings.
      const height = behind > 0 ? 9 * Math.exp(-((arm / 30) ** 2)) * Math.min(1, behind / 90) * Math.exp(-behind / 1500) : 0
      const point = { x, y: rowY + height * Math.cos(arm / 11), lift: height }
      if (previous) {
        const segment = `M${previous.x} ${previous.y.toFixed(1)}L${point.x} ${point.y.toFixed(1)}`
        if (Math.max(previous.lift, point.lift) > 0.9) stirred.push(segment)
        else calm.push(segment)
      }
      previous = point
    }
  }
  return `<path d="${calm.join('')}" stroke="${theme.ink}" stroke-opacity=".08" stroke-width="1.5"/><path d="${stirred.join('')}" stroke="${theme.wake}" stroke-opacity=".7" stroke-width="2" stroke-linecap="round"/>`
}

/**
 * Render the film's still for the home page, one per theme: the brand on its
 * water with the real desktop and phone captures the film is about. A copy of the
 * dark one with a play pill goes to `docs/images` for the README.
 */
export async function renderFilmPosters(browser) {
  const [symbol, font] = await Promise.all([
    readFile(new URL('docs/brand/symbol.svg', root), 'utf8'),
    readFile(new URL('site/fonts/archivo-latin.woff2', root)),
  ])
  for (const [name, theme] of Object.entries(posterThemes)) {
    const [desktop, phone] = await Promise.all([
      readFile(new URL(`site/screenshots/hero-2x-${name}.webp`, root)),
      readFile(new URL(`site/screenshots/hero-mobile-2x-${name}.webp`, root)),
    ])
    const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 })
    try {
      await page.setContent(`<!doctype html><html lang="en"><head><style>
        @font-face { font-family: Archivo; src: url(data:font/woff2;base64,${font.toString('base64')}); font-weight: 100 900; font-stretch: 62% 125%; }
        body { margin: 0; width: 1920px; height: 1080px; overflow: hidden; background: radial-gradient(60% 80% at 80% 30%, ${theme.foam}, ${theme.paper} 75%); color: ${theme.ink}; font-family: Archivo, sans-serif; }
        .water { position: absolute; inset: 0; }
        .brand { position: absolute; left: 120px; top: 150px; display: flex; align-items: center; gap: 30px; font-size: 150px; font-weight: 640; font-stretch: 114%; letter-spacing: -5px; }
        .brand svg { width: 150px; height: 150px; color: ${theme.wake}; }
        .shot { position: absolute; border: 1px solid ${theme.line}; border-radius: 14px; overflow: hidden; box-shadow: 0 40px 90px -30px ${theme.shadow}; }
        .shot img { display: block; width: 100%; }
        .desktop { left: 120px; top: 470px; width: 1250px; }
        .phone { left: 1440px; top: 360px; width: 330px; border-radius: 22px; }
      </style></head><body>
        <svg class="water" viewBox="0 0 1920 1080" fill="none" aria-hidden="true">${posterWater(theme)}</svg>
        <div class="brand">${symbol}<span>Sillage</span></div>
        <div class="shot desktop"><img src="data:image/webp;base64,${desktop.toString('base64')}" alt=""></div>
        <div class="shot phone"><img src="data:image/webp;base64,${phone.toString('base64')}" alt=""></div>
      </body></html>`)
      await page.evaluate(() => document.fonts.ready)
      await page.evaluate(() => Promise.all([...document.images].map((image) => image.decode())))
      await page.screenshot({ path: fileURLToPath(new URL(`site/film/poster-${name}.jpg`, root)), type: 'jpeg', quality: 86 })
      // GitHub cannot play a repository video inline: the README shows the same still
      // with the play pill baked in, as a link to the film on the site. A themed
      // <picture> cannot sit inside a link there, so only the dark still is rendered.
      if (name === 'dark') {
        await page.evaluate((pill) => document.body.insertAdjacentHTML('beforeend', pill), `<div style="position: absolute; left: 124px; top: 338px; display: flex; align-items: center; gap: 18px; padding: 18px 34px 18px 22px; border-radius: 99px; background: ${theme.ink}; color: ${theme.paper}; font-size: 40px; font-weight: 600;">
          <svg viewBox="0 0 24 24" width="52" height="52" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"><circle cx="12" cy="12" r="9.2"/><path d="m10 8.4 5.6 3.6-5.6 3.6z" fill="currentColor" stroke="none"/></svg>Watch the film · 54 s</div>`)
        await page.screenshot({ path: fileURLToPath(new URL('docs/images/film-poster.jpg', root)), type: 'jpeg', quality: 86 })
      }
    } finally {
      await page.close()
    }
  }
}

/**
 * Render the narrated tour's still for the home page, one per theme: the brand on its water,
 * the developer who narrates it (his portrait, his name and a voice meter), and the wall of
 * sessions, the tour's own subject. No words that would need a translation: both languages
 * share it.
 */
export async function renderTourStills(browser) {
  const [symbol, font, portrait, lake] = await Promise.all([
    readFile(new URL('docs/brand/symbol.svg', root), 'utf8'),
    readFile(new URL('site/fonts/archivo-latin.woff2', root)),
    // The portrait and the spelling of the film's own opening card.
    readFile(new URL('docs/brand/narrator.jpg', root)),
    readFile(new URL('site/art/lake.svg', root)),
  ])
  // A voice meter at rest: bars of uneven height, mirrored around the middle one.
  const bars = [14, 26, 40, 22, 48, 30, 18, 30, 48, 22, 40, 26, 14]
  for (const [name, theme] of Object.entries(posterThemes)) {
    const wall = await readFile(new URL(`site/screenshots/wall-2x-${name}.webp`, root))
    const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 })
    try {
      await page.setContent(`<!doctype html><html lang="en"><head><style>
        @font-face { font-family: Archivo; src: url(data:font/woff2;base64,${font.toString('base64')}); font-weight: 100 900; font-stretch: 62% 125%; }
        body { margin: 0; width: 1920px; height: 1080px; overflow: hidden; background: radial-gradient(60% 80% at 80% 30%, ${theme.foam}, ${theme.paper} 75%); color: ${theme.ink}; font-family: Archivo, sans-serif; }
        .lake { position: absolute; top: -24px; right: 0; width: 1180px; mask-image: linear-gradient(90deg, transparent, #000 24%); }
        .brand { position: absolute; left: 120px; top: 118px; display: flex; align-items: center; gap: 26px; font-size: 124px; font-weight: 640; font-stretch: 114%; letter-spacing: -4px; }
        .brand svg { width: 124px; height: 124px; color: ${theme.wake}; }
        .voice { position: absolute; left: 120px; top: 318px; display: flex; align-items: center; gap: 26px; padding: 16px 40px 16px 16px; border: 1px solid ${theme.line}; border-radius: 99px; background: ${theme.paper}; box-shadow: 0 30px 70px -30px ${theme.shadow}; }
        .voice img { width: 112px; height: 112px; border-radius: 50%; box-shadow: 0 0 0 4px ${theme.wake}; }
        .voice strong { font-size: 46px; font-weight: 640; font-stretch: 110%; letter-spacing: -1px; }
        .meter { display: flex; align-items: center; gap: 7px; margin-left: 10px; }
        .meter i { width: 8px; border-radius: 8px; background: ${theme.wake}; }
        .shot { position: absolute; left: 120px; top: 610px; width: 1680px; border: 1px solid ${theme.line}; border-radius: 14px; overflow: hidden; box-shadow: 0 40px 90px -30px ${theme.shadow}; }
        .shot img { display: block; width: 100%; }
      </style></head><body>
        <img class="lake" src="data:image/svg+xml;base64,${lake.toString('base64')}${name === 'dark' ? '#wake-night' : ''}" alt="">
        <div class="brand">${symbol}<span>Sillage</span></div>
        <div class="voice"><img src="data:image/jpeg;base64,${portrait.toString('base64')}" alt=""><strong>MarlburroW</strong><span class="meter">${bars.map((h) => `<i style="height:${h}px"></i>`).join('')}</span></div>
        <div class="shot"><img src="data:image/webp;base64,${wall.toString('base64')}" alt=""></div>
      </body></html>`)
      await page.evaluate(() => document.fonts.ready)
      await page.evaluate(() => Promise.all([...document.images].map((image) => image.decode())))
      await page.screenshot({ path: fileURLToPath(new URL(`site/film/tour-${name}.jpg`, root)), type: 'jpeg', quality: 86 })
    } finally {
      await page.close()
    }
  }
}

/** Pages whose links deserve their own card rather than the product one. Static text only: no count that would go stale. */
const pageCards = {
  en: [
    ['changelog', 'Changelog', 'Every release of Sillage, newest first, with its notes.'],
    ['docs', 'Documentation', 'Getting started, then the guides for Desktop, Server and your agents.'],
    ['security', 'Security and privacy', 'What stays on your machine, what leaves it, and how to report a problem.'],
    ['download', 'Download Sillage', 'The desktop app for macOS, Windows and Linux, or a server you control.'],
    ['features', 'Features', 'Everything Sillage does, with the editions each feature works in.'],
    ['agents', 'Agents', 'Claude Code, Codex, OpenCode, Grok Build, Antigravity and GitHub Copilot, each through its own CLI.'],
  ],
  fr: [
    ['changelog', 'Nouveautés', 'Chaque version de Sillage, de la plus récente à la plus ancienne, avec ses notes.'],
    ['docs', 'Documentation', 'Pour démarrer, puis les guides de Desktop, de Server et de tes agents.'],
    ['security', 'Sécurité et confidentialité', 'Ce qui reste sur ta machine, ce qui en sort, et comment signaler un problème.'],
    ['download', 'Télécharger Sillage', 'L’app de bureau pour macOS, Windows et Linux, ou un serveur que tu contrôles.'],
    ['features', 'Fonctionnalités', 'Tout ce que fait Sillage, avec les éditions où chaque fonctionnalité marche.'],
    ['agents', 'Agents', 'Claude Code, Codex, OpenCode, Grok Build, Antigravity et GitHub Copilot, chacun par son propre CLI.'],
  ],
}

// Positions on the same sheet of diagrams used by the page introductions.
const slots = {
  features: ['left', 0], agents: ['right', 0],
  docs: ['left', 1], download: ['right', 1],
  changelog: ['left', 2], security: ['right', 2],
}

async function devblogCards(language) {
  const dir = language === 'en' ? '' : `${language}/`
  const index = await readFile(new URL(`site/${dir}devblog.html`, root), 'utf8')
  const latest = index.match(/<h2><a href="(devblog-[\w-]+\.html)"/)[1]
  const cards = []
  for (const { page } of await articleFiles()) {
    const { title, summary, cover } = await readStory(dir + page)
    const image = cover.match(/<img [^>]*src="([^"]+)"/)[1]
    const art = await readFile(new URL(`site/${dir}${image}`, root))
    cards.push([page.slice(0, -5), title, summary, art])
    if (page === latest) cards.push(['devblog', 'Devblog', index.match(/<meta name="description" content="([^"]+)"/)[1], art])
  }
  return cards
}

export async function renderPageCards(browser, language = 'en', devblogOnly = false) {
  const folder = language === 'en' ? 'site/og/' : `site/og/${language}/`
  await mkdir(fileURLToPath(new URL(folder, root)), { recursive: true })
  const [symbol, font, signs, features] = await Promise.all([
    readFile(new URL('docs/brand/symbol.svg', root), 'utf8'),
    readFile(new URL('site/fonts/archivo-latin.woff2', root)),
    readFile(new URL('site/art/signs-light.svg', root)),
    readFile(new URL('site/features.html', root), 'utf8'),
  ])
  // The live pages put the needle and the selected agent on top of the sheet.
  // The share card represents all agents, so fly Sillage's own colours.
  const overlays = {
    features: features.match(/<svg class="page-trim"[^>]*>[\s\S]*?<\/svg>/)[0],
    agents: `<svg viewBox="0 0 600 400"><g transform="translate(250 148) rotate(-5 28 28)">${symbol.replace('<svg ', '<svg width="56" height="56" ')}</g></svg>`,
  }
  const theme = posterThemes.light
  const page = await browser.newPage({ viewport: { width: 1200, height: 630 }, deviceScaleFactor: 1 })
  try {
    const articles = await devblogCards(language)
    for (const [name, title, line, cover] of devblogOnly ? articles : [...pageCards[language], ...articles]) {
      const [side, row] = slots[name] ?? ['left', 0]
      await page.setContent(`<!doctype html><html lang="${language}"><head><style>
        @font-face { font-family: Archivo; src: url(data:font/woff2;base64,${font.toString('base64')}); font-weight: 100 900; font-stretch: 62% 125%; }
        body { margin: 0; width: 1200px; height: 630px; overflow: hidden; background: ${theme.paper}; color: ${theme.ink}; font-family: Archivo, sans-serif; }
        .diagram { position: absolute; right: 12px; top: 115px; width: 570px; height: 380px; --art: url(data:image/svg+xml;base64,${signs.toString('base64')});
          background: var(--art) ${side} ${60 + row * 20}% / 200% 600% no-repeat, var(--art) ${side} ${row * 20}% / 200% 600% no-repeat;
          mask-image: linear-gradient(90deg, transparent, #000 16% 85%, transparent); }
        .brand { position: absolute; top: 52px; left: 64px; display: flex; align-items: center; gap: 12px; font-size: 30px; font-weight: 680; font-stretch: 112%; letter-spacing: -0.9px; }
        .diagram { --wake: ${theme.wake}; --surface: white; color: white; }
        ${cover ? `.diagram { background: url(data:image/svg+xml;base64,${cover.toString('base64')}) center / contain no-repeat; }` : ''}
        .bearing { transform: rotate(31deg); transform-origin: 410px 263px; }
        .brand svg { width: 42px; height: 42px; color: ${theme.wake}; }
        /* Title and line stack, so a title on two lines pushes the line down instead of covering it. */
        .copy { position: absolute; left: 64px; top: 0; bottom: 0; width: 545px; display: flex; flex-direction: column; justify-content: center; gap: 26px; }
        h1 { margin: 0; font-size: ${title.length > 30 ? 55 : title.length > 12 ? 66 : 78}px; line-height: 1; letter-spacing: -2.4px; font-weight: 680; font-stretch: 100%; text-wrap: balance; }
        p { margin: 0; font-size: 27px; line-height: 1.3; color: #47566b; }
        small { position: absolute; left: 64px; bottom: 52px; font-size: 22px; color: #47566b; }
      </style></head><body>
        <div class="diagram">${overlays[name] || ''}</div>
        <div class="brand">${symbol}<span>Sillage</span></div>
        <div class="copy"><h1>${title}</h1><p>${line}</p></div>
        <small>usesillage.dev</small>
      </body></html>`)
      await page.evaluate(() => document.fonts.ready)
      await page.screenshot({ path: fileURLToPath(new URL(`${folder}${name}.png`, root)) })
    }
  } finally {
    await page.close()
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const devblogOnly = process.argv.includes('--devblog')
  const browser = await chromium.launch({ chromiumSandbox: true })
  try {
    for (const language of ['en', 'fr']) {
      if (!devblogOnly) await renderSiteSocialImage(browser, language)
      await renderPageCards(browser, language, devblogOnly)
    }
    if (!devblogOnly) {
      await renderFilmPosters(browser)
      await renderTourStills(browser)
    }
  } finally {
    await browser.close()
  }
}
