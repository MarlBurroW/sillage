import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { chromium } from 'playwright'
import { KEYBOARD, measureKeyboard } from './checks/frame/keyboard.mjs'
import { measureLists, LISTS } from './checks/frame/lists.mjs'
import { drawn, openSite, settle, visit } from './checks/frame/site.mjs'
import { measureAccounts, measureFirstSend, prepareStarts, STARTS } from './checks/frame/starts.mjs'
import { measureTurn, prepareTurn } from './checks/frame/turn.mjs'
import { measureWindows, prepareWindows } from './checks/frame/windows.mjs'
import { DEMO_LOGIN } from './checks/harness.mjs'
import { comparePhone } from './checks/phone-same.mjs'
import { startScenes } from './checks/scenes/index.mjs'
import { deskScreens } from './checks/scenes/screens.mjs'
import { CLAUDE } from './checks/scenes/store.mjs'

/**
 * The frame of every page on larger screens, measured on an instance in the middle of its work
 * (checks/scenes). Fourteen measures, each naming the screen, the element, what is expected and what
 * the page has:
 *
 *   1 lines      the bar ends at 53, the strip at 97, the title starts at the page's edge + 60 (+ 92
 *                with the column folded), the last key is centred at 26 from the right; ±0.5 px
 *   2 room       nothing of a bar, strip, row or foot goes out of it, wraps or stands over its neighbour
 *   3 title      one `h1`, and the browser's tab starts with it
 *   4 primary    one main action at most
 *   5 controls   every control is 28 or 36 high, 36 or 44 under a finger
 *   6 turn       through a whole turn with a request, the thread keeps its height and nothing moves
 *   7 send       at the first message the composer slides from the middle to its place, in one direction
 *   8 accounts   with one, two and three accounts, every limit is in sight and the composer never moves
 *   9 windows    the keyboard goes to the first field, then back; Escape never loses what was typed
 *  10 lists      refused, then awaited for 3 s, then empty: the page says each, and never « None » too soon
 *  11 stops      Tab: 1 skip link, 1 rail, 5 for the column (7 with archives and its grip), 3 for the bar
 *  12 rest       5 s later, nothing moves on the page
 *  13 phone      the phone as an earlier build drew it, to the pixel (`phone` in the table)
 *  14 keyboard   a try or a save that fails, a strip that moves: the keyboard never falls off the page
 *
 * HONOURED says which of them each screen keeps today. One that is listed and does not hold fails the
 * check. Whoever rebuilds a page adds its numbers here once they hold, and never takes one away: a
 * page that needs another drawing needs another measure. A screen without a line fails too, so that a
 * new route is thought of.
 *
 *   pnpm test:desk-frame                            what is listed, on every screen: a few minutes
 *   pnpm test:desk-frame --route board,settings-*   every measure on these screens, listed or not
 *   pnpm test:desk-frame --only 1,2,windows         these measures
 *   pnpm test:desk-frame --all                      everything, everywhere, and the lines to write here
 *   pnpm test:desk-frame --part 2/3                 a third of the screens
 *
 * `--base <url>` looks at an instance that runs already (alex / sillage-demo, seeded by
 * checks/scenes) in place of one of its own; `--phone-before <folder>` is the earlier web build of
 * measure 13, which is skipped without it, and `--dist <folder>` the build that instance serves.
 */

const HONOURED = {
  phone: [13],
  home: [],
  draft: [4, 11],
  'draft-card': [4, 11],
  conversation: [4, 11],
  'conversation-failed': [4, 11],
  'request-permission': [4, 11],
  'request-question': [4, 11],
  running: [4, 11],
  'discussion-draft': [4, 11, 12],
  'discussion-files': [4, 5, 9, 11, 12],
  'personal-memory': [1, 2, 3, 4, 5, 9, 10, 11, 12, 14],
  'project-new': [4, 5, 11],
  project: [4, 5, 11],
  worktrees: [4, 5, 9, 11],
  board: [4, 9, 11],
  card: [9, 11],
  'project-automations': [4, 5, 9, 11],
  schedule: [4, 5, 9, 11],
  'schedule-check': [4, 5, 9, 11],
  webhook: [4, 5, 9, 11],
  'webhook-runs': [4, 5, 9, 11],
  automations: [4, 5, 9, 11, 12],
  'project-pulls': [4, 5, 10, 11],
  pulls: [4, 5, 11, 12],
  pull: [4, 9, 11, 12],
  activity: [4, 11],
  notifications: [4, 5, 11, 12],
  notification: [4, 5, 9, 11, 12],
  decisions: [4, 5, 11],
  services: [4, 5, 9, 11, 12],
  resources: [4, 5, 9, 11],
  consumption: [4, 5, 11, 12],
  benchmarks: [4, 9, 11],
  'benchmark-new': [4, 9, 11],
  benchmark: [4, 9, 11],
  skill: [4, 5, 9, 11, 12],
  'browser-profile': [4, 11],
  'project-instructions': [4, 9, 11],
  'project-memory': [4, 5, 9, 11],
  'project-skills': [4, 5, 9, 11],
  'project-mcp': [4, 5, 9, 11],
  'project-browsers': [4, 5, 9, 11],
  'project-agents': [4, 5, 11],
  'project-pullrequests': [4, 5, 11],
  'settings-acp-agent-maison': [1, 2, 3, 4, 5, 9, 11, 12],
  'settings-acp-kimi-cli': [1, 2, 3, 4, 5, 9, 11, 12],
  'settings-compte': [1, 2, 3, 4, 5, 11, 12],
  'settings-general': [1, 2, 3, 4, 5, 9, 11, 12],
  'settings-apparence': [1, 2, 3, 4, 5, 11],
  'settings-fonctionnalites': [1, 2, 3, 4, 11, 12],
  'settings-veille': [1, 2, 3, 4, 9, 11, 12],
  'settings-sons': [1, 2, 3, 4, 5, 11, 12],
  'settings-radio': [1, 2, 3, 4, 5, 11, 12],
  'settings-navigateur': [1, 2, 3, 4, 5, 9, 11, 12],
  'settings-navigateurs-sillage': [1, 2, 3, 4, 5, 9, 11, 12],
  'settings-notifications': [1, 2, 3, 4, 5, 11, 12],
  'settings-claude': [1, 2, 3, 4, 5, 11, 12],
  'settings-codex': [1, 2, 3, 4, 5, 11, 12],
  'settings-opencode': [1, 2, 3, 4, 5, 11, 12],
  'settings-grok': [1, 2, 3, 4, 5, 11, 12],
  'settings-antigravity': [1, 2, 3, 4, 5, 11, 12],
  'settings-copilot': [1, 2, 3, 4, 5, 11, 12],
  'settings-other-agents': [1, 2, 3, 4, 5, 9, 11, 12],
  'settings-limites': [1, 2, 3, 4, 5, 11, 12],
  'settings-mcp': [1, 2, 3, 4, 5, 9, 11, 12],
  'settings-consignes': [1, 2, 3, 4, 11, 12],
  'settings-skills': [1, 2, 3, 4, 5, 9, 11, 12],
  'settings-api': [1, 2, 3, 4, 9, 11, 12],
  'settings-git': [1, 2, 3, 4, 5, 9, 11, 12],
  'settings-secrets': [1, 2, 3, 4, 5, 9, 11, 12],
  'settings-voix': [1, 2, 3, 4, 5, 9, 11, 12],
  'settings-archivage': [1, 2, 3, 4, 11, 12],
  'settings-stockage': [1, 2, 3, 4, 5, 11, 12],
  'settings-sessions': [1, 2, 3, 4, 5, 11, 12],
  'settings-fichiers': [1, 2, 3, 4, 5, 11, 12],
  'settings-apercus': [1, 2, 3, 4, 5, 11, 12],
  'settings-outils-agents': [1, 2, 3, 4, 5, 11, 12],
  'settings-comptes': [1, 2, 3, 4, 5, 9, 11, 12],
  'settings-a-propos': [1, 2, 3, 4, 5, 11, 12],
  'settings-notes-de-version': [1, 2, 3, 4, 5, 11, 12],
  'not-found': [1, 2, 3, 4, 5, 11],
  'design-foundations': [1, 2, 3, 5, 11],
  'design-bars': [1, 2, 3, 5, 11, 14],
  'design-lists': [1, 2, 3, 4, 5, 11],
  'design-forms': [1, 2, 3, 4, 5, 11, 14],
  'design-states': [1, 2, 3, 4, 5, 11],
  'design-layers': [1, 2, 3, 4, 5, 9, 11],
  'design-column': [1, 2, 3, 4, 5],
}

const NUMBERS = { lines: 1, room: 2, title: 3, primary: 4, controls: 5, turn: 6, send: 7, accounts: 8, windows: 9, lists: 10, stops: 11, rest: 12, phone: 13, keyboard: 14 }
const NAMES = Object.fromEntries(Object.entries(NUMBERS).map(([name, number]) => [number, name]))
/** Read in one look, at every size. */
const LOOKS = ['lines', 'room', 'title', 'primary', 'controls']
const SIZES = [[1512, 982], [1366, 768], [1920, 1080], [1180, 820]]
const TOUCH = [820, 1180]

const args = process.argv.slice(2)
const option = (name, or = null) => { const at = args.indexOf(name); return at < 0 ? or : args[at + 1] }
const listed = (value) => value?.split(',').map((one) => one.trim()).filter(Boolean) ?? null
const routes = listed(option('--route'))
const only = listed(option('--only'))?.map((one) => NAMES[one] ?? one)
for (const one of only ?? []) if (!NUMBERS[one]) throw new Error(`No measure « ${one} »: ${Object.keys(NUMBERS).join(', ')}`)
const everything = args.includes('--all') || Boolean(routes)
const [part, parts] = (option('--part') ?? '1/1').split('/').map(Number)
const WORKERS = Number(option('--jobs', '4'))
const started = Date.now()
const since = () => `${Math.round((Date.now() - started) / 1000)} s`

const matches = (name) => !routes || routes.some((one) => (one.endsWith('*') ? name.startsWith(one.slice(0, -1)) : name === one))
const honours = (name) => new Set((HONOURED[name] ?? []).map((number) => NAMES[number]))
const wants = (name, measure) => (!only || only.includes(measure)) && (everything || honours(name).has(measure))

/** screen → measure → what does not hold; an empty list is a measure kept, `null` one with nothing to look at. */
const results = new Map()
const note = (screen, measure, misses, where = null) => {
  const known = results.get(screen) ?? results.set(screen, new Map()).get(screen)
  if (!misses) { if (!known.has(measure)) known.set(measure, null); return }
  const kept = known.get(measure) ?? known.set(measure, []).get(measure)
  for (const { place = where, ...miss } of misses) {
    const same = kept.find((one) => one.at === miss.at && one.expected === miss.expected)
    if (same) { if (place && !same.where.includes(place)) same.where.push(place) } else kept.push({ ...miss, where: place ? [place] : [] })
  }
}

/** On a loaded machine Chromium itself crashes now and then, whatever it was showing. */
const LOST = /has been closed|has crashed/

/**
 * As many at a time as there are workers; each has contexts of its own, for what a page keeps in the
 * browser. What a crash of the browser interrupted is done again, once, in another.
 */
async function each(measure, items, work, workers = WORKERS) {
  const left = [...items]
  await Promise.all(Array.from({ length: Math.min(workers, left.length) }, async () => {
    const own = {}
    while (left.length) {
      const item = left.shift()
      await work(item, own).catch((error) => {
        if (!LOST.test(error.message)) throw error
        for (const key of Object.keys(own)) delete own[key]
        return work(item, own)
      }).catch((error) => note(item.name, measure, [{ at: 'the check itself', expected: 'an answer from the page', found: error.message.split('\n')[0] }]))
    }
    await own.close?.().catch(() => {})
  }))
}

const look = (page, names) => page.evaluate((names) => Object.fromEntries(names.map((name) => [name, window.__frame[name]()])), names)

/** Tab from the very top of the document, until the content of the page. */
async function measureStops(page) {
  await page.evaluate(() => {
    const top = document.createElement('button')
    document.body.prepend(top)
    top.focus()
    top.remove()
  })
  const count = { skip: 0, rail: 0, column: 0, bar: 0 }
  const said = { skip: [], rail: [], column: [], bar: [] }
  let kept = false
  const seen = new Set()
  for (let press = 0; press < 40; press += 1) {
    await page.keyboard.press('Tab')
    const stop = await page.evaluate(() => window.__frame.stop())
    if (!stop || stop.zone === 'content' || seen.has(stop.key)) break
    seen.add(stop.key)
    count[stop.zone] += 1
    said[stop.zone].push(stop.at)
    kept ||= stop.archives
  }
  const most = 6 + (kept ? 1 : 0)
  const misses = []
  const say = (at, expected, zone) => misses.push({ at, expected, found: `${count[zone]}: ${said[zone].slice(0, 9).join(', ') || 'none'}` })
  if (count.skip !== 1) say('skip link', '1 Tab stop', 'skip')
  if (count.rail !== 1) say('rail', '1 Tab stop', 'rail')
  if (count.column > most) say('column', `${most} Tab stops at most, its grip included`, 'column')
  if (count.bar > 3) say('bar and strip', '3 Tab stops at most', 'bar')
  return misses
}

async function measureLooks(site, screens) {
  await each('lines', screens, async (screen, own) => {
    own.mouse ??= await (await site.context()).newPage()
    own.touch ??= await (await site.context({ width: TOUCH[0], height: TOUCH[1], touch: true })).newPage()
    own.close = () => Promise.all([own.mouse.context().close(), own.touch.context().close()])
    const names = LOOKS.filter((name) => wants(screen.name, name))
    const page = own.mouse
    await page.setViewportSize({ width: SIZES[0][0], height: SIZES[0][1] })
    await visit(page, screen.path)
    if (wants(screen.name, 'stops')) note(screen.name, 'stops', await measureStops(page))
    if (!names.length) return
    const column = () => page.evaluate(() => Boolean(document.querySelector('.nav-column')?.checkVisibility()))
    let open = await column()
    const foldable = open
    const read = async (where) => { for (const [name, misses] of Object.entries(await look(page, names))) note(screen.name, name, misses, where) }
    for (const [width, height] of SIZES) {
      await page.setViewportSize({ width, height })
      await drawn(page)
      await read(`${width}×${height}${foldable && !open ? ' folded' : ''}`)
      if (!foldable) continue
      await page.keyboard.press('Control+b')
      await drawn(page)
      open = await column()
      await read(`${width}×${height}${open ? '' : ' folded'}`)
    }
    if (foldable && !open) { await page.keyboard.press('Control+b'); await drawn(page) }
    await visit(own.touch, screen.path)
    for (const [name, misses] of Object.entries(await look(own.touch, names))) note(screen.name, name, misses, `${TOUCH.join('×')} touch`)
  })
}

/** Many pages at once: each only has to be left alone. */
async function measureRest(site, screens) {
  await each('rest', screens, async (screen, own) => {
    own.context ??= await site.context({ still: false })
    own.close = () => own.context.close()
    const page = await own.context.newPage()
    await visit(page, screen.path)
    await delay(5000)
    note(screen.name, 'rest', await page.evaluate(() => window.__frame.motion()))
    await page.close()
  }, 8)
}

async function run(site, { before, after }) {
  const all = await deskScreens(site.get)
  const known = all.filter(({ name }) => matches(name))
  if (routes && !known.length && !routes.includes('phone')) throw new Error(`No screen called ${routes.join(', ')}: ${all.map(({ name }) => name).join(', ')}`)
  const screens = known.filter((_, index) => index % parts === part - 1)
  const having = (measure) => screens.filter(({ name }) => wants(name, measure))
  const say = (what) => console.log(`${what} (${since()})`)

  const looked = screens.filter(({ name }) => [...LOOKS, 'stops'].some((measure) => wants(name, measure)))
  if (looked.length) { await measureLooks(site, looked); say(`the frame of ${looked.length} screens at ${SIZES.length + 1} sizes`) }

  const rested = having('rest')
  if (rested.length) { await measureRest(site, rested); say(`${rested.length} pages left alone`) }

  const pressed = having('windows')
  if (pressed.length) {
    let count = 0
    await each('windows', pressed, async (screen, own) => {
      if (!own.page) {
        const context = await site.context({ writes: false })
        await prepareWindows(context)
        own.page = await context.newPage()
        own.close = () => context.close()
      }
      const { misses, windows } = await measureWindows(own.page, screen, { log: args.includes('--verbose') ? console.log : undefined })
      count += windows.length
      note(screen.name, 'windows', windows.length ? misses : null)
    })
    say(`${count} windows opened from ${pressed.length} screens`)
  }

  const refused = having('lists').filter(({ name }) => LISTS[name])
  if (refused.length) {
    await each('lists', refused, async (screen, own) => {
      own.context ??= await site.context({ writes: false })
      own.close = () => own.context.close()
      const page = await own.context.newPage()
      note(screen.name, 'lists', await measureLists(page, screen))
      await page.close()
    })
    say(`${refused.length} lists refused, awaited and emptied`)
  }

  const kept = having('keyboard').filter(({ name }) => KEYBOARD(name))
  if (kept.length) {
    await each('keyboard', kept, async (screen, own) => {
      own.context ??= await site.context({ writes: false })
      own.close = () => own.context.close()
      const page = await own.context.newPage()
      note(screen.name, 'keyboard', await measureKeyboard(page, screen))
      await page.close()
    })
    say(`${kept.length} pages used without a pointer while something fails`)
  }

  const starts = screens.filter(({ name }) => STARTS.includes(name))
  await each('accounts', starts.filter(({ name }) => wants(name, 'accounts')), async (screen) => {
    const context = await site.context()
    await prepareStarts(context)
    note(screen.name, 'accounts', await measureAccounts(await context.newPage(), screen, site))
    await context.close()
    say(`the accounts of ${screen.name}`)
  })
  // One after the other: what they start would slow each other's frames down.
  await each('send', starts.filter(({ name }) => wants(name, 'send')), async (screen) => {
    const context = await site.context({ still: false })
    await prepareStarts(context)
    note(screen.name, 'send', await measureFirstSend(await context.newPage(), screen, { cleanUp: (id) => site.send('DELETE', `/api/conversations/${id}`).catch(() => {}) }))
    await context.close()
    say(`the first message of ${screen.name}`)
  }, 1)
  await each('turn', screens.filter(({ name }) => name === 'conversation' && wants(name, 'turn')), async (screen) => {
    const context = await site.context({ still: false })
    await prepareTurn(context)
    note(screen.name, 'turn', await measureTurn(await context.newPage(), { ...site, config: CLAUDE }))
    await context.close()
    say('a whole turn')
  }, 1)

  if (matches('phone') && wants('phone', 'phone') && part === 1) {
    if (before && after) {
      await each('phone', [{ name: 'phone' }], async () => {
        const out = await mkdtemp(join(tmpdir(), 'sillage-desk-phone-'))
        const { compared, differing } = await comparePhone({ browser: await site.browser(), base: site.base, before, after, out, login: DEMO_LOGIN, sheets: !args.includes('--no-sheets') })
        note('phone', 'phone', differing.map(({ screen, where, pixels, file }) => ({ at: screen, expected: `as before (${where})`, found: pixels === null ? file : `${pixels} px differ, ${file}` })))
        if (!differing.length) await rm(out, { recursive: true, force: true })
        say(`${compared} pictures of the phone`)
      }, 1)
    } else console.log('phone: skipped, no earlier build given (--phone-before)')
  }
  return all.map(({ name }) => name)
}

function report(names) {
  let failed = 0
  const complete = !routes && !only && parts === 1
  for (const [screen, measures] of results) {
    for (const [measure, misses] of measures) {
      const promised = honours(screen).has(measure)
      if (!misses?.length) { if (promised && misses === null) console.log(`?     ${screen}, ${measure}: listed, but there is nothing to look at`); continue }
      if (promised) failed += 1
      if (!promised && !everything) continue
      const shown = args.includes('--verbose') || routes ? misses : misses.slice(0, 4)
      for (const { at, expected, found, where } of shown) console.log(`${promised ? 'FAIL ' : 'to do'} ${screen}, ${NUMBERS[measure]} ${measure}: ${at}: expected ${expected}, found ${found}${where.length ? ` (${where.length > 2 ? `${where[0]} and ${where.length - 1} more` : where.join(', ')})` : ''}`)
      if (shown.length < misses.length) console.log(`        and ${misses.length - shown.length} more`)
    }
  }
  if (everything) {
    const ready = [...results].flatMap(([screen, measures]) => {
      const kept = [...measures].flatMap(([measure, misses]) => (misses?.length === 0 ? [NUMBERS[measure]] : []))
      const all = [...new Set([...HONOURED[screen] ?? [], ...kept])].toSorted((a, b) => a - b)
      return all.length > (HONOURED[screen]?.length ?? 0) ? [`  ${/^[\w]+$/.test(screen) ? screen : `'${screen}'`}: [${all.join(', ')}],`] : []
    })
    if (ready.length) console.log(`\nMore holds than HONOURED says. Its lines can now be:\n${ready.join('\n')}`)
  }
  if (complete) {
    const missing = names.filter((name) => !HONOURED[name])
    for (const name of missing) console.log(`FAIL  ${name} has no line in HONOURED: write one, empty if nothing holds yet`)
    // Remote access is a page of Sillage Desktop alone.
    const gone = Object.keys(HONOURED).filter((name) => !names.includes(name) && !['phone', 'settings-acces-distant'].includes(name))
    for (const name of gone) console.log(`FAIL  ${name} is in HONOURED and on no screen`)
    failed += missing.length + gone.length
  }
  const kept = [...results.values()].reduce((sum, measures) => sum + [...measures.values()].filter((misses) => misses?.length === 0).length, 0)
  console.log(`\n${results.size} screens, ${kept} measures kept, ${failed ? `${failed} listed that do not hold` : 'all that is listed holds'} (${since()})`)
  return failed
}

const before = option('--phone-before', process.env.SILLAGE_PHONE_BEFORE ?? null)
const given = option('--base')
let folder = null
let stack = null
let last = null
let launching = null
const browser = () => {
  if (last?.isConnected()) return last
  launching ??= chromium.launch({ channel: 'chromium', chromiumSandbox: true }).then((made) => { last = made; return made }).finally(() => { launching = null })
  return launching
}
try {
  if (!given) {
    folder = await mkdtemp(join(tmpdir(), 'sillage-desk-frame-'))
    ;({ stack } = await startScenes({ folder, web: 'build' }))
    last = stack.browser
    console.log(`an instance in the middle of its work (${since()})`)
  }
  const site = { browser, ...openSite({ browser, base: given ?? stack.base, login: DEMO_LOGIN }) }
  const names = await run(site, { before, after: option('--dist', stack && join(stack.data, 'web')) })
  process.exitCode = report(names) ? 1 : 0
} finally {
  if (last !== stack?.browser) await last?.close()
  await stack?.stop()
  if (folder) await rm(folder, { recursive: true, force: true })
}
