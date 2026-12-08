import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { createServer } from 'node:net'
import { fileURLToPath } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'
import { chromium } from 'playwright'

// A range cited alone on its line shows as an excerpt read from the turn's end capture, with the
// real Markdown and thread context, without a server or daemon.
const web = fileURLToPath(new URL('../apps/web/', import.meta.url))
const shots = process.env.SHOTS_DIR
const socket = createServer().listen(0, '127.0.0.1')
await once(socket, 'listening')
const port = socket.address().port
await new Promise((resolve) => socket.close(resolve))
const origin = `http://127.0.0.1:${port}`
const vite = spawn(process.execPath, [web + 'node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', String(port), '--strictPort'], { cwd: web, stdio: 'pipe' })
let diagnostics = ''
for (const stream of [vite.stdout, vite.stderr]) stream.on('data', (chunk) => { diagnostics = (diagnostics + chunk).slice(-6000) })
let browser

const file = 'src/app.ts'
const captured = Array.from({ length: 200 }, (_, i) => `export const line${i + 1} = ${i + 1}`).join('\n')
// Line 6 changed after the turn; lines 4-5 and 50-55 did not.
const current = captured.replace('export const line6 = 6', 'export const line6 = 600')
const cases = [
  { id: 'modified', turn: { key: 'aaaa1111', status: 'ready' }, text: 'Voici la boucle :\n\n`src/app.ts:4-9`' },
  { id: 'same', turn: { key: 'bbbb2222', status: 'ready' }, text: '[le bloc](src/app.ts#L50-L55)' },
  { id: 'live', turn: { key: null, status: 'failed' }, text: '`src/app.ts:4-9`' },
  { id: 'long', turn: { key: 'bbbb2222', status: 'ready' }, text: '`src/app.ts:100-180`' },
  { id: 'sentence', turn: { key: 'bbbb2222', status: 'ready' }, text: 'Dans `src/app.ts:4-9` il y a la boucle.' },
]

async function mount(page) {
  await page.goto(origin)
  await page.evaluate(async (cases) => {
    const refresh = (await import('/@react-refresh')).default
    refresh.injectIntoGlobalHook(window)
    window.$RefreshReg$ = () => {}
    window.$RefreshSig$ = () => (type) => type
    window.__vite_plugin_react_preamble_installed__ = true
    localStorage.setItem('sillage.locale', 'fr')
    await (await import('/src/lib/i18n/index.ts')).initLocale()
    document.documentElement.dataset.theme = 'dark'
    await import('/src/styles/index.css')
    const React = (await import('/node_modules/.vite/deps/react.js')).default
    const { createRoot } = (await import('/node_modules/.vite/deps/react-dom_client.js')).default
    const querySource = await (await fetch('/src/lib/files.ts')).text()
    const queryModule = querySource.match(/from ["']([^"']*tanstack[^"']+)["']/)[1]
    const { QueryClient, QueryClientProvider } = await import(queryModule)
    const composerSource = await (await fetch('/src/components/chat/Composer.tsx')).text()
    const routerModule = composerSource.match(/from ["']([^"']*react-router-dom[^"']+)["']/)[1]
    const { MemoryRouter } = await import(routerModule)
    const { Markdown } = await import('/src/components/chat/Markdown.tsx')
    const { FileLinkContext } = await import('/src/lib/file-links.ts')
    const { MessageTurnContext, messageTurn } = await import('/src/lib/file-excerpt.ts')
    const { TooltipProvider } = await import('/src/components/ui/Tooltip.tsx')
    const client = new QueryClient()
    client.setQueryData(['auth', 'me'], { id: 'test-user' })
    const h = React.createElement
    createRoot(document.getElementById('check')).render(
      h(QueryClientProvider, { client },
        h(MemoryRouter, null,
          h(TooltipProvider, null,
            h(FileLinkContext.Provider, { value: 'test-session' },
              h('div', { style: { padding: '12px', display: 'flex', flexDirection: 'column', gap: '16px', maxWidth: '760px' } },
                ...cases.map((c) => h('div', { key: c.id, 'data-case': c.id },
                  h(MessageTurnContext.Provider, { value: messageTurn(c.turn.key, c.turn.status) }, h(Markdown, { text: c.text }))))))))))
  }, cases)
}

try {
  for (let i = 0; i < 150; i++) {
    if (await fetch(origin).then((r) => r.ok).catch(() => false)) break
    if (vite.exitCode !== null) throw new Error(diagnostics)
    await delay(100)
  }
  browser = await chromium.launch({ channel: 'chromium', chromiumSandbox: true })
  for (const width of [1440, 390]) {
    const context = await browser.newContext({ viewport: { width, height: 1200 }, hasTouch: width < 700, isMobile: width < 700, serviceWorkers: 'block' })
    const page = await context.newPage()
    page.setDefaultTimeout(15000)
    const errors = []
    const captureReads = []
    page.on('pageerror', (error) => errors.push(error.message))
    await page.route(`${origin}/`, (route) => route.fulfill({ contentType: 'text/html', body: '<html><head><meta name="viewport" content="width=device-width, initial-scale=1"></head><body><div id="check"></div></body></html>' }))
    await page.route('**/api/**', (route) => {
      const url = new URL(route.request().url())
      if (url.pathname.endsWith('/files/exist')) {
        const { paths } = route.request().postDataJSON()
        return route.fulfill({ json: { files: paths.filter((path) => path === file) } })
      }
      if (/\/checkpoints\/[^/]+\/file$/.test(url.pathname)) {
        captureReads.push(url.pathname.split('/')[5])
        return route.fulfill({ json: { content: captured } })
      }
      if (url.pathname.endsWith('/file') && url.searchParams.get('path') === file) {
        return route.fulfill({ json: { path: file, content: current, fingerprint: 'f1', extension: 'ts' } })
      }
      return route.fulfill({ json: [] })
    })
    await mount(page)
    const at = (id) => page.locator(`[data-case="${id}"]`)
    /** Code lines of an excerpt once loaded; highlighting splits them into spans, so read the text. */
    const codeLines = async (excerpt, until) => {
      await excerpt.locator('pre code').waitFor()
      for (let i = 0; i < 100; i++) {
        const lines = (await excerpt.locator('pre code').textContent()).split('\n')
        if (!until || lines.includes(until)) return lines
        await delay(100)
      }
      throw new Error(`excerpt never showed ${until}`)
    }

    // Read at the end of the turn: line 6 as the agent saw it, flagged as changed since.
    const modified = at('modified').locator('[data-code-excerpt]')
    assert.deepEqual(await codeLines(modified, 'export const line9 = 9'), [4, 5, 6, 7, 8, 9].map((n) => `export const line${n} = ${n}`))
    await modified.getByRole('button', { name: 'Modifié depuis' }).waitFor()
    assert.ok(await at('modified').getByText('Voici la boucle').isVisible())

    const same = at('same').locator('[data-code-excerpt]')
    assert.equal((await codeLines(same, 'export const line55 = 55')).length, 6)
    assert.equal(await same.getByRole('button', { name: 'Modifié depuis' }).count(), 0)
    assert.equal(await same.getByRole('button', { name: 'Version actuelle' }).count(), 0)

    // No capture: the current file, and it says so.
    const live = at('live').locator('[data-code-excerpt]')
    assert.ok((await codeLines(live, 'export const line6 = 600')).includes('export const line6 = 600'))
    assert.ok(await live.getByRole('button', { name: 'Version actuelle' }).isVisible())

    const long = at('long').locator('[data-code-excerpt]')
    const folded = await codeLines(long, 'export const line139 = 139')
    assert.equal(folded.length, 40)
    const more = long.getByRole('button', { name: 'Voir 41 lignes de plus' })
    if (shots) await page.screenshot({ path: `${shots}/code-excerpt-${width}.png`, fullPage: true })
    if (width > 700) await more.click()
    else await more.tap()
    const unfolded = await codeLines(long, 'export const line180 = 180')
    assert.equal(unfolded.length, 81)

    assert.equal(await at('sentence').locator('[data-code-excerpt]').count(), 0, 'a range in a sentence stays a link')
    assert.ok(!captureReads.includes('null'))
    assert.deepEqual(errors, [])
    console.log(`Code excerpts: ${width}px OK`)
    await context.close()
  }
} finally {
  await browser?.close()
  vite.kill('SIGTERM')
}
