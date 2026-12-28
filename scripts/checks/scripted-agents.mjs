import assert from 'node:assert/strict'
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/** What the checks of the agents an administrator adds share: agents that play a script, and people who look at them. */

const alive = (pid) => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

/** A folder of copies of the scripted agent (apps/server/test/fixtures/acp-agent.mjs), whose scenarios start from `common`. */
export function scriptedAgents(prefix, common = {}) {
  const kit = mkdtempSync(join(tmpdir(), prefix))
  const script = join(kit, 'acp-agent.mjs')
  cpSync(join(import.meta.dirname, '../../apps/server/test/fixtures/acp-agent.mjs'), script)
  const agents = []
  return {
    /** One agent: what it does next, and what it received. */
    scripted(name) {
      const folder = join(kit, name)
      mkdirSync(folder)
      const scenario = join(folder, 'scenario.json')
      const answers = (what = {}) => writeFileSync(scenario, JSON.stringify({ ...common, ...what }))
      answers()
      const trace = join(folder, 'trace.jsonl')
      writeFileSync(trace, '')
      const traced = () => readFileSync(trace, 'utf8').split('\n').slice(0, -1).map((line) => JSON.parse(line))
      const launches = () => traced().flatMap(({ launch }) => launch ?? [])
      const agent = { name, args: [script, scenario], answers, traced, launches }
      agents.push(agent)
      return agent
    },
    /** Deletes them, and returns the processes that outlived their server: there may be none. */
    remove() {
      const left = agents.flatMap(({ launches }) => launches()).filter(({ pid }) => alive(pid))
      rmSync(kit, { recursive: true, force: true })
      return left
    },
  }
}

/** What says which agent a new conversation starts with: its tile, or on a phone the chip above the field. */
export const draftAgent = (page, name) => page.getByRole('radio', { name, checked: true }).or(page.locator('[data-draft-chip=agent]').getByText(name))

/** Chooses it there: a phone has the agents in the sheet of that chip. */
export async function chooseDraftAgent(page, name) {
  const [tile, chip] = [page.getByRole('radio', { name }), page.locator('[data-draft-chip=agent]')]
  await tile.or(chip).waitFor()
  if (await chip.count() > 0) await chip.tap()
  await tile.click()
  await draftAgent(page, name).waitFor()
  await sheetsClosed(page)
}

/**
 * Every sheet gone, with the picture it leaves on its way out, which still holds its words, and the step
 * each took in the history: an address asked for meanwhile would be dropped.
 */
export async function sheetsClosed(page) {
  await page.locator('[role=dialog]').waitFor({ state: 'detached' })
  await page.waitForFunction(() => !document.querySelector('[data-leaving]') && !history.state?.sg?.depth)
}

/** Someone of their own for each tour, since the theme is kept with the account; on Desktop, its one account. `shots` is where the screenshots go, if anywhere. */
export async function openAs(stack, { locale, theme, name, ...options }, role, { password, shots }) {
  const credentials = { username: `${name.toLowerCase()}-${role}`, password }
  const sent = async (method, path, data, { request }) => {
    const response = await request[method](path, { data })
    assert.ok(response.ok(), await response.text())
  }
  if (stack.profile !== 'desktop') await sent('post', '/api/users', { ...credentials, displayName: 'Sam', isAdmin: role === 'admin' }, stack.context)
  const context = await stack.newContext({ locale, signIn: false, ...options })
  await context.addInitScript((theme) => { if (window === window.top) localStorage.setItem('sillage.theme', theme) }, theme)
  await stack.signIn(context, credentials)
  const { onboarding } = await (await context.request.get('/api/me/settings')).json()
  await sent('patch', '/api/me/settings', { onboarding: { ...onboarding, pending: false } }, context)
  const newPage = async () => {
    const page = await context.newPage()
    page.setDefaultTimeout(30_000)
    page.on('pageerror', (error) => stack.errors.push(error.message))
    return page
  }
  const page = await newPage()
  const shot = async (what, shown = page) => {
    assert.equal(await shown.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, `${name} ${what}: no sideways scroll`)
    if (shots) await shown.screenshot({ path: join(shots, `${name}-${role}-${what}.png`), animations: 'disabled' })
  }
  return { context, page, newPage, shot }
}
