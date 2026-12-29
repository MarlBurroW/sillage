import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright'
import { DEMO_LOGIN } from './harness.mjs'
import { startScenes } from './scenes/index.mjs'

/**
 * A desk in the middle of its work (checks/scenes), for the check of one screen: signed in, in French,
 * on the project of the demo. Every CLI there is a stand-in: a run can be started, no model answers.
 *
 *   const desk = await openDesk('board')
 *   try { await desk.page.goto(`${desk.at}/board`); … } finally { await desk.stop() }
 *
 * `--base <url>` looks at an instance that runs already, in place of one of its own (alex /
 * sillage-demo, seeded by checks/scenes): write only what the check takes away again.
 * SILLAGE_UI_SHOTS keeps the pictures of `desk.shot(name)`.
 */
export async function openDesk(label, { width = 1512, height = 982 } = {}) {
  const at = process.argv.indexOf('--base')
  const given = at === -1 ? null : process.argv[at + 1]
  const shots = process.env.SILLAGE_UI_SHOTS
  const folder = given ? null : await mkdtemp(join(tmpdir(), `sillage-desk-${label}-`))
  const stack = given ? null : (await startScenes({ folder, web: 'build' })).stack
  const browser = stack?.browser ?? await chromium.launch({ channel: 'chromium', chromiumSandbox: true })
  const base = given ?? stack.base
  const errors = []
  const made = []

  const newPage = async ({ width: wide = width, height: high = height, touch = false, login = DEMO_LOGIN } = {}) => {
    const context = await browser.newContext({ baseURL: base, viewport: { width: wide, height: high }, hasTouch: touch, locale: 'fr-FR', serviceWorkers: 'block', reducedMotion: 'reduce', permissions: ['clipboard-read', 'clipboard-write'] })
    made.push(context)
    await context.addInitScript(() => { if (window === window.top) localStorage.setItem('sillage.locale', 'fr') })
    const signed = await context.request.post('/api/auth/login', { data: login, headers: { origin: base } })
    if (!signed.ok()) throw new Error(`Sign-in failed: ${signed.status()}`)
    const page = await context.newPage()
    page.setDefaultTimeout(15_000)
    // Playwright's own script against service workers fails in the frame that shows what an agent made, which is sandboxed.
    page.on('pageerror', (error) => { if (!/'serviceWorker'.*sandboxed/.test(error.message)) errors.push(error.message) })
    return page
  }
  const page = await newPage()
  const { request } = page.context()
  const api = async (method, path, body) => {
    const answer = await request.fetch(path, { method, data: body, headers: { origin: base } })
    if (!answer.ok()) throw new Error(`${method} ${path}: ${answer.status()} ${await answer.text()}`)
    return answer.status() === 204 ? null : answer.json()
  }
  const project = (await api('GET', '/api/projects')).find(({ name }) => name === 'Nimbus')
  if (shots) await mkdir(shots, { recursive: true })
  return {
    page, newPage, api, project, errors, base, stack, at: `/p/${project.id}`,
    shot: async (name, on = page) => { if (shots) await on.screenshot({ path: join(shots, `${label}-${name}.png`), animations: 'disabled' }) },
    stop: async () => {
      for (const context of made) await context.close().catch(() => {})
      if (!stack) await browser.close()
      await stack?.stop()
      if (folder) await rm(folder, { recursive: true, force: true })
    },
  }
}
