import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdir, mkdtemp, rm, unlink, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import { conversations, openDatabase, projects, users } from '../packages/db/src/index.ts'
import { conversationOutputsRoot, ensureConversationOutputsDir } from '../apps/server/src/conversations/outputs.ts'
import { EventLog } from '../apps/server/src/events/event-log.ts'
import { MessageFileStore } from '../apps/server/src/mockups/store.ts'
import { unnoticedTurn } from './wall-turn.mjs'

// HTML mockups in the thread, on the demo database with the real server, journal and frames: the
// options of one answer share a card, an open menu or tooltip is never cut, an edited file leaves
// the earlier message as it was, the page reaches neither Sillage nor the network, and the choice
// or the picked element lands in the composer. No CDN here: the check must pass offline.
const root = fileURLToPath(new URL('../', import.meta.url))
const serverDir = join(root, 'apps/server')
const webDir = join(root, 'apps/web')
const scratch = await mkdtemp(join(tmpdir(), 'sillage-mockups-ui-'))
const shots = process.env.SHOTS
const children = []
let browser

async function freePort() {
  const server = createServer().listen(0, '127.0.0.1')
  await once(server, 'listening')
  const port = server.address().port
  await new Promise((resolve) => server.close(resolve))
  return port
}

function run(args, cwd, env) {
  const child = spawn(process.execPath, args, { cwd, env, stdio: 'pipe' })
  children.push(child)
  child.diagnostics = ''
  for (const stream of [child.stdout, child.stderr]) stream.on('data', (chunk) => { child.diagnostics = (child.diagnostics + chunk).slice(-6000) })
  return child
}

async function ready(url, child) {
  for (let i = 0; i < 200; i++) {
    if (child.exitCode !== null) throw new Error(child.diagnostics)
    if (await fetch(url).then((response) => response.ok).catch(() => false)) return
    await delay(100)
  }
  throw new Error(`Fixture did not start: ${child.diagnostics}`)
}

const page = (head, body) => `<!doctype html><html><head><meta charset="utf-8">${head}</head><body>${body}</body></html>`
const THEMED = '<meta name="color-scheme" content="light dark">'
const PAGES = {
  plain: page('', '<button id="b">Publier</button>'),
  menu: page(`${THEMED}<style>.w{position:relative;display:inline-block}.m{position:absolute;top:100%;left:0;width:200px;height:220px;display:none;background:#888}.o .m{display:block}.t{position:absolute;bottom:100%;left:0;width:120px;height:32px;opacity:0;transition:opacity .15s;background:#555}.w:hover .t{opacity:1}:root.dark{--seen:dark}@media (prefers-color-scheme:dark){:root{--media:dark}}</style>`,
    '<div class="w" id="w"><button id="b" class="cta">Menu</button><div class="m" id="m"></div><div class="t" id="t">Aide</div></div><script>b.onclick=()=>w.classList.toggle("o")</script>'),
  list: page(THEMED, '<div id="list" style="height:90px;overflow:auto"><div style="height:2000px">long</div></div>'),
  screen: page(`${THEMED}<style>body{min-height:100vh;display:grid;place-items:center}</style>`, '<button id="b">Centré</button>'),
  tall: page(THEMED, '<div style="height:1500px">haut</div>'),
  probe: page('', `<p id="b">sonde</p><a id="leave" href="/settings">partir</a><script>
    const r={};const no=(k)=>()=>{r[k]='refused'};const yes=(k)=>()=>{r[k]='reached'}
    try{r.cookie=document.cookie}catch{r.cookie='refused'}
    try{r.storage=localStorage.length}catch{r.storage='refused'}
    try{r.parent=parent.document.title}catch{r.parent='refused'}
    window.done=Promise.all(['/api/auth/me','https://example.com/'].map((u)=>fetch(u,{mode:'no-cors'}).then(yes(u),no(u)))).then(()=>new Promise((end)=>{const i=new Image();i.onload=()=>{yes('img')();end()};i.onerror=()=>{no('img')();end()};i.src='/favicon.svg'})).then(()=>r)
  </script>`),
}

/** The threads, written through the real journal so that each answer takes its copies. */
async function seedThreads(dataDir) {
  const { db, sqlite } = openDatabase(join(dataDir, 'sillage.db'))
  const project = db.select().from(projects).all()[0]
  const user = db.select().from(users).all().find((row) => row.username === 'alex')
  const now = Date.now()
  const start = (title) => {
    const id = randomUUID()
    db.insert(conversations).values({ id, projectId: project.id, userId: user.id, title, agent: 'claude', config: JSON.stringify({ agent: 'claude', model: 'claude-sonnet-5', effort: 'medium', permissionMode: 'manual', additionalDirectories: [], mcpServers: [], sillageMcp: true, strictMcp: false }), status: 'idle', createdAt: now, updatedAt: now }).run()
    return { id, outputs: ensureConversationOutputsDir(conversationOutputsRoot(dataDir), id) }
  }
  const { id, outputs } = start('Maquettes')
  for (const [name, html] of Object.entries(PAGES)) await writeFile(join(outputs, `${name}.html`), html)
  await writeFile(join(outputs, 'gone.html'), PAGES.plain)
  const log = new EventLog(db)
  const mockups = new MessageFileStore(db, dataDir)
  log.subscribeAll((entry) => mockups.observe(entry))
  let count = 0
  const say = (role, text, thread = id) => log.append(thread, { type: 'message.completed', messageId: `m${++count}`, role, blocks: [{ type: 'text', text }], parentToolCallId: null })
  const show = (label, name) => `![${label}](<${join(outputs, `${name}.html`)}>)`
  say('user', `Montre-moi ${show('un exemple', 'plain')}`)
  say('assistant', `Trois pistes.\n\n${show('Piste A', 'plain')}\n${show('Piste B', 'menu')}\n\n${show('Piste C', 'list')}\n\nÀ toi.`)
  // The agent reworks an option in the same file, then deletes another.
  await writeFile(join(outputs, 'plain.html'), PAGES.plain.replace('Publier', 'Envoyer'))
  say('assistant', `Corrigée.\n\n${show('Piste A bis', 'plain')}`)
  say('assistant', `Suite.\n\n${show('Plein écran', 'screen')}\n\nPuis\n\n${show('Haute', 'tall')}\n\nEt\n\n${show('Sonde', 'probe')}`)
  await unlink(join(outputs, 'gone.html'))
  say('assistant', `Perdue.\n\n${show('Perdue', 'gone')}`)
  // Seen on the wall: a screenshot, a mockup to choose between two, and words after both.
  const delivery = start('Livraison')
  await writeFile(join(delivery.outputs, 'page.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="700"><rect width="1200" height="700" fill="#7b61ff"/></svg>')
  for (const name of ['plain', 'large']) await writeFile(join(delivery.outputs, `${name}.html`), PAGES.plain)
  say('user', 'Où en est la page ?', delivery.id)
  say('assistant', `La page :\n\n![Page](<${join(delivery.outputs, 'page.svg')}>)\n\nSon bouton :\n\n![Bouton](<${join(delivery.outputs, 'plain.html')}>)\n![Bouton large](<${join(delivery.outputs, 'large.html')}>)\n\nÀ toi.`, delivery.id)
  sqlite.close()
  return { projectId: project.id, id, delivery: delivery.id }
}

try {
  const [apiPort, webPort] = await Promise.all([freePort(), freePort()])
  const home = join(scratch, 'home')
  await mkdir(home)
  // An empty home: no agent account can be reached from this instance.
  const env = { ...process.env, HOME: home, SILLAGE_PORT: String(apiPort), SILLAGE_HOST: '127.0.0.1', SILLAGE_CONFIG: join(scratch, 'config.toml'), SILLAGE_DATA_DIR: join(scratch, 'data'), SILLAGE_WEB_ROOT: join(scratch, 'web') }
  for (const name of ['SILLAGE_INSTALL_DIR', 'SILLAGE_UPDATE_CHANNEL', 'SILLAGE_PROCESS_ORIGIN']) delete env[name]
  await writeFile(env.SILLAGE_CONFIG, '[agents.claude]\nenabled = false\n[agents.codex]\nenabled = false\n')
  const seed = run(['--import', 'tsx', 'src/cli/demo-seed.ts'], serverDir, { ...env, GIT_AUTHOR_NAME: 'Demo', GIT_AUTHOR_EMAIL: 'demo@example.com', GIT_COMMITTER_NAME: 'Demo', GIT_COMMITTER_EMAIL: 'demo@example.com' })
  assert.equal((await once(seed, 'exit'))[0], 0, seed.diagnostics)
  const thread = await seedThreads(env.SILLAGE_DATA_DIR)
  const server = run(['--import', 'tsx', 'src/main.ts'], serverDir, env)
  const vite = run([join(webDir, 'node_modules/vite/bin/vite.js'), '--host', '127.0.0.1', '--port', String(webPort), '--strictPort'], webDir, env)
  const base = `http://127.0.0.1:${webPort}`
  await Promise.all([ready(`http://127.0.0.1:${apiPort}/api/health`, server), ready(base, vite)])

  browser = await chromium.launch({ channel: 'chromium', chromiumSandbox: true })
  for (const width of [1440, 390]) {
    const phone = width < 700
    const context = await browser.newContext({ viewport: { width, height: 900 }, hasTouch: phone, isMobile: phone, locale: 'fr-FR' })
    assert.ok((await context.request.post(`${base}/api/auth/login`, { data: { username: 'alex', password: 'sillage-demo' } })).ok())
    // On a clean commit the build carries its release's version, and the post-update window would cover the thread.
    assert.ok((await context.request.patch(`${base}/api/me/settings`, { data: { whatsNew: { lastSeenVersion: null, showAfterUpdate: false } } })).ok())
    const tab = await context.newPage()
    tab.setDefaultTimeout(15_000)
    const errors = []
    tab.on('pageerror', (error) => errors.push(error.message))
    await tab.goto(base)
    await tab.evaluate(() => { localStorage.setItem('sillage.locale', 'fr'); localStorage.setItem('sillage.theme', 'dark') })
    await tab.goto(`${base}/p/${thread.projectId}/c/${thread.id}`)
    const cards = tab.locator('[data-mockup-card]')
    await cards.nth(5).waitFor()
    // The user's own message shows no mockup.
    assert.equal(await cards.count(), 6)

    const card = (index) => cards.nth(index)
    const open = async (index) => {
      await card(index).scrollIntoViewIfNeeded()
      const frame = await (await card(index).locator('iframe').elementHandle()).contentFrame()
      await frame.waitForLoadState()
      return frame
    }
    const stage = (index) => card(index).locator('[data-mockup-stage]')
    const height = (index) => stage(index).evaluate((node) => node.clientHeight)
    const settled = async (index, check, what) => {
      for (let i = 0; i < 40; i++) { if (check(await height(index))) return; await delay(50) }
      assert.fail(`${what}: ${await height(index)}px`)
    }
    const press = (locator) => phone ? locator.tap() : locator.click()
    const button = (index, name) => card(index).getByRole('button', { name, exact: true })

    // One card for the three options; the first message keeps the first version of its file.
    await card(0).scrollIntoViewIfNeeded()
    await card(0).getByText('1/3').waitFor()
    let frame = await open(0)
    assert.equal(await frame.textContent('#b'), 'Publier')
    assert.equal(await (await open(1)).textContent('#b'), 'Envoyer')
    // A page that says nothing of themes was drawn for a white one.
    assert.equal(await card(0).locator('iframe').evaluate((node) => node.style.background), 'rgb(255, 255, 255)')
    await card(0).scrollIntoViewIfNeeded()

    await press(button(0, 'Piste suivante'))
    await card(0).getByText('2/3').waitFor()
    frame = await open(0)
    await button(0, 'Voir en clair').waitFor()
    assert.deepEqual(await frame.evaluate(() => [getComputedStyle(document.documentElement).getPropertyValue('--seen'), getComputedStyle(document.documentElement).getPropertyValue('--media')]), ['dark', 'dark'])
    const closed = await height(0)
    // Clicks, on the phone too: an emulated tap never becomes a click in an isolated frame.
    await frame.click('#b')
    await settled(0, (value) => value >= closed + 150, 'an open menu enlarges its frame')
    assert.ok(await frame.evaluate(() => m.getBoundingClientRect().bottom <= innerHeight), 'the menu is whole')
    // Tooltip above the button, shown by CSS alone.
    await delay(300)
    assert.ok(await frame.evaluate(() => t.getBoundingClientRect().top >= 0), 'the tooltip is whole')
    if (shots) await tab.screenshot({ path: join(shots, `maquette-menu-${width}.png`) })
    await frame.click('#b')
    await delay(500)
    assert.ok(await height(0) >= closed + 150, 'the room stays while the pointer is inside')
    await tab.mouse.move(5, 5, { steps: 12 })
    await settled(0, (value) => Math.abs(value - closed) <= 1, 'the room is given back')

    await press(button(0, 'Voir en clair'))
    await frame.waitForFunction(() => getComputedStyle(document.documentElement).getPropertyValue('--seen') !== 'dark')
    assert.equal(await frame.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--media')), '')
    // The page paints no background: in the other scheme than the thread's it stands on that scheme's plain page.
    const backdrop = () => card(0).locator('iframe').evaluate((node) => getComputedStyle(node).backgroundColor)
    assert.equal(await backdrop(), 'rgb(255, 255, 255)')
    await press(button(0, 'Voir en sombre'))
    assert.equal(await backdrop(), 'rgba(0, 0, 0, 0)')

    // The picked element and the choice are written in the composer, not sent.
    const composer = tab.locator('textarea').last()
    await press(button(0, 'Choisir un élément pour le message'))
    await frame.click('#b')
    await tab.waitForFunction(() => [...document.querySelectorAll('textarea')].some((field) => field.value.includes('Élément de la maquette « Piste B » (menu.html), un <button>')))
    assert.match(await composer.inputValue(), /sélecteur : `#b`/)
    assert.equal(await frame.evaluate(() => document.querySelector('#w').classList.contains('o')), false, 'picking does not click')
    await composer.fill('')
    await press(button(0, 'Je prends celle-ci'))
    await tab.waitForFunction(() => [...document.querySelectorAll('textarea')].some((field) => field.value === 'Je prends « Piste B » (menu.html).'))
    await composer.fill('')

    // A scrolling list counts for its own box, not for what it hides.
    await button(0, 'Piste suivante').focus()
    await tab.keyboard.press('ArrowRight')
    await card(0).getByText('3/3').waitFor()
    await open(0)
    await tab.mouse.move(5, 5, { steps: 12 })
    await settled(0, (value) => value < 220, 'a scrolling list')

    // Sized on the viewport: settles instead of growing without end. Taller than allowed: capped.
    await open(2)
    await delay(800)
    const first = await height(2)
    await delay(800)
    assert.equal(await height(2), first)
    assert.ok(first < 400, `a full-screen page stays small: ${first}px`)
    await open(3)
    await settled(3, (value) => value === 640, 'a tall page is capped')

    // Sealed off, and its links lead nowhere.
    frame = await open(4)
    const reach = await frame.evaluate(() => window.done)
    assert.deepEqual(reach, { cookie: 'refused', storage: 'refused', parent: 'refused', '/api/auth/me': 'refused', 'https://example.com/': 'refused', img: 'refused' })
    await frame.click('#leave')
    await delay(300)
    assert.equal(await frame.textContent('#b'), 'sonde')

    await card(5).scrollIntoViewIfNeeded()
    await card(5).getByText('n’existe plus').waitFor()

    // Phone width on a wide thread only; enlarged on both.
    // The lazy frame was off screen. Its picker appears beside the width button when the
    // frame is ready and can move that button between a pointer press and its release.
    await open(0)
    await button(0, 'Choisir un élément pour le message').waitFor()
    assert.equal(await button(0, 'Largeur téléphone').count(), phone ? 0 : 1)
    if (!phone) {
      await press(button(0, 'Largeur téléphone'))
      await button(0, 'Pleine largeur').waitFor()
      assert.equal(await card(0).locator('iframe').evaluate((node) => node.offsetWidth), 390)
      await press(button(0, 'Pleine largeur'))
      await button(0, 'Largeur téléphone').waitFor()
    }
    await press(button(0, 'Agrandir'))
    const enlarged = tab.locator('[data-mockup-enlarged]')
    await enlarged.locator('iframe').waitFor()
    assert.ok(await enlarged.locator('iframe').evaluate((node) => node.offsetHeight) > 600)
    if (shots) await tab.screenshot({ path: join(shots, `maquette-agrandie-${width}.png`) })
    await press(enlarged.getByRole('button', { name: 'Fermer', exact: true }))
    await enlarged.waitFor({ state: 'detached' })

    // The answer never sits under the thread's floating controls, whatever the scroll position.
    const answer = await button(0, 'Je prends celle-ci').boundingBox()
    for (const name of ['Tour précédent', 'Tour suivant', 'Revenir en bas']) {
      const control = await tab.getByRole('button', { name }).boundingBox().catch(() => null)
      if (control) assert.ok(answer.x + answer.width <= control.x || control.x + control.width <= answer.x, `${name} over the answer: ${JSON.stringify({ answer, control })}`)
    }

    assert.equal(await tab.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, 'no sideways scroll')

    // Its name opens the file in the panel. Attached, not visible: a panel that opens narrower
    // than the editor and tree need shows the tree first, for every file link of the thread.
    await press(button(0, 'Piste C'))
    await tab.locator('.cm-content').filter({ hasText: 'overflow:auto' }).waitFor({ state: 'attached' })

    // A wall tile shows the screenshot small and the mockup's frame alone, whose page is only loaded in
    // the conversation. Both grow with their message, and shrink back with it.
    await tab.goto(`${base}/wall?view=preset-recent`)
    // A phone starts with the list; the wall is behind its grid button.
    if (phone) await tab.locator('[data-activity-wall]').tap()
    const tile = tab.locator(`article.wall-tile[data-conversation-id="${thread.delivery}"]`)
    await tile.locator('[data-mockup-card]').waitFor()
    await tab.waitForFunction((id) => document.querySelector(`article[data-conversation-id="${id}"] img`)?.naturalWidth === 1200, thread.delivery)
    assert.ok(await tile.locator('img').evaluate((node) => node.offsetHeight > 20 && node.offsetHeight <= 140))
    // The choice between options is there, folded, whether or not some composer is on the screen.
    const folded = () => tile.locator('[data-mockup-stage], [data-mockup-footer]').evaluateAll((nodes) => nodes.map((node) => node.offsetHeight))
    assert.deepEqual(await folded(), [0, 0])
    assert.equal(await tab.locator('.wall-grid iframe').count(), 0)
    // Over the wall, or on a phone as a page of its own, whose screen it fills.
    const title = tile.locator('a.wall-tile-title')
    await (phone ? title.tap() : unnoticedTurn(tab, () => title.click()))
    if (phone) await tab.waitForURL((url) => url.pathname.endsWith(`/${thread.delivery}`))
    const front = tab.locator(phone ? '.app-main' : '.wall-session-content')
    await (await (await front.locator('iframe').elementHandle()).contentFrame()).waitForSelector('#b')
    // Its page unfolded and still: held at its start by the turn that follows, that motion would have the thread somewhere else.
    if (!phone) await tab.waitForFunction(() => {
      const stage = document.querySelector('.wall-session-content [data-mockup-stage]')
      return !document.querySelector('.wall-session-picture').firstChild && stage.clientHeight !== 132 && !stage.getAnimations().length
    })
    assert.ok(await front.locator('img').evaluate((node) => node.offsetHeight > 140))
    await front.getByRole('button', { name: 'Je prends celle-ci', exact: true }).waitFor()
    if (phone) {
      await tab.locator('[data-back]').tap()
      await tile.locator('[data-mockup-card]').waitFor()
    } else {
      assert.deepEqual(await folded(), [0, 0])
      await unnoticedTurn(tab, () => tab.keyboard.press('Escape'))
      await tab.locator('.wall-session-frame').waitFor({ state: 'detached' })
    }
    assert.deepEqual(await folded(), [0, 0])
    assert.deepEqual(errors, [])
    console.log(`Thread mockups: ${width}px OK`)
    await context.close()
  }
} finally {
  await browser?.close()
  for (const child of children) if (child.exitCode === null) { child.kill('SIGTERM'); await Promise.race([once(child, 'exit'), delay(5000)]) }
  await rm(scratch, { recursive: true, force: true })
}
