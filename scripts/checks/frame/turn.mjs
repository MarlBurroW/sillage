import { setTimeout as delay } from 'node:timers/promises'
import { settle, visit } from './site.mjs'

/**
 * A whole turn with a request in it, played by the scenes' Claude: nothing around the thread moves,
 * and the thread itself keeps its height from the first word to the last. One key may change: Send
 * says in words that the message leaves after the turn, on the edge it stands on.
 */

/** Runs in the page. */
function turnHelpers() {
  const scroller = () => document.querySelector('[data-thread-scroller]')
  let going = false
  let log = null
  const name = (node) => (node instanceof Element ? window.__frame.name(node) : 'text')
  window.__turn = {
    follow() {
      const place = scroller().getBoundingClientRect()
      log = { height: place.height, top: place.top, moves: [], shifts: [] }
      const from = performance.now()
      going = true
      let last = [place.height, place.top]
      const look = () => {
        const now = scroller()?.getBoundingClientRect()
        if (now && (Math.abs(now.height - last[0]) > 0.1 || Math.abs(now.top - last[1]) > 0.1)) {
          last = [now.height, now.top]
          log.moves.push([Math.round(performance.now() - from), now.height, now.top])
        }
        if (going) requestAnimationFrame(look)
      }
      look()
      const layout = new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) for (const { node, previousRect, currentRect } of entry.sources) {
          const element = node?.nodeType === 1 ? node : node?.parentElement
          if (element?.closest('.composer-go') && Math.abs(currentRect.right - previousRect.right) < 0.5 && currentRect.y === previousRect.y && currentRect.height === previousRect.height) continue
          const inside = Boolean(node && scroller()?.contains(node))
          log.shifts.push({ at: name(element), inside, by: [currentRect.x - previousRect.x, currentRect.y - previousRect.y, currentRect.width - previousRect.width, currentRect.height - previousRect.height].map(Math.round), time: Math.round(entry.startTime - from), value: entry.value })
        }
      })
      layout.observe({ type: 'layout-shift' })
      log.done = () => layout.disconnect()
    },
    stop() { going = false; log.done(); const { done, ...rest } = log; return rest },
  }
}
export async function prepareTurn(context) { await context.addInitScript(turnHelpers) }

export async function measureTurn(page, { send, get, config }) {
  const misses = []
  const say = (at, expected, found) => misses.push({ at, expected, found })
  const { projects = [] } = { projects: await get('/api/projects').then((read) => (Array.isArray(read) ? read : read?.projects)) }
  const project = projects.find(({ name }) => name === 'Nimbus') ?? projects[0]
  const made = await send('POST', `/api/projects/${project.id}/conversations`, { agent: 'claude', config, title: 'Tour mesuré', firstMessage: { clientMessageId: crypto.randomUUID(), text: 'court', attachments: [] } })
  const id = made.id ?? made.conversation?.id
  const status = async () => (await get(`/api/conversations/${id}`))?.conversation?.status ?? (await get(`/api/conversations/${id}`))?.status
  const until = async (wanted, most) => { const end = Date.now() + most; while (Date.now() < end) { if (await status() === wanted) return true; await delay(150) } return false }
  try {
    await until('idle', 15_000)
    await visit(page, `/p/${project.id}/c/${id}`)
    const field = page.locator('[data-composer-input]').first()
    await field.click()
    await page.evaluate(() => window.__turn.follow())
    await field.fill('permission')
    await field.press('Enter')
    if (!await until('awaiting_input', 20_000)) { say('turn', 'a request', `${await status()}`); return misses }
    await delay(700)
    const allow = page.locator('main').getByRole('button', { name: /^Autoriser/ }).first()
    await allow.click()
    await until('idle', 25_000)
    await delay(1200)
    await settle(page)
    const seen = await page.evaluate(() => window.__turn.stop())
    const heights = seen.moves.map(([, height]) => height)
    const spread = heights.length ? Math.max(seen.height, ...heights) - Math.min(seen.height, ...heights) : 0
    if (spread > 0.1) say('thread', 'its height changes by 0 px', `${Math.round(spread * 10) / 10} px, ${seen.moves.length} times (${seen.moves.slice(0, 3).map(([time, height]) => `${Math.round(height)} at ${time} ms`).join(', ')})`)
    const told = new Set()
    for (const shift of seen.shifts.filter(({ inside }) => !inside)) {
      if (told.has(shift.at)) continue
      told.add(shift.at)
      say(shift.at, 'does not move during a turn', `by ${shift.by.slice(0, 2).join(', ')} px, size ${shift.by.slice(2).join(', ')}, after ${shift.time} ms`)
    }
    return misses
  } finally {
    await send('DELETE', `/api/conversations/${id}`).catch(() => {})
  }
}
