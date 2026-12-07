import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createServer } from 'node:net'
import { fileURLToPath } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'
import { chromium } from 'playwright'

// Real Markdown, editor, file routes and SQLite: a file the agent made in the conversation's outputs
// folder and a file outside every project open from their thread links, and the admin setting
// closes the second without touching the first.
import { localImages } from '../apps/server/test/fixtures/local-images.ts'
import { conversationOutputsRoot, ensureConversationOutputsDir } from '../apps/server/src/conversations/outputs.ts'
import { writeAppSettings } from '../apps/server/src/settings/app-settings.ts'

const fixture = await localImages()
const output = join(ensureConversationOutputsDir(conversationOutputsRoot(fixture.directory), 'session'), 'dashboard.json')
await writeFile(output, '{\n  "title": "PostgreSQL SLO",\n  "panels": []\n}\n')
await mkdir(join(fixture.directory, 'etc'))
const outside = join(fixture.directory, 'etc', 'grafana.ini')
await writeFile(outside, '[server]\nhttp_port = 3000\n')
const backend = await fixture.app.listen({ port: 0, host: '127.0.0.1' })
const web = fileURLToPath(new URL('../apps/web/', import.meta.url))
const socket = createServer().listen(0, '127.0.0.1')
await once(socket, 'listening')
const port = socket.address().port
await new Promise((resolve) => socket.close(resolve))
const origin = `http://127.0.0.1:${port}`
const vite = spawn(process.execPath, [web + 'node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', String(port), '--strictPort'], { cwd: web, stdio: 'pipe' })
let diagnostics = ''
for (const stream of [vite.stdout, vite.stderr]) stream.on('data', (chunk) => { diagnostics = (diagnostics + chunk).slice(-6000) })
const shots = process.env.SILLAGE_OUTPUT_DIR ?? '/var/tmp'
let browser

async function prepare(page) {
  await page.goto(origin)
  await page.evaluate(async () => {
    const refresh = (await import('/@react-refresh')).default
    refresh.injectIntoGlobalHook(window)
    window.$RefreshReg$ = () => {}
    window.$RefreshSig$ = () => (type) => type
    window.__vite_plugin_react_preamble_installed__ = true
    localStorage.setItem('sillage.locale', 'fr')
    await (await import('/src/lib/i18n/index.ts')).initLocale()
    document.documentElement.dataset.theme = 'dark'
    await import('/src/styles/index.css')
  })
}

async function mountThread(page, paths) {
  await prepare(page)
  await page.evaluate(async ({ output, outside }) => {
    const React = (await import('/node_modules/.vite/deps/react.js')).default
    const { createRoot } = (await import('/node_modules/.vite/deps/react-dom_client.js')).default
    const querySource = await (await fetch('/src/lib/files.ts')).text()
    const { QueryClient, QueryClientProvider } = await import(querySource.match(/from ["']([^"']*tanstack[^"']+)["']/)[1])
    const composerSource = await (await fetch('/src/components/chat/Composer.tsx')).text()
    const { MemoryRouter } = await import(composerSource.match(/from ["']([^"']*react-router-dom[^"']+)["']/)[1])
    const { Markdown } = await import('/src/components/chat/Markdown.tsx')
    const { FileLinkContext } = await import('/src/lib/file-links.ts')
    const { EditorPane } = await import('/src/components/panel/EditorPane.tsx')
    const { TooltipProvider } = await import('/src/components/ui/Tooltip.tsx')
    const client = new QueryClient()
    client.setQueryData(['auth', 'me'], { id: 'owner' })
    const text = `Le dashboard est dans \`${output}\`.\n\nLa conf est dans \`${outside}\`.`
    createRoot(document.getElementById('check')).render(
      React.createElement(QueryClientProvider, { client },
        React.createElement(MemoryRouter, null,
          React.createElement(TooltipProvider, null,
            React.createElement(FileLinkContext.Provider, { value: 'session' },
              React.createElement('div', { style: { display: 'flex', flexDirection: 'column', gap: 16, padding: 16, height: '100vh' } },
                React.createElement(Markdown, { text }),
                React.createElement('div', { style: { flex: 1, minHeight: 0, display: 'flex' } },
                  React.createElement(EditorPane, { scope: 'session' }))))))))
  }, paths)
}

async function mountSettings(page, outsideFiles) {
  await prepare(page)
  await page.evaluate(async (outsideFiles) => {
    const React = (await import('/node_modules/.vite/deps/react.js')).default
    const { createRoot } = (await import('/node_modules/.vite/deps/react-dom_client.js')).default
    const querySource = await (await fetch('/src/lib/files.ts')).text()
    const { QueryClient, QueryClientProvider } = await import(querySource.match(/from ["']([^"']*tanstack[^"']+)["']/)[1])
    const composerSource = await (await fetch('/src/components/chat/Composer.tsx')).text()
    const { MemoryRouter } = await import(composerSource.match(/from ["']([^"']*react-router-dom[^"']+)["']/)[1])
    const { FilesSettingsPage } = await import('/src/routes/FilesSettingsPage.tsx')
    const { TooltipProvider } = await import('/src/components/ui/Tooltip.tsx')
    const client = new QueryClient()
    client.setQueryData(['auth', 'me'], { id: 'owner', isAdmin: true })
    createRoot(document.getElementById('check')).render(
      React.createElement(QueryClientProvider, { client },
        React.createElement(MemoryRouter, null,
          React.createElement(TooltipProvider, null,
            React.createElement('div', { style: { padding: 16, maxWidth: 760 } }, React.createElement(FilesSettingsPage))))))
    window.__outsideFiles = outsideFiles
  }, outsideFiles)
}

try {
  for (let i = 0; i < 150; i++) {
    if (await fetch(origin).then((r) => r.ok).catch(() => false)) break
    if (vite.exitCode !== null) throw new Error(diagnostics)
    await delay(100)
  }
  browser = await chromium.launch({ channel: 'chromium', chromiumSandbox: true })
  for (const width of [1440, 390]) {
    writeAppSettings(fixture.db, { outsideFiles: true })
    const context = await browser.newContext({ viewport: { width, height: 900 }, hasTouch: width < 700, isMobile: width < 700, serviceWorkers: 'block' })
    const page = await context.newPage()
    page.setDefaultTimeout(15000)
    const errors = []
    let settings = { outsideFiles: true }
    const patches = []
    page.on('pageerror', (error) => errors.push(error.message))
    await page.route(`${origin}/`, (route) => route.fulfill({ contentType: 'text/html', body: '<html><head><meta name="viewport" content="width=device-width, initial-scale=1"></head><body><div id="check"></div></body></html>' }))
    await page.route('**/api/**', async (route) => {
      const url = new URL(route.request().url())
      if (url.pathname === '/api/settings') {
        if (route.request().method() === 'PATCH') {
          patches.push(route.request().postDataJSON())
          settings = { ...settings, ...route.request().postDataJSON() }
        }
        return route.fulfill({ json: settings })
      }
      if (url.pathname.includes('/file')) {
        const response = await route.fetch({ url: backend + url.pathname + url.search, headers: route.request().headers() })
        return route.fulfill({ response })
      }
      return route.fulfill({ json: [] })
    })

    // Setting on: both links open, the outputs file in the editor.
    await mountThread(page, { output, outside })
    const outputLink = page.locator(`[data-sg-path="${output}"]`)
    const outsideLink = page.locator(`[data-sg-path="${outside}"]`)
    await outputLink.waitFor()
    await outsideLink.waitFor()
    if (width < 700) await outputLink.tap()
    else await outputLink.click()
    await page.locator('.cm-content').filter({ hasText: 'PostgreSQL SLO' }).waitFor()
    await page.screenshot({ path: join(shots, `outputs-files-${width}.png`) })
    if (width < 700) await outsideLink.tap()
    else await outsideLink.click()
    await page.locator('.cm-content').filter({ hasText: 'http_port' }).waitFor()

    // Setting off: the outside path stays text, the outputs file still opens.
    writeAppSettings(fixture.db, { outsideFiles: false })
    await page.evaluate(() => localStorage.clear())
    await mountThread(page, { output, outside })
    await page.locator(`[data-sg-path="${output}"]`).waitFor()
    await delay(500)
    assert.equal(await page.locator(`[data-sg-path="${outside}"]`).count(), 0)
    assert.equal(await page.locator('code', { hasText: outside }).count(), 1)

    // The setting page: one row, one switch, writing the instance setting.
    await mountSettings(page, true)
    const toggle = page.getByRole('switch', { name: 'Fichiers hors des projets' })
    await toggle.waitFor()
    assert.equal(await toggle.getAttribute('aria-checked'), 'true')
    await page.screenshot({ path: join(shots, `files-settings-${width}.png`) })
    if (width < 700) await toggle.tap()
    else await toggle.click()
    await page.waitForFunction(() => document.querySelector('[role="switch"]')?.getAttribute('aria-checked') === 'false')
    assert.deepEqual(patches, [{ outsideFiles: false }])

    assert.deepEqual(errors, [])
    console.log(`Outputs and outside-project file links, Files setting: ${width}px OK`)
    await context.close()
  }
} finally {
  await browser?.close()
  vite.kill('SIGTERM')
  await fixture.close()
}
