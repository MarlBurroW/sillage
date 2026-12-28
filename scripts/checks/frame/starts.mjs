import { setTimeout as delay } from 'node:timers/promises'
import { drawn, settle, visit } from './site.mjs'

/**
 * The pages where a conversation starts: the field in the middle, which slides to its place at the
 * first message, and the accounts under it, all their limits in sight.
 */
export const STARTS = ['home', 'draft', 'draft-card', 'discussion-draft']

const COMPOSER = '[data-composer-input]'
const HELD = /\/(?:c|discussions)\/([0-9a-f-]{36})/
/** The CLIs as a page names them. An agent added by hand has no limits: the composer still must not move for it. */
const CLIS = { claude: /^Claude/, codex: /^Codex/, opencode: /^OpenCode/, grok: /^Grok/, antigravity: /^(Antigravity|Gemini)/, copilot: /Copilot/ }

/** Runs in the page: the composer's box, whatever it is drawn with. */
function startHelpers() {
  const composer = () => { const field = document.querySelector('[data-composer-input]'); return field?.closest('.sg-composer-frame, [data-composer]') ?? field }
  const top = () => composer()?.getBoundingClientRect().top ?? null
  let going = false
  window.__start = {
    top,
    /** Its top at each frame from now on. */
    follow() {
      const seen = []
      const from = performance.now()
      going = true
      const look = () => {
        const at = top()
        if (at !== null) seen.push([Math.round(performance.now() - from), at])
        if (going) requestAnimationFrame(look)
      }
      look()
      window.__seen = seen
    },
    stop() { going = false; return window.__seen },
    /** The choices of every group, by name; the check knows which are agents. */
    choices: () => [...document.querySelectorAll('main :is([role=radio], input[type=radio])')].filter((node) => node.checkVisibility() && !node.disabled && node.getAttribute('aria-disabled') !== 'true').map((node) => (node.getAttribute('aria-label') ?? node.innerText).trim()),
    choose(name) {
      const node = [...document.querySelectorAll('main :is([role=radio], input[type=radio])')].find((one) => (one.getAttribute('aria-label') ?? one.innerText).trim() === name)
      node?.click()
      return Boolean(node)
    },
    /**
     * Each percentage of an account, read as an eye does: shown, within the window, not cut, nothing
     * over it, and no tooltip needed. What is missing is given back.
     */
    unread(accounts) {
      const seen = (range) => [...range.getClientRects()].some((r) => {
        const over = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
        const holds = range.startContainer.parentElement
        return r.width > 0 && r.top >= 0 && r.bottom <= innerHeight && r.right <= innerWidth && over && (holds.contains(over) || over.contains(holds) && !over.matches('main, body'))
      })
      const cut = (node) => { for (let at = node; at && at.tagName !== 'MAIN'; at = at.parentElement) if (getComputedStyle(at).overflowX !== 'visible' && at.scrollWidth > at.clientWidth + 1) return true; return false }
      const missing = []
      const texts = []
      const walk = document.createTreeWalker(document.querySelector('main'), NodeFilter.SHOW_TEXT)
      while (walk.nextNode()) if (walk.currentNode.data.trim() && !walk.currentNode.parentElement.closest('[role=tooltip]')) texts.push(walk.currentNode)
      const taken = new Set()
      for (const { name, windows } of accounts) for (const percent of windows) {
        const wanted = new RegExp(`(^|\\D)${percent}\\s*%`)
        const found = texts.find((text) => {
          if (taken.has(text)) return false
          const holder = text.parentElement
          const said = holder.textContent.replace(/\u00a0/g, ' ')
          if (!wanted.test(said)) return false
          const range = document.createRange()
          range.selectNodeContents(text)
          return seen(range) && !cut(holder)
        })
        if (found) taken.add(found)
        else missing.push(`${name}: ${percent} %`)
      }
      return missing
    },
  }
}
export async function prepareStarts(context) { await context.addInitScript(startHelpers) }

/** The first message: the composer goes from the middle to its place in one movement. */
export async function measureFirstSend(page, screen, { cleanUp }) {
  const misses = []
  const say = (at, expected, found) => misses.push({ at, expected, found })
  await visit(page, screen.path)
  // Someone's conversation, opened in its place: nothing is sent to it, and nothing of it is deleted after.
  if (HELD.test(page.url())) return [{ at: screen.name, expected: 'a page where a conversation starts', found: 'one that exists already' }]
  const field = page.locator(COMPOSER).first()
  if (!await field.count()) return [{ at: screen.name, expected: 'a composer', found: 'none' }]
  await field.click()
  const rest = await page.evaluate(() => window.__start.top())
  const middle = await page.evaluate(() => innerHeight / 2)
  if (Math.abs(rest - middle) > 170) say('composer', 'in the middle of the page', `its top at ${Math.round(rest)} of ${middle * 2}`)
  await field.fill('court\nUne première ligne.\nUne deuxième.\nUne troisième.\nUne quatrième.\nUne cinquième.')
  await drawn(page)
  const grown = await page.evaluate(() => window.__start.top())
  if (Math.abs(grown - rest) > 0.5) say('composer', 'a message that grows does not move its top', `${Math.round((grown - rest) * 10) / 10} px`)
  await field.fill('court')
  await drawn(page)
  await page.evaluate(() => window.__start.follow())
  await field.press('Enter')
  await page.waitForURL(HELD, { timeout: 8000 }).catch(() => {})
  await delay(1500)
  const seen = await page.evaluate(() => window.__start.stop())
  await settle(page, { most: 9000 })
  const made = HELD.exec(page.url())?.[1]
  const place = await page.evaluate(() => window.__start.top())
  if (made) await cleanUp(made)
  if (!made) { say('first message', 'a conversation', page.url()); return misses }
  const last = seen.at(-1)
  const moves = seen.flatMap(([time, top], index) => (index && Math.abs(top - seen[index - 1][1]) > 0.1 ? [[time, top - seen[index - 1][1]]] : []))
  const back = moves.find(([, by]) => by < -0.5)
  if (back) say('composer', 'slides in one direction', `goes back by ${Math.round(-back[1])} px after ${back[0]} ms`)
  const jump = moves.find(([, by]) => by > (place - rest) * 0.6)
  if (jump) say('composer', 'slides to its place', `jumps by ${Math.round(jump[1])} px in one frame`)
  if (moves.length && moves.at(-1)[0] - moves[0][0] > 376) say('composer', 'there within 360 ms', `${moves.at(-1)[0] - moves[0][0]} ms`)
  if (Math.abs(last[1] - place) > 0.5) say('composer', `ends at ${Math.round(place * 10) / 10}`, `${Math.round(last[1] * 10) / 10}`)
  return misses
}

/** Of the accounts an instance has, the CLI's own sign-in and as many as asked. */
async function limited(page, count) {
  const at = (url) => /^\/api\/[a-z]+-accounts$/.test(url.pathname)
  const cut = async (route) => {
    const real = await route.fetch()
    const body = await real.json()
    return route.fulfill({ response: real, json: { ...body, accounts: (body.accounts ?? []).slice(0, count - 1) } })
  }
  await page.route(at, cut)
  return () => page.unroute(at, cut)
}

/** Every limit of every account in sight for one, two and three of them; the composer never moves. */
export async function measureAccounts(page, screen, { get }) {
  const misses = []
  let place = null
  const say = (at, expected, found) => misses.push({ at, expected, found, place })
  const added = ((await get('/api/acp-agents'))?.agents ?? []).map(({ name }) => name)
  const { agents: clis = [] } = await get('/api/agents') ?? {}
  const agentOf = (name) => Object.keys(CLIS).find((id) => CLIS[id].test(name)) ?? (added.includes(name) ? 'added' : null)
  for (const count of [1, 2, 3]) {
    const undo = await limited(page, count)
    place = `${count} account${count > 1 ? 's' : ''}`
    try {
      await visit(page, screen.path)
      if (HELD.test(page.url())) return [{ at: screen.name, expected: 'a page where a conversation starts', found: 'one that exists already' }]
      if (!await page.locator(COMPOSER).count()) return [{ at: screen.name, expected: 'a composer', found: 'none' }]
      const rest = await page.evaluate(() => window.__start.top())
      const pills = (await page.evaluate(() => window.__start.choices())).filter(agentOf)
      // Where the agent is one choice among others, its key opens the same list.
      const key = page.locator('main [data-agent-key]').first()
      const choose = async (name) => {
        if (pills.length) return page.evaluate((name) => window.__start.choose(name), name)
        await key.click()
        return page.locator('[role=menu], [role=listbox]').last().getByText(name, { exact: true }).click()
      }
      let names = pills
      if (!names.length && await key.count()) {
        await key.click()
        names = (await page.locator('[role^=menuitem], [role=option]').allInnerTexts()).map((text) => text.split('\n')[0].trim()).filter(agentOf)
        await page.keyboard.press('Escape')
      }
      if (!names.length) { say(screen.name, 'agents to choose from: radio buttons, or a key with data-agent-key', 'none'); return misses }
      for (const name of names) {
        await choose(name)
        await page.mouse.move(2, 2)
        await settle(page, { most: 3000 })
        const top = await page.evaluate(() => window.__start.top())
        if (Math.abs(top - rest) > 0.5) say(name, 'the composer where it was', `${Math.round((top - rest) * 10) / 10} px away`)
        const id = agentOf(name)
        if (id === 'added' || clis.find(({ agent }) => agent === id)?.installed === false) continue
        const more = ((await get(`/api/${id}-accounts`))?.accounts ?? []).slice(0, count - 1)
        const limits = await Promise.all([null, ...more].map(async (account) => {
          const usage = await get(`/api/agents/${id}/usage${account ? `?account=${account.id}` : ''}`)
          const windows = usage?.limitsAvailable ? usage.windows.filter(({ utilization }) => utilization !== null).map(({ utilization }) => Math.round(utilization * 100)) : []
          return { name: account?.label ?? 'the sign-in of the CLI', windows }
        }))
        const unread = await page.evaluate((limits) => window.__start.unread(limits), limits)
        if (unread.length) say(name, 'every limit of every account in sight', `${unread.join(', ')} missing`)
      }
    } finally { await undo() }
  }
  return misses
}
