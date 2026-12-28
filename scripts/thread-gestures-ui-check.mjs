import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { startStack, t } from './checks/harness.mjs'

/**
 * The thread of the real conversation page under a finger, one case per way it used to move by
 * itself: a long seeded conversation read from the disposable server, live answers played into the
 * page's socket. Chromium's touch, fling included, stands for the iPhone's; its rubber band and
 * the way it survives a write do not, and only a real one shows them.
 *
 * THREAD_CASE='title,composer' plays those cases alone.
 */
const Database = createRequire(join(import.meta.dirname, '../apps/server/package.json'))('better-sqlite3')
const TURNS = 120
const THREAD = '[data-thread-scroller]'
const PROSE = 'The cache kept serving the last forecast, so the screen stayed useful offline. Its lifetime is now ten minutes and its age is visible, because a stale value without a date misleads more than an error. '

/** Appends a conversation of many turns to the demo project; returns its path and last event. */
function seedLongThread(stack) {
  const db = new Database(join(stack.data, 'data/sillage.db'))
  try {
    const project = db.prepare("SELECT id FROM projects WHERE name = 'Nimbus'").get()
    const model = db.prepare("SELECT * FROM conversations WHERE project_id = ? AND agent = 'claude' LIMIT 1").get(project.id)
    const id = randomUUID()
    const start = Date.now() - 3 * 3_600_000
    const write = db.prepare('INSERT INTO events (conversation_id, seq, ts, type, payload) VALUES (?, ?, ?, ?, ?)')
    let seq = 0
    const push = (event) => write.run(id, ++seq, start + seq * 1000, event.type, JSON.stringify(event))
    db.transaction(() => {
      const row = { ...model, id, title: 'Long thread', agent_session_id: randomUUID(), status: 'idle', turn_count: TURNS, schedule_id: null, worktree_id: null, card_id: null, topic_id: null, archived_at: null, created_at: start, updated_at: Date.now(), last_seq: 0, last_notable_seq: 0 }
      const columns = Object.keys(row)
      db.prepare(`INSERT INTO conversations (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`).run(...Object.values(row))
      push({ type: 'session.started', agent: 'claude', agentSessionId: row.agent_session_id, model: 'claude-opus-5-5', cwd: '/tmp', tools: ['Bash'] })
      for (let turn = 1; turn <= TURNS; turn++) {
        push({ type: 'message.completed', messageId: `u${turn}`, role: 'user', blocks: [{ type: 'text', text: `Turn ${turn}: how does the forecast behave offline?` }], parentToolCallId: null })
        push({ type: 'turn.started' })
        // More rows in the last turns than are mounted at first: some of a page wait out of sight.
        for (let n = turn > TURNS - 6 ? 30 : 1; n > 0; n--) {
          push({ type: 'message.completed', messageId: `a${turn}-${n}`, role: 'assistant', blocks: [{ type: 'text', text: PROSE.repeat(1 + (turn + n) % 3) }], parentToolCallId: null })
        }
        // Commands last, so that a group of them is what the reader finds at the end.
        for (const [n, output] of [[1, `${'ok\n'.repeat(60)}suite ${turn} passed`], [2, 'ok']]) {
          push({ type: 'tool.started', toolCallId: `t${turn}-${n}`, name: 'Bash', input: { command: `pnpm test ${n}`, description: 'Run the tests' }, parentToolCallId: null })
          push({ type: 'tool.completed', toolCallId: `t${turn}-${n}`, output, isError: false, durationMs: 400 })
        }
        push({ type: 'turn.completed', stopReason: 'success', outcome: 'completed', costUsd: 0, inputTokens: 1, outputTokens: 1 })
      }
      db.prepare('UPDATE conversations SET last_seq = ?, last_notable_seq = ? WHERE id = ?').run(seq, seq, id)
    })()
    return { id, path: `/p/${project.id}/c/${id}`, lastSeq: seq }
  } finally {
    db.close()
  }
}

/** Opens the conversation, at its end, on a phone or a desktop. */
async function open(stack, conversation, { phone = true } = {}) {
  const context = await stack.newContext(phone
    ? { viewport: { width: 440, height: 894 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 }
    : { viewport: { width: 1440, height: 900 } })
  await context.request.patch('/api/me/settings', { data: { whatsNew: { lastSeenVersion: null, showAfterUpdate: false } } })
  await context.addInitScript(() => {
    // The keyboard of iOS: the visual viewport shrinks, the page's does not.
    const vv = window.visualViewport
    const { get } = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(vv), 'height')
    let hidden = 0
    Object.defineProperty(vv, 'height', { get: () => get.call(vv) - hidden })
    window.keyboard = (px) => { hidden = px; vv.dispatchEvent(new Event('resize')) }
    // What React DevTools listens to: which components each commit ran, by name, once `drawn` is set.
    const last = new Map()
    const onCommitFiberRoot = (_, root) => {
      if (!window.drawn) return
      for (const waiting = [root.current]; waiting.length;) {
        const fiber = waiting.pop()
        // The bundler numbers a function named like the variable that holds it, as memo() makes them.
        const name = fiber.type?.name?.replace(/\d+$/, '')
        if (name in window.drawn && last.get(name) !== fiber) {
          if (last.has(name) && fiber.flags & 1) window.drawn[name]++
          last.set(name, fiber)
        }
        if (fiber.sibling) waiting.push(fiber.sibling)
        if (fiber.child) waiting.push(fiber.child)
      }
    }
    window.__REACT_DEVTOOLS_GLOBAL_HOOK__ = { renderers: new Map(), supportsFiber: true, inject: () => 1, onCommitFiberRoot, onCommitFiberUnmount() {} }
  })
  const page = await context.newPage()
  page.setDefaultTimeout(30_000)
  page.on('pageerror', (error) => stack.errors.push(error.message))
  let socket
  await page.routeWebSocket('**/api/ws', (route) => { socket = route; route.connectToServer() })
  await page.goto(conversation.path, { timeout: 120_000 })
  await page.waitForFunction((THREAD) => {
    const node = document.querySelector(THREAD)
    return node && node.scrollHeight > 3 * node.clientHeight && node.scrollHeight - node.clientHeight - node.scrollTop < 2 && !document.querySelector('.sg-conversation-width.opacity-0')
  }, THREAD, { timeout: 120_000 })
  await delay(900)
  const cdp = await context.newCDPSession(page)
  const touch = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: x === undefined ? [] : [{ x, y, id: 1 }] })

  let { lastSeq } = conversation
  const send = (event) => socket.send(JSON.stringify({ t: 'event', conversationId: conversation.id, seq: ++lastSeq, ts: Date.now(), event }))
  const status = (value) => socket.send(JSON.stringify({ t: 'status', conversationId: conversation.id, status: value, background: 0, loops: 0, warm: true, appliedConfig: null, lastNotableSeq: conversation.lastSeq, metrics: {} }))

  return {
    page, context, send, close: () => context.close(),
    distance: () => page.evaluate((THREAD) => { const n = document.querySelector(THREAD); return Math.round(n.scrollHeight - n.clientHeight - n.scrollTop) }, THREAD),
    top: () => page.evaluate((THREAD) => document.querySelector(THREAD).scrollTop, THREAD),
    /** One finger from one height to another; `lift: false` leaves it on the glass. */
    async drag(from, to, { ms = 240, hold = 0, lift = true, x = 220 } = {}) {
      const steps = Math.max(2, Math.round(ms / 16))
      await touch('touchStart', x, from)
      for (let i = 1; i <= steps; i++) { await touch('touchMove', x, from + (to - from) * i / steps); await delay(ms / steps) }
      if (hold) await delay(hold)
      if (lift) await touch('touchEnd')
    },
    press: (x, y) => touch('touchStart', x, y),
    lift: () => touch('touchEnd'),
    /** Positions drawn, one per frame, until the returned function is called. */
    async record() {
      await page.evaluate((THREAD) => {
        const node = document.querySelector(THREAD)
        const tops = window.tops = []
        const step = () => { if (window.tops !== tops) return; tops.push(node.scrollTop); requestAnimationFrame(step) }
        requestAnimationFrame(step)
      }, THREAD)
      return () => page.evaluate(() => { const { tops } = window; window.tops = null; return tops })
    },
    /** A live answer, a few words at a time; the returned function ends the turn. */
    answer({ every = 60 } = {}) {
      const messageId = `live-${lastSeq}`
      let text = ''
      status('running')
      send({ type: 'turn.started' })
      send({ type: 'message.started', messageId, role: 'assistant' })
      const timer = setInterval(() => {
        const at = text.length
        const piece = PROSE.repeat(2).slice(at % PROSE.length).slice(0, 24) + (at % 600 > 560 ? '\n\n' : '')
        text += piece
        send({ type: 'message.delta', messageId, text: piece, parentToolCallId: null })
      }, every)
      return async () => {
        clearInterval(timer)
        send({ type: 'message.completed', messageId, role: 'assistant', blocks: [{ type: 'text', text }], parentToolCallId: null })
        send({ type: 'turn.completed', stopReason: 'success', outcome: 'completed', costUsd: 0, inputTokens: 1, outputTokens: 1 })
        status('idle')
        await delay(300)
      }
    },
  }
}

const settled = async (thread) => {
  let before = NaN
  for (let i = 0; i < 40; i++) {
    const top = await thread.top()
    if (top === before) return top
    before = top
    await delay(100)
  }
  return before
}

/**
 * The row in the middle of the thread, and where it is drawn at every frame from then on. Read once
 * the frame is on screen: what the observers put back within it was never seen.
 */
const watchLine = (page) => page.evaluate((THREAD) => new Promise((resolve) => {
  const lines = window.lines = []
  const content = document.querySelector('.sg-conversation-content')
  let row
  // Rows that came in after the image are not on screen yet, nor is the scroll that makes up for them.
  let height = content.offsetHeight
  const sizes = new ResizeObserver(() => { height = content.offsetHeight })
  sizes.observe(content)
  const drawn = () => {
    if (window.lines !== lines) return sizes.disconnect()
    if (content.offsetHeight !== height) return void requestAnimationFrame(step)
    if (!row) {
      const box = document.querySelector(THREAD).getBoundingClientRect()
      row = document.elementFromPoint(box.left + 200, box.top + box.height / 2).closest('.sg-conversation-content > *')
      resolve()
    }
    lines.push(row.isConnected ? row.getBoundingClientRect().top : NaN)
    requestAnimationFrame(step)
  }
  const step = () => { const { port1, port2 } = new MessageChannel(); port1.onmessage = drawn; port2.postMessage(0) }
  requestAnimationFrame(step)
}), THREAD)
const lineMoved = async (page) => {
  const lines = await page.evaluate(() => { const { lines } = window; window.lines = null; return lines })
  return Math.max(...lines.map((top) => Number.isNaN(top) ? Infinity : Math.abs(top - lines[0])))
}

/** The first entry of the thread in view, by its place in the journal. */
const inView = (page) => page.evaluate((THREAD) => {
  const { top } = document.querySelector(THREAD).getBoundingClientRect()
  const row = [...document.querySelectorAll(`${THREAD} [data-seq]`)].find((node) => node.getBoundingClientRect().bottom > top + 4)
  return Number(row.dataset.seq)
}, THREAD)

const failures = []
const check = (name, ok, detail = '') => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${name} ${detail}`); if (!ok) failures.push(name) }
const stack = await startStack()
try {
  const conversation = seedLongThread(stack)
  const only = process.env.THREAD_CASE?.split(',')
  const run = async (name, options, body) => {
    if (only && !only.includes(name)) return
    const thread = await open(stack, conversation, options)
    try { await body(thread, name) } catch (error) { check(name, false, error.message.split('\n')[0]) } finally { await thread.close() }
  }

  await run('earlier activity', {}, async (thread, name) => {
    const { page } = thread
    const seen = { fetched: 0, mounted: 0 }
    // Pages answered, not asked: the next one is asked for as soon as the rows of this one are in.
    let pages = 0
    await page.route('**/thread?before=*', async (route) => { await delay(400); await route.continue() })
    page.on('requestfinished', (request) => { if (request.url().includes('/thread?before=')) pages++ })
    const rows = () => page.locator('.sg-conversation-content [data-seq]').count()
    for (let step = 0; step < 4; step++) {
      const [before, known] = [await rows(), pages]
      await page.evaluate((THREAD) => { document.querySelector(THREAD).scrollTop = 0 }, THREAD)
      await delay(60)
      await watchLine(page)
      // Someone faster than the server sees the button, which does the same.
      await page.evaluate(() => document.querySelector('.sg-conversation-content > button:not(:disabled)')?.click())
      for (let i = 0; i < 60 && await rows() === before; i++) await delay(50)
      const branch = pages > known ? 'fetched' : 'mounted'
      await delay(300)
      const moved = await lineMoved(page)
      seen[branch]++
      check(`${name}: the line being read stays when rows are ${branch}`, await rows() > before && moved < 2, `moved ${Math.round(moved)} px`)
    }
    check(`${name}: both ways of bringing rows were played`, seen.fetched > 0 && seen.mounted > 0, JSON.stringify(seen))
  })

  await run('going up', {}, async (thread, name) => {
    const { page } = thread
    let pages = 0
    page.on('request', (request) => { if (request.url().includes('/thread?before=')) pages++ })
    let reached = false
    let flings = 0
    for (; flings < 50 && pages < 2 && !reached; flings++) {
      await thread.drag(300, 700, { ms: 90 })
      await delay(450)
      reached = await thread.top() < 1
    }
    check(`${name}: earlier turns come by themselves`, pages > 1 && !reached, `${pages} pages in ${flings} flings, ${reached ? 'stopped at the first row' : 'never at the first row'}`)
  })

  await run('near the end', {}, async (thread, name) => {
    await thread.drag(400, 700, { hold: 150 })
    await settled(thread)
    const away = await thread.distance()
    const stop = await thread.record()
    // Down to sixty pixels from the end, and staying there.
    await thread.drag(560, 560 - (away - 60), { ms: 900, hold: 500, lift: false })
    const tops = await stop()
    const largest = Math.max(...tops.map((top, i) => i ? Math.abs(top - tops[i - 1]) : 0))
    const left = await thread.distance()
    check(`${name}: the end does not pull what the finger holds`, left > 40 && largest < 40, `${left} px left, steps up to ${Math.round(largest)} px`)
    await thread.lift()
  })

  await run('finger at rest', {}, async (thread, name) => {
    const stop = thread.answer()
    await delay(1500)
    await thread.press(220, 400)
    await delay(150)
    const before = await thread.top()
    await delay(1500)
    const moved = await thread.top() - before
    check(`${name}: a live answer waits for it`, Math.abs(moved) < 2, `moved ${Math.round(moved)} px`)
    await thread.lift()
    await delay(700)
    check(`${name}: and goes on once it lifts`, await thread.distance() < 60, `${await thread.distance()} px left`)
    await stop()
  })

  await run('composer', {}, async (thread, name) => {
    const field = thread.page.locator('textarea[data-composer-input]')
    await field.fill('one\ntwo\nthree\nfour\nfive\nsix\nseven')
    await delay(400)
    check(`${name}: growing, it leaves the end in view`, await thread.distance() < 2, `${await thread.distance()} px hidden`)
    await field.fill('')
    await delay(400)
    await field.focus()
    // A little above the end, where someone rereads the last lines before answering them.
    await thread.drag(400, 480, { hold: 150 })
    await settled(thread)
    const before = await thread.distance()
    await thread.page.evaluate(() => window.keyboard(336))
    await delay(700)
    const after = await thread.distance()
    check(`${name}: the keyboard pushes the lines above it up`, before > 30 && Math.abs(after - before) < 3, `${before} px from the end, then ${after}`)
  })

  // Allowing a command with the composer still open: it folds, the thread comes back by as much, and the answer goes on.
  await run('tap', {}, async (thread, name) => {
    const { page } = thread
    await page.locator('textarea[data-composer-input]').focus()
    await delay(500)
    await page.evaluate((THREAD) => {
      const [node, content] = [document.querySelector(THREAD), document.querySelector('.sg-conversation-content')]
      const padding = () => parseFloat(getComputedStyle(node).paddingBottom)
      const open = padding()
      window.folded = 0
      node.addEventListener('touchend', () => document.activeElement.blur(), { once: true })
      // More is written in the very frame it folds, before the scroll that made room for it is told.
      const sizes = new ResizeObserver(() => {
        if (padding() === open) return
        sizes.disconnect()
        window.folded = open - padding()
        content.style.paddingBottom = `${parseFloat(getComputedStyle(content).paddingBottom) + 10}px`
      })
      sizes.observe(node)
    }, THREAD)
    await thread.press(220, 400)
    await thread.lift()
    await delay(1200)
    const folded = Math.round(await page.evaluate(() => window.folded))
    check(`${name}: the thread goes on with its end`, folded > 20 && await thread.distance() < 3, `the composer folded by ${folded} px, ${await thread.distance()} px left`)
  })

  await run('question', {}, async (thread, name) => {
    const { page } = thread
    const options = [1, 2, 3, 4].map((n) => ({ label: `Option ${n}`, description: 'What this one changes, said in a line.' }))
    const question = (id) => ({ id, header: `Point ${id}`, question: `Which way for ${id}?`, options, multiSelect: false, allowOther: true, secret: false })
    thread.send({ type: 'question.requested', requestId: 'q-1', questions: [question('one'), question('two')], blocking: false })
    await delay(900)
    const fields = page.locator(`${THREAD} fieldset input[type=text]`)
    /** Where a field is in the thread's box, and how much room is left under it. */
    const seen = (field) => field.evaluate((node, THREAD) => {
      const [box, own] = [node.closest(THREAD).getBoundingClientRect(), node.getBoundingClientRect()]
      return { y: Math.round(own.top), over: Math.round(own.top - box.top), under: Math.round(box.bottom - own.bottom) }
    }, THREAD)
    for (const [which, field] of [['low', fields.last()], ['high', fields.first()]]) {
      const before = await seen(field)
      await field.tap()
      await page.evaluate(() => window.keyboard(336))
      await delay(700)
      const up = await seen(field)
      check(`${name}: the keyboard leaves the answer in view, ${which} on the screen`, up.over >= 0 && up.under >= 0, `${up.over} px under the top, ${up.under} px over the bottom`)
      if (which === 'high') {
        const stop = thread.answer()
        // The bar of the turn under way first takes its place above the composer.
        await delay(500)
        const { y: from } = await seen(field)
        await delay(1200)
        const { y } = await seen(field)
        check(`${name}: a live answer below does not take it away`, Math.abs(y - from) < 2, `from ${from} to ${y}`)
        await stop()
      }
      await field.evaluate((node) => node.blur())
      await page.evaluate(() => window.keyboard(0))
      await delay(900)
      const { y } = await seen(field)
      if (which === 'low') check(`${name}: and all is back in place after`, Math.abs(y - before.y) < 3 && await thread.distance() < 2, `from ${before.y} to ${y}`)
    }
  })

  await run('tool group', {}, async (thread, name) => {
    const { page } = thread
    const header = page.locator(`${THREAD} [data-tool-sequence]`).last().locator('button').first()
    const y = async () => (await header.boundingBox()).y
    const before = await y()
    await header.tap()
    await delay(600)
    const after = await y()
    check(`${name}: opened at the end, it stays under the finger`, Math.abs(after - before) < 2, `from ${Math.round(before)} to ${Math.round(after)}`)
    const nested = await page.evaluate(async (THREAD) => {
      const thread = document.querySelector(THREAD)
      for (const button of [...thread.querySelectorAll('[data-tool-sequence]')].at(-1).querySelectorAll('button[aria-expanded=false]')) button.click()
      await new Promise((resolve) => setTimeout(resolve, 400))
      return [...thread.querySelectorAll('*')].filter((node) => /auto|scroll/.test(getComputedStyle(node).overflowY) && node.scrollHeight > node.clientHeight + 1).length
    }, THREAD)
    const long = await page.locator(THREAD).evaluate((node) => /(ok\s*){20}/.test(node.textContent))
    check(`${name}: a long output is no box that takes the finger`, long && nested === 0, `${nested} boxes scroll inside the thread`)
  })

  await run('search', {}, async (thread, name) => {
    const { page } = thread
    // The last line of a long output opened at the end, past where it is cut.
    const group = page.locator(`${THREAD} [data-tool-sequence]`).last()
    await group.locator('button').first().tap()
    await group.locator('button[aria-expanded=false]').first().tap()
    await group.locator('[data-clamped]').waitFor()
    await page.locator('[data-session-line] [data-tool="find"]').tap()
    await page.locator('[data-thread-search] input').fill(`suite ${TURNS} passed`)
    await page.locator('[data-thread-search-results] [role=status]').filter({ hasText: '1' }).waitFor()
    await delay(800)
    const seen = await page.evaluate(([THREAD, text]) => {
      const box = document.querySelector(THREAD).getBoundingClientRect()
      const walk = document.createTreeWalker(document.querySelector(THREAD), NodeFilter.SHOW_TEXT)
      for (let node = walk.nextNode(); node; node = walk.nextNode()) {
        const at = node.data.indexOf(text)
        if (at < 0) continue
        const range = document.createRange()
        range.setStart(node, at)
        range.setEnd(node, at + text.length)
        const { top, bottom } = range.getBoundingClientRect()
        return { cut: !!node.parentElement.closest('[data-clamped]'), inside: top >= box.top && bottom <= box.bottom }
      }
      return null
    }, [THREAD, `suite ${TURNS} passed`])
    check(`${name}: a match past the cut is brought into view`, seen?.inside && !seen.cut, JSON.stringify(seen))
  })

  // Far behind the rows mounted at first: the search shows them all, the thread alone does not.
  await run('search closed', {}, async (thread, name) => {
    const { page } = thread
    await page.locator('[data-session-line] [data-tool="find"]').tap()
    await page.locator('[data-thread-search] input').fill('Turn 7:')
    await page.locator('[data-thread-search-results] [role=status]').filter({ hasText: '1' }).waitFor()
    await delay(800)
    const place = () => page.evaluate((THREAD) => {
      const found = [...document.querySelectorAll(`${THREAD} .sg-user-bubble`)].find((node) => node.textContent.startsWith('Turn 7:'))
      return found ? Math.round(found.getBoundingClientRect().top) : null
    }, THREAD)
    const before = await place()
    // Searched while the history comes in: what each page adds above is not to be counted as distance.
    const box = await page.locator(THREAD).boundingBox()
    check(`${name}: the message is found while the history loads`, before !== null && before > box.y && before < box.y + box.height, `at ${before}, the thread from ${Math.round(box.y)}`)
    await page.locator('[data-thread-search]').getByRole('button', { name: t('common.close') }).tap()
    await delay(800)
    const after = await place()
    check(`${name}: the message found stays where it was read`, after !== null && Math.abs(after - before) < 3, `at ${before}, then ${after}`)
  })

  // The keyboard goes while the thread is still on its way to the message just sent.
  await run('sending as the keyboard leaves', {}, async (thread, name) => {
    const { page } = thread
    await page.route('**/api/conversations/*/messages', (route) => route.abort('internetdisconnected'))
    for (const after of [0, 60, 120, 200]) {
      await thread.drag(300, 700, { hold: 150 })
      await settled(thread)
      await page.locator('textarea[data-composer-input]').tap()
      await page.evaluate(() => window.keyboard(336))
      await delay(500)
      await page.locator('textarea[data-composer-input]').fill(`Gone after ${after} ms`)
      await page.locator('button[type=submit]:has(.lucide-arrow-up)').tap()
      await delay(after)
      await page.evaluate(() => { document.activeElement.blur(); window.keyboard(0) })
      await delay(1200)
      check(`${name}: the thread still gets there, ${after} ms after sending`, await thread.distance() < 3, `${await thread.distance()} px left`)
    }
  })

  await run('sending', {}, async (thread, name) => {
    const { page } = thread
    await page.route('**/api/conversations/*/messages', async (route) => {
      const { text, clientMessageId } = route.request().postDataJSON()
      await route.fulfill({ json: { ok: true } })
      thread.send({ type: 'message.completed', messageId: 'sent', role: 'user', blocks: [{ type: 'text', text }], parentToolCallId: null, clientMessageId })
    })
    await thread.drag(300, 700, { hold: 150 })
    await settled(thread)
    await page.locator('textarea[data-composer-input]').fill('Is my message in view?')
    await page.locator('button[type=submit]:has(.lucide-arrow-up)').tap()
    await delay(1500)
    const [bubble, box] = await page.evaluate((THREAD) => [[...document.querySelectorAll(`${THREAD} .sg-user-bubble`)].at(-1), document.querySelector(THREAD)].map((node) => { const { top, bottom } = node.getBoundingClientRect(); return { top, bottom, text: node.textContent.slice(0, 30) } }), THREAD)
    check(`${name}: from higher up, the message comes into view`, bubble.text.startsWith('Is my message') && bubble.bottom <= box.bottom + 1, `« ${bubble.text} » ends at ${Math.round(bubble.bottom)}, the thread at ${Math.round(box.bottom)}`)
  })

  await run('back to the end', {}, async (thread, name) => {
    const { page } = thread
    const controls = () => page.evaluate((names) => [...document.querySelectorAll('button')].filter((button) => {
      const { width, left } = button.getBoundingClientRect()
      return names.includes(button.getAttribute('aria-label')) && width > 0 && left < innerWidth && button.checkVisibility({ opacityProperty: true }) && Number(getComputedStyle(button.closest('[inert]') ?? button).opacity) > 0
    }).length, [t('conversation.scroll.bottom'), t('turn.nav.previous'), t('turn.nav.next')])
    await thread.drag(300, 720, { ms: 200, hold: 150 })
    await settled(thread)
    await delay(300)
    const rising = await controls()
    check(`${name}: nothing covers the text on the way up`, rising === 0, `${rising} buttons`)
    await thread.drag(420, 360, { ms: 200, hold: 150 })
    await settled(thread)
    await delay(300)
    const sinking = await controls()
    check(`${name}: one button on the way down`, sinking === 1, `${sinking} buttons`)
    const stop = await thread.record()
    await page.getByRole('button', { name: t('conversation.scroll.bottom'), exact: true }).last().tap()
    await delay(900)
    const tops = (await stop()).filter((top, i, all) => i === 0 || top !== all[i - 1])
    check(`${name}: the thread glides there`, tops.length > 5 && tops.every((top, i) => i === 0 || top >= tops[i - 1]) && await thread.distance() < 2, `${tops.length} positions drawn, ${await thread.distance()} px left`)
  })

  await run('live text', {}, async (thread, name) => {
    const { page } = thread
    const stop = thread.answer()
    await delay(2000)
    await page.evaluate(() => { window.drawn = { ConversationPage: 0, ConversationHeader: 0, Composer: 0 } })
    const record = await thread.record()
    await delay(2500)
    const tops = await record()
    const drawn = await page.evaluate(() => { const { drawn } = window; window.drawn = null; return drawn })
    check(`${name}: the header and the composer are not drawn again`, drawn.ConversationPage > 5 && drawn.ConversationHeader === 0 && drawn.Composer === 0, JSON.stringify(drawn))
    const steps = tops.map((top, i) => i ? Math.abs(top - tops[i - 1]) : 0).filter(Boolean)
    // Line by line it moved in jumps of a line or more, with stops between them.
    check(`${name}: the end advances smoothly`, steps.length > tops.length / 2, `moved in ${steps.length} of ${tops.length} frames, ${Math.round(Math.max(0, ...steps))} px at most`)
    const marked = await page.evaluate((THREAD) => {
      const live = [...document.querySelectorAll(`${THREAD} [data-seq]`)].at(-1)
      window.kept = [...live.querySelectorAll('.sg-markdown p')]
      // The words being chosen are in the paragraph still being written.
      const range = document.createRange()
      range.setStart(window.kept.at(-1).firstChild, 0)
      range.setEnd(window.kept.at(-1).firstChild, 12)
      getSelection().removeAllRanges()
      getSelection().addRange(range)
      // Read from the range: under a finger, words are chosen in the sheet of the message's menu, and
      // a selection made in the thread itself has no text to give.
      window.chosen = () => getSelection().rangeCount ? String(getSelection().getRangeAt(0)) : ''
      return { paragraphs: window.kept.length, text: window.chosen() }
    }, THREAD)
    await delay(1500)
    const after = await page.evaluate(() => ({ kept: window.kept.filter((node) => node.isConnected).length, text: window.chosen() }))
    check(`${name}: finished paragraphs are left alone`, marked.paragraphs > 1 && after.kept === marked.paragraphs, `${after.kept} of ${marked.paragraphs} kept`)
    check(`${name}: selected words stay selected`, marked.text.length === 12 && after.text === marked.text, `« ${marked.text} » then « ${after.text} »`)
    await stop()
  })

  await run('title', {}, async (thread, name) => {
    const { page } = thread
    await thread.drag(300, 700, { hold: 150 })
    await settled(thread)
    const before = await inView(page)
    await page.locator('header').getByText('Long thread', { exact: true }).first().tap()
    await delay(900)
    const after = await inView(page)
    check(`${name}: a tap on it goes back up`, after < before - 20, `entry ${before} in view, then ${after}`)
  })

  await run('desktop', { phone: false }, async (thread, name) => {
    const { page } = thread
    const mask = await page.locator(THREAD).evaluate((node) => getComputedStyle(node).maskImage)
    check(`${name}: what scrolls carries no mask`, mask === 'none', mask.slice(0, 40))
    // Turns above the first one loaded are on the server, and the arrow goes to them too.
    await page.mouse.move(700, 400)
    await page.mouse.wheel(0, -200)
    await delay(400)
    const previous = page.getByRole('button', { name: t('turn.nav.previous'), exact: true })
    const loaded = await page.evaluate(async (id) => {
      const { state } = await (await fetch(`/api/conversations/${id}/thread?`)).json()
      return Math.min(...state.items.filter((item) => item.role === 'user').map((item) => item.seq))
    }, conversation.id)
    // Six turns to a page: a few more presses than that go past the first one.
    for (let i = 0; i < 9 && await inView(page) >= loaded; i++) { await previous.click(); await delay(900) }
    const reached = await inView(page)
    check(`${name}: the previous-turn arrow goes past what is loaded`, reached < loaded, `entry ${reached}, ${loaded} was the first loaded`)

    // Measuring every row at every notch is what made long threads heavy. A budget rather than a share of
    // the rows: it depends on how many are in view, and the size of the text decides that.
    await page.evaluate(() => {
      const own = Element.prototype.getBoundingClientRect
      window.measures = 0
      Element.prototype.getBoundingClientRect = function () { window.measures++; return own.call(this) }
    })
    const before = await thread.top()
    await page.mouse.move(700, 400)
    await page.mouse.wheel(0, -300)
    await delay(200)
    const scrolled = before - await thread.top()
    for (let i = 0; i < 30; i++) { await page.mouse.wheel(0, i < 15 ? 60 : -60); await delay(20) }
    await delay(300)
    const { measures, rows } = await page.evaluate((THREAD) => ({ measures: window.measures, rows: document.querySelector(`${THREAD} .sg-conversation-content`).children.length }), THREAD)
    check(`${name}: scrolling does not measure every row`, scrolled > 200 && rows > 200 && measures / 30 < 60, `${Math.round(measures / 30)} measures per notch, ${rows} rows`)
  })

  assert.deepEqual(stack.errors, [])
  assert.deepEqual(failures, [])
} finally {
  await stack.stop()
}
