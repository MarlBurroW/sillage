import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { createServer } from 'node:net'
import { fileURLToPath } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'
import { chromium } from 'playwright'
import { fingerOn } from './checks/touch.mjs'

// Real components and local images, without daemon or production database.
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

async function mount(page) {
  await page.goto(origin)
  await page.evaluate(async () => {
    const refresh = (await import('/@react-refresh')).default
    refresh.injectIntoGlobalHook(window)
    window.$RefreshReg$ = () => {}
    window.$RefreshSig$ = () => (type) => type
    window.__vite_plugin_react_preamble_installed__ = true
    localStorage.setItem('sillage.locale', 'fr')
    // readableView runs outside render: label freezes, so load catalog first.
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
    const { AttachmentTray } = await import('/src/components/chat/AttachmentTray.tsx')
    const { TooltipProvider } = await import('/src/components/ui/Tooltip.tsx')
    const { ImageGallery } = await import('/src/components/chat/ImageGallery.tsx')
    const { MessageBubble } = await import('/src/components/chat/MessageBubble.tsx')
    const { readableView } = await import('/src/components/tools/registry.tsx')
    const canvas = document.createElement('canvas')
    canvas.width = 1600; canvas.height = 1000
    const ctx = canvas.getContext('2d')
    ctx.fillStyle = '#367a90'; ctx.fillRect(0, 0, 1600, 1000)
    ctx.fillStyle = '#efc873'; ctx.fillRect(400, 200, 800, 600)
    const src = canvas.toDataURL('image/png')
    const root = document.getElementById('check')
    function PendingAttachments() {
      const [attachments, setAttachments] = React.useState([
        { id: 'pending-one', filename: 'avant-envoi.png', inlineImage: true, sizeBytes: 1234 },
        { id: 'pending-doc', filename: 'notes.txt', inlineImage: false, sizeBytes: 50 },
        { id: 'pending-two', filename: 'autre-image.png', inlineImage: true, sizeBytes: 2345 },
      ])
      return React.createElement(TooltipProvider, null,
        React.createElement('form', { onSubmit: (event) => { event.preventDefault(); window.submitted = true } },
          React.createElement(AttachmentTray, { attachments, uploading: 0, onRemove: (id) => setAttachments((items) => items.filter((item) => item.id !== id)) })))
    }
    createRoot(root).render(React.createElement(QueryClientProvider, { client: new QueryClient() }, React.createElement(MemoryRouter, null, React.createElement('main', null,
      React.createElement(PendingAttachments),
      React.createElement(Markdown, { text: `![markdown.png](${src})` }),
      React.createElement(TooltipProvider, null, React.createElement(MessageBubble, { message: { kind: 'message', id: 'm1', role: 'user', ts: Date.now(), seq: 1, streamingText: '', streamingThinking: '', parentToolCallId: null, blocks: [
        { type: 'text', text: 'Regarde cette capture.' },
        { type: 'file', name: 'capture.webm', mimeType: 'video/webm', sizeBytes: 4096, url: '/api/attachments/video-one' },
        { type: 'file', name: 'notes.pdf', mimeType: 'application/pdf', sizeBytes: 512, url: '/api/attachments/doc-one' },
      ] } })),
      React.createElement(ImageGallery, { images: [{ src, alt: 'generation.png' }, { src: canvas.toDataURL('image/jpeg'), alt: 'photo.jpg' }] }),
      readableView({ name: 'Read', input: { file_path: 'read.png' }, status: 'completed', output: [{ type: 'image', source: { type: 'base64', media_type: 'image/png', data: src.split(',')[1] } }] }),
      readableView({ name: 'mcp_image', input: {}, status: 'completed', output: { content: [{ type: 'image', mimeType: 'image/png', data: src.split(',')[1] }] } })
    ))))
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
    const context = await browser.newContext({ viewport: { width, height: 900 }, hasTouch: width < 700, isMobile: width < 700, permissions: ['clipboard-read', 'clipboard-write'], serviceWorkers: 'block' })
    const page = await context.newPage()
    page.setDefaultTimeout(10000)
    const errors = []
    page.on('pageerror', (error) => { errors.push(error.message); console.error(error.message) })
    await page.route(`${origin}/`, (route) => route.fulfill({ contentType: 'text/html', body: '<html><head><meta name="viewport" content="width=device-width, initial-scale=1"></head><body><div id="check"></div></body></html>' }))
    await page.route('**/api/attachments/pending-*', (route) => route.fulfill({ contentType: 'image/png', body: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=', 'base64') }))
    await mount(page)
    // A sent video plays in place and keeps its download link; other files only link.
    const player = page.locator('video[title="capture.webm"]')
    await player.waitFor()
    assert.ok(await player.evaluate((el) => el.controls && el.src.endsWith('/api/attachments/video-one')))
    assert.equal(await page.getByRole('link', { name: /capture\.webm/ }).count(), 1)
    assert.equal(await page.locator('video, audio').count(), 1)
    // Attachment remains in draft during preview without submitting form.
    const pending = page.getByRole('button', { name: 'Agrandir l’image : avant-envoi.png', exact: true })
    await pending.focus()
    await page.keyboard.press('Enter')
    const preview = page.getByRole('dialog')
    await preview.getByRole('heading', { name: 'avant-envoi.png', exact: true }).waitFor()
    if (width >= 700) await preview.getByText('1 × 1', { exact: true }).waitFor()
    // A phone turns its pictures with the finger: its bar has no arrows.
    if (width >= 700) await preview.getByRole('button', { name: 'Image suivante', exact: true }).click()
    else await page.keyboard.press('ArrowRight')
    await preview.getByRole('heading', { name: 'autre-image.png', exact: true }).waitFor()
    await page.keyboard.press('Escape')
    await preview.waitFor({ state: 'hidden' })
    await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === 'Agrandir l’image : avant-envoi.png')
    assert.equal(await page.evaluate(() => !!window.submitted), false)
    assert.equal(await page.getByText('notes.txt', { exact: true }).count(), 1)
    await page.getByRole('button', { name: 'Retirer avant-envoi.png', exact: true }).click()
    await pending.waitFor({ state: 'detached' })
    await page.getByRole('button', { name: 'Agrandir l’image : autre-image.png', exact: true }).click()
    await preview.getByRole('heading', { name: 'autre-image.png', exact: true }).waitFor()
    await page.keyboard.press('Escape')
    const opener = page.getByRole('button', { name: 'Agrandir l’image : generation.png', exact: true })
    console.log(width, 'ouverture')
    await opener.click()
    const dialog = page.getByRole('dialog')
    const current = dialog.locator('[data-current]')
    const viewOf = () => current.evaluate((node) => { const { a, e, f } = new DOMMatrixReadOnly(getComputedStyle(node).transform); return { zoom: a, x: e, y: f } })
    /** Its place once the picture has settled. */
    const settled = async (description, holds) => {
      let view
      for (let i = 0; i < 40; i++) {
        await delay(100)
        const next = await viewOf()
        if (view && next.zoom === view.zoom && next.x === view.x && next.y === view.y && holds(next)) return next
        view = next
      }
      assert.fail(`${width}: ${description}, left at ${JSON.stringify(view)}`)
    }
    const atRest = ({ zoom, x, y }) => zoom === 1 && !x && !y
    await settled('the picture fits its stage', atRest)
    const surface = dialog.locator('[data-image-stage]')
    const box = await surface.boundingBox()
    if (width < 700) {
      const finger = await fingerOn(page)
      const [x, y] = [box.x + box.width / 2, box.y + box.height / 2]
      const tap = async (point) => { await finger.down(point); await delay(40); await finger.up(); await delay(60) }
      const caption = dialog.getByRole('heading', { name: 'generation.png' }).locator('..')
      // A tap leaves the picture alone, another brings the bars back.
      await tap([x, y])
      await page.waitForFunction((node) => getComputedStyle(node).opacity === '0', await caption.elementHandle())
      await tap([x, y])
      await page.waitForFunction((node) => getComputedStyle(node).opacity === '1', await caption.elementHandle())
      // Twice zooms on the finger, and back.
      await tap([x + 60, y]); await tap([x + 60, y])
      const zoomed = await settled('a double tap zooms', ({ zoom }) => zoom >= 2.5)
      assert.ok(zoomed.x < 0, 'zoomed towards the finger')
      // Dragged far past its edge, it stretches, then comes back to it.
      const edge = (await current.locator('img').evaluate((img) => img.offsetWidth)) * zoomed.zoom / 2 - box.width / 2
      await finger.down([x - 150, y]); await finger.move([x + 180, y], { ms: 200 })
      await finger.move([x - 150, y], { ms: 10 }); await finger.move([x + 180, y], { ms: 200 }); await finger.up()
      await finger.down([x - 170, y]); await finger.move([x + 180, y], { ms: 200 }); await finger.up()
      const pushed = await settled('the picture stops at its edge', (view) => view.x <= edge + 1)
      assert.ok(Math.abs(pushed.x - edge) < 2, `stopped at ${pushed.x}, edge at ${edge}`)
      await tap([x, y]); await tap([x, y])
      await settled('a second double tap fits it again', atRest)
      const cdp = await context.newCDPSession(page)
      const touches = (type, ...points) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points.map((at, id) => ({ x: at, y, id })) })
      await touches('touchStart', 130, 230)
      await touches('touchMove', 90, 270)
      await touches('touchEnd')
      await settled('a pinch zooms', ({ zoom }) => zoom > 1.5)
      await touches('touchStart', 90, 270)
      await touches('touchMove', 160, 200)
      await touches('touchEnd')
      await settled('a pinch the other way lets it fit', atRest)
      await cdp.detach()
      // A short pull is taken back, sideways goes to the next one, and past the last nothing.
      await finger.down([x, y]); await finger.move([x, y + 60], { ms: 200 }); await delay(150); await finger.up()
      await settled('a short pull is taken back', atRest)
      await finger.fling([x + 100, y], [x - 120, y], { ms: 180 })
      await dialog.getByRole('heading', { name: 'photo.jpg' }).waitFor()
      await finger.fling([x + 100, y], [x - 120, y], { ms: 180 })
      await delay(400)
      await dialog.getByRole('heading', { name: 'photo.jpg' }).waitFor()
      await finger.fling([x - 100, y], [x + 120, y], { ms: 180 })
      await dialog.getByRole('heading', { name: 'generation.png' }).waitFor()
      // Thrown down, it is put away, and its thumbnail is back in its place.
      await finger.fling([x, y], [x, y + 260], { ms: 180 })
      await dialog.waitFor({ state: 'hidden' })
      assert.equal(await opener.locator('img').evaluate((img) => img.style.visibility), '')
      // Back puts it away too, and leaves the page where it was.
      const address = page.url()
      await opener.click()
      await dialog.waitFor()
      await page.waitForFunction(() => history.state?.sg?.depth > 0)
      await page.goBack()
      await dialog.waitFor({ state: 'hidden' })
      assert.equal(page.url(), address)
      await opener.click()
      await dialog.waitFor()
      await settled('opened again', atRest)
    } else {
      await dialog.getByText('1600 × 1000').waitFor()
      await dialog.getByRole('button', { name: 'Zoomer', exact: true }).click()
      await dialog.getByText('125%', { exact: true }).waitFor()
      await settled('zoomed', ({ zoom }) => zoom === 1.25)
      await page.mouse.move(box.x + 100, box.y + 100)
      await page.mouse.down()
      await page.mouse.move(box.x + 130, box.y + 120)
      // Held still before it is let go of, or it would be thrown.
      await delay(200)
      await page.mouse.up()
      await settled('moved by hand', (view) => view.x === 30 && view.y === 20)
    }
    const rotation = () => current.locator('img').evaluate((img) => img.style.rotate)
    await dialog.getByRole('button', { name: 'Faire pivoter' }).click()
    assert.equal(await rotation(), '90deg')
    if (width < 700) for (let turn = 1; turn < 4; turn++) await dialog.getByRole('button', { name: 'Faire pivoter' }).click()
    else {
      await dialog.getByRole('button', { name: 'Adapter à l’écran' }).click()
      assert.equal(await rotation(), '0deg')
      await dialog.getByText('100%', { exact: true }).waitFor()
    }
    const downloaded = page.waitForEvent('download')
    await dialog.getByRole('button', { name: 'Télécharger l’original' }).click()
    assert.equal((await downloaded).suggestedFilename(), 'generation.png')
    console.log(width, 'copie')
    await dialog.getByRole('button', { name: 'Copier l’image' }).click()
    await dialog.getByText('Image copiée', { exact: true }).waitFor()
    assert.ok(await page.evaluate(async () => (await navigator.clipboard.read())[0].types.includes('image/png')))
    await page.keyboard.press('ArrowRight')
    await dialog.getByRole('heading', { name: 'photo.jpg' }).waitFor()
    console.log(width, 'copie')
    await dialog.getByRole('button', { name: 'Copier l’image' }).click()
    await dialog.getByText('Image copiée', { exact: true }).waitFor()
    if (width >= 700) {
      await dialog.getByRole('button', { name: 'Taille réelle' }).click()
      await page.waitForFunction((img) => img.getBoundingClientRect().width >= 1599, await current.locator('img').elementHandle())
      await dialog.getByRole('button', { name: 'Adapter à l’écran' }).click()
    }
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    await page.screenshot({ path: `/tmp/image-viewer-${width}.png` })
    console.log(width, 'fermeture')
    await page.keyboard.press('Escape')
    await dialog.waitFor({ state: 'hidden' })
    await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === 'Agrandir l’image : generation.png')
    await page.getByRole('button', { name: 'Agrandir l’image : read.png', exact: true }).click()
    await dialog.waitFor()
    await dialog.getByRole('button', { name: 'Fermer', exact: true }).click()
    await page.getByRole('button', { name: 'Agrandir l’image : Visualisateur d’images', exact: true }).click()
    await dialog.waitFor()
    console.log(width, 'fermeture')
    await page.keyboard.press('Escape')
    await page.getByRole('button', { name: 'markdown.png', exact: true }).click()
    await dialog.getByRole('heading', { name: 'markdown.png' }).waitFor()
    await page.keyboard.press('Escape')
    // Desktop draws its title bar above every layer: the viewer must start below it.
    await page.evaluate(() => {
      document.documentElement.dataset.desktopChrome = ''
      document.body.append(Object.assign(document.createElement('div'), { className: 'desktop-titlebar' }))
    })
    await page.getByRole('button', { name: 'markdown.png', exact: true }).click()
    await dialog.getByRole('heading', { name: 'markdown.png' }).waitFor()
    const close = dialog.getByRole('button', { name: 'Fermer', exact: true })
    // Electron's drag region swallows clicks whatever the DOM says, so compare geometry.
    assert.ok(await close.evaluate((button) => button.getBoundingClientRect().top >= document.querySelector('.desktop-titlebar').getBoundingClientRect().bottom), 'close button under the desktop title bar')
    assert.ok(await dialog.evaluate((el) => el.getBoundingClientRect().bottom <= innerHeight))
    await close.click()
    await dialog.waitFor({ state: 'hidden' })
    await page.evaluate(() => { delete document.documentElement.dataset.desktopChrome; document.querySelector('.desktop-titlebar').remove() })
    assert.deepEqual(errors, [])
    await context.close()
  }
  console.log('OK : galerie, vidéo jointe, outils Read/MCP, zoom, pincement, balayages, retour, rotation, taille réelle, copie PNG/JPEG, téléchargement, clavier et focus ; ordinateur et téléphone.')
} finally {
  await browser?.close()
  vite.kill('SIGTERM')
  await once(vite, 'exit')
}
