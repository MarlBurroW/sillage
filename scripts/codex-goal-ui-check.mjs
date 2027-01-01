import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdir } from 'node:fs/promises'
import { createServer } from 'node:net'
import { fileURLToPath } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'
import { chromium } from 'playwright'

// A Codex thread goal in the Agents pane (card #122), on events shaped like the runner's for
// codex-cli 0.172.0, with no daemon: an active goal is background work whose stop button pauses
// it, while a Codex sub-agent beside it keeps no stop button (Codex cannot stop one). Wide screen
// and phone.
const web = fileURLToPath(new URL('../apps/web/', import.meta.url))
const socket = createServer().listen(0, '127.0.0.1')
await once(socket, 'listening')
const port = socket.address().port
await new Promise((resolve) => socket.close(resolve))
const origin = `http://127.0.0.1:${port}`
const output = process.env.CODEX_GOAL_UI_OUTPUT ?? '/var/tmp/sillage-codex-goal'
await mkdir(output, { recursive: true })
const vite = spawn(process.execPath, [web + 'node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', String(port), '--strictPort'], { cwd: web, stdio: 'pipe' })
let diagnostics = ''
for (const stream of [vite.stdout, vite.stderr]) stream.on('data', (chunk) => { diagnostics = (diagnostics + chunk).slice(-6000) })
let browser
const errors = []

async function mount(page) {
  await page.goto(origin + '/__codex_goal_check')
  await page.evaluate(async () => {
    const refresh = (await import('/@react-refresh')).default
    refresh.injectIntoGlobalHook(window)
    window.$RefreshReg$ = () => {}
    window.$RefreshSig$ = () => (type) => type
    window.__vite_plugin_react_preamble_installed__ = true
    document.documentElement.dataset.theme = 'dark'
    localStorage.setItem('sillage.locale', 'fr')
    await (await import('/src/lib/i18n/index.ts')).initLocale()
    await import('/src/styles/index.css')
    const React = (await import('/node_modules/.vite/deps/react.js')).default
    const { createRoot } = (await import('/node_modules/.vite/deps/react-dom_client.js')).default
    const source = await (await fetch('/src/lib/user-settings.ts')).text()
    const { QueryClient, QueryClientProvider } = await import(source.match(/from ["']([^"']*tanstack[^"']+)["']/)[1])
    const routerSource = await (await fetch('/src/routes/SettingsPage.tsx')).text()
    const { MemoryRouter } = await import(routerSource.match(/from ["']([^"']*react-router-dom[^"']+)["']/)[1])
    const { AgentsPane } = await import('/src/components/panel/AgentsPane.tsx')
    // A phone gives its panel to the panes: they are its pages there, lines beside a page elsewhere.
    const { PhonePanelProvider } = await import('/src/components/phone/PanelPage.tsx')
    const framed = (pane) => window.innerWidth >= 600 ? pane : React.createElement(PhonePanelProvider, { value: { back: { label: 'Retour', go: () => {} }, earlier: null } }, pane)
    const { TooltipProvider } = await import('/src/components/ui/Tooltip.tsx')
    const { applyEvent, emptyChatState, noticeText } = await import('/src/lib/chat-fold.ts')
    const { sillageEventSchema } = await import('/@fs' + window.protocolEvents)
    const { buildSubAgents } = await import('/src/lib/subagents.ts')
    const { buildBackground } = await import('/src/lib/background.ts')

    const goal = { objective: 'Améliorer les graphismes de Power Rush', status: 'active', tokensUsed: 813572, tokenBudget: 1000000, timeUsedSeconds: 5400 }
    const events = [
      { type: 'agent.notice', id: 'codex-goal:root', code: 'codex_goal', level: 'info', message: 'Codex goal (active): ' + goal.objective, details: goal },
      { type: 'background.updated', tasks: [
        { id: 'child', kind: 'agent', description: 'Euclid' },
        { id: 'codex-goal', kind: 'goal', description: goal.objective, stoppable: true },
      ] },
    ]
    let state = emptyChatState()
    events.forEach((event, index) => { state = applyEvent(state, index + 1, 1795545600000 + index * 1000, sillageEventSchema.parse(event)) })
    window.goalNotice = noticeText(state.items.find((item) => item.kind === 'notice'))
    const agents = buildSubAgents(state.items, state.tasks)
    const background = buildBackground(state)
    const wide = window.innerWidth >= 600
    const root = createRoot(document.getElementById('check'))
    const { ThreadGoalDialog } = await import('/src/components/chat/ThreadGoalDialog.tsx')
    window.showEditor = () => root.render(React.createElement(QueryClientProvider, { client: new QueryClient() },
      React.createElement(MemoryRouter, null, React.createElement(TooltipProvider, null,
        React.createElement(ThreadGoalDialog, { conversationId: 'fixture', threadId: 'root', onClose: () => root.render(null) })))))
    root.render(React.createElement(QueryClientProvider, { client: new QueryClient() },
      React.createElement(MemoryRouter, null, React.createElement(TooltipProvider, null,
        React.createElement('aside', { id: 'pane', className: `flex min-h-0 flex-col border border-line${window.innerWidth >= 600 ? ' tool-panel' : ''}`, style: { height: '100dvh', width: wide ? 420 : '100%' } },
          framed(React.createElement(AgentsPane, { conversationId: 'fixture', agent: 'codex', agents, background, workflows: new Map(), selectedId: null })))))))
  })
  await page.locator('#pane').getByText('Améliorer les graphismes de Power Rush').first().waitFor()
}

try {
  for (let i = 0; i < 150; i++) { if (await fetch(origin).then((r) => r.ok).catch(() => false)) break; await delay(100) }
  browser = await chromium.launch({ channel: 'chromium', chromiumSandbox: true })
  for (const [name, width, height] of [['desktop', 1280, 800], ['phone', 390, 844]]) {
    const context = await browser.newContext({ viewport: { width, height }, serviceWorkers: 'block', hasTouch: width < 600 })
    const page = await context.newPage()
    page.on('pageerror', (error) => errors.push(error.message))
    await page.addInitScript((path) => { window.protocolEvents = path }, fileURLToPath(new URL('../packages/protocol/src/events.ts', import.meta.url)))
    await page.route('**/__codex_goal_check', (route) => route.fulfill({ contentType: 'text/html', body: '<html><meta name="viewport" content="width=device-width, initial-scale=1"><body><div id="check"></div></body></html>' }))
    const stops = []
    const requests = []
    let goal = null
    await page.route('**/api/**', (route) => {
      const path = new URL(route.request().url()).pathname
      if (route.request().method() === 'POST' && path.endsWith('/stop')) { stops.push(path); return route.fulfill({ status: 202, json: { accepted: true } }) }
      if (path === '/api/conversations/fixture/goal') {
        const input = route.request().postDataJSON()
        requests.push(input)
        if (input.action === 'create') {
          goal = { threadId: 'root', objective: input.objective, status: 'paused', tokenBudget: input.tokenBudget,
            tokensUsed: 0, timeUsedSeconds: 0, createdAt: 1, updatedAt: 1 }
        } else if (input.action === 'resume') {
          goal = { ...goal, status: 'active', tokenBudget: input.tokenBudget, tokensUsed: 125 }
        } else if (input.action === 'pause') goal = { ...goal, status: 'paused' }
        else if (input.action === 'clear') goal = null
        return route.fulfill({ json: { goal } })
      }
      return route.fulfill({ json: {} })
    })
    await mount(page)
    const pane = page.locator('#pane')

    // The thread line says the state and the tokens spent against the budget, in French.
    // French groups thousands with a narrow no-break space.
    assert.equal((await page.evaluate(() => window.goalNotice)).replace(/\s/g, ' '), 'Objectif en cours : Améliorer les graphismes de Power Rush · 813 572 tokens sur 1 000 000')
    const section = name === 'phone' ? await pane.locator('section', { hasText: 'Travail de fond' }).innerText() : (await pane.innerText()).split(/\nSous-agents\b/i)[0]
    assert.match(section, /Travail de fond[\s\S]*Objectif/i)
    // Only the goal can be stopped: Codex has no stop for a sub-agent.
    const pause = pane.getByRole('button', { name: 'Suspendre cet objectif', exact: true })
    assert.equal(await pause.count(), 1)
    assert.equal(await pane.getByRole('button', { name: 'Arrêter ce travail de fond', exact: true }).count(), 0)
    await pause.click()
    for (let i = 0; i < 50 && stops.length === 0; i++) await delay(50)
    assert.deepEqual(stops, ['/api/conversations/fixture/background/codex-goal/stop'])
    const overflow = await pane.evaluate((node) => node.scrollWidth - node.clientWidth)
    assert.ok(overflow <= 0, `pane overflows by ${overflow}px`)
    await page.screenshot({ path: `${output}/${name}.png`, fullPage: true })
    await page.evaluate(() => window.showEditor())
    const dialog = page.getByRole('dialog', { name: 'Objectif Codex' })
    const button = name => dialog.getByRole('button', { name, exact: true })
    const budget = dialog.getByRole('textbox', { name: /Budget total en tokens/ })
    await dialog.getByRole('textbox', { name: 'Objectif', exact: true }).fill('Relire les notes de version')
    if (name === 'desktop') {
      await page.keyboard.press('Escape')
      await page.getByRole('button', { name: 'Continuer à écrire' }).click()
      assert.equal(await dialog.locator('textarea').inputValue(), 'Relire les notes de version')
    }
    await budget.fill('0')
    assert.ok(await button('Créer en pause').isDisabled())
    await budget.fill('5000')
    await button('Créer en pause').click()
    await button('Démarrer').waitFor()
    assert.deepEqual(requests.at(-1), { action: 'create', threadId: 'root', objective: 'Relire les notes de version', tokenBudget: 5000 })
    assert.equal(goal.status, 'paused')
    assert.ok(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth))
    await page.screenshot({ path: `${output}/${name}-editor.png` })
    // A saved objective is no longer a draft. Closing must not ask to throw it away.
    await page.keyboard.press('Escape')
    await dialog.waitFor({ state: 'hidden', timeout: 3000 })
    await page.evaluate(() => window.showEditor())
    await button('Démarrer').click()
    await button('Mettre en pause').click()
    await budget.fill('125')
    assert.ok(await button('Reprendre').isDisabled())
    await budget.fill('')
    await button('Reprendre').click()
    const unlimited = page.getByRole('dialog', { name: 'Démarrer sans budget ?' })
    await unlimited.waitFor()
    assert.equal(goal.status, 'paused')
    await unlimited.getByRole('button', { name: 'Reprendre' }).click()
    await button('Mettre en pause').click()
    assert.equal(goal.tokenBudget, null)
    await button('Effacer').click()
    const clear = page.getByRole('dialog', { name: 'Effacer cet objectif ?' })
    await clear.getByRole('button', { name: 'Effacer' }).click()
    await button('Créer en pause').waitFor()
    assert.deepEqual(requests.map(r => r.action), ['get', 'create', 'get', 'resume', 'pause', 'resume', 'pause', 'clear'])
    assert.equal(goal, null)
    await context.close()
  }
  assert.deepEqual(errors, [])
  console.log(`OK: the goal is stoppable background work, sub-agents are not, the thread line is translated; wide screen and phone. Screenshots in ${output}`)
} catch (error) { console.error(diagnostics); throw error }
finally { await browser?.close(); vite.kill('SIGTERM'); await once(vite, 'exit').catch(() => {}) }
