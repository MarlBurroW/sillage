// Reasoning must read differently from tool calls in every tool style. Live unfolds it while
// written and folds it at the first answer or call; Folded keeps one line with its duration until
// clicked; Hidden leaves no trace. Screenshots go to THINKING_UI_OUTPUT.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdir } from 'node:fs/promises'
import { createServer } from 'node:net'
import { fileURLToPath } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'
import { chromium } from 'playwright'

const web = fileURLToPath(new URL('../apps/web/', import.meta.url))
const socket = createServer().listen(0, '127.0.0.1')
await once(socket, 'listening')
const port = socket.address().port
await new Promise((resolve) => socket.close(resolve))
const origin = `http://127.0.0.1:${port}`
const output = process.env.THINKING_UI_OUTPUT ?? '/var/tmp/sillage-thinking'
await mkdir(output, { recursive: true })
const vite = spawn(process.execPath, [web + 'node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', String(port), '--strictPort'], { cwd: web, stdio: 'pipe' })
let browser
const errors = []

async function mount(page, toolStyle, display) {
  await page.goto(origin + '/__thinking_check')
  await page.evaluate(async ([toolStyle, display]) => {
    const refresh = (await import('/@react-refresh')).default
    refresh.injectIntoGlobalHook(window)
    window.$RefreshReg$ = () => {}
    window.$RefreshSig$ = () => (type) => type
    window.__vite_plugin_react_preamble_installed__ = true
    document.documentElement.dataset.theme = 'dark'
    localStorage.setItem('sillage.locale', 'fr')
    localStorage.setItem('sillage.toolStyle', toolStyle)
    localStorage.setItem('sillage.thinkingDisplay', display)
    await (await import('/src/lib/i18n/index.ts')).initLocale()
    await import('/src/styles/index.css')
    const React = (await import('/node_modules/.vite/deps/react.js')).default
    const { createRoot } = (await import('/node_modules/.vite/deps/react-dom_client.js')).default
    const source = await (await fetch('/src/lib/user-settings.ts')).text()
    const { QueryClient, QueryClientProvider } = await import(source.match(/from ["']([^"']*tanstack[^"']+)["']/)[1])
    const routerSource = await (await fetch('/src/routes/SettingsPage.tsx')).text()
    const { MemoryRouter } = await import(routerSource.match(/from ["']([^"']*react-router-dom[^"']+)["']/)[1])
    const { ChatThread } = await import('/src/components/chat/ChatThread.tsx')
    const { TurnActivity } = await import('/src/components/chat/TurnActivity.tsx')
    const { applyEvent, emptyChatState, describeActivity } = await import('/src/lib/chat-fold.ts')
    const { TooltipProvider } = await import('/src/components/ui/Tooltip.tsx')
    const { buildRows } = await import('/src/lib/tool-rows.ts')
    const styles = await import('/src/lib/tool-style.ts')
    const displays = await import('/src/lib/thinking-display.ts')
    styles.toolStyle.apply(toolStyle)
    displays.thinkingDisplay.apply(display)
    const tool = (id, name, input) => ({ kind: 'tool', id, name, ts: 0, input, output: 'ok', outputBytes: null, status: 'done', durationMs: 120, parentToolCallId: null })
    const message = (id, blocks, extra = {}) => ({ kind: 'message', id, role: 'assistant', ts: 0, seq: 1, blocks, streamingText: '', streamingThinking: '', parentToolCallId: null, ...extra })
    const long = Array.from({ length: 14 }, (_, i) => `Étape ${i + 1} : je relis le découpage de \`agent-requests.ts\` et je vérifie que le handler suit la même convention.`).join('\n\n')
    window.cases = {
      done: [
        message('m1', [{ type: 'thinking', text: '**Listing primes through 60**\n\nI need the primes up to 60, then a count. Checking `2, 3, 5, 7` first.' }, { type: 'text', text: 'Je regarde les fichiers concernés.' }], { thinkingEndedAt: 12_000 }),
        tool('t1', 'Read', { file_path: 'apps/server/src/agents/codex/runner.ts' }),
        tool('t2', 'Bash', { command: 'pnpm test', description: 'Lancer les tests' }),
        tool('t3', 'mcp__sillage__read_memory', {}),
        message('m2', [{ type: 'thinking', text: 'Le conflit ne concerne que les imports, car main a découpé `agent-requests.ts` par type de requête. Je déplace mon handler dans `agent-requests-previews.ts` pour suivre ce découpage.' }, { type: 'text', text: 'C’est corrigé, les 18 tests passent.' }]),
      ],
      // Claude's progress update between two calls: text of its own, marked as the API's summary.
      update: [
        message('m6', [{ type: 'thinking', text: 'The user likes it. The margin is too small.' }, { type: 'text', text: 'Je corrige les séparateurs, puis je te rends la main.', summarized: true }]),
        tool('t1', 'Read', { file_path: 'apps/server/src/agents/codex/runner.ts' }),
      ],
      live: [
        tool('t1', 'Read', { file_path: 'apps/server/src/agents/codex/runner.ts' }),
        message('m3', [], { streamingThinking: long }),
      ],
      // Codex announces reasoning as it starts and sends its summary whole at the end.
      starting: [tool('t1', 'Read', { file_path: 'apps/server/src/agents/codex/runner.ts' }), message('m5', [], { thinkingPending: true })],
      liveShort: [message('m4', [], { streamingThinking: 'Je vérifie le découpage.' })],
      answering: [message('m3', [], { streamingThinking: long, streamingText: 'Voici le résultat.' })],
    }
    // Replay the public stream. Claude can send empty deltas with an estimate long before
    // the first words, and finish the whole summary in a single paint.
    const stream = emptyChatState()
    const part = { messageId: 'claude', parentToolCallId: null }
    const fragment = (text) => ({ ...part, type: 'thinking.delta', text })
    const summary = (text) => ({ ...part, type: 'message.completed', role: 'assistant', blocks: [{ type: 'thinking', text }] })
    const count = (estimatedTokens) => ({ type: 'thinking.progress', estimatedTokens })
    const words = 'Les deux dates sont en janvier.'
    window.steps = {
      wait: [{ type: 'turn.started' }, fragment(''), count(200)],
      space: [fragment(' '), count(350)],
      first: [fragment('Les deux dates')],
      more: [fragment(' sont en janvier.'), count(500)],
      settled: [summary(words)],
      tool: [{ type: 'tool.started', toolCallId: 'read', name: 'Read', input: { file_path: 'calendar.ts' }, parentToolCallId: null }],
      burst: [fragment(words), summary(words)].map((event) => ({ ...event, messageId: 'burst' })),
      answer: [{ ...part, type: 'message.delta', messageId: 'burst', text: 'Voici la date.' }],
      together: [fragment(long), summary(long), { ...part, type: 'message.delta', text: 'Terminé.' }]
        .map((event) => ({ ...event, messageId: 'together' })),
    }
    function Screen() {
      const [items, setItems] = React.useState(window.cases.done)
      const [reveal, setReveal] = React.useState(false)
      window.setItems = setItems
      window.setReveal = setReveal
      window.step = (name) => {
        for (const event of window.steps[name]) applyEvent(stream, stream.lastSeq + 1, (stream.lastSeq + 1) * 1000, event)
        setItems(stream.items)
      }
      return React.createElement('main', { className: 'mx-auto max-w-3xl p-4' },
        React.createElement(ChatThread, { rows: buildRows(items, null, true, display !== 'hidden'), turnRunning: true, activityShown: stream.turnRunning, conversationId: 'fixture', mayCollapseTools: false, revealTools: reveal }),
        stream.turnRunning && React.createElement(TurnActivity, { label: describeActivity(stream) }))
    }
    createRoot(document.getElementById('check')).render(React.createElement(QueryClientProvider, { client: new QueryClient({ defaultOptions: { queries: { retry: false } } }) }, React.createElement(MemoryRouter, null, React.createElement(TooltipProvider, null, React.createElement(Screen)))))
  }, [toolStyle, display])
  await page.locator('main').waitFor()
}

async function open(width, toolStyle, display) {
  const context = await browser.newContext({ viewport: { width, height: 900 }, serviceWorkers: 'block' })
  const page = await context.newPage()
  page.on('pageerror', (error) => errors.push(error.message))
  await page.route('**/__thinking_check', (route) => route.fulfill({ contentType: 'text/html', body: '<html><meta name="viewport" content="width=device-width, initial-scale=1"><body><div id="check"></div></body></html>' }))
  await page.route('**/api/**', (route) => route.fulfill({ json: {} }))
  await mount(page, toolStyle, display)
  return { context, page }
}

try {
  for (let i = 0; i < 150; i++) { if (await fetch(origin).then((r) => r.ok).catch(() => false)) break; await delay(100) }
  browser = await chromium.launch()
  for (const width of [1440, 390]) {
    // Reasoning is a line of the thread like every step on a computer, and its own row on a phone.
    const row = width >= 700
      ? { heading: '.step-line', preview: '.step-detail', duration: '.step-time', pending: '.sg-thinking-live' }
      : { heading: '.sg-thinking-heading', preview: '.sg-thinking-preview', duration: '.sg-thinking-duration', pending: '.sg-thinking-pending' }
    {
      const { context, page } = await open(width, 'sober', 'live')
      const step = (name) => page.evaluate((name) => window.step(name), name)
      const block = page.locator('.sg-thinking').last()
      const body = block.locator('.sg-thinking-body')
      await step('wait')
      await page.locator('[data-turn-activity]', { hasText: '200 tokens' }).waitFor()
      await step('space')
      await page.locator('[data-turn-activity]', { hasText: '350 tokens' }).waitFor()
      assert.equal(await block.count(), 0, 'No duplicate line or blank block above the live token count')
      await step('first')
      await body.getByText('Les deux dates', { exact: true }).waitFor()
      await step('more')
      await page.locator('[data-turn-activity]', { hasText: '500 tokens' }).waitFor()
      assert.equal(await body.innerText(), 'Les deux dates sont en janvier.')
      await step('settled')
      await block.locator(row.duration).waitFor()
      assert.equal(await body.count(), 1, 'Closing a summary is not the first tool or answer')
      await step('tool')
      await page.locator('[data-turn-activity]', { hasText: 'Read' }).waitFor()
      assert.equal(await body.count(), 0, 'The first tool immediately folds the summary')
      assert.equal(await block.locator(row.preview).innerText(), 'Les deux dates sont en janvier.')
      await step('burst')
      await page.locator('.sg-thinking').nth(1).waitFor()
      assert.equal(await body.count(), 1, 'A complete summary in one paint is visible until the answer')
      await step('answer')
      await page.locator('.sg-bubble', { hasText: 'Voici la date.' }).waitFor()
      assert.equal(await body.count(), 0, 'No delay after the first answer fragment')
      await block.locator(row.heading).click()
      assert.equal(await body.innerText(), 'Les deux dates sont en janvier.')
      await step('together')
      await page.locator('.sg-bubble', { hasText: 'Terminé.' }).waitFor()
      assert.equal(await body.count(), 0, 'No flash when the whole summary and reply arrive together')
      assert.match(await block.locator(row.preview).innerText(), /Étape 1 /)
      await block.locator(row.heading).click()
      assert.match(await body.innerText(), /Étape 14/)
      assert.equal(await body.evaluate((node) => node.scrollHeight > node.clientHeight), false, 'A click opens the entire summary')
      await context.close()
    }
    for (const style of ['console', 'inline', 'cards']) {
      const { context, page } = await open(width, style, 'live')
      const thinking = page.locator('.sg-thinking')
      // Finished reasoning is folded, titled by its first line without Markdown marks, after its duration.
      assert.equal(await thinking.first().locator('.sg-thinking-body').count(), 0)
      assert.equal(await thinking.first().locator(row.preview).innerText(), 'Listing primes through 60')
      assert.equal(await thinking.first().locator(row.duration).innerText(), '12 s')
      assert.equal(await thinking.nth(1).locator(row.duration).count(), 0, 'No duration when the log cannot tell')
      // No frame or background: a tool row's box must not be mistaken for reasoning.
      const box = await thinking.first().evaluate((node) => { const s = getComputedStyle(node); return [s.borderTopWidth, s.backgroundColor] })
      assert.deepEqual(box, ['0px', 'rgba(0, 0, 0, 0)'])
      await page.screenshot({ path: `${output}/${style}-${width}-folded.png`, fullPage: true })
      await thinking.nth(1).locator(row.heading).click()
      assert.match(await thinking.nth(1).locator('.sg-thinking-body').innerText(), /agent-requests-previews\.ts/)
      assert.equal(await thinking.nth(1).locator('.sg-thinking-body code').count(), 2, 'Markdown is rendered')
      await page.screenshot({ path: `${output}/${style}-${width}-open.png`, fullPage: true })
      if (style === 'console') {
        await page.evaluate(() => window.setItems(window.cases.update))
        const bubble = page.locator('.sg-bubble', { hasText: 'Je corrige les séparateurs' })
        await bubble.waitFor()
        assert.equal(await page.locator('.sg-thinking', { hasText: 'séparateurs' }).count(), 0, 'A progress update is not reasoning')
        await page.screenshot({ path: `${output}/update-${width}.png`, fullPage: true })
        if (width < 700) {
          // A phone has nothing under a message that others follow, and says it in the menu of a held finger.
          await page.evaluate(async () => (await import('/src/lib/long-press.ts')).installLongPress())
          await bubble.locator('p').first().dispatchEvent('pointerdown', { pointerType: 'touch', isPrimary: true, pointerId: 1, button: 0, clientX: 60, clientY: 60 })
          await page.getByText(/· résumé$/).waitFor()
          await page.keyboard.press('Escape')
          await page.getByRole('menu').waitFor({ state: 'detached' })
        } else {
          // What a message says of itself between two others shows with the pointer on it.
          await bubble.hover()
          await page.getByRole('button', { name: 'résumé' }).hover()
          await page.getByText('Le texte exact n’est pas disponible').first().waitFor()
          await page.mouse.move(0, 0)
        }
        await page.evaluate(() => window.setItems(window.cases.live))
        const live = page.locator('.sg-thinking-live')
        await live.locator('.sg-thinking-clipped').waitFor()
        assert.match(await live.locator('.sg-thinking-body').innerText(), /Étape 14/)
        await page.screenshot({ path: `${output}/live-${width}.png`, fullPage: true })
        await page.evaluate(() => window.setItems(window.cases.starting))
        await page.locator(row.pending).waitFor()
        assert.equal(await page.locator('.sg-thinking-body, .sg-thinking svg').count(), 0, 'Started reasoning shows its pulsing line, nothing to unfold')
        const pulsing = () => live.evaluate((node) => node.getAnimations({ subtree: true }).some((a) => a.animationName === 'sg-thinking-pulse'))
        assert.ok(await pulsing(), 'Without an activity line, pending thinking pulses on both layouts')
        await page.emulateMedia({ reducedMotion: 'reduce' })
        assert.equal(await pulsing(), false)
        await page.emulateMedia({ reducedMotion: 'no-preference' })
        await page.screenshot({ path: `${output}/starting-${width}.png`, fullPage: true })
        await page.evaluate(() => window.setItems(window.cases.liveShort))
        await page.locator('.sg-thinking-live .sg-thinking-body').waitFor()
        assert.equal(await page.locator('.sg-thinking-clipped').count(), 0, 'Short reasoning is not faded')
        await page.evaluate(() => window.setItems(window.cases.answering))
        await page.waitForFunction(() => !document.querySelector('.sg-thinking-body'))
        assert.equal(await page.locator('.sg-thinking-live').count(), 0, 'Folds once the answer starts')
      }
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, 'No horizontal overflow')
      await context.close()
    }

    {
      // Folded: one line with the duration and no preview, opened only by a click or by search.
      const { context, page } = await open(width, 'inline', 'folded')
      const thinking = page.locator('.sg-thinking')
      assert.equal(await thinking.count(), 2)
      assert.equal(await page.locator(`.sg-thinking-body, .sg-thinking ${row.preview}`).count(), 0)
      assert.equal((await thinking.first().locator(row.heading).innerText()).replace(/\s+/g, ' ').trim(), 'Réflexion 12 s', 'The separator comes from CSS')
      await page.screenshot({ path: `${output}/folded-${width}.png`, fullPage: true })
      await thinking.first().locator(row.heading).click()
      assert.match(await thinking.first().locator('.sg-thinking-body').innerText(), /primes up to 60/)
      await page.evaluate(() => window.setReveal(true))
      await page.waitForFunction(() => document.querySelectorAll('.sg-thinking-body').length === 2)
      // Search unfolds every block, but a click must still fold one: forcing them left all stuck open.
      await thinking.nth(1).locator(row.heading).click()
      assert.equal(await page.locator('.sg-thinking-body').count(), 1, 'A click folds reasoning while search is open')
      await thinking.first().locator(row.heading).click()
      assert.equal(await page.locator('.sg-thinking-body').count(), 0)
      await page.screenshot({ path: `${output}/search-folded-${width}.png`, fullPage: true })
      // Reopening the search unfolds them all again.
      await page.evaluate(() => window.setReveal(false))
      await page.evaluate(() => window.setReveal(true))
      await page.waitForFunction(() => document.querySelectorAll('.sg-thinking-body').length === 2)
      await page.evaluate(() => { window.setReveal(false); window.setItems(window.cases.live) })
      await page.locator(row.pending).waitFor()
      assert.equal(await page.locator('.sg-thinking-body').count(), 0, 'Live reasoning stays folded')
      await page.screenshot({ path: `${output}/folded-live-${width}.png`, fullPage: true })
      await page.evaluate(() => window.setItems(window.cases.starting))
      await page.waitForFunction((pending) => document.querySelector(pending) && !document.querySelector('.sg-thinking-body'), row.pending)
      await context.close()
    }

    {
      // Hidden: no reasoning row at all, and the calls around reasoning-only messages join.
      const { context, page } = await open(width, 'inline', 'hidden')
      assert.equal(await page.locator('.sg-thinking').count(), 0)
      assert.match(await page.locator('main').innerText(), /C’est corrigé/)
      await page.evaluate(() => window.setItems(window.cases.live))
      await page.waitForFunction(() => !document.querySelector('.sg-thinking'))
      await page.evaluate(() => window.setItems(window.cases.starting))
      await page.waitForFunction(() => !document.querySelector('.sg-thinking'))
      await page.screenshot({ path: `${output}/hidden-${width}.png`, fullPage: true })
      await context.close()
    }
  }
  assert.deepEqual(errors, [])
  console.log(`thinking UI check passed; screenshots in ${output}`)
} finally {
  await browser?.close()
  vite.kill()
}
