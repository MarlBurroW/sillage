import { setTimeout as delay } from 'node:timers/promises'
import { settle, visit } from './site.mjs'

/**
 * What a page says of its list when it cannot have it, while it waits for it, and once there is
 * nothing in it. « None » is only true in the last case.
 */

/** The list each page is about, among all it asks for. */
export const LISTS = {
  'discussion-files': /\/api\/discussions\/workspaces$/,
  'personal-memory': /\/api\/me\/memory$/,
  worktrees: /\/api\/projects\/[^/]+\/worktrees(\/status)?$/,
  board: /\/api\/projects\/[^/]+\/cards$/,
  'project-automations': /\/api\/schedules$/,
  automations: /\/api\/schedules$/,
  'webhook-runs': /\/api\/schedules\/[^/]+\/(deliveries|runs)$/,
  'project-pulls': /\/api\/pull-requests\/open$/,
  pulls: /\/api\/pull-requests$/,
  activity: /\/api\/conversations$/,
  notifications: /\/api\/notifications$/,
  decisions: /\/api\/decisions$/,
  services: /\/api\/services$/,
  benchmarks: /\/api\/benchmarks$/,
  'project-memory': /\/api\/projects\/[^/]+\/memory$/,
  'project-skills': /\/api\/skill-library$/,
  'project-mcp': /\/api\/mcp\/servers$/,
  'project-browsers': /\/api\/browser-profiles$/,
  'settings-other-agents': /\/api\/acp-agents$/,
  'settings-navigateurs-sillage': /\/api\/browser-profiles$/,
  'settings-navigateur': /\/api\/user-browser\/devices$/,
  'settings-notifications': /\/api\/push\/devices$/,
  'settings-mcp': /\/api\/mcp\/servers$/,
  'settings-skills': /\/api\/skill-library$/,
  'settings-api': /\/api\/tokens$/,
  'settings-git': /\/api\/git-credentials$/,
  'settings-secrets': /\/api\/secrets$/,
  'settings-comptes': /\/api\/users$/,
  'settings-veille': /\/api\/news$/,
  'settings-notes-de-version': /\/api\/system\/releases$/,
}

/** Where the list stands, when the page opens on something else. */
const STANDS = { 'settings-notifications': '/settings/notifications?section=devices' }
export const listPath = (screen) => STANDS[screen.name] ?? screen.path

/** Where a page says that there is nothing without the words for it: each lane of an empty board offers its first card. */
const OFFERS = { board: '.board-empty' }

/** Whoever reads the accounts has one: that list never stands empty, and is only refused and awaited. */
const NEVER_EMPTY = new Set(['settings-comptes'])

/** The same answer with nothing in its lists, whatever GitHub refused to the server meanwhile (`checkError`): that is another sentence. */
const emptied = (answer) => (Array.isArray(answer) ? [] : Object.fromEntries(Object.entries(answer ?? {}).map(([key, value]) => [key, Array.isArray(value) ? [] : key === 'checkError' ? null : value])))

/** Runs in the page: what its content says. */
const reading = () => {
  const shown = (node) => node.checkVisibility({ visibilityProperty: true })
  const main = document.querySelector('.app-main > main')
  const none = []
  const texts = document.createTreeWalker(main, NodeFilter.SHOW_TEXT)
  while (texts.nextNode()) {
    const { data, parentElement } = texts.currentNode
    // The value of a control may well be « Aucune »: it is a choice, not a list.
    if (/^\s*(Aucune?s?|Pas encore|Pas de|Rien|Tu n’as)\b/i.test(data) && shown(parentElement) && !parentElement.closest('button, select, [role=combobox], [role=option], .sr-only')) none.push(data.trim().slice(0, 50))
  }
  return {
    none,
    alert: [...main.querySelectorAll('[role=alert]')].filter((node) => shown(node) && node.textContent.trim()).map((node) => ({ said: node.textContent.trim().slice(0, 60), retry: Boolean(node.querySelector('button')) })),
    coming: [...main.querySelectorAll('.desk-bones, .sg-thread-loading, [data-page-loading], [aria-busy=true], [role=status]')].some(shown),
  }
}

export async function measureLists(page, screen) {
  const wanted = LISTS[screen.name]
  if (!wanted) return null
  const path = listPath(screen)
  const misses = []
  const say = (at, expected, found) => misses.push({ at, expected, found })
  let mode = 'fail'
  let asked = 0
  let delivered = false
  const answer = async (route) => {
    if (route.request().method() !== 'GET') return route.fallback()
    asked += 1
    if (mode === 'fail') return route.fulfill({ status: 500, json: { error: { code: 'internal', message: 'Le serveur a rencontré une erreur.' } } })
    const real = await route.fetch()
    const body = emptied(await real.json())
    if (mode === 'wait') await delay(3000)
    return route.fulfill({ response: real, json: body }).then(() => { delivered = true }).catch(() => {})
  }
  const at = (url) => wanted.test(url.pathname)
  await page.route(at, answer)
  try {
    await visit(page, path, { coming: false })
    // On a busy machine a page is quiet for a moment between its code and its first question.
    let until = Date.now() + 3000
    while (!asked && Date.now() < until) await delay(50)
    if (!asked) return [{ at: `${wanted}`, expected: 'the page asks for its list', found: 'it did not' }]
    // One more try by itself, then the page says so.
    until = Date.now() + 5000
    let seen
    do { await delay(120); seen = await page.evaluate(reading) } while (!seen.alert.length && Date.now() < until)
    if (seen.none.length) say('refused with 500', 'no « None »', `« ${seen.none[0]} »`)
    if (!seen.alert.length) say('refused with 500', 'a failure said in role=alert', 'none')
    else if (!seen.alert.some(({ retry }) => retry)) say(`« ${seen.alert[0].said} »`, 'a button to try again', 'none')

    mode = 'wait'
    await page.goto(path, { waitUntil: 'commit' })
    const start = Date.now()
    for (const moment of [900, 2200]) {
      await delay(Math.max(0, moment - (Date.now() - start)))
      const now = await page.evaluate(reading).catch(() => null)
      if (!now) continue
      if (now.none.length) { say(`waiting for ${moment} ms`, 'no « None »', `« ${now.none[0]} »`); break }
      if (now.alert.length) { say(`waiting for ${moment} ms`, 'no failure', `« ${now.alert[0].said} »`); break }
      if (!now.coming) { say(`waiting for ${moment} ms`, 'bones, in place of what comes', 'nothing'); break }
    }
    if (NEVER_EMPTY.has(screen.name)) return misses
    // The delay starts after the real request. A slow page can still be waiting
    // for the answer when the time measured from navigation has already elapsed.
    until = start + 12_000
    while (!delivered && Date.now() < until) await delay(50)
    if (!delivered) {
      say('empty', 'the list receives the empty answer', 'no answer delivered')
      return misses
    }
    await settle(page, { most: 4000 })
    const end = await page.evaluate(reading)
    if (end.alert.length) say('empty', 'no failure', `« ${end.alert[0].said} »`)
    else if (OFFERS[screen.name] ? !await page.locator(OFFERS[screen.name]).count() : !end.none.length) say('empty', 'the page says there is none', 'it does not')
    return misses
  } finally {
    await page.unroute(at, answer)
  }
}
