import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { startStack, t } from './checks/harness.mjs'

/**
 * What a phone's thread holds, and the draft it starts from: the actions of a message behind a held
 * finger, an edit as the lines it changed, a plan whose answers follow its reader, a search that
 * starts where one reads. On both screen sizes, messages appear before the network answers, even
 * between a draft and its conversation. With no CLI: the journal is written by hand, and the
 * conversation the draft creates is one of the seeded ones.
 *
 * CONTENT_CASE='messages,plan' plays those cases alone.
 */
const Database = createRequire(join(import.meta.dirname, '../apps/server/package.json'))('better-sqlite3')
const THREAD = '[data-thread-scroller]'
const TURNS = 24
const PROSE = 'The cache kept serving the last forecast, so the screen stayed useful offline. '
const FILE = 'src/lib/forecast.ts'

const said = (messageId, role, text) => ({ type: 'message.completed', messageId, role, blocks: [{ type: 'text', text }], parentToolCallId: null })
const call = (toolCallId, name, input, output) => [
  { type: 'tool.started', toolCallId, name, input, parentToolCallId: null },
  { type: 'tool.completed', toolCallId, output, isError: false, durationMs: 400 },
]
const ended = { type: 'turn.completed', stopReason: 'success', outcome: 'completed', costUsd: 0, inputTokens: 1, outputTokens: 1 }

/** Writes conversations in the demo project: { path, id, lastSeq } of each. */
function seed(stack, threads) {
  const db = new Database(join(stack.data, 'data/sillage.db'))
  try {
    const project = db.prepare("SELECT id FROM projects WHERE name = 'Nimbus'").get()
    const model = db.prepare("SELECT * FROM conversations WHERE project_id = ? AND agent = 'claude' LIMIT 1").get(project.id)
    const write = db.prepare('INSERT INTO events (conversation_id, seq, ts, type, payload) VALUES (?, ?, ?, ?, ?)')
    return Object.fromEntries(Object.entries(threads).map(([title, events]) => {
      const id = randomUUID()
      const start = Date.now() - 3_600_000
      const row = { ...model, id, title, agent_session_id: randomUUID(), status: 'idle', turn_count: 1, schedule_id: null, worktree_id: null, card_id: null, topic_id: null, archived_at: null, created_at: start, updated_at: Date.now(), last_seq: events.length, last_notable_seq: events.length }
      const columns = Object.keys(row)
      db.prepare(`INSERT INTO conversations (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`).run(...Object.values(row))
      events.forEach((event, index) => write.run(id, index + 1, start + index * 1000, event.type, JSON.stringify(event)))
      return [title, { id, project: project.id, path: `/p/${project.id}/c/${id}`, lastSeq: events.length }]
    }))
  } finally {
    db.close()
  }
}

const turns = Array.from({ length: TURNS }, (_, index) => index + 1).flatMap((turn) => [
  said(`u${turn}`, 'user', `Turn ${turn}: how does it behave offline?`),
  { type: 'turn.started' },
  said(`before${turn}`, 'assistant', 'I look at the cache first.'),
  ...call(`b${turn}`, 'Bash', { command: 'pnpm test', description: 'Run the tests' }, 'ok'),
  ...call(`e${turn}`, 'Edit', { file_path: FILE, old_string: 'const kept = true\nconst TTL = 5\nexport { TTL }', new_string: 'const kept = true\nconst TTL = 10\nconst AGE = true\nexport { TTL }' }, 'The file has been updated.'),
  said(`a${turn}`, 'assistant', `${PROSE.repeat(4)}\n\nThe needle of turn ${turn}.`),
  ended,
])
const plan = [
  said('u', 'user', 'Plan it'),
  { type: 'turn.started' },
  { type: 'plan.review_requested', requestId: 'plan', plan: `## Offline mode\n\n${Array.from({ length: 30 }, (_, index) => `${index + 1}. ${PROSE.repeat(2)}`).join('\n')}`, followUpOptions: [{ id: 'acceptEdits', label: 'Valider et laisser écrire', hint: '' }, { id: 'manual', label: 'Valider et demander', hint: '' }] },
]

const failures = []
const stack = await startStack()
try {
  const threads = seed(stack, { Turns: turns, Plan: plan, Created: [] })
  const only = process.env.CONTENT_CASE?.split(',')

  /** A page on a phone or a desktop, and a finger on it. */
  const open = async ({ phone = true, ...options } = {}) => {
    const context = await stack.newContext(phone
      ? { viewport: { width: 440, height: 894 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2, ...options }
      : { viewport: { width: 1440, height: 900 }, ...options })
    await context.request.patch('/api/me/settings', { data: { whatsNew: { lastSeenVersion: null, showAfterUpdate: false } } })
    // The server of a check has no CLI to run: the draft is offered them as a set-up machine has them.
    await context.route(/\/api\/agents(?:\?|$)/, async (route) => {
      const response = await route.fetch()
      const body = await response.json()
      return route.fulfill({ response, json: { ...body, agents: body.agents.map((agent) => ({ ...agent, ...(agent.agent === 'grok' ? { installed: false, reason: 'disabled' } : { installed: true, reason: null, version: agent.preferredVersion ?? '1.0.0' }) })) } })
    })
    await context.route(/\/api\/agents\/\w+\/(models|commands)/, (route) => route.request().url().includes('/models')
      ? route.fulfill({ json: { models: [{ value: 'fast', displayName: 'Fast', description: '', hint: null, isDefault: true, efforts: [], defaultEffort: null }], modes: [], account: null, fetchedAt: Date.now() } })
      : route.fulfill({ json: { commands: [] } }))
    const page = await context.newPage()
    page.setDefaultTimeout(30_000)
    page.on('pageerror', (error) => stack.errors.push(error.message))
    let socket
    await page.routeWebSocket('**/api/ws', (route) => { socket = route; route.connectToServer() })
    const cdp = await context.newCDPSession(page)
    const touch = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: x === undefined ? [] : [{ x, y, id: 1 }] })
    return {
      page, context,
      async show({ id, path, lastSeq }) {
        await page.goto(path, { timeout: 120_000 })
        await page.locator('.sg-user-bubble').first().waitFor({ timeout: 120_000 })
        await page.waitForFunction((THREAD) => { const n = document.querySelector(THREAD); return n.scrollHeight - n.clientHeight - n.scrollTop < 2 && !document.querySelector('.sg-conversation-width.opacity-0') }, THREAD)
        await delay(600)
        let seq = lastSeq
        return (event) => socket.send(JSON.stringify({ t: 'event', conversationId: id, seq: ++seq, ts: Date.now(), event }))
      },
      /** A finger that stays where it is, then leaves. */
      async hold(locator) {
        const box = await locator.boundingBox()
        await touch('touchStart', box.x + Math.min(60, box.width / 2), box.y + Math.min(14, box.height / 2))
        await delay(700)
        await touch('touchEnd')
        await delay(300)
      },
      scrollTo: (share) => page.evaluate(([THREAD, share]) => { const n = document.querySelector(THREAD); n.scrollTop = (n.scrollHeight - n.clientHeight) * share }, [THREAD, share]).then(() => delay(400)),
    }
  }
  const run = async (name, options, body) => {
    if (only && !only.includes(name)) return
    const thread = await open(options)
    try {
      await body(thread)
      console.log(`ok   ${name}`)
    } catch (error) {
      failures.push(name)
      if (process.env.SILLAGE_UI_SHOTS) await thread.page.screenshot({ path: join(process.env.SILLAGE_UI_SHOTS, `thread-content-${name}.png`) }).catch(() => {})
      console.log(`FAIL ${name}: ${error.message.split('\n').slice(0, 12).join('\n     ')}`)
    } finally {
      await thread.context.close()
    }
  }
  const menu = (page) => page.getByRole('menu')

  // The time and the copy of the last answer alone, « … » for the rest, the menu under a held finger.
  await run('messages', {}, async ({ page, show, hold }) => {
    const send = await show(threads.Turns)
    assert.equal(await page.locator('[data-last-answer]').count(), 1, 'one footer, of the last answer')
    await page.locator('[data-last-answer]').getByRole('button', { name: t('message.copy.agent'), exact: true }).waitFor()
    // A turn's working notes have none: held, they still answer.
    const bubble = page.locator('.sg-user-bubble').last()
    const before = await page.locator('.sg-message-reveal').count()
    await bubble.tap()
    await delay(300)
    assert.equal(await menu(page).count(), 0, 'a tap on a bubble opens nothing')
    assert.equal(await page.locator('.sg-message-reveal').count(), before, 'nor shows anything under it')

    await hold(bubble)
    for (const key of ['common.copy', 'message.selectText', 'message.fork.action']) await menu(page).getByRole('menuitem', { name: t(key), exact: true }).waitFor()
    await page.keyboard.press('Escape')
    await menu(page).waitFor({ state: 'detached' })

    await page.locator('.sg-message-reveal').last().tap()
    await menu(page).getByRole('menuitem', { name: t('common.copy'), exact: true }).waitFor()
    await page.keyboard.press('Escape')
    await menu(page).waitFor({ state: 'detached' })

    // An answer being written has nothing under it, and the previous one keeps no clock.
    send({ type: 'turn.started' })
    send({ type: 'message.started', messageId: 'live', role: 'assistant' })
    send({ type: 'message.delta', messageId: 'live', text: 'An answer on its way', parentToolCallId: null })
    await page.getByText('An answer on its way').waitFor()
    assert.equal(await page.locator('[data-last-answer]').count(), 0, 'nothing while it is written')
    send(said('live', 'assistant', 'An answer on its way, and there.'))
    send(ended)
    await page.locator('[data-last-answer]').waitFor()
  })

  // What a group changed, then the lines, then the whole of it in a sheet.
  await run('edits', {}, async ({ page, show }) => {
    await show(threads.Turns)
    const group = page.locator('.sg-tool-group-heading').last()
    assert.equal((await group.locator('.sg-tool-counts').innerText()).replace(/\s+/g, ' ').trim(), '+2 −1', 'counts of the folded group')
    await group.tap()
    await page.locator('.sg-tool-heading', { hasText: FILE }).last().tap()
    const lines = page.locator('.sg-tool-detail').last()
    await lines.getByText('const TTL = 10').waitFor()
    assert.equal(await lines.getByText('const kept = true').count(), 1, 'a line both sides hold is shown once')
    assert.doesNotMatch(await lines.innerText(), /^\s*\d+\s/m, 'no line number: the call does not say where')
    await lines.getByText('const TTL = 10').tap()
    const sheet = page.getByRole('dialog', { name: 'forecast.ts' })
    await sheet.getByText('const AGE = true').waitFor()
    const { width, height } = await sheet.boundingBox()
    assert.ok(width === 440 && height > 700, `a full sheet, got ${width} × ${height}`)
    await sheet.getByRole('button', { name: t('code.wrap.disable') }).tap()
    await sheet.getByRole('button', { name: t('code.wrap.enable') }).waitFor()
  })

  // Read where it is on a large screen, with nothing to open.
  await run('edits-desktop', { phone: false }, async ({ page, show }) => {
    await show(threads.Turns)
    await page.locator('.sg-tool-group-heading').last().click()
    await page.locator('.sg-tool-heading', { hasText: FILE }).last().click()
    const lines = page.locator('.sg-tool-detail').last()
    await lines.getByText('const TTL = 10').waitFor()
    assert.equal(await lines.getByText('const kept = true').count(), 1)
    assert.equal(await page.locator('[data-diff-open]').count(), 0, 'no sheet on a desktop')
  })

  // A plan has no scroller of its own, and its answers are in reach from its first line to its last.
  await run('plan', {}, async ({ page, show, scrollTo }) => {
    await show(threads.Plan)
    const card = page.locator('.sg-request')
    assert.deepEqual(await card.evaluate((node) => [...node.querySelectorAll('*')].filter((child) => child.scrollHeight > child.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(child).overflowY)).map((child) => child.className)), [], 'no scroller inside the plan')
    for (const share of [0.15, 0.5, 0.85, 1]) {
      await scrollTo(share)
      const seen = await card.evaluate((node) => {
        const dock = document.querySelector('.thread-dock .session-line, .thread-dock form').getBoundingClientRect()
        const box = node.getBoundingClientRect()
        return [...node.querySelectorAll('.sg-request-actions > *')].map((button) => {
          const { x, y, width, height, bottom } = button.getBoundingClientRect()
          const top = document.elementFromPoint(x + width / 2, y + height / 2)
          return { label: button.innerText, height, hit: button.contains(top), clear: bottom <= dock.top && bottom <= box.bottom }
        })
      })
      assert.equal(seen.length, 3)
      assert.ok(seen.every((button) => button.hit && button.clear && button.height >= 48), `at ${share}: ${JSON.stringify(seen)}`)
    }
    // The way back to the end of the thread never covers an answer.
    await scrollTo(0.5)
    const over = await page.evaluate(() => {
      const arrow = document.querySelector('.thread-end').getBoundingClientRect()
      return [...document.querySelectorAll('.sg-request-actions > *')].some((button) => { const box = button.getBoundingClientRect(); return arrow.top < box.bottom && arrow.bottom > box.top && arrow.left < box.right })
    })
    assert.equal(over, false, 'the arrow stands clear of the answers')
  })

  // An answer the network loses, then a page reopened before the server answers.
  await run('cut', {}, async ({ page, context, show }) => {
    const send = await show(threads.Plan)
    const card = page.locator('.sg-request')
    const answers = card.locator('.sg-request-actions > *')
    const ownerOnly = card.getByText(t('request.ownerOnly'), { exact: true })
    const lose = (route) => route.abort('internetdisconnected')

    await context.route(`**/api/conversations/${threads.Plan.id}/plans/**`, lose)
    await answers.first().tap()
    const alert = card.getByRole('alert')
    await alert.waitFor()
    // Not the browser's own words, which are for developers and in English.
    assert.equal(await alert.innerText(), t('error.unreachable'))
    assert.equal(await answers.count(), 3, 'the answer can be given again')

    // Kept on the device, the thread shows before the server confirms it: nothing can be answered yet,
    // and its owner is not sent to somebody else.
    const loading = new RegExp(`/api/conversations/${threads.Plan.id}/(thread|events)`)
    await page.goto('/notifications')
    await delay(600)
    await context.route(loading, lose)
    await page.goto(threads.Plan.path)
    await card.waitFor()
    await delay(500)
    assert.equal(await answers.count(), 0, 'nothing to answer before the server has confirmed')
    assert.equal(await ownerOnly.count(), 0)
    await context.unroute(loading, lose)
    await answers.first().waitFor()

    // Settled by the thread, the card says nothing more of an answer whose own reply was lost.
    await answers.first().tap()
    await alert.waitFor()
    send({ type: 'plan.review_resolved', requestId: 'plan', decision: 'approved', followUpMode: null })
    await answers.first().waitFor({ state: 'detached' })
    assert.equal(await alert.count(), 0)
  })

  // The match nearest to what is read, not the first of the thread.
  await run('search', {}, async ({ page, show, scrollTo }) => {
    await show(threads.Turns)
    await scrollTo(0.5)
    const reading = await page.evaluate((THREAD) => {
      const box = document.querySelector(THREAD).getBoundingClientRect()
      const row = [...document.querySelectorAll(`${THREAD} .sg-user-bubble`)].find((node) => node.getBoundingClientRect().bottom > box.top + 120)
      return Number(/Turn (\d+)/.exec(row.innerText)[1])
    }, THREAD)
    await page.getByRole('button', { name: t('conversation.search') }).first().tap()
    await page.locator('[data-thread-search] input').fill('needle of turn')
    const status = page.locator('[data-thread-search-results]').getByRole('status')
    // The older turns come in while it searches: the match it started at stays the one it shows.
    await page.waitForFunction((count) => document.querySelector('[data-thread-search-results] [role=status]').textContent.match(/\d+/g)?.[1] === String(count), TURNS)
    const [index] = (await status.innerText()).match(/\d+/g).map(Number)
    assert.ok(Math.abs(index - reading) <= 1, `reading turn ${reading}, the search starts at ${index}`)
  })

  // Every choice of the draft behind its chip, a CLI that cannot run with its reason.
  await run('draft', {}, async ({ page }) => {
    await page.goto(`/p/${threads.Turns.project}/c/new`, { timeout: 120_000 })
    await page.locator('[data-draft-chips]').waitFor({ timeout: 120_000 })
    await delay(500)
    assert.equal(await page.evaluate(() => document.activeElement?.tagName), 'BODY', 'no keyboard by surprise')
    for (const chip of ['agent', 'model', 'worktree', 'card', 'topic']) {
      const button = page.locator(`[data-draft-chip=${chip}]`)
      await button.scrollIntoViewIfNeeded()
      assert.ok((await button.boundingBox()).height >= 44, `${chip}: 44 px`)
      await button.tap()
      await page.getByRole('dialog').waitFor()
      await delay(350)
      if (chip === 'agent') {
        const grok = page.getByRole('radio', { name: /Grok/ })
        assert.equal(await grok.isDisabled(), true)
        assert.match(await grok.innerText(), new RegExp(t('agent.unavailable.disabled')))
        await page.getByRole('radio', { name: /^Codex/ }).tap()
      } else await page.keyboard.press('Escape')
      await page.getByRole('dialog').waitFor({ state: 'detached' })
    }
    assert.match(await page.locator('[data-draft-chip=agent]').innerText(), /Codex/)
  })

  // A steer joins the current turn. Only an ordinary send during that turn belongs below it.
  for (const phone of [false, true]) await run(phone ? 'live-send-phone' : 'live-send', { phone }, async ({ page, show }) => {
    const { id } = threads.Turns
    const emit = await show(threads.Turns)
    const thread = page.locator(THREAD)
    const input = page.locator('textarea[data-composer-input]')
    for (const [action, text] of [['send', 'Start the check'], ['steer', 'Include the offline case'], ['queue', 'Do this next']]) {
      const url = `**/api/conversations/${id}/${action === 'steer' ? 'steer' : 'messages'}`
      const release = Promise.withResolvers()
      await page.route(url, async (route) => {
        await release.promise
        await route.fulfill({ status: 202, json: { accepted: true } })
      }, { times: 1 })
      const request = page.waitForRequest(url)
      await input.fill(text)
      const key = action === 'steer' ? 'composer.steer.aria' : action === 'queue' ? 'composer.send.queue' : 'composer.send.aria'
      const button = page.getByRole('button', { name: t(key), exact: true }).last()
      try {
        if (phone) await button.tap()
        else await button.click()
        const { clientMessageId } = (await request).postDataJSON()
        const row = thread.getByText(text, { exact: true })
        await row.waitFor()
        assert.equal(await input.inputValue(), '')
        assert.equal(await row.evaluate((node) => !!node.closest('.sg-user-bubble')), action !== 'queue', action)
        await page.waitForFunction((text) => {
          const box = document.querySelector('[data-thread-scroller]')
          return box.innerText.includes(text) && box.scrollHeight - box.clientHeight - box.scrollTop < 3
        }, text, { timeout: 3000 })
        // Claude emits the steer under its own ID, before the HTTP response.
        if (action === 'queue') emit({ type: 'message.queued', queueId: clientMessageId, text, attachmentCount: 0 })
        else emit(said(action === 'steer' ? randomUUID() : clientMessageId, 'user', text))
        if (action === 'send') emit({ type: 'turn.started' })
        await thread.locator('.sg-outgoing-late').waitFor({ state: 'detached' })
        assert.equal(await row.count(), 1)
      } finally {
        release.resolve()
      }
    }
  })

  // The composer is ready before the history. Sending takes precedence over a saved search target.
  for (const phone of [false, true]) await run(phone ? 'send-during-load-phone' : 'send-during-load', { phone }, async ({ page, context }) => {
    const { path, id } = threads.Turns
    const history = Promise.withResolvers()
    await context.route(`**/api/conversations/${id}/thread?*`, async (route) => {
      await history.promise
      await route.continue()
    })
    await context.route(`**/api/conversations/${id}/messages`, (route) => route.fulfill({ status: 202, json: { ok: true } }))
    const field = page.locator('.app-main textarea').last()
    // A repeat of the last question must not be mistaken for its earlier copy.
    const repeated = `Turn ${TURNS}: how does it behave offline?`
    const copies = page.locator('.sg-user-bubble').filter({ hasText: repeated })
    const bubble = copies.last()
    try {
      await page.goto(`${path}?seq=1`)
      await field.fill(repeated)
      if (phone) await page.locator('[type=submit]').first().tap()
      else await field.press('Enter')
      await bubble.waitFor()
      await page.waitForFunction(() => Number(getComputedStyle(document.querySelector('.sg-conversation-content')).opacity) === 1, null, { timeout: 3000 })
    } finally {
      history.resolve()
    }
    await page.getByText(`The needle of turn ${TURNS}.`, { exact: false }).first().waitFor()
    await delay(500)
    assert.equal(await copies.count(), 2)
    assert.ok(await bubble.evaluate((node) => {
      const rect = node.getBoundingClientRect()
      const box = node.closest('[data-thread-scroller]').getBoundingClientRect()
      return rect.top >= box.top && rect.bottom <= box.bottom
    }), 'still in view after history loads')
  })

  // The first message, from the frame it is sent on, is never off the screen nor out of its place.
  for (const phone of [true, false]) await run(phone ? 'first-message' : 'first-message-desktop', { phone }, async ({ page, context }) => {
    const { project, id } = threads.Created
    const list = await (await context.request.get(`/api/projects/${project}/conversations`)).json()
    const created = list.find((conversation) => conversation.id === id)
    const refusal = Promise.withResolvers()
    const attempts = []
    await context.route(/\/api\/projects\/[^/]+\/conversations$|\/api\/conversations$/, async (route) => {
      if (route.request().method() !== 'POST') return route.fallback()
      attempts.push(route.request().postDataJSON().firstMessage)
      if (!phone && attempts.length === 1) {
        await refusal.promise
        return route.fulfill({ status: 400, json: { error: { code: 'unknown', message: 'Creation refused' } } })
      }
      await delay(500)
      return route.fulfill({ status: 201, json: created })
    })
    // Nothing leaves before the CLIs that can run are known.
    const known = page.waitForResponse(/\/api\/agents(?:\?|$)/, { timeout: 120_000 })
    await page.goto(`/p/${project}/c/new`, { timeout: 120_000 })
    await known
    const field = page.locator('textarea').first()
    await field.waitFor({ timeout: 120_000 })
    await delay(500)
    const text = 'Add an offline badge'
    await field.fill(text)
    if (!phone) {
      const file = 'offline.txt'
      const attached = page.locator('.sg-composer-frame').getByText(file).first()
      await page.locator('.app-main input[type=file]').first().setInputFiles({ name: file, mimeType: 'text/plain', buffer: Buffer.from('Offline') })
      await attached.waitFor()
      await field.press('Enter')
      try {
        await page.locator('.sg-user-bubble').getByText(text).waitFor({ timeout: 3000 })
        await page.locator('.sg-user-bubble').getByText(file).waitFor()
        await page.getByRole('status').filter({ hasText: t('outbox.sending') }).waitFor({ timeout: 3000 })
      } finally {
        refusal.resolve()
      }
      await page.locator('form [role=alert]').first().waitFor()
      await attached.waitFor()
      assert.equal(await field.inputValue(), text)
      assert.equal(await page.locator('.sg-user-bubble').count(), 0)
    }
    await page.evaluate(() => {
      const frames = window.frames_ = []
      const step = () => {
        const bubble = document.querySelector('.sg-user-bubble')
        let opacity = 1
        for (let node = bubble; node; node = node.parentElement) opacity *= Number(getComputedStyle(node).opacity)
        const dock = document.querySelector('.composer-phone')?.getBoundingClientRect()
        frames.push({ top: bubble?.getBoundingClientRect().top ?? null, opacity, dock: dock ? Math.round(dock.bottom) : null, path: location.pathname })
        requestAnimationFrame(step)
      }
      requestAnimationFrame(step)
    })
    if (phone) await page.locator('[type=submit]').first().tap()
    else await field.press('Enter')
    await page.waitForURL(`**/c/${id}`)
    await delay(1200)
    assert.equal(attempts.length, phone ? 1 : 2)
    if (!phone) {
      assert.equal(attempts[0].attachmentIds.length, 1)
      assert.deepEqual(attempts[1], attempts[0], 'a retry keeps its message ID and attachments')
    }
    const frames = await page.evaluate(() => window.frames_)
    const first = frames.findIndex((frame) => frame.top !== null)
    const shown = frames.slice(first)
    assert.ok(first >= 0, 'the first message appeared')
    assert.ok(shown[0].path.endsWith('/new'), 'shown before its conversation exists')
    assert.ok(shown.every((frame) => frame.top !== null), 'on every frame since')
    const settled = shown.findIndex((frame) => frame.opacity > 0.99)
    assert.ok(shown.slice(settled).every((frame) => frame.opacity > 0.99), 'it does not fade again')
    const last = shown.at(-1)
    assert.ok(shown.slice(settled).every((frame) => Math.abs(frame.top - last.top) <= 2), `at one height: ${[...new Set(shown.slice(settled).map((frame) => Math.round(frame.top)))]}`)
    if (phone) assert.ok(shown.every((frame) => frame.dock === last.dock), `over a message field that stays: ${[...new Set(shown.map((frame) => frame.dock))]}`)
  })

  assert.deepEqual(stack.errors, [])
  assert.deepEqual(failures, [])
  console.log('thread content UI check passed')
} finally {
  await stack.stop()
}
