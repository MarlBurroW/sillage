import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { chromium } from 'playwright'
import { mountComponent, startStack, t } from './checks/harness.mjs'

// A sign-in popup in a conversation's profile. Hold the next tab's pictures back so a
// fast local Chromium cannot hide a mismatch between the selected tab and the image.
const stack = await startStack({ env: { SILLAGE_BROWSER_EXECUTABLE: chromium.executablePath() } })
const site = createServer((request, response) => {
  const popup = request.url === '/popup'
  response.writeHead(200, { 'content-type': 'text/html' })
  response.end(`<title>${popup ? 'Popup' : 'Login'}</title>
    <body style="margin:0;background:${popup ? 'blue' : 'red'}">
    <button style="position:fixed;inset:40%" onclick="${popup ? "document.title='Clicked'" : "window.open('/popup')"}">Go</button>`)
})
try {
  site.listen(0, '127.0.0.1')
  await once(site, 'listening')
  const homeUrl = `http://127.0.0.1:${site.address().port}/`
  const api = stack.context.request
  const conversations = await (await api.get('/api/conversations')).json()
  const profile = await (await api.post('/api/browser-profiles', { data: { name: 'Work', homeUrl } })).json()
  const { id } = conversations.find((row) => row.status === 'idle' && row.projectId && row.title)
  const opened = await api.put(`/api/conversations/${id}/browser/profile`, { data: { profileId: profile.id, open: true } })
  assert.ok(opened.ok(), await opened.text())
  for (const mobile of [false, true]) {
    const context = await stack.newContext({ viewport: { width: mobile ? 390 : 865, height: 900 }, deviceScaleFactor: 2, isMobile: mobile, hasTouch: mobile })
    const page = await context.newPage()
    page.on('pageerror', (err) => stack.errors.push(err.message))
    let previousTab
    const nextPicture = Promise.withResolvers()
    let lastFrame
    let client
    await page.routeWebSocket('**/browser/live', (socket) => {
      client = socket
      const server = socket.connectToServer()
      server.onMessage((raw) => {
        const message = JSON.parse(raw)
        if (message.t === 'frame') {
          if (previousTab) {
            if (message.targetId !== previousTab) nextPicture.resolve(raw)
            return
          }
          lastFrame = raw
        }
        socket.send(raw)
      })
    })
    await mountComponent(page, 'src/components/browser/BrowserPane.tsx', { target: { kind: 'conversation', conversationId: id } })
    await page.addStyleTag({ content: '#check { display:flex; height:100dvh }' })
    const picture = page.locator('[data-browser-view] img')
    const tabs = page.locator('[data-browser-tab]')
    const expectColor = (channel) => page.waitForFunction((channel) => {
      const img = document.querySelector('[data-browser-view] img')
      if (!img?.naturalWidth) return false
      const ctx = document.createElement('canvas').getContext('2d')
      ctx.drawImage(img, 0, 0)
      // A white loading frame is bright in both red and blue, before the button can be clicked.
      const pixel = ctx.getImageData(5, 5, 1, 1).data
      return [0, 1, 2].every((i) => i === channel ? pixel[i] > 220 : pixel[i] < 35)
    }, channel, { timeout: 10000 })
    const click = (element, options) => mobile ? element.tap(options) : element.click(options)
    await expectColor(0)
    await click(picture)
    await tabs.nth(1).waitFor()
    await expectColor(2)
    await click(picture)
    await tabs.nth(1).filter({ hasText: 'Clicked' }).waitFor({ timeout: 8000 })

    previousTab = JSON.parse(lastFrame).targetId
    const latePopup = lastFrame
    // The favicon belongs to the tab, even when the title has shrunk to make room for a badge.
    await click(tabs.first().locator('..'), { position: { x: 16, y: 16 } })
    await page.locator('[data-browser-tab]:is([aria-selected=true], [aria-current=true])').filter({ hasText: 'Login' }).waitFor({ timeout: 3000 })
    await page.getByText(t('browser.waitingFrame')).waitFor({ timeout: 3000 })
    const opener = await Promise.race([nextPicture.promise, page.waitForTimeout(5000).then(() => assert.fail('No picture of the opener'))])
    client.send(latePopup)
    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))))
    assert.equal(await picture.count(), 0, 'a late picture of the popup must not become clickable')
    previousTab = undefined
    client.send(opener)
    await expectColor(0)
    // A burst of changes while Chromium is still attaching. The last choice wins.
    await tabs.evaluateAll(([first, second]) => {
      for (let i = 0; i < 6; i++) {
        second.click()
        first.click()
      }
      second.click()
    })
    await expectColor(2)
    await click(page.locator('[data-browser-close-tab]').nth(1))
    await expectColor(0)
    assert.equal(await tabs.count(), 1)
    await click(page.locator('[data-browser-new-tab]'))
    await tabs.nth(1).waitFor()
    await page.locator('[data-browser-tab]:is([aria-selected=true], [aria-current=true])').filter({ hasText: 'Login' }).and(tabs.nth(1)).waitFor()
    await expectColor(0)
    await click(page.locator('[data-browser-close-tab]').nth(1))
    await tabs.nth(1).waitFor({ state: 'detached' })
    await context.close()
    console.log(mobile ? 'Phone' : 'Desktop', 'popup, click, tab switch, delayed frame and close passed')
  }
  assert.deepEqual(stack.errors, [])
} finally {
  site.close()
  await stack.stop()
}
