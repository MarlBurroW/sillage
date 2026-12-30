import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { createServer } from 'node:net'
import { fileURLToPath } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'
import { chromium } from 'playwright'
import { DEFAULT_CLI_OPTIONS } from '../packages/protocol/src/cli-settings.ts'

// Real composer and save queue; mocked API, no CLI launched.
const APPLE = process.platform === 'darwin'
const web = fileURLToPath(new URL('../apps/web/', import.meta.url))
const socket = createServer().listen(0, '127.0.0.1')
await once(socket, 'listening')
const port = socket.address().port
await new Promise((resolve) => socket.close(resolve))
const origin = `http://127.0.0.1:${port}`
const vite = spawn(process.execPath, [web + 'node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', String(port), '--strictPort'], { cwd: web, stdio: 'pipe' })
let diagnostics = ''
for (const stream of [vite.stdout, vite.stderr]) stream.on('data', (chunk) => { diagnostics = (diagnostics + chunk).slice(-6000) })
let browser

const efforts = [
  { value: 'low', label: 'Faible', hint: 'Réflexion limitée' },
  { value: 'medium', label: 'Moyen', hint: 'Réflexion intermédiaire' },
  { value: 'high', label: 'Élevé', hint: 'Réflexion approfondie' },
  // `xhigh` makes Ultracode available, therefore pinnable.
  { value: 'xhigh', label: 'Maximal', hint: 'Réflexion la plus longue' },
]
const models = [
  // Codex speed tiers as model/list names them; Beta has none.
  // Long enough to compete with Send on a narrow phone even with a compact system font.
  { value: 'alpha', displayName: 'Modèle Alpha Turbo', description: 'Premier modèle', hint: 'alpha-v1', isDefault: true, efforts, defaultEffort: 'medium',
    serviceTiers: [{ id: 'priority', name: 'Fast', description: '2x speed, increased usage' }] },
  { value: 'beta', displayName: 'Modèle Beta', description: 'Second modèle', hint: null, isDefault: false, efforts: efforts.slice(0, 2), defaultEffort: 'medium' },
  { value: 'none', displayName: 'Sans réflexion', description: 'Sans niveau configurable', hint: null, isDefault: false, efforts: [], defaultEffort: null },
]
const initial = {
  codex: { agent: 'codex', model: 'alpha', reasoningEffort: 'high', askForApproval: 'on-request', collaborationMode: 'default', sandbox: 'workspace-write', sillageMcp: true, mcpServers: [] },
  claude: { agent: 'claude', model: 'alpha', effort: 'high', permissionMode: 'manual', strictMcp: false, sillageMcp: true, mcpServers: [] },
}

async function mount(page, phone) {
  await page.goto(`${origin}/__composer_check`)
  await page.evaluate(async () => {
    const refresh = (await import('/@react-refresh')).default
    refresh.injectIntoGlobalHook(window)
    window.$RefreshReg$ = () => {}
    window.$RefreshSig$ = () => (type) => type
    window.__vite_plugin_react_preamble_installed__ = true
    localStorage.setItem('sillage.locale', 'fr')
    document.documentElement.dataset.theme = 'light'
    await import('/src/styles/index.css')
    await import('/src/styles/concentration.css')
    const React = (await import('/node_modules/.vite/deps/react.js')).default
    const { createRoot } = (await import('/node_modules/.vite/deps/react-dom_client.js')).default
    const hookSource = await (await fetch('/src/lib/conversation-config.ts')).text()
    const queryModule = hookSource.match(/from ["']([^"']*tanstack[^"']+)["']/)[1]
    const { QueryClient, QueryClientProvider } = await import(queryModule)
    const routerSource = await (await fetch('/src/components/chat/McpControl.tsx')).text()
    const routerModule = routerSource.match(/from ["']([^"']*react-router-dom[^"']+)["']/)[1]
    const { MemoryRouter } = await import(routerModule)
    const { Composer } = await import('/src/components/chat/Composer.tsx')
    const { QueuedMessages } = await import('/src/components/chat/QueuedMessages.tsx')
    const { applyEvent, emptyChatState } = await import('/src/lib/chat-fold.ts')
    function QueueHarness() {
      const [fold] = React.useState(emptyChatState)
      const [messages, setMessages] = React.useState([])
      const [owner, setOwner] = React.useState(true)
      window.setQueueOwner = setOwner
      window.queueEvent = (event) => {
        applyEvent(fold, fold.lastSeq + 1, Date.now(), event)
        setMessages(fold.queued)
      }
      return React.createElement(QueuedMessages, { conversationId: 'codex', messages, canCancel: owner, canSteer: owner })
    }
    const { toggleConcentration } = await import('/src/lib/concentration.ts')
    window.toggleConcentration = toggleConcentration
    const { TooltipProvider } = await import('/src/components/ui/Tooltip.tsx')
    const { useConversationConfig } = await import('/src/lib/conversation-config.ts')
    const { useConversation, sendMessage } = await import('/src/lib/conversations.ts')
    const { useVisualViewport } = await import('/src/lib/viewport.ts')
    const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
    window.client = client
    function Harness() {
      const [id, setId] = React.useState('codex')
      const [disabled, setDisabled] = React.useState(false)
      const [catalog, setCatalog] = React.useState(false)
      const [running, setRunning] = React.useState(false)
      window.setRunning = setRunning
      useVisualViewport()
      const { data } = useConversation(id)
      const settings = useConversationConfig(data)
      window.setConversation = setId
      window.setReadOnly = setDisabled
      window.setCatalog = setCatalog
      window.settings = settings
      if (!settings.config) return null
      return React.createElement(Composer, {
        key: id, config: settings.config, draftKey: `composer-test-${id}`, status: running ? 'running' : 'idle', disabled,
        commands: catalog ? [{ name: 'review', aliases: [], description: 'Review the draft', argumentHint: '' }] : [],
        skills: catalog ? [{ name: 'writing', description: 'Edit prose', path: '/skills/writing' }] : [], mcpInventory: [{ name: 'CLI externe', external: true, tools: [{ name: 'read' }] }],
        // Permission mode, suggestions and the Bash sandbox are launch-only: the running session keeps the old values.
        appliedConfig: data?.config.agent === 'claude' ? { ...data.config, permissionMode: 'manual', promptSuggestions: false, bashSandbox: false } : null,
        onConfigChange: settings.change, configError: settings.error?.message, onConfigRetry: settings.retry,
        onSend: async (text, attachments, mentions, skills, messageId) => { await settings.flush(); await sendMessage(id, messageId, text, attachments, mentions, skills) },
        onInterrupt: () => { window.interrupted = true },
        onSteer: async () => { window.steered = true },
      })
    }
    createRoot(document.getElementById('check')).render(React.createElement(QueryClientProvider, { client }, React.createElement(MemoryRouter, { initialEntries: ['/p/demo/c/demo'] }, React.createElement(TooltipProvider, null, React.createElement(QueueHarness), React.createElement(Harness)))))
  })
  // On a phone the settings come with the text: at rest, the field is a line between its buttons.
  if (phone) await page.locator('textarea[data-composer-input]').waitFor()
  else await page.getByRole('button', { name: 'Modèle et effort : Modèle Alpha Turbo · Élevé', exact: true }).waitFor()
}

async function checkQueueRecovery(page) {
  const calls = []
  await page.route('**/api/conversations/codex/queue/**', (route) => {
    const request = route.request()
    calls.push([request.method(), new URL(request.url()).pathname, request.postDataJSON()?.recoveryToken])
    return route.fulfill({ json: {} })
  })
  const held = { type: 'message.queued', queueId: 'held-id', text: 'Préparer le rapport', attachmentCount: 0, recovery: 'held', recoveryToken: 'held-token' }
  const uncertain = { ...held, queueId: 'uncertain-id', text: 'Publier le rapport', recovery: 'uncertain', recoveryToken: 'uncertain-token' }
  const emit = (event) => page.evaluate((event) => window.queueEvent(event), event)
  await emit(held)
  await emit(uncertain)
  const resume = page.getByRole('button', { name: 'Reprendre l’envoi', exact: true })
  const resend = page.getByRole('button', { name: 'Renvoyer le message', exact: true })
  const steer = page.getByRole('button', { name: /^Infléchir maintenant/ })
  await page.getByText('Envoi suspendu', { exact: true }).waitFor()
  await page.getByText('Réception non confirmée', { exact: true }).waitFor()
  assert.equal(await steer.count(), 0)
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))

  await page.evaluate(() => window.setQueueOwner(false))
  await resume.waitFor({ state: 'detached' })
  assert.equal(await resend.count(), 0)
  await page.evaluate(() => window.setQueueOwner(true))
  await Promise.all([
    page.waitForResponse((response) => response.url().endsWith('/held-id/resume')),
    resume.click(),
  ])
  await page.getByText('Envoi suspendu', { exact: true }).waitFor()
  await emit({ ...held, recovery: undefined })
  await steer.waitFor()
  // Sent now, its line goes: on a computer one goes on writing.
  await Promise.all([page.waitForResponse((response) => response.url().endsWith('/held-id/steer')), steer.click()])
  if (await page.evaluate(() => !matchMedia('(pointer: coarse)').matches)) await page.waitForFunction(() => document.activeElement?.matches('textarea[data-composer-input]'))
  await emit({ type: 'message.dequeued', queueId: 'held-id' })
  await steer.waitFor({ state: 'detached' })

  await resend.click()
  const dialog = page.getByRole('dialog', { name: 'Renvoyer ce message ?' })
  await dialog.getByText('Publier le rapport', { exact: true }).waitFor()
  // A later ambiguous attempt invalidates a confirmation still open in another tab.
  await emit({ ...uncertain, recoveryToken: 'second-attempt' })
  await dialog.waitFor({ state: 'detached' })
  await resend.click()
  await dialog.getByRole('button', { name: 'Annuler', exact: true }).click()
  assert.equal(calls.length, 2)
  await resend.click()
  await Promise.all([
    page.waitForResponse((response) => response.url().endsWith('/uncertain-id/resume')),
    dialog.getByRole('button', { name: 'Renvoyer le message', exact: true }).click(),
  ])
  assert.deepEqual(calls, [
    ['POST', '/api/conversations/codex/queue/held-id/resume', 'held-token'],
    ['POST', '/api/conversations/codex/queue/held-id/steer', undefined],
    ['POST', '/api/conversations/codex/queue/uncertain-id/resume', 'second-attempt'],
  ])
  await emit({ type: 'message.dequeued', queueId: 'uncertain-id' })
  await resend.waitFor({ state: 'detached' })
}

try {
  let ready = false
  for (let i = 0; i < 150; i++) {
    if (await fetch(origin).then((r) => r.ok).catch(() => false)) { ready = true; break }
    if (vite.exitCode !== null) break
    await delay(100)
  }
  assert.ok(ready, diagnostics)
  browser = await chromium.launch({ channel: 'chromium', chromiumSandbox: true })
  for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }, { width: 320, height: 640 }, { width: 667, height: 375 }]) {
    const context = await browser.newContext({ viewport, hasTouch: viewport.width < 700, isMobile: viewport.width < 700, locale: 'fr-FR', serviceWorkers: 'block' })
    const page = await context.newPage()
    page.setDefaultTimeout(8000)
    const errors = []
    page.on('pageerror', (error) => errors.push(error.message))
    const stored = structuredClone(initial)
    // Account settings, including pinned bar: protocol default initially.
    const account = { agentDefaults: {}, cliOptions: DEFAULT_CLI_OPTIONS, collapsedProjects: [], projectsDir: null, appearance: null, notifications: {}, composerLayout: { claude: ['model', 'effort'], codex: ['model', 'effort'], opencode: [], grok: [] }, voice: { language: null } }
    const layouts = []
    const patches = []
    const messages = []
    let hold = null
    let loseNextMessageReply = false
    let failNext = false
    let catalogRefreshes = 0
    // The host lacks what Claude Code's Bash sandbox needs until a check past the server cache.
    let sandboxRefreshes = 0
    let active = 0
    let maxActive = 0
    await page.route('**/__composer_check', (route) => route.fulfill({ contentType: 'text/html', body: '<html lang="fr"><head><meta name="viewport" content="width=device-width, initial-scale=1"></head><body><main class="app-layer" style="display:flex;flex-direction:column;justify-content:flex-end"><div id="check"></div></main></body></html>' }))
    await page.route('**/api/**', async (route) => {
      const request = route.request()
      const path = new URL(request.url()).pathname
      const id = path.split('/')[3]
      if (path.endsWith('/models')) {
        // Refreshing bypasses the server cache and may reveal a model the plan unlocked.
        const refreshed = new URL(request.url()).searchParams.get('refresh') === '1'
        if (refreshed) catalogRefreshes += 1
        const listed = refreshed ? [...models, { ...models[0], value: 'gamma', displayName: 'Modèle Gamma', description: 'Nouveau modèle', hint: null, isDefault: false }] : models
        return route.fulfill({ json: { models: listed, modes: id === 'codex' ? [{ mode: 'default', label: 'Standard' }, { mode: 'plan', label: 'Plan' }] : [], account: null, fetchedAt: Date.now() } })
      }
      if (path === '/api/agents/claude/sandbox') {
        if (new URL(request.url()).searchParams.get('refresh') === '1') sandboxRefreshes += 1
        return route.fulfill({ json: sandboxRefreshes > 0
          ? { state: 'available', reason: null, checkedAt: Date.now() }
          : { state: 'unavailable', reason: 'socat not installed', checkedAt: Date.now() } })
      }
      if (path === '/api/me/settings') {
        if (request.method() === 'PATCH') { account.composerLayout = request.postDataJSON().composerLayout; layouts.push(account.composerLayout) }
        return route.fulfill({ json: account })
      }
      // An instance where nobody listens or speaks yet.
      if (path === '/api/settings') return route.fulfill({ json: { voice: { providers: { elevenlabs: null, mistral: null, google: null }, listening: null, speaking: null, cleanup: null } } })
      if (path === '/api/conversations') return route.fulfill({ json: [] })
      // projectId null = a global server, the only kind the composer can toggle; project servers
      // are inert rows since 4253a1062, so a mock without it no longer renders a switch.
      if (path === '/api/mcp/servers') return route.fulfill({ json: { servers: [{ id: 'docs', name: 'Documentation', enabled: true, projectId: null, transport: { type: 'stdio', command: 'docs-fixture', args: [], env: {} } }], sillageServer: true, connections: {} } })
      if (path.endsWith('/messages')) {
        messages.push({ ...request.postDataJSON(), config: structuredClone(stored[id]) })
        if (loseNextMessageReply) {
          loseNextMessageReply = false
          return route.abort('connectionreset')
        }
        return route.fulfill({ json: { ok: true } })
      }
      if (path.startsWith('/api/conversations/')) {
        if (request.method() === 'GET') return route.fulfill({ json: { id, config: stored[id] } })
        if (request.method() === 'PATCH') {
          const config = request.postDataJSON().config
          patches.push(config)
          active++
          maxActive = Math.max(maxActive, active)
          if (hold) { const gate = hold; hold = null; await gate }
          active--
          if (failNext) { failNext = false; return route.fulfill({ status: 500, json: { error: { code: 'test', message: 'Erreur simulée' } } }) }
          stored[id] = config
          return route.fulfill({ json: { ok: true } })
        }
      }
      return route.fulfill({ json: {} })
    })
    const touch = viewport.width < 700
    await mount(page, touch)
    // Its placeholder says what the message will do, which changes with the state of the session.
    const field = page.locator('textarea[data-composer-input]')
    // A phone, held upright or sideways: the model and effort beside the microphone while one
    // writes; no separate settings button or pins.
    const narrow = touch
    const full = page.getByRole('button', { name: /^Réglages de la conversation,/ })
    const chip = () => page.getByRole('button', { name: /^(Modèle et effort|Modèle) :/ })
    // The one open: a surface just closed is still leaving when the next one opens.
    const dialog = page.locator('[role=dialog][data-state=open]')
    // Come to rest: a sheet still rising is not where it is measured.
    const settled = () => dialog.evaluate((node) => Promise.all(node.getAnimations().map((animation) => animation.finished.catch(() => {}))))
    const openAll = async () => { await (narrow ? chip() : full).click(); await dialog.waitFor(); await settled() }
    // Removed safeguards are indicated on panel button, or chip on phones.
    const status = () => narrow ? chip() : full
    // Panel is a list: one row per setting, opening its options and returning
    // after selection.
    const row = (setting) => dialog.getByRole('button', { name: new RegExp(`^${setting} :`) })
    const slider = () => dialog.getByRole('slider', { name: 'Effort de réflexion', exact: true })
    const chooseEffort = async (label) => {
      const index = efforts.findIndex((item) => item.label === label)
      await slider().fill(String(index))
      assert.equal(await slider().getAttribute('aria-valuetext'), label)
    }
    const pick = async (setting, option) => {
      if (setting === 'Effort de réflexion') {
        if (!narrow) await row(setting).click()
        await chooseEffort(option)
        if (!narrow) await back()
        return
      }
      // Phone: model/effort expanded at sheet top.
      if (narrow && (setting === 'Modèle' || setting === 'Effort de réflexion')) {
        await dialog.getByRole('radio', { name: option, exact: typeof option === 'string' }).click()
        return
      }
      await row(setting).click()
      await dialog.getByRole('radio', { name: option, exact: typeof option === 'string' }).click()
      // Beside its key the list stays open after a choice; the way back is one's own.
      if (!narrow) {
        assert.equal(await dialog.getByRole('radio', { name: option, exact: typeof option === 'string' }).getAttribute('aria-checked'), 'true')
        await back()
      }
      await row(setting).waitFor()
    }
    const mcpView = async () => { await (narrow ? dialog.getByRole('button', { name: 'Serveurs MCP', exact: true }) : row('Serveurs MCP')).click(); await dialog.locator('[data-settings-heading]', { hasText: 'Serveurs MCP' }).waitFor() }
    const back = async () => { await dialog.getByRole('button', { name: 'Retour', exact: true }).click(); await dialog.locator('[data-settings-heading]', { hasText: 'Réglages de la conversation' }).waitFor() }
    // Beside its key, as any menu: Escape goes back one level, then closes it and gives the key the focus.
    const close = async () => {
      if (narrow) await page.getByRole('button', { name: 'Terminé', exact: true }).click()
      else {
        await page.keyboard.press('Escape')
        await delay(80)
        if (await dialog.count()) await page.keyboard.press('Escape')
      }
      await page.getByRole('dialog').waitFor({ state: 'detached' })
    }
    if (narrow) {
      assert.equal(await chip().isVisible(), false, 'At rest, the settings leave the line to the message')
      await field.fill('Brouillon')
      await chip().waitFor()
      assert.match(await chip().getAttribute('aria-label'), /Modèle Alpha Turbo · Élevé/)
    }
    // 32 px for mouse, 44 for touch; phone looks 32 but targets 44 through invisible
    // margin, checked by tapping just above button.
    for (const button of narrow ? [chip()] : [chip(), full]) {
      const bounds = await button.boundingBox()
      assert.ok(bounds.height >= 32, `${viewport.width}: ${bounds.height}`)
      if (narrow) {
        const hit = await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.closest('button')?.getAttribute('aria-label'), { x: bounds.x + bounds.width / 2, y: bounds.y - 3 })
        assert.match(hit ?? '', /^Modèle et effort/, 'The touch target extends past the visible chip')
      }
    }
    if (narrow) {
      // Voice mode has the place of Send while the field is empty.
      await field.fill('')
      assert.equal(await page.getByRole('button', { name: 'Envoyer le message', exact: true }).isVisible(), false)
      assert.equal(await page.getByRole('button', { name: 'Passer en mode vocal', exact: true }).count(), 1)
      assert.equal(await page.getByRole('button', { name: /^Dicter/ }).count(), 1)
    }

    if (!touch) {
      // Fractional line boxes can overflow even with identical integer scrollHeight and clientHeight.
      await field.evaluate((node) => { node.style.zoom = '1.5' })
      await field.fill('Une ligne')
      const scroll = () => field.evaluate((node) => {
        node.scrollTop = node.scrollHeight
        return node.scrollTop
      })
      assert.equal(await scroll(), 0, 'One line at fractional zoom has no scrollbar')
      await field.evaluate((node) => node.style.removeProperty('zoom'))
      await field.fill('Long brouillon\n'.repeat(20))
      assert.ok(await scroll() > 0, 'A draft taller than the limit scrolls')
      await field.fill('Une ligne')
      assert.equal(await scroll(), 0, 'Shrinking to one line removes the scrollbar')
    }

    await field.fill('Brouillon conservé')
    await field.evaluate((node) => node.setSelectionRange(3, 9))
    let release
    hold = new Promise((resolve) => { release = resolve })
    if (narrow) {
      assert.equal(await page.getByRole('button', { name: 'Passer en mode vocal', exact: true }).count(), 0, 'Typed text swaps voice mode for send')
      assert.equal(await page.getByRole('button', { name: /^Dicter/ }).count(), 1, 'The microphone stays, to dictate what follows')
      await openAll()
      await dialog.getByRole('radio', { name: /^Modèle Beta/ }).click()
      // Sheet is modal: rest of page hidden while open, so fallback effort is read
      // in the sheet.
      assert.equal(await dialog.getByRole('radio', { name: /^Modèle Beta/ }).getAttribute('aria-checked'), 'true')
      assert.equal(await slider().getAttribute('aria-valuetext'), 'Moyen', 'Effort falls back immediately')
      await chooseEffort('Faible')
      await close()
      assert.notEqual(await page.evaluate(() => document.activeElement.tagName), 'TEXTAREA')
    } else {
      // Selecting model keeps menu open; effort immediately falls back to a supported
      // level. The slider stays open until explicitly closed.
      await chip().click()
      await page.getByRole('radio', { name: /^Modèle Beta/ }).click()
      // Touch menu is a modal sheet hiding chip: read fallback effort inside sheet.
      if (touch) assert.equal(await slider().getAttribute('aria-valuetext'), 'Moyen')
      else await page.getByRole('button', { name: 'Modèle et effort : Modèle Beta · Moyen', exact: true }).waitFor()
      assert.equal(await dialog.isVisible(), true, 'Picking a model keeps the menu open')
      await chooseEffort('Faible')
      await close()
      assert.notEqual(await page.evaluate(() => document.activeElement.tagName), 'TEXTAREA')
    }
    await page.getByRole('button', { name: 'Modèle et effort : Modèle Beta · Faible', exact: true }).waitFor()
    await page.getByRole('button', { name: 'Envoyer le message', exact: true }).click()
    assert.equal(messages.length, 0, 'Sending waits for the pending settings')
    release()
    await page.waitForResponse((response) => response.url().endsWith('/messages'))
    assert.equal(maxActive, 1, 'Config writes are serialized')
    assert.equal(messages[0].config.model, 'beta')
    assert.equal(messages[0].config.reasoningEffort, 'low')
    assert.equal(patches[1].model, 'beta', 'The second edit includes the first')

    await field.fill('Encore un brouillon')
    const compactHeight = (await page.locator('form').boundingBox()).height
    await openAll()
    // List fits without scrolling: the purpose of two-level view.
    if (!narrow) assert.equal(await dialog.locator('.set-list').evaluate((node) => node.scrollHeight <= node.clientHeight + 1), viewport.height >= 600, 'The settings list fits without scrolling')
    // Phone: no pinning or sorting.
    if (narrow) assert.equal(await dialog.getByRole('button', { name: /^Épingler/ }).count(), 0)
    // Codex speed tiers: offered by the model, dropped with a model that lacks them.
    await pick('Modèle', /^Modèle Alpha/)
    assert.match(await row('Vitesse').textContent(), /Défaut du CLI/)
    await pick('Vitesse', /^Fast/)
    await pick('Modèle', /^Modèle Beta/)
    assert.equal(await row('Vitesse').count(), 0)
    await pick('Modèle', /^Modèle Alpha/)
    assert.match(await row('Vitesse').textContent(), /Défaut du CLI/)
    await pick('Vitesse', /^Fast/)
    await pick('Effort de réflexion', 'Élevé')
    await pick('Mode', 'Plan')
    // Network access sits beside the sandbox and follows the CLI until chosen.
    assert.match(await row('Réseau').textContent(), /Défaut du CLI/)
    await pick('Réseau', /^Autorisé/)
    await pick('Bac à sable', /^Accès total/)
    // Full access has no sandbox, hence no network switch.
    assert.equal(await row('Réseau').count(), 0)
    await pick('Approbations', /^Jamais/)
    await mcpView()
    await page.getByRole('switch', { name: 'Documentation', exact: true }).click()
    assert.equal(await page.getByRole('switch', { name: 'CLI externe' }).count(), 0)
    await back()
    assert.match(await page.evaluate(() => document.activeElement.textContent), narrow ? /^Serveurs MCP$/ : /^Serveurs MCP\d+ serveurs?\b/, 'Back returns focus to the row, which counts them')
    const panelBounds = await dialog.boundingBox()
    assert.ok(panelBounds.y >= 0 && panelBounds.y + panelBounds.height <= viewport.height + 1)
    await close()
    assert.equal(await field.inputValue(), 'Encore un brouillon')
    await page.evaluate(() => window.settings.flush())
    assert.equal(stored.codex.collaborationMode, 'plan')
    assert.equal(stored.codex.askForApproval, 'never')
    assert.equal(stored.codex.networkAccess, 'on')
    assert.equal(stored.codex.serviceTier, 'priority')
    assert.deepEqual(stored.codex.mcpServers, ['docs'])
    assert.match(await status().getAttribute('aria-label'), /Accès total/)
    if (viewport.width >= 700) {
      await full.hover()
      await page.getByRole('tooltip').waitFor()
      assert.match(await page.getByRole('tooltip').textContent(), /Plan.*Approbations : Jamais.*Accès total/)
      await page.keyboard.press('Escape')
      await page.mouse.move(0, 0)
    }
    assert.equal((await page.locator('form').boundingBox()).height, compactHeight, 'Permission indicators do not add a row')
    if (narrow) {
      const mic = await page.getByRole('button', { name: /^Dicter/ }).boundingBox()
      const submit = await page.getByRole('button', { name: 'Envoyer le message', exact: true }).boundingBox()
      assert.ok(Math.abs(submit.y - mic.y) < 1 && submit.x > mic.x, 'A long model keeps Send on the right, level with the microphone')
    }

    failNext = true
    if (narrow) {
      await openAll()
      await chooseEffort('Moyen')
      await dialog.getByRole('alert').waitFor()
      await close()
    } else {
      await chip().click()
      await chooseEffort('Moyen')
      await close()
    }
    await page.getByRole('alert').filter({ hasText: 'Les réglages' }).waitFor()
    assert.equal(await field.inputValue(), 'Encore un brouillon')
    await page.getByRole('button', { name: 'Envoyer le message', exact: true }).click()
    await page.waitForFunction(() => document.querySelector('textarea').value === 'Encore un brouillon')
    assert.equal(messages.length, 1, 'An unsaved configuration must not be used to send')
    await page.getByRole('button', { name: 'Réessayer', exact: true }).click()
    await page.getByRole('alert').filter({ hasText: 'Les réglages' }).waitFor({ state: 'hidden' })
    await page.evaluate(() => window.settings.flush())
    assert.equal(stored.codex.reasoningEffort, 'medium')

    await openAll()
    failNext = true
    await pick('Effort de réflexion', 'Faible')
    await dialog.getByRole('alert').waitFor()
    await dialog.getByRole('button', { name: 'Réessayer', exact: true }).click()
    await dialog.getByRole('alert').waitFor({ state: 'hidden' })
    assert.equal(await dialog.isVisible(), true, 'Retry does not leave the complete panel')
    await close()
    await page.evaluate(() => window.settings.flush())
    // Radix restores panel-button focus one frame after closing: focusing earlier
    // would send next Enter to full panel.
    await delay(100)

    if (narrow) {
      await openAll()
      await dialog.getByRole('radio', { name: /^Sans réflexion/ }).click()
      await close()
    } else {
      // Keyboard: menu opens on selected model, End reaches last, Enter selects;
      // without effort levels, section disappears and Escape closes.
      await chip().focus()
      await page.keyboard.press('Enter')
      await dialog.waitFor()
      await page.keyboard.press('End')
      await page.keyboard.press('Enter')
      await dialog.getByRole('radiogroup', { name: 'Effort de réflexion' }).waitFor({ state: 'detached' })
      await page.keyboard.press('Escape')
      await dialog.waitFor({ state: 'hidden' })
      await page.getByRole('button', { name: 'Modèle : Sans réflexion', exact: true }).waitFor()
    }
    assert.equal(await field.inputValue(), 'Encore un brouillon')
    await page.evaluate(() => window.settings.flush())

    // Real catalogs have about twelve models: effort must stay visible without
    // scrolling below independently scrolling model list.
    await page.evaluate(async () => {
      // The query key carries the account, null for the CLI login.
      const key = ['agents', 'codex', 'models', null]
      window.configBackup = window.settings.config
      window.settings.change({ ...window.settings.config, model: 'alpha', reasoningEffort: 'high' })
      await window.settings.flush()
      window.longCatalogBackup = window.client.getQueryData(key)
      const catalog = window.longCatalogBackup
      window.client.setQueryData(key, {
        ...catalog,
        models: [...catalog.models, ...Array.from({ length: 12 }, (_, i) => ({ ...catalog.models[0], value: `long-${i}`, displayName: `Modèle long ${i}`, description: 'Une description assez longue pour tenir sur plusieurs lignes si on la laissait faire', isDefault: false }))],
      })
    })
    await (narrow ? openAll() : chip().click())
    await dialog.waitFor()
    await settled()
    const effortGroup = slider()
    const track = await slider().boundingBox()
    if (touch) await page.touchscreen.tap(track.x + 12, track.y + track.height / 2)
    else await page.mouse.click(track.x + 12, track.y + track.height / 2)
    assert.equal(await slider().getAttribute('aria-valuetext'), 'Faible')
    await slider().focus()
    await slider().press('Home')
    assert.equal(await slider().getAttribute('aria-valuetext'), 'Faible')
    await slider().press('End')
    assert.equal(await slider().getAttribute('aria-valuetext'), 'Très élevé')
    await slider().press('ArrowLeft')
    assert.equal(await slider().getAttribute('aria-valuetext'), 'Élevé')
    // The thumb follows a fractional position while only the released stop is saved.
    const dragTrack = await slider().boundingBox()
    const dragY = dragTrack.y + dragTrack.height / 2
    const dragX = (level) => dragTrack.x + 12 + (dragTrack.width - 24) * level / 3
    const cdp = touch ? await context.newCDPSession(page) : null
    if (cdp) {
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: dragX(2), y: dragY }] })
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: dragX(1.4), y: dragY }] })
    } else {
      await page.mouse.move(dragX(2), dragY)
      await page.mouse.down()
      await page.mouse.move(dragX(1.4), dragY, { steps: 5 })
    }
    const duringDrag = Number(await slider().inputValue())
    assert.ok(duringDrag > 1.2 && duringDrag < 1.6, 'Dragging is continuous between stops')
    assert.equal(await page.evaluate(() => window.settings.config.reasoningEffort), 'high', 'Dragging does not persist intermediate levels')
    if (cdp) await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    else await page.mouse.up()
    assert.equal(await slider().inputValue(), '1', 'Release snaps to the nearest stop')
    assert.equal(await page.evaluate(() => window.settings.config.reasoningEffort), 'medium')
    if (cdp) {
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: dragX(1), y: dragY }] })
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: dragX(2.6), y: dragY }] })
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] })
      assert.equal(await slider().inputValue(), '1', 'Cancelled gestures restore the saved stop')
      assert.equal(await page.evaluate(() => window.settings.config.reasoningEffort), 'medium')
      await cdp.detach()
    }
    await slider().press('ArrowRight')
    await slider().evaluate((node) => node.blur())
    await page.screenshot({ path: `/var/tmp/effort-slider-${viewport.width}.png` })
    await page.evaluate(() => { document.documentElement.dataset.theme = 'dark' })
    await page.screenshot({ path: `/var/tmp/effort-slider-dark-${viewport.width}.png` })
    await page.evaluate(() => { document.documentElement.dataset.theme = 'light' })
    const [effortBox, dialogBox] = [await effortGroup.boundingBox(), await dialog.boundingBox()]
    assert.ok(effortBox.y >= dialogBox.y && effortBox.y + effortBox.height <= dialogBox.y + dialogBox.height + 1, `${viewport.width}: effort visible without scrolling`)
    if (!narrow) {
      assert.equal(await dialog.locator('.set-list').first().evaluate((node) => node.scrollHeight > node.clientHeight), true, 'The model list scrolls on its own')
      await page.keyboard.press('Escape')
    } else await close()
    await dialog.waitFor({ state: 'hidden' })
    await page.evaluate(async () => {
      window.client.setQueryData(['agents', 'codex', 'models', null], window.longCatalogBackup)
      window.settings.change(window.configBackup)
      await window.settings.flush()
    })

    // The model panel rereads the catalog from the CLI: a login or plan change must not wait an hour of cache.
    await (narrow ? openAll() : chip().click())
    await dialog.waitFor()
    // Phones list the models inline with their own refresh button; a long catalog hides them behind a row.
    if (narrow && await dialog.getByRole('button', { name: /^Modèle :/ }).count() > 0) await dialog.getByRole('button', { name: /^Modèle :/ }).first().click()
    assert.equal(await dialog.getByRole('radio', { name: 'Modèle Gamma Nouveau modèle', exact: true }).count(), 0)
    await dialog.getByRole('button', { name: 'Recharger Modèle depuis le CLI', exact: true }).click()
    await dialog.getByRole('radio', { name: 'Modèle Gamma Nouveau modèle', exact: true }).waitFor()
    assert.equal(catalogRefreshes, 1, 'The button requests the list past the server cache')
    await page.evaluate(() => window.client.setQueryData(['agents', 'codex', 'models', null], window.longCatalogBackup))
    await page.keyboard.press('Escape')
    await dialog.waitFor({ state: 'hidden' })
    await delay(100)

    if (viewport.width === 1440) {
      // Long catalog, saved out-of-catalog value, granular policy.
      await page.evaluate(async () => {
        const catalog = window.client.getQueryData(['agents', 'codex', 'models', null])
        window.client.setQueryData(['agents', 'codex', 'models', null], {
          ...catalog,
          models: [...catalog.models, ...Array.from({ length: 10 }, (_, i) => ({ ...catalog.models[0], value: `archive-${i}`, displayName: `Archive ${i}`, isDefault: false }))],
        })
        window.settings.change({ ...window.settings.config, model: 'saved-model', askForApproval: { granular: { sandbox_approval: true, rules: true, skill_approval: true, request_permissions: true, mcp_elicitations: true } } })
        await window.settings.flush()
      })
      await page.getByRole('button', { name: /^(Modèle et effort|Modèle) : saved-model/ }).waitFor()
      await chip().click()
      await page.getByRole('searchbox', { name: 'Rechercher un modèle', exact: true }).fill('Archive 9')
      assert.equal(await page.getByRole('radiogroup', { name: 'Modèle', exact: true }).getByRole('radio').count(), 1)
      await page.keyboard.press('Escape')
      await openAll()
      await row('Approbations').click()
      const approval = page.getByRole('radiogroup', { name: 'Approbations', exact: true })
      assert.equal(await approval.getByRole('radio', { name: /^Granulaire/ }).isDisabled(), true)
      assert.equal(await approval.getByRole('radio', { name: /^Défaut du CLI/ }).getAttribute('tabindex'), '0')
      await page.keyboard.press('Escape')
      await page.keyboard.press('Escape')
      await dialog.waitFor({ state: 'hidden' })
      // At phone width, chip opens sheet.
      await page.setViewportSize({ width: 390, height: 844 })
      await full.waitFor({ state: 'detached' })
      await chip().click()
      await page.getByRole('dialog', { name: 'Réglages de la conversation', exact: true }).waitFor()
      for (let i = 0; i < 18; i++) {
        await page.keyboard.press('Tab')
        assert.equal(await page.evaluate(() => document.querySelector('[role="dialog"]').contains(document.activeElement)), true)
      }
      // Keyboard shrinks visual viewport without necessarily changing 100dvh.
      await page.evaluate(() => {
        document.documentElement.style.setProperty('--sg-app-height', '420px')
        document.documentElement.style.setProperty('--sg-viewport-top', '30px')
        document.documentElement.style.setProperty('--sg-keyboard', '394px')
      })
      await delay(400)
      const keyboardBounds = await dialog.boundingBox()
      assert.ok(keyboardBounds.y >= 30 && keyboardBounds.y + keyboardBounds.height <= 451)
      await page.evaluate(() => {
        document.documentElement.style.removeProperty('--sg-app-height')
        document.documentElement.style.removeProperty('--sg-viewport-top')
        document.documentElement.style.removeProperty('--sg-keyboard')
      })
      await close()
      await page.setViewportSize(viewport)
      await full.waitFor()

      hold = new Promise((resolve) => { release = resolve })
      await openAll()
      await pick('Approbations', /^Sur demande/)
      await close()
      await page.evaluate(() => window.setConversation('claude'))
      await page.getByRole('button', { name: 'Modèle et effort : Modèle Alpha Turbo · Élevé', exact: true }).waitFor()
      release()
      await page.waitForFunction(() => window.client.getQueryData(['conversation', 'codex'])?.config.askForApproval === 'on-request')
      assert.equal(await page.evaluate(() => window.settings.config.agent), 'claude', 'A late write belongs to its conversation')
    }

    await page.evaluate(() => window.setConversation('claude'))
    if (narrow) await field.fill('Brouillon')
    await chip().waitFor()
    await openAll()
    await pick('Permissions', /^Tout autoriser/)
    // What holds before the next launch: written in the row on a phone, elsewhere said by it, in amber, and in its tooltip.
    const inForce = (setting, value) => narrow ? dialog.getByText(`En vigueur : ${value}`, { exact: true }) : dialog.locator('[data-setting-row]').and(page.locator(`[aria-label*="En vigueur : ${value}"]`)).filter({ hasText: setting })
    await inForce('Permissions', 'Demander').waitFor()
    // Claude's next-message suggestions: off by default like the interactive CLI, and like the
    // permission mode they wait for the next launch.
    const suggestions = dialog.getByRole('switch', { name: /^Suggestions :/ })
    assert.equal(await suggestions.getAttribute('aria-checked'), 'false')
    await suggestions.click()
    await dialog.getByRole('switch', { name: /^Suggestions : Suggérées/ }).waitFor()
    await inForce('Suggestions', 'Coupées').waitFor()
    // Bash sandbox: a host that cannot run it shows the choice greyed out with the CLI's reason,
    // until a new check finds it; then launch-only like the suggestions.
    await row('Bac à sable Bash').click()
    const confined = (name) => dialog.getByRole('radio', { name, exact: true })
    assert.equal(await confined('Confiné Indisponible sur cette machine : socat not installed').isDisabled(), true)
    await dialog.getByRole('button', { name: 'Recharger Bac à sable Bash depuis le CLI', exact: true }).click()
    const available = confined(/^Confiné Bash n’écrit que dans l’espace de travail/)
    await available.waitFor()
    assert.equal(sandboxRefreshes, 1, 'The button checks past the server cache')
    await available.click()
    if (!narrow) await back()
    await row('Bac à sable Bash').waitFor()
    await dialog.getByRole('button', { name: /^Bac à sable Bash : Confiné/ }).waitFor()
    await inForce('Bac à sable Bash', 'Coupé').waitFor()
    await mcpView()
    await page.getByRole('switch', { name: /^N'utiliser que les serveurs/ }).click()
    assert.equal(await page.getByRole('switch', { name: /^Mémoire et coordination/ }).isDisabled(), true)
    await close()
    await page.evaluate(() => window.settings.flush())
    assert.equal(stored.claude.strictMcp, true)
    assert.equal(stored.claude.promptSuggestions, true)
    assert.equal(stored.claude.bashSandbox, true)
    assert.match(await status().getAttribute('aria-label'), /Tout autoriser/)
    if (viewport.width >= 700) {
      await full.hover()
      await page.getByRole('tooltip').waitFor()
      assert.match(await page.getByRole('tooltip').textContent(), /Tout autoriser/)
      await page.keyboard.press('Escape')
      await page.mouse.move(0, 0)
    }

    if (narrow) {
      // Phone shows no pinned bar: model·effort chip stays alone.
      await field.fill('Brouillon')
      account.composerLayout = { ...account.composerLayout, claude: ['ultracode', 'permission'] }
      await page.evaluate(() => window.client.refetchQueries({ queryKey: ['user-settings'] }))
      await page.waitForFunction(() => window.client.getQueryData(['user-settings'])?.composerLayout.claude.length === 2)
      assert.equal(await page.getByRole('switch', { name: /^Ultracode :/ }).count(), 0)
      assert.equal(await page.getByRole('button', { name: /^Permissions :/ }).count(), 0)
    } else {
      // Pin through panel: toggle and chip appear beside model·effort; list saves
      // to account after removing `model`/`effort` keys saved by early versions.
      await openAll()
      assert.equal(await dialog.getByRole('button', { name: /^Épingler (Modèle|Effort) sous le composeur/ }).count(), 0, 'Model and effort are always there')
      await dialog.getByRole('button', { name: 'Épingler Ultracode sous le composeur', exact: true }).click()
      await dialog.getByRole('button', { name: 'Épingler Permissions sous le composeur', exact: true }).click()
      await close()
      const ultracode = page.getByRole('switch', { name: /^Ultracode :/ })
      await ultracode.waitFor()
      assert.equal(await ultracode.getAttribute('aria-checked'), 'false')
      await page.getByRole('button', { name: /^Permissions :/ }).waitFor()
      assert.deepEqual(layouts.at(-1).claude, ['ultracode', 'permission'])

      // Reorder through keyboard handle, then mouse when both handles fit onscreen;
      // bar follows.
      await openAll()
      await dialog.getByRole('button', { name: 'Déplacer Permissions', exact: true }).focus()
      // dnd-kit measures rows between keypresses: without pause, movement starts
      // before starting position is known.
      for (const key of ['Space', 'ArrowUp', 'Space']) { await page.keyboard.press(key); await delay(150) }
      await delay(250)
      assert.deepEqual(layouts.at(-1).claude, ['permission', 'ultracode'])
      const ultracodeHandle = dialog.getByRole('button', { name: 'Déplacer Ultracode', exact: true })
      if (viewport.height >= 600) {
        const grip = await ultracodeHandle.boundingBox()
        const target = await dialog.getByRole('button', { name: 'Déplacer Permissions', exact: true }).boundingBox()
        await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2)
        await page.mouse.down()
        await page.mouse.move(grip.x + grip.width / 2, grip.y - 10, { steps: 4 })
        await page.mouse.move(target.x + target.width / 2, target.y + 4, { steps: 8 })
        // Target is calculated next frame: releasing immediately would miss it.
        await delay(150)
        await page.mouse.up()
      } else {
        // Short sheet scrolls, so handles do not fit onscreen together: perform same
        // move by keyboard.
        await ultracodeHandle.focus()
        for (const key of ['Space', 'ArrowUp', 'Space']) { await page.keyboard.press(key); await delay(150) }
      }
      await delay(250)
      assert.deepEqual(layouts.at(-1).claude, ['ultracode', 'permission'])
      await close()
      const chips = await page.locator('form [aria-label*=" : "]').evaluateAll((nodes) => nodes.map((node) => node.getAttribute('aria-label').split(' :')[0]))
      assert.deepEqual(chips.slice(0, 3), ['Modèle et effort', 'Ultracode', 'Permissions'])
      await ultracode.click()
      await page.waitForFunction(() => document.querySelector('[role="switch"][aria-label^="Ultracode :"]').getAttribute('aria-checked') === 'true')
      await page.evaluate(() => window.settings.flush())
      assert.equal(stored.claude.ultracode, true)
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, 'Pinned chips do not overflow')
      const [chipBox, settingsBox] = [await chip().boundingBox(), await full.boundingBox()]
      assert.ok(settingsBox.x >= chipBox.x + chipBox.width || settingsBox.y >= chipBox.y + chipBox.height, 'Pinned controls leave room for settings')
      await openAll()
      await dialog.getByRole('button', { name: 'Retirer Ultracode du composeur', exact: true }).click()
      await close()
      await ultracode.waitFor({ state: 'hidden' })
      assert.deepEqual(layouts.at(-1).claude, ['permission'])
    }

    await page.evaluate(() => { document.documentElement.dataset.theme = 'dark' })
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
    // The discoverable panel uses the same live catalogs and preserves unsent text and selection.
    const insert = page.getByRole('button', { name: 'Ajouter au message', exact: true })
    await insert.click()
    const help = page.getByRole('dialog', { name: 'Ajouter au message', exact: true })
    await help.waitFor()
    assert.equal(await help.getByRole('button', { name: 'Commandes et skills', exact: true }).count(), 0)
    await (narrow ? help.getByRole('button', { name: 'Fermer', exact: true }).click() : page.keyboard.press('Escape'))
    await help.waitFor({ state: 'detached' })
    await page.evaluate(() => window.setCatalog(true))
    const beforeMessages = messages.length
    await field.fill('Texte conservé')
    await insert.click()
    await help.getByRole('button', { name: 'Commandes et skills', exact: true }).click()
    const commands = page.getByRole('listbox', { name: 'Commandes', exact: true })
    await commands.waitFor()
    assert.equal(await field.inputValue(), '/Texte conservé')
    await field.press('Tab')
    assert.equal(await field.inputValue(), '/review Texte conservé')
    // The caret follows the insertion a frame later: it would move a selection made before.
    await field.evaluate(async (node) => { while (node.selectionStart !== '/review '.length) await new Promise(requestAnimationFrame) })
    await field.fill('Avant remplacer après')
    await field.evaluate(node => node.setSelectionRange(6, 15))
    await insert.click()
    await help.getByRole('button', { name: 'Skill', exact: true }).click()
    await page.getByRole('listbox', { name: 'Compétences', exact: true }).waitFor()
    assert.equal(await field.inputValue(), 'Avant $ après')
    await field.press('Tab')
    assert.equal(await field.inputValue(), 'Avant $writing  après')
    assert.equal(messages.length, beforeMessages, 'Insertion never sends or executes a command')
    await insert.click()
    await (narrow ? help.getByRole('button', { name: 'Fermer', exact: true }).click() : page.keyboard.press('Escape'))
    await help.waitFor({ state: 'detached' })
    assert.equal(await field.inputValue(), 'Avant $writing  après', 'Dismissing help preserves the draft')
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
    await page.evaluate(() => window.setReadOnly(true))
    await page.waitForFunction(() => document.querySelector('button[aria-label^="Modèle"]').disabled)
    assert.equal(await insert.isDisabled(), true)
    assert.equal(await chip().isDisabled(), true)
    if (!narrow) assert.equal(await full.isDisabled(), true)
    await page.evaluate(() => { window.setReadOnly(false); window.setRunning(true) })
    const stop = page.getByRole('button', { name: 'Arrêter', exact: true })
    // Kept in place until there is a text: out of sight on a phone, greyed on a larger screen.
    const queue = page.getByRole('button', { name: 'Après le tour', exact: true, includeHidden: true })
    const steer = page.getByRole('button', { name: 'Maintenant', exact: true, includeHidden: true })
    await stop.waitFor()
    await field.fill('')
    assert.ok(await queue.isDisabled() && await steer.isDisabled())
    if (!narrow) assert.match(await queue.innerText(), /Après le tour/, 'What Send does during a turn is written on it')
    if (narrow) assert.equal(await queue.isVisible() || await steer.isVisible(), false, 'Nothing to send, nothing that sends')
    const queueBox = await queue.boundingBox()
    const stopAtRest = narrow ? null : await stop.boundingBox()
    await field.fill('Une précision immédiate')
    assert.deepEqual(await queue.boundingBox(), queueBox, 'Typing keeps both actions in place')
    if (stopAtRest) assert.deepEqual(await stop.boundingBox(), stopAtRest, 'Nor does it move Stop')
    const stopBox = await stop.boundingBox()
    const textBox = await field.boundingBox()
    const steerBox = await steer.boundingBox()
    const middle = (box) => box.y + box.height / 2
    // Held sideways, a phone keeps the text on that row too; the narrowest one has the ways to send above Stop.
    const [sideways, smallest] = [narrow && viewport.width > viewport.height, viewport.width === 320]
    assert.ok(sideways || stopBox.y >= textBox.y + textBox.height - 1, 'Stop is below the text')
    assert.ok(smallest ? middle(queueBox) < middle(stopBox) : Math.abs(middle(stopBox) - middle(queueBox)) < 1, 'Stop shares the send row')
    assert.ok(smallest || stopBox.x + stopBox.width + (narrow ? 0 : 8) <= steerBox.x, 'Stop is separated from what sends')
    assert.ok(steerBox.x + steerBox.width <= queueBox.x)
    assert.ok(Math.abs((await insert.boundingBox()).y - stopBox.y) < 1, 'The add button fits on the same row')
    assert.ok(stopBox.width >= (smallest ? 42 : touch ? 44 : 36) && stopBox.height >= (touch ? 44 : 36))
    assert.ok(queueBox.x + queueBox.width <= viewport.width)
    assert.ok(Math.abs(middle(steerBox) - middle(queueBox)) < 1)
    await field.fill('Une précision\nsur plusieurs\nlignes')
    assert.deepEqual(await stop.boundingBox(), stopBox, 'A growing draft leaves Stop in place')
    await field.fill('Une précision immédiate')
    if (narrow) {
      assert.equal(await chip().isVisible(), false, 'The settings leave their room to what a running turn needs')
      assert.ok(Math.abs(middle(await page.getByRole('button', { name: /^Dicter/ }).boundingBox()) - middle(stopBox)) < 1, 'The microphone stays beside the add button')
      await field.fill('A long draft on a small phone.\n'.repeat(12))
      await page.evaluate(() => document.documentElement.style.setProperty('--sg-app-height', '375px'))
      await page.waitForFunction(() => document.querySelector('textarea').scrollHeight > 200)
      assert.ok((await field.boundingBox()).height <= 68, 'The keyboard leaves room for the buttons below the draft')
      await page.evaluate(() => document.documentElement.style.removeProperty('--sg-app-height'))
      await field.fill('Une précision immédiate')
    }
    // A phone takes no press for Stop just as it appears: it was meant for the button it replaced.
    if (narrow) await delay(500)
    await stop.click()
    assert.equal(await page.evaluate(() => window.interrupted), true)
    assert.equal(await field.inputValue(), 'Une précision immédiate')
    await steer.click()
    assert.equal(await page.evaluate(() => window.steered), true)
    // One modifier for every shortcut: Cmd on a Mac, Ctrl elsewhere, and the other one belongs to the system.
    for (const [modifier, steered] of [['Control', !APPLE], ['Meta', APPLE]]) {
      await page.evaluate(() => { window.steered = false })
      await field.fill('Une précision au clavier')
      await field.press(modifier + '+Enter')
      assert.equal(await page.evaluate(() => window.steered), steered, modifier)
    }
    await field.fill('')
    await page.evaluate(() => window.toggleConcentration())
    await field.fill('Message suivant')
    await queue.click()
    assert.equal(messages.at(-1).text, 'Message suivant')
    await page.evaluate(async () => { window.settings.change({ ...window.settings.config, permissionMode: 'plan' }); await window.settings.flush() })
    if (!narrow) {
      // Nothing around the key says it in its place: it says in words that the session only plans.
      const quietSettings = page.getByRole('button', { name: /^Réglages de la conversation,/ })
      await quietSettings.getByText('Plan', { exact: true }).waitFor()
      assert.ok((await quietSettings.boundingBox()).width >= 60, 'Plan fits beside its settings icon')
    }
    if (smallest) {
      // Stop has the end of the row there, and Send takes it over when the turn ends: a press aimed at Stop sends nothing.
      const sent = messages.length
      await field.fill('Pas encore')
      await page.evaluate(() => window.setRunning(false))
      await page.evaluate(() => document.querySelector('.composer-send').click())
      await delay(500)
      assert.equal(messages.length, sent)
      assert.equal(await field.inputValue(), 'Pas encore')
    }
    await page.evaluate(() => { window.setRunning(false); window.toggleConcentration() })
    await field.fill('Brouillon')
    await chip().waitFor()
    if (narrow) assert.match(await chip().getAttribute('aria-label'), /Plan/, 'Plan is told by the chip')
    loseNextMessageReply = true
    const uncertain = 'Renvoyer le même brouillon'
    const send = page.getByRole('button', { name: 'Envoyer le message', exact: true })
    await field.fill(uncertain)
    await page.waitForFunction(() => !document.querySelector('form').getAnimations({ subtree: true }).some((animation) => animation.playState === 'running'))
    const sendBox = await send.boundingBox()
    assert.ok(Math.abs(sendBox.x + sendBox.width - queueBox.x - queueBox.width) < (narrow ? 5 : 1), 'Send keeps the right edge when the turn ends')
    assert.ok(smallest || stopBox.x + stopBox.width < sendBox.x, 'Send never takes the place of Stop')
    // So soon after the turn's end, a press where Stop was may still be meant for it: no hand writes a message as fast.
    if (narrow) await delay(500)
    const lost = page.waitForEvent('requestfailed', (request) => request.url().endsWith('/messages'))
    await send.click()
    await lost
    await page.waitForFunction(value => document.querySelector('textarea')?.value === value, uncertain)
    const lostId = messages.at(-1).clientMessageId
    assert.ok(lostId)
    await Promise.all([page.waitForResponse(r => r.url().endsWith('/messages')), send.click()])
    assert.equal(messages.at(-1).clientMessageId, lostId)
    await field.fill(uncertain)
    await Promise.all([page.waitForResponse(r => r.url().endsWith('/messages')), send.click()])
    assert.notEqual(messages.at(-1).clientMessageId, lostId, 'a new message may repeat the same text')
    await checkQueueRecovery(page)
    assert.deepEqual(errors, [])
    console.log(`OK ${viewport.width}×${viewport.height}: quick choices, ordered saves, send waits, retry, draft, Claude/Codex, MCP, pinned chips, reorder, bounds`)
    await context.close()
  }
} finally {
  await browser?.close()
  vite.kill('SIGTERM')
  if (vite.exitCode === null) await once(vite, 'exit')
}
