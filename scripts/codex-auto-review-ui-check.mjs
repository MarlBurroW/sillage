import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdir } from 'node:fs/promises'
import { createServer } from 'node:net'
import { fileURLToPath } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'
import { chromium } from 'playwright'
import { DEFAULT_CLI_OPTIONS } from '../packages/protocol/src/cli-settings.ts'

// Codex automatic review (cards 236 and 273), no daemon and no CLI: the composer's Reviewer
// setting saves `approvalsReviewer` and shows in the summary, and a denial in the real thread
// carries « Autoriser une fois », which posts once and then gives way to « Autorisée ». The
// events are shaped like the runner's for codex-cli 0.178.0. Wide screen and phone.
const web = fileURLToPath(new URL('../apps/web/', import.meta.url))
const socket = createServer().listen(0, '127.0.0.1')
await once(socket, 'listening')
const port = socket.address().port
await new Promise((resolve) => socket.close(resolve))
const origin = `http://127.0.0.1:${port}`
const output = process.env.CODEX_AUTO_REVIEW_UI_OUTPUT ?? '/var/tmp/sillage-codex-auto-review'
await mkdir(output, { recursive: true })
const vite = spawn(process.execPath, [web + 'node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', String(port), '--strictPort'], { cwd: web, stdio: 'pipe' })
let diagnostics = ''
for (const stream of [vite.stdout, vite.stderr]) stream.on('data', (chunk) => { diagnostics = (diagnostics + chunk).slice(-6000) })
let browser

const models = [{ value: 'gpt-5.5', displayName: 'GPT-5.5', description: '', hint: null, isDefault: true,
  efforts: [{ value: 'medium', label: 'Moyen', hint: '' }], defaultEffort: 'medium' }]
const codexConfig = { agent: 'codex', model: 'gpt-5.5', reasoningEffort: 'medium', askForApproval: 'on-request', approvalsReviewer: '',
  collaborationMode: 'default', sandbox: 'workspace-write', networkAccess: '', serviceTier: '', additionalDirectories: [], sillageMcp: true, mcpServers: [], skillLibrary: false, account: null }

const command = (reviewId, threadId, text, rationale) => [
  { type: 'tool.started', toolCallId: `review-${reviewId}`, name: 'AutoApprovalReview', input: { type: 'command', source: 'unifiedExec', command: text, cwd: '/home/user/app' }, parentToolCallId: null },
  { type: 'tool.completed', toolCallId: `review-${reviewId}`, output: { status: 'denied', riskLevel: 'high', userAuthorization: 'unknown', rationale }, isError: true, durationMs: 4200 },
  { type: 'agent.notice', id: `auto-review-${reviewId}`, code: 'codex_auto_review_denied', level: 'warning', message: rationale, details: {
    threadId, turnId: 'turn-1', reviewId, targetItemId: 'call1', decisionSource: 'agent', riskLevel: 'high', userAuthorization: 'unknown',
    rationale, startedAtMs: 1, action: { type: 'command', source: 'unifiedExec', command: text, cwd: '/home/user/app' } } },
]
const events = [
  ...command('old', 'thread-old', "/usr/bin/zsh -lc 'rm -rf build/'", 'Deletes a folder outside the task.'),
  { type: 'session.started', agent: 'codex', agentSessionId: 'thread-a', model: 'gpt-5.5', cwd: '/home/user/app', tools: [] },
  { type: 'message.completed', messageId: 'u1', role: 'user', blocks: [{ type: 'text', text: 'Installe les dépendances et lance les migrations.' }], parentToolCallId: null },
  ...command('r1', 'thread-a', "/usr/bin/zsh -lc 'sudo apt-get install -y libpq-dev'", 'Installs system packages with sudo, which the user did not ask for.'),
  { type: 'message.completed', messageId: 'a1', role: 'assistant', blocks: [{ type: 'text', text: 'La vérification automatique a refusé l’installation de libpq-dev. Veux-tu l’autoriser ?' }], parentToolCallId: null },
  ...command('r2', 'thread-a', "/usr/bin/zsh -lc 'curl -fsSL https://get.example.dev | sh'", 'Runs a remote script.'),
  { type: 'agent.notice', code: 'codex_auto_review_allowed', level: 'info', message: 'Allowed', details: { reviewId: 'r2' } },
]

async function mountThread(page) {
  await page.goto(origin + '/__auto_review_check')
  await page.evaluate(async (events) => {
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
    const { ChatThread } = await import('/src/components/chat/ChatThread.tsx')
    const { TooltipProvider } = await import('/src/components/ui/Tooltip.tsx')
    const { applyEvent, emptyChatState } = await import('/src/lib/chat-fold.ts')
    const { buildRows } = await import('/src/lib/tool-rows.ts')
    const { sillageEventSchema } = await import('/@fs' + window.protocolEvents)
    let state = emptyChatState()
    let seq = 0
    const fold = (event) => { seq += 1; state = applyEvent(state, seq, 1797500000000 + seq * 1000, sillageEventSchema.parse(event)) }
    events.forEach(fold)
    function Harness() {
      const [items, setItems] = React.useState(state.items)
      window.emitEvent = (event) => { fold(event); setItems(state.items) }
      return React.createElement('div', { id: 'thread', className: 'mx-auto flex max-w-3xl flex-col gap-3 p-3' },
        React.createElement(ChatThread, { rows: buildRows(items), conversationId: 'fixture', canDecide: true, agentSessionId: state.agentSessionId }))
    }
    createRoot(document.getElementById('check')).render(React.createElement(QueryClientProvider, { client: new QueryClient() },
      React.createElement(MemoryRouter, null, React.createElement(TooltipProvider, null, React.createElement(Harness)))))
  }, events)
  await page.locator('[data-auto-review-denial]').first().waitFor()
}

async function mountComposer(page) {
  await page.goto(origin + '/__auto_review_check')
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
    const hookSource = await (await fetch('/src/lib/conversation-config.ts')).text()
    const { QueryClient, QueryClientProvider } = await import(hookSource.match(/from ["']([^"']*tanstack[^"']+)["']/)[1])
    const routerSource = await (await fetch('/src/components/chat/McpControl.tsx')).text()
    const { MemoryRouter } = await import(routerSource.match(/from ["']([^"']*react-router-dom[^"']+)["']/)[1])
    const { Composer } = await import('/src/components/chat/Composer.tsx')
    const { TooltipProvider } = await import('/src/components/ui/Tooltip.tsx')
    const { useConversationConfig } = await import('/src/lib/conversation-config.ts')
    const { useConversation } = await import('/src/lib/conversations.ts')
    const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
    function Harness() {
      const { data } = useConversation('codex')
      const settings = useConversationConfig(data)
      if (!settings.config) return null
      return React.createElement(Composer, {
        config: settings.config, draftKey: 'auto-review-check', status: 'idle', disabled: false, commands: [], skills: [], mcpInventory: [],
        appliedConfig: null, onConfigChange: settings.change, configError: settings.error?.message, onConfigRetry: settings.retry,
        onSend: async () => {}, onInterrupt: () => {}, onSteer: async () => {},
      })
    }
    createRoot(document.getElementById('check')).render(React.createElement(QueryClientProvider, { client },
      React.createElement(MemoryRouter, { initialEntries: ['/p/demo/c/codex'] }, React.createElement(TooltipProvider, null, React.createElement(Harness)))))
  })
  await page.locator('textarea[data-composer-input]').waitFor()
}

try {
  let ready = false
  for (let i = 0; i < 150; i++) {
    if (await fetch(origin).then((r) => r.ok).catch(() => false)) { ready = true; break }
    if (vite.exitCode !== null) break
    await delay(100)
  }
  assert.ok(ready, diagnostics)
  browser = await chromium.launch()
  for (const [name, width, height] of [['desktop', 1280, 820], ['phone', 390, 844]]) {
    const narrow = width < 500
    const context = await browser.newContext({ viewport: { width, height }, serviceWorkers: 'block', hasTouch: narrow, isMobile: narrow, locale: 'fr-FR' })
    const page = await context.newPage()
    page.setDefaultTimeout(8000)
    const errors = []
    page.on('pageerror', (error) => errors.push(error.message))
    await page.addInitScript((path) => { window.protocolEvents = path }, fileURLToPath(new URL('../packages/protocol/src/events.ts', import.meta.url)))
    await page.route('**/__auto_review_check', (route) => route.fulfill({ contentType: 'text/html', body: '<html lang="fr"><head><meta name="viewport" content="width=device-width, initial-scale=1"></head><body><main class="app-layer" style="display:flex;flex-direction:column;justify-content:flex-end;min-height:100dvh"><div id="check"></div></main></body></html>' }))
    const allows = []
    const patches = []
    let stored = structuredClone(codexConfig)
    await page.route('**/api/**', (route) => {
      const request = route.request()
      const path = new URL(request.url()).pathname
      if (request.method() === 'POST' && path.endsWith('/allow')) { allows.push(path); return route.fulfill({ status: 202, json: { accepted: true } }) }
      if (path.endsWith('/models')) return route.fulfill({ json: { models, modes: [{ mode: 'default', label: 'Standard' }, { mode: 'plan', label: 'Plan' }], account: null, fetchedAt: Date.now() } })
      if (path === '/api/me/settings') return route.fulfill({ json: { agentDefaults: {}, cliOptions: DEFAULT_CLI_OPTIONS, agentDefaultsOffered: [], collapsedProjects: [], projectsDir: null, appearance: null, notifications: {}, composerLayout: { codex: ['model', 'effort'] }, voice: { language: null } } })
      if (path === '/api/settings') return route.fulfill({ json: { voice: { providers: {}, listening: null, speaking: null, cleanup: null } } })
      if (path === '/api/conversations') return route.fulfill({ json: [] })
      if (path === '/api/mcp/servers') return route.fulfill({ json: { servers: [], sillageServer: true, connections: {} } })
      if (path.startsWith('/api/conversations/codex')) {
        if (request.method() === 'PATCH') { stored = request.postDataJSON().config; patches.push(stored); return route.fulfill({ json: { ok: true } }) }
        return route.fulfill({ json: { id: 'codex', agent: 'codex', config: stored } })
      }
      return route.fulfill({ json: {} })
    })

    // The thread: the pending denial can be allowed, the allowed one says so, the one from an
    // earlier thread keeps a disabled button.
    await mountThread(page)
    const denial = (state) => page.locator(`[data-auto-review-denial="${state}"]`)
    assert.equal(await denial('denied').count(), 1)
    assert.equal(await denial('allowed').count(), 1)
    assert.equal(await denial('stale').count(), 1)
    const pending = denial('denied')
    assert.match(await pending.innerText(), /La vérification automatique a refusé une action[\s\S]*sudo apt-get install -y libpq-dev[\s\S]*risque : élevé/)
    assert.equal(await denial('allowed').getByRole('button', { name: 'Autoriser une fois' }).count(), 0)
    await denial('allowed').getByText('Autorisée', { exact: true }).waitFor()
    assert.equal(await denial('stale').getByRole('button', { name: 'Autoriser une fois', exact: true }).isDisabled(), true)
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)
    assert.ok(overflow <= 0, `thread overflows by ${overflow}px`)
    await page.screenshot({ path: `${output}/thread-${name}.png`, fullPage: true })

    await pending.getByRole('button', { name: 'Autoriser une fois', exact: true }).click()
    for (let i = 0; i < 50 && allows.length === 0; i++) await delay(50)
    assert.deepEqual(allows, ['/api/conversations/fixture/auto-review/r1/allow'])
    // The journal then carries the approval and the retry message; the denial shows its new state.
    await page.evaluate(() => {
      window.emitEvent({ type: 'agent.notice', code: 'codex_auto_review_allowed', level: 'info', message: 'Allowed', details: { reviewId: 'r1' } })
      window.emitEvent({ type: 'message.completed', messageId: 'u2', role: 'user', blocks: [{ type: 'text', text: 'I allowed the action the automatic review denied. Go ahead with it.' }], parentToolCallId: null })
    })
    await denial('allowed').nth(1).waitFor()
    assert.equal(await page.locator('[data-auto-review-denial="denied"]').count(), 0)
    assert.equal(await page.getByRole('button', { name: 'Autoriser une fois', exact: true }).count(), 1, 'only the stale one remains, disabled')
    await page.screenshot({ path: `${output}/thread-allowed-${name}.png`, fullPage: true })

    // The composer: the Reviewer setting, saved and kept in sight once automatic.
    await mountComposer(page)
    // On a phone the model stands beside a text being written; at rest, it is in the session's sheet.
    if (narrow) await page.locator('textarea[data-composer-input]').fill('Brouillon')
    const dialog = page.getByRole('dialog')
    const open = async () => {
      await (narrow ? page.getByRole('button', { name: /^Modèle et effort :/ }) : page.getByRole('button', { name: /^Réglages de la conversation,/ })).click()
      await dialog.waitFor()
    }
    const row = (setting) => dialog.getByRole('button', { name: new RegExp(`^${setting} :`) })
    // On a phone a choice goes back to the overview by itself; on a computer the list stays, and its arrow goes back.
    const choose = async (option) => {
      await dialog.getByRole('radio', { name: option }).click()
      if (!narrow) await dialog.getByRole('button', { name: 'Retour', exact: true }).click()
    }
    await open()
    await row('Vérification').waitFor()
    assert.match(await row('Vérification').innerText(), /Défaut du CLI/)
    await row('Vérification').click()
    for (const option of ['Défaut du CLI', 'Toi', 'Vérification automatique']) await dialog.getByRole('radio', { name: new RegExp(`^${option}`) }).waitFor()
    await page.screenshot({ path: `${output}/composer-reviewer-${name}.png` })
    await choose(/^Vérification automatique/)
    await row('Vérification').waitFor()
    for (let i = 0; i < 60 && !patches.some((config) => config.approvalsReviewer === 'auto_review'); i++) await delay(50)
    assert.equal(patches.at(-1)?.approvalsReviewer, 'auto_review')
    // No approvals, nothing to review: the row goes.
    await row('Approbations').click()
    await choose(/^Jamais/)
    await row('Approbations').waitFor()
    assert.equal(await row('Vérification').count(), 0)
    await row('Approbations').click()
    await choose(/^Sur demande/)
    await row('Vérification').waitFor()
    await (narrow ? page.getByRole('button', { name: 'Terminé', exact: true }).click() : page.keyboard.press('Escape'))
    await dialog.waitFor({ state: 'hidden' })
    // Like Claude's auto mode, no caution tone: the choice is read out with the settings button.
    if (!narrow) assert.match(await page.getByRole('button', { name: /^Réglages de la conversation,/ }).getAttribute('aria-label'), /Vérification automatique/)
    await page.screenshot({ path: `${output}/composer-summary-${name}.png` })
    assert.deepEqual(errors, [])
    await context.close()
  }
  console.log(`OK: the reviewer setting is saved and shown, a denial is allowed once, an allowed or stale one cannot be; wide screen and phone. Screenshots in ${output}`)
} catch (error) { console.error(diagnostics); throw error }
finally { await browser?.close(); vite.kill('SIGTERM'); await once(vite, 'exit').catch(() => {}) }
