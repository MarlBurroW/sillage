import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import { popupSession } from './browser-extension-popup-session.mjs'

// Chrome sizes action popups from their content. Opening popup.html in a normal tab does not
// exercise that layout, so open the real toolbar popup in headed Chromium (xvfb-run on Linux).
const root = fileURLToPath(new URL('../', import.meta.url))
const extension = process.env.SILLAGE_CHECK_EXTENSION ?? join(root, 'apps/browser-extension/public')
const shots = process.env.SILLAGE_CHECK_SHOTS ?? '/var/tmp/sillage-extension-popup-check'
const profile = await mkdtemp(join(tmpdir(), 'sillage-extension-popup-'))
let context

async function until(test, message) {
  for (let attempt = 0; attempt < 100; attempt++) {
    const result = await test()
    if (result) return result
    await delay(50)
  }
  throw new Error(message)
}


try {
  await mkdir(shots, { recursive: true })
  context = await chromium.launchPersistentContext(profile, {
    channel: 'chromium', headless: false, chromiumSandbox: true,
    args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`],
  })
  const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker')
  const connection = await context.browser().newBrowserCDPSession()
  const popupUrl = new URL('popup.html', worker.url()).href
  await worker.evaluate(async () => { await chrome.action.openPopup() })
  const target = await until(async () => (await connection.send('Target.getTargets')).targetInfos.find((entry) => entry.url === popupUrl), 'Chrome did not open its action popup')
  const send = await popupSession(connection, target.targetId)
  await until(async () => (await send('Runtime.evaluate', { expression: 'Boolean(document.querySelector("#pairing") && !document.querySelector("#pairing").hidden)', returnByValue: true })).result.value, 'Popup did not render the pairing form')
  // Give Chrome's content-size negotiation time to settle before measuring the native popup.
  await delay(300)
  assert.equal((await send('Runtime.evaluate', { expression: 'innerWidth', returnByValue: true })).result.value, 420)
  await send('Runtime.evaluate', { expression: "document.querySelector('#manual-connection').open = true" })
  await delay(150)
  for (const scheme of ['dark', 'light']) {
    await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: scheme }] })
    await delay(150)
    const { result } = await send('Runtime.evaluate', {
      expression: `JSON.stringify({ width: innerWidth, clientWidth: document.documentElement.clientWidth, height: innerHeight, bodyWidth: document.body.getBoundingClientRect().width, scrollWidth: document.documentElement.scrollWidth, fieldWidth: document.querySelector('#server').getBoundingClientRect().width, headingHeight: document.querySelector('h1').getBoundingClientRect().height, headingLineHeight: Number.parseFloat(getComputedStyle(document.querySelector('h1')).lineHeight) })`,
      returnByValue: true,
    })
    const metrics = JSON.parse(result.value)
    const { data } = await send('Page.captureScreenshot', { format: 'png' })
    await writeFile(join(shots, `popup-${scheme}.png`), Buffer.from(data, 'base64'))
    console.log(`${scheme}: ${JSON.stringify(metrics)}`)
    // Expanded fallback can need a native scrollbar within Chrome's 600px popup height limit.
    assert.equal(metrics.clientWidth, 420, 'The native action popup collapsed instead of using its intended content width')
    assert.ok(metrics.width >= 420 && metrics.width <= 440)
    assert.equal(metrics.bodyWidth, 420)
    assert.ok(metrics.scrollWidth <= metrics.width, 'The native popup overflows horizontally')
    assert.ok(metrics.fieldWidth >= 360, 'Pairing fields are squeezed')
    assert.ok(metrics.headingHeight <= metrics.headingLineHeight + 1, 'Pairing heading unexpectedly wraps')
  }
  console.log(`ok — actual Chrome action popup, light/dark; screenshots in ${shots}`)
} finally {
  await context?.close()
  await rm(profile, { recursive: true, force: true, maxRetries: 5 })
}
