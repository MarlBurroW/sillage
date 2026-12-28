import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { createServer } from 'node:net'
import { fileURLToPath } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'
import { chromium } from 'playwright'
import { DEFAULT_CLI_OPTIONS } from '../packages/protocol/src/cli-settings.ts'

// Lines picked in a diff land as citations above the real composer, take a comment and leave as one
// message with their quote; mocked API, no CLI launched.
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
  { value: 'alpha', displayName: 'Modèle Alpha', description: 'Premier modèle', hint: 'alpha-v1', isDefault: true, efforts, defaultEffort: 'medium',
    serviceTiers: [{ id: 'priority', name: 'Fast', description: '2x speed, increased usage' }] },
  { value: 'beta', displayName: 'Modèle Beta', description: 'Second modèle', hint: null, isDefault: false, efforts: efforts.slice(0, 2), defaultEffort: 'medium' },
  { value: 'none', displayName: 'Sans réflexion', description: 'Sans niveau configurable', hint: null, isDefault: false, efforts: [], defaultEffort: null },
]
const initial = {
  codex: { agent: 'codex', model: 'alpha', reasoningEffort: 'high', askForApproval: 'on-request', collaborationMode: 'default', sandbox: 'workspace-write', sillageMcp: true, mcpServers: [] },
  claude: { agent: 'claude', model: 'alpha', effort: 'high', permissionMode: 'manual', strictMcp: false, sillageMcp: true, mcpServers: [] },
}

async function mount(page) {
  await page.goto(`${origin}/__composer_check`)
  await page.evaluate((patch) => { window.patch = patch }, patch)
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
    const { DiffHunks } = await import('/src/components/DiffHunks.tsx')
    const { parseUnifiedDiff } = await import('/src/lib/diff.ts')
    const { toggleConcentration } = await import('/src/lib/concentration.ts')
    window.toggleConcentration = toggleConcentration
    const { TooltipProvider } = await import('/src/components/ui/Tooltip.tsx')
    const { useConversationConfig } = await import('/src/lib/conversation-config.ts')
    const { useConversation, sendMessage } = await import('/src/lib/conversations.ts')
    const { useVisualViewport } = await import('/src/lib/viewport.ts')
    const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
    client.setQueryData(['auth', 'me'], { id: 'test-user' })
    const { ActiveFile, EditorPane } = await import('/src/components/panel/EditorPane.tsx')
    ;(await import('/src/lib/editor-tabs.ts')).openTab('test-session', 'src/app.ts')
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
    createRoot(document.getElementById('check')).render(React.createElement(QueryClientProvider, { client }, React.createElement(MemoryRouter, { initialEntries: ['/p/demo/c/demo'] }, React.createElement(TooltipProvider, null, React.createElement('div', { 'data-editor': '', style: { height: '220px', display: 'flex', flexDirection: 'column' } }, React.createElement(EditorPane, { scope: 'test-session', file: React.createElement(ActiveFile, { scope: 'test-session' }) })), React.createElement('div', { 'data-diff': '' }, React.createElement(DiffHunks, { hunks: parseUnifiedDiff(window.patch)[0].hunks, path: 'src/app.ts', citable: true })), React.createElement(Harness)))))
  })
  // A phone's field at rest is a capsule, which names no model.
  await page.getByRole('button', { name: 'Modèle et effort : Modèle Alpha · Élevé', exact: true }).or(page.locator('.composer-phone[data-form=pill]')).waitFor()
}

const patch = [
  'diff --git a/src/app.ts b/src/app.ts',
  '--- a/src/app.ts',
  '+++ b/src/app.ts',
  '@@ -10,4 +10,4 @@ export function main() {',
  ' const a = 1',
  '-const b = 2',
  '+const b = 3',
  ' const c = a + b',
  ' return c',
  '',
].join('\n')

try {
  for (let i = 0; i < 150; i++) {
    if (await fetch(origin).then((r) => r.ok).catch(() => false)) break
    if (vite.exitCode !== null) throw new Error(diagnostics)
    await delay(100)
  }
  browser = await chromium.launch({ channel: 'chromium', chromiumSandbox: true })
  for (const viewport of [{ width: 1280, height: 900 }, { width: 390, height: 844 }]) {
    const touch = viewport.width < 700
    const context = await browser.newContext({ viewport, hasTouch: touch, isMobile: touch, serviceWorkers: 'block' })
    const page = await context.newPage()
    page.setDefaultTimeout(15000)
    const errors = []
    const messages = []
    const stored = structuredClone(initial)
    page.on('pageerror', (error) => errors.push(error.message))
    await page.route('**/__composer_check', (route) => route.fulfill({ contentType: 'text/html', body: '<html lang="fr"><head><meta name="viewport" content="width=device-width, initial-scale=1"></head><body><main class="app-layer" style="display:flex;flex-direction:column;justify-content:flex-end"><div id="check"></div></main></body></html>' }))
    await page.route('**/api/**', async (route) => {
      const request = route.request()
      const path = new URL(request.url()).pathname
      const id = path.split('/')[3]
      if (path.endsWith('/models')) return route.fulfill({ json: { models, modes: [], account: null, fetchedAt: Date.now() } })
      if (path === '/api/agents/claude/sandbox') return route.fulfill({ json: { state: 'available', reason: null, checkedAt: Date.now() } })
      if (path === '/api/me/settings') return route.fulfill({ json: { cliOptions: DEFAULT_CLI_OPTIONS, voice: { language: null } } })
      // An instance where nobody listens or speaks yet.
      if (path === '/api/settings') return route.fulfill({ json: { voice: { providers: { elevenlabs: null, mistral: null, google: null }, listening: null, speaking: null, cleanup: null } } })
      if (path === '/api/conversations') return route.fulfill({ json: [] })
      if (path === '/api/mcp/servers') return route.fulfill({ json: { servers: [], sillageServer: true, connections: {} } })
      if (path.endsWith('/messages')) {
        messages.push(request.postDataJSON())
        return route.fulfill({ json: { ok: true } })
      }
      if (path.endsWith('/file') && new URL(request.url()).searchParams.get('path') === 'src/app.ts') {
        return route.fulfill({ json: { path: 'src/app.ts', content: 'const a = 1\nconst b = 3\nconst c = a + b\nreturn c\n', fingerprint: 'f1', extension: 'ts' } })
      }
      if (path.endsWith('/file/fingerprint')) return route.fulfill({ json: { fingerprint: 'f1' } })
      if (path.startsWith('/api/conversations/') && request.method() === 'GET') return route.fulfill({ json: { id, config: stored[id] } })
      return route.fulfill({ json: {} })
    })
    await mount(page)
    const press = (locator) => touch ? locator.tap() : locator.click()
    const diff = page.locator('[data-diff]')

    // From the removed line to new line 12: the range is numbered on the new file, the quote keeps both sides.
    await press(diff.getByRole('button', { name: 'Sélectionner la ligne supprimée 11 pour la citer' }))
    await press(diff.getByRole('button', { name: 'Sélectionner la ligne 12 pour la citer' }))
    assert.equal(await diff.locator('button[aria-pressed="true"]').count(), 3)
    await press(diff.getByRole('button', { name: 'Citer dans le message' }))
    const comment = page.getByRole('textbox', { name: 'Commentaire sur src/app.ts:11-12' })
    await comment.waitFor()
    if (!touch) assert.ok(await comment.evaluate((node) => node === document.activeElement), 'the comment field takes focus')
    await comment.fill('Pourquoi 3 ?')
    assert.equal(await diff.getByRole('button', { name: 'Citer dans le message' }).count(), 0, 'citing clears the pick')

    // A second, single line, removed then put back: the tray lists both, one row each.
    await press(diff.getByRole('button', { name: 'Sélectionner la ligne 13 pour la citer' }))
    await press(diff.getByRole('button', { name: 'Citer dans le message' }))
    await page.getByRole('textbox', { name: 'Commentaire sur src/app.ts:13' }).waitFor()
    await press(page.getByRole('button', { name: 'Retirer src/app.ts:13' }))
    await press(diff.getByRole('button', { name: 'Sélectionner la ligne 10 pour la citer' }))
    await press(diff.getByRole('button', { name: 'Citer dans le message' }))
    await page.getByRole('textbox', { name: 'Commentaire sur src/app.ts:10' }).waitFor()
    assert.equal(await page.getByRole('list', { name: 'Code cité' }).getByRole('listitem').count(), 2)
    if (process.env.SHOTS_DIR) await page.screenshot({ path: `${process.env.SHOTS_DIR}/citations-${viewport.width}.png` })

    // The editor cites whole lines under its selection, here from inside line 2 to inside line 3.
    const editor = page.locator('[data-editor]')
    const cite = editor.getByRole('button', { name: 'Citer la sélection dans le message' })
    await editor.locator('.cm-content').waitFor()
    assert.equal(await cite.count(), 0, 'no selection, no button')
    await editor.locator('.cm-line').nth(1).click()
    await page.keyboard.press('End')
    await page.keyboard.press('Shift+ArrowDown')
    await press(cite)
    await page.getByRole('textbox', { name: 'Commentaire sur src/app.ts:2-3' }).waitFor()
    await press(page.getByRole('button', { name: 'Retirer src/app.ts:2-3' }))

    // Citations alone are enough to send, and go after what was typed.
    const field = page.getByPlaceholder(/^Écris ton message/)
    await field.fill('Relis ces lignes.')
    await field.press('Enter')
    await page.waitForFunction(() => !document.querySelector('[aria-label="Code cité"]'))
    assert.equal(messages.length, 1)
    assert.equal(messages[0].text, [
      'Relis ces lignes.', '',
      'Sur `src/app.ts:11-12` : Pourquoi 3 ?', '```diff', '-const b = 2', '+const b = 3', ' const c = a + b', '```', '',
      'Sur `src/app.ts:10` :', '```diff', ' const a = 1', '```',
    ].join('\n'))
    assert.equal(await field.inputValue(), '')
    assert.deepEqual(errors, [])
    console.log(`Code citations: ${viewport.width}px OK`)
    await context.close()
  }
} finally {
  await browser?.close()
  vite.kill('SIGTERM')
}
