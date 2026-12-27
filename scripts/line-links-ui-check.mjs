import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { createServer } from 'node:net'
import { fileURLToPath } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'
import { chromium } from 'playwright'

// Thread links carrying a line location (`a.ts:42`, `a.ts:42-60`, `a.ts:7:5`, `#L3-L9`) open the
// real editor there, with the real Markdown, without a server or daemon.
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
const content = Array.from({ length: 200 }, (_, i) => `export const line${i + 1} = ${i + 1}`).join('\n')
const text = [
  'Range: `src/app.ts:42-60`',
  'Line: `src/app.ts:120`',
  'Caret: `src/app.ts:7:5`',
  'GitHub: [anchor](src/app.ts#L150-L152)',
  'Top: `src/app.ts`',
].join('\n\n')

async function mount(page) {
  await page.goto(origin)
  await page.evaluate(async (text) => {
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
    const routerSource = await (await fetch('/src/components/chat/McpControl.tsx')).text()
    const routerModule = routerSource.match(/from ["']([^"']*react-router-dom[^"']+)["']/)[1]
    const { MemoryRouter } = await import(routerModule)
    const { Markdown } = await import('/src/components/chat/Markdown.tsx')
    const { FileLinkContext } = await import('/src/lib/file-links.ts')
    const { ActiveFile, EditorPane } = await import('/src/components/panel/EditorPane.tsx')
    const { TooltipProvider } = await import('/src/components/ui/Tooltip.tsx')
    const client = new QueryClient()
    client.setQueryData(['auth', 'me'], { id: 'test-user' })
    const box = (style, child) => React.createElement('div', { style }, child)
    createRoot(document.getElementById('check')).render(
      React.createElement(QueryClientProvider, { client },
        React.createElement(MemoryRouter, null,
          React.createElement(TooltipProvider, null,
            React.createElement(FileLinkContext.Provider, { value: 'test-session' },
              box({ padding: '12px' }, React.createElement(Markdown, { text })),
              box({ height: '520px', display: 'flex', flexDirection: 'column' }, React.createElement(EditorPane, { scope: 'test-session', file: React.createElement(ActiveFile, { scope: 'test-session' }) })))))))
  }, text)
}

/** Lines the editor selected and the line holding the caret, as the reader sees them. */
async function selection(page) {
  return page.evaluate(() => {
    const selected = window.getSelection()?.toString() ?? ''
    const numbers = [...selected.matchAll(/line(\d+) =/g)].map((match) => Number(match[1]))
    const head = window.getSelection()?.focusNode?.parentElement?.closest('.cm-line')?.textContent ?? ''
    return { first: numbers[0] ?? null, last: numbers.at(-1) ?? null, count: numbers.length, head }
  })
}

try {
  for (let i = 0; i < 150; i++) {
    if (await fetch(origin).then((r) => r.ok).catch(() => false)) break
    if (vite.exitCode !== null) throw new Error(diagnostics)
    await delay(100)
  }
  browser = await chromium.launch({ channel: 'chromium', chromiumSandbox: true })
  for (const width of [1440, 390]) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, hasTouch: width < 700, isMobile: width < 700, serviceWorkers: 'block' })
    const page = await context.newPage()
    page.setDefaultTimeout(15000)
    const errors = []
    page.on('pageerror', (error) => errors.push(error.message))
    await page.route(`${origin}/`, (route) => route.fulfill({ contentType: 'text/html', body: '<html><head><meta name="viewport" content="width=device-width, initial-scale=1"></head><body><div id="check"></div></body></html>' }))
    await page.route('**/api/**', (route) => {
      const url = new URL(route.request().url())
      if (url.pathname.endsWith('/files/exist')) {
        const { paths } = route.request().postDataJSON()
        return route.fulfill({ json: { files: paths.filter((path) => path === file) } })
      }
      if (url.pathname.endsWith('/file') && url.searchParams.get('path') === file) {
        return route.fulfill({ json: { path: file, content, fingerprint: 'f1', extension: 'ts' } })
      }
      if (url.pathname.endsWith('/file/fingerprint')) return route.fulfill({ json: { fingerprint: 'f1' } })
      return route.fulfill({ json: [] })
    })
    await mount(page)
    // On a phone a tap pins the preview; its Open button goes on to the editor.
    const press = async (name) => {
      const link = page.getByRole('button', { name, exact: true })
      await link.waitFor()
      if (width > 700) await link.click()
      else {
        await link.tap()
        await page.getByRole('dialog').getByRole('button', { name: 'Ouvrir dans l’éditeur' }).tap()
      }
      await delay(400)
    }

    // Preview before any click: the target lines, their neighbours, and nothing opened yet.
    const range = page.getByRole('button', { name: 'src/app.ts:42-60', exact: true })
    await range.waitFor()
    if (width > 700) await range.hover()
    else await range.tap()
    const preview = page.locator('[data-file-ref-preview]')
    await preview.getByText('export const line40 = 40').waitFor()
    assert.equal(await preview.getAttribute('role'), width > 700 ? 'tooltip' : 'dialog')
    assert.ok(await preview.getByText('export const line53 = 53').isVisible())
    assert.equal(await preview.getByText('export const line54 = 54').count(), 0, 'a long range shows its first 12 lines')
    assert.ok(await preview.getByText('Encore 7 lignes dans la plage').isVisible())
    assert.equal(await page.locator('.cm-content').count(), 0, 'previewing does not open the file')
    if (shots) await page.screenshot({ path: `${shots}/line-links-preview-${width}.png` })
    if (width > 700) {
      await page.mouse.move(5, 880)
      await preview.waitFor({ state: 'detached' })
    } else {
      // A tap elsewhere dismisses the pinned preview.
      await page.touchscreen.tap(200, 880)
      await preview.waitFor({ state: 'detached' })
    }

    await press('src/app.ts:42-60')
    await page.locator('.cm-content').waitFor()
    await page.waitForFunction(() => (window.getSelection()?.toString() ?? '').includes('line60 ='))
    let state = await selection(page)
    assert.deepEqual([state.first, state.last, state.count], [42, 60, 19], JSON.stringify(state))
    if (shots) await page.screenshot({ path: `${shots}/line-links-range-${width}.png` })

    // The tab is already open: a second link must still move the editor.
    await press('src/app.ts:120')
    await page.waitForFunction(() => (window.getSelection()?.toString() ?? '').includes('line120 ='))
    state = await selection(page)
    assert.deepEqual([state.first, state.last], [120, 120], JSON.stringify(state))
    assert.ok(await page.getByText('export const line120 = 120').isVisible())

    await press('src/app.ts:7:5')
    await page.waitForFunction(() => window.getSelection()?.focusNode?.parentElement?.closest('.cm-line')?.textContent?.includes('line7 ='))
    state = await selection(page)
    assert.equal(state.count, 0, 'a column puts a caret, without selecting')

    // Selected up to the caret's own line: its background must not cover the selection behind it.
    const caretLine = () => page.evaluate(() => getComputedStyle(document.querySelector('.cm-activeLine')).backgroundColor)
    assert.notEqual(await caretLine(), 'rgba(0, 0, 0, 0)', 'the caret line shows without a selection')
    await page.keyboard.press('Home')
    await page.keyboard.press('Shift+ArrowDown')
    await page.keyboard.press('Shift+End')
    await delay(100)
    assert.equal(await caretLine(), 'rgba(0, 0, 0, 0)', 'the caret line hides the selection')
    if (shots) await page.screenshot({ path: `${shots}/line-links-caret-line-${width}.png` })

    await press('anchor')
    await page.waitForFunction(() => (window.getSelection()?.toString() ?? '').includes('line152 ='))
    state = await selection(page)
    assert.deepEqual([state.first, state.last], [150, 152], JSON.stringify(state))

    assert.deepEqual(errors, [])
    console.log(`Line links → editor range: ${width}px OK`)
    await context.close()
  }
} finally {
  await browser?.close()
  vite.kill('SIGTERM')
}
