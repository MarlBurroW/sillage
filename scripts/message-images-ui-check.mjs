import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { unlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { DEFAULT_CLAUDE_CONFIG } from '../packages/protocol/src/agent-config.ts'
import { conversations, openDatabase, projects, users } from '../packages/db/src/index.ts'
import { conversationOutputsRoot, ensureConversationOutputsDir } from '../apps/server/src/conversations/outputs.ts'
import { EventLog } from '../apps/server/src/events/event-log.ts'
import { MessageFileStore } from '../apps/server/src/mockups/store.ts'
import { disabledAgents, startStack } from './checks/harness.mjs'

// Real journal and file routes. Only the WebSocket delivery of new journal entries is simulated.
// Do not intercept HTTP: Playwright routing would disable the browser cache we want to exercise.
const desktop = process.argv.includes('--desktop')
const stack = await startStack({ profile: desktop ? 'desktop' : 'server', config: disabledAgents('claude', 'codex') })
const data = stack.env.SILLAGE_DATA_DIR
const { db, sqlite } = openDatabase(join(data, 'sillage.db'))
try {
  const log = new EventLog(db)
  const store = new MessageFileStore(db, data)
  log.subscribeAll(entry => store.observe(entry))
  const user = db.select().from(users).all().find(row => desktop || row.username === 'alex')
  const project = { id: randomUUID(), name: 'Logos', workspacePath: stack.data, ownerId: user.id, visibility: 'private', createdAt: Date.now() }
  db.insert(projects).values(project).run()
  const pictures = await stack.page.evaluate(() => ['H', 'house'].map(name => {
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 96
    const ctx = canvas.getContext('2d')
    ctx.fillStyle = name === 'H' ? '#cc3311' : '#1177cc'
    ctx.fill(new Path2D(name === 'H' ? 'M20 20h12v22h32V20h12v56H64V54H32v22H20Z' : 'M10 44L48 10L86 44H76V80H20V44Z'))
    return canvas.toDataURL().split(',')[1]
  }))

  for (const width of desktop ? [1440] : [1440, 390]) {
    const phone = width < 700
    const context = await stack.newContext({ viewport: { width, height: 900 }, isMobile: phone, hasTouch: phone })
    assert.ok((await context.request.patch('/api/me/settings', { data: { onboarding: { pending: false, completedAt: Date.now() }, whatsNew: { lastSeenVersion: null, showAfterUpdate: false } } })).ok())
    const id = randomUUID()
    const route = `/p/${project.id}/c/${id}`
    const now = Date.now()
    db.insert(conversations).values({ id, projectId: project.id, userId: user.id, title: 'HA-Deck', agent: 'claude', config: JSON.stringify(DEFAULT_CLAUDE_CONFIG), status: 'idle', createdAt: now, updatedAt: now }).run()
    const file = join(ensureConversationOutputsDir(conversationOutputsRoot(data), id), 'HA-Deck.png')
    const text = `![Logo](<${file}>)`
    const say = (messageId, content = text) => log.append(id, { type: 'message.completed', messageId, role: 'assistant',
      blocks: [{ type: 'text', text: content }], parentToolCallId: null })
    await writeFile(file, Buffer.from(pictures[0], 'base64'))
    say('one')
    const page = await context.newPage()
    page.on('pageerror', error => stack.errors.push(error.message))
    let socket
    await page.routeWebSocket('**/api/ws', route => { socket = route; route.connectToServer() })
    await page.goto(route)
    const logos = tab => tab.locator('.sg-reading img[alt="Logo"]')
    const pixel = image => image.evaluate(async img => {
      await img.decode()
      const ctx = document.createElement('canvas').getContext('2d')
      ctx.drawImage(img, 0, 0)
      return [...ctx.getImageData(48, 48, 1, 1).data]
    })
    const first = [204, 51, 17, 255], second = [17, 119, 204, 255]
    assert.deepEqual(await pixel(logos(page).first()), first)
    const push = entry => socket.send(JSON.stringify({ t: 'event', ...entry }))
    if (phone) {
      // The file changes between the streaming preview and completion. Identical text must
      // still replace the preview with the final URL.
      push(log.append(id, { type: 'message.delta', messageId: 'two', text, parentToolCallId: null }))
      assert.deepEqual(await pixel(logos(page).nth(1)), first)
    }
    await writeFile(file, Buffer.from(pictures[1], 'base64'))
    push(say('two'))
    if (phone) await page.locator('.sg-reading img[src*="message=two"]').waitFor()
    const check = async tab => {
      assert.deepEqual(await pixel(logos(tab).nth(1)), second)
      assert.deepEqual(await pixel(logos(tab).first()), first)
      const urls = await logos(tab).evaluateAll(images => images.map(img => img.src))
      assert.equal(new Set(urls).size, 2)
      return urls
    }
    const urls = await check(page)
    push(say('missing', '![Missing file](missing.png)'))
    await page.locator('.sg-reading').getByText('Missing file', { exact: true }).waitFor()
    assert.equal(await page.locator('img[alt="Missing file"]').count(), 0)
    await page.close()
    await unlink(file)
    const reopened = await context.newPage()
    reopened.on('pageerror', error => stack.errors.push(error.message))
    await reopened.goto(route)
    assert.deepEqual(await check(reopened), urls)
    if (process.env.SHOTS) {
      const [a, b] = await logos(reopened).evaluateAll(images => images.map(img => img.getBoundingClientRect().toJSON()))
      const clip = { x: a.x - 12, y: a.y - 12, width: 256, height: b.bottom - a.y + 24 }
      await reopened.screenshot({ path: join(process.env.SHOTS, `reopened-${stack.profile}-${width}.png`), clip })
    }
    const button = reopened.getByRole('button', { name: 'Logo', exact: true }).first()
    if (phone) await button.tap()
    else { await button.focus(); await reopened.keyboard.press('Enter') }
    assert.deepEqual(await pixel(reopened.locator('[data-current] img')), first)
    await reopened.keyboard.press('Escape')
    await reopened.locator('[data-current] img').waitFor({ state: 'detached' })
    assert.deepEqual(stack.errors, [])
    await context.close()
    console.log(`${stack.profile}: same PNG path, live update, reopened thread and viewer: ${width}px OK`)
  }
  log.thread.stop()
} finally {
  sqlite.close()
  await stack.stop()
}
