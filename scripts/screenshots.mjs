#!/usr/bin/env node
/**
 * Capture site screens from an already running, seeded demo instance
 * (see `apps/server/src/cli/demo-seed.ts`, then `pnpm --filter @sillage/server
 * search:reindex` so search palette has results).
 *
 *   SILLAGE_URL=http://127.0.0.1:7517 node scripts/screenshots.mjs
 *   SILLAGE_SHOT_LOCALE=fr SILLAGE_SHOTS=handoff node scripts/screenshots.mjs # French edition
 *   SILLAGE_SHOTS=schedule node scripts/screenshots.mjs   # only some views
 *   SILLAGE_DEMO_CATALOG=1 node scripts/screenshots.mjs   # no CLI credentials needed
 *   SILLAGE_SHOT_FORMAT=webp node scripts/screenshots.mjs # optimized website assets
 *   SILLAGE_SHOT_FORMAT=webp SILLAGE_SHOT_SCALE=2 node scripts/screenshots.mjs # `<name>-2x-<theme>.webp`
 *   SILLAGE_SHOT_DIR=/var/tmp/shots node scripts/screenshots.mjs  # review a run before it replaces the site's files
 * Seed after server startup to preserve the demo's running/awaiting states.
 *
 * Each view produces `<name>-dark.png` and `<name>-light.png` in `site/screenshots/`.
 * WebP output is opt-in so existing README image references keep being refreshed.
 * `consumption`, `context` and `sharing` are website-only views, captured when named in
 * SILLAGE_SHOTS. The demo seed writes what the first two show (a month of illustrative
 * turn_usage rows on models the price lists know, and memory notes on Nimbus). `sharing`
 * needs a public URL on the instance (`public_url` under `[server]` in its configuration),
 * otherwise the dialog shows its configuration notice instead of the link button.
 * The mobile gallery uses board-mobile, wall-mobile, consumption-mobile and
 * panel-git-mobile alongside hero-mobile. Both languages share the captures.
 */
import { chromium } from 'playwright'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { toolbarAction } from './checks/toolbar.mjs'

const BASE_URL = process.env.SILLAGE_URL ?? 'http://127.0.0.1:7517'
const USERNAME = process.env.SILLAGE_DEMO_USER ?? 'alex'
const PASSWORD = process.env.SILLAGE_DEMO_PASSWORD ?? 'sillage-demo'
const LOCALE = process.env.SILLAGE_SHOT_LOCALE ?? 'en'
const french = LOCALE === 'fr'
const OUT_DIR = process.env.SILLAGE_SHOT_DIR
  ?? join(dirname(fileURLToPath(import.meta.url)), '..', 'site', 'screenshots', french ? 'fr' : '')
const FORMAT = process.env.SILLAGE_SHOT_FORMAT === 'webp' ? 'webp' : 'png'
// 2x WebP serves high-density screens; the site picks it with `srcset`.
const HIGH_DENSITY = FORMAT === 'webp' && process.env.SILLAGE_SHOT_SCALE === '2'
// Four times the pixels: a lower quality keeps each file near the 1x weight class.
const WEBP_QUALITY = HIGH_DENSITY ? 0.82 : 0.94
// The theme stays last so `-light.webp` / `-dark.webp` suffix matching still works.
const fileName = (name, theme) => `${name}${HIGH_DENSITY ? '-2x' : ''}-${theme}.${FORMAT}`

// Indigo in the app's OKLCH palette; the website uses the matching accent.
// No image filters or retouching; the interface renders these colors itself.
const APPEARANCE = { hue: 275, tint: 0.25, lift: 0 }

/** Website-only views, captured only when named in SILLAGE_SHOTS. */
const OPT_IN = ['consumption', 'context', 'sharing', 'board-mobile', 'wall-mobile', 'consumption-mobile', 'panel-git-mobile']

const VIEWPORT = { width: 1600, height: 1000 }
/** Wider for the board so all five columns fit without cropping. */
const BOARD_VIEWPORT = { width: 1840, height: 1100 }
// Wide enough to read a complete board card and the daily consumption chart.
const MOBILE_VIEWPORT = { width: 480, height: 712 }

async function fetchJson(context, path) {
  const response = await context.request.get(`${BASE_URL}${path}`)
  if (!response.ok()) throw new Error(`GET ${path} failed: ${response.status()}`)
  return response.json()
}

/** Find seeded IDs to build the view list. */
async function resolveTargets(context) {
  const projects = await fetchJson(context, '/api/projects')
  const project = (name) => {
    const found = projects.find((p) => p.name === name)
    if (!found) throw new Error(`Project "${name}" not found — run the demo seed first.`)
    return found
  }
  const nimbus = project('Nimbus')
  const atlas = project('Atlas API')
  const conversationsOf = async (projectId) =>
    fetchJson(context, `/api/projects/${projectId}/conversations`)
  const byTitle = (list, title) => {
    const found = list.find((c) => c.title === title)
    if (!found) throw new Error(`Conversation "${title}" not found — reseed the demo data.`)
    return found
  }
  const nimbusThreads = await conversationsOf(nimbus.id)
  const atlasThreads = await conversationsOf(atlas.id)
  return {
    nimbus,
    hero: byTitle(nimbusThreads, 'Add offline caching for forecasts'),
    permission: byTitle(nimbusThreads, 'Refactor settings storage'),
    release: byTitle(nimbusThreads, 'Release notes for v0.9'),
    atlas,
    codex: byTitle(atlasThreads, 'Fix the flaky retry test'),
  }
}

/**
 * Views to capture. `interact` performs an action after loading (open a drawer,
 * palette…); `after` runs once the capture is written, to release what the view
 * holds on the server; `viewport` overrides the default size for a view.
 */
function buildShots(t) {
  return [
    { name: 'login', path: '/login', waitFor: 'input[autocomplete="username"]', anonymous: true },
    {
      name: 'hero',
      path: `/p/${t.nimbus.id}/c/${t.hero.id}`,
      waitFor: 'text=Offline fallback is in place',
    },
    {
      name: 'hero-mobile',
      path: `/p/${t.nimbus.id}/c/${t.hero.id}`,
      waitFor: 'text=Offline fallback is in place',
      viewport: MOBILE_VIEWPORT,
    },
    {
      name: 'permission',
      path: `/p/${t.nimbus.id}/c/${t.permission.id}`,
      waitFor: 'text=migrate-settings',
    },
    {
      name: 'codex',
      path: `/p/${t.atlas.id}/c/${t.codex.id}`,
      waitFor: 'text=advances the fake timer',
      // Unfold the tool group so the thread shows what Codex actually ran.
      interact: async (page) => {
        await page.getByRole('button', { name: /3 tools/ }).click()
        await page.getByText('pnpm test').first().waitFor({ timeout: 10000 })
      },
    },
    {
      // Toolbar action "Continue in another CLI": agent choice and context budget.
      name: 'handoff',
      path: `/p/${t.nimbus.id}/c/${t.hero.id}`,
      waitFor: 'text=Offline fallback is in place',
      interact: async (page) => {
        await (await toolbarAction(page, french ? 'Continuer dans un autre CLI...' : 'Continue in another CLI...')).click()
        const dialog = page.getByRole('dialog')
        await dialog.getByText(french ? 'Contexte transmis' : 'Context carried over').waitFor({ timeout: 10000 })
        await dialog.getByRole('button', { name: french ? /^Continuer avec / : /^Continue with / }).waitFor({ timeout: 10000 })
        // Same as the card drawer: the focused close button may show its tooltip.
        await page.evaluate(() => document.activeElement?.blur())
      },
    },
    {
      // Export dialog walked to its last step: the page preview with the link and download actions.
      name: 'sharing',
      path: `/p/${t.nimbus.id}/c/${t.hero.id}`,
      waitFor: 'text=Offline fallback is in place',
      interact: async (page) => {
        await (await toolbarAction(page, 'Export and share')).click()
        const dialog = page.getByRole('dialog')
        await dialog.getByRole('button', { name: 'Check private information' }).click()
        await dialog.getByRole('button', { name: 'Open the final preview' }).click()
        // The link button stays disabled until the preview frame has loaded.
        const publish = dialog.getByRole('button', { name: 'Create public link' })
        await publish.waitFor({ timeout: 20000 })
        await page.waitForFunction((button) => !button.matches(':disabled, [aria-disabled=true]'), await publish.elementHandle(), { timeout: 20000 })
        await page.evaluate(() => document.activeElement?.blur())
      },
      // Closing the dialog deletes its draft; the server allows two per account,
      // so leaving one behind per theme would block the next run.
      after: async (page) => {
        const deleted = page.waitForResponse((response) =>
          response.request().method() === 'DELETE' && response.url().includes('/api/exports/'))
        await page.getByRole('dialog').getByRole('button', { name: 'Close' }).click()
        await deleted
      },
    },
    {
      // Project page, Memory category: its tab row also names instructions, skills and MCP.
      name: 'context',
      path: `/p/${t.nimbus.id}?section=memory`,
      waitFor: 'text=Index, loaded at the start of every session',
    },
    { name: 'editions', path: '/settings/notifications', waitFor: 'text=Agent requests' },
    {
      name: 'release',
      path: `/p/${t.nimbus.id}/c/${t.release.id}`,
      waitFor: 'text=Vector radar tiles',
    },
    {
      name: 'board',
      path: `/p/${t.nimbus.id}/board`,
      waitFor: 'text=Offline caching for forecasts',
      viewport: BOARD_VIEWPORT,
    },
    {
      name: 'wall',
      path: '/wall',
      waitFor: '.wall-tile',
      // Apply the saved layout before capture so the columns menu leaves no focus tooltip.
      storage: { 'sillage.wall.sectionLayout': '2' },
    },
    {
      name: 'consumption',
      path: '/consumption',
      waitFor: '[data-consumption-chart]',
    },
    {
      name: 'board-mobile',
      path: `/p/${t.nimbus.id}/board`,
      waitFor: 'text=Severe weather alerts',
      viewport: MOBILE_VIEWPORT,
    },
    {
      name: 'wall-mobile',
      path: '/wall',
      viewport: MOBILE_VIEWPORT,
      interact: async (page) => {
        await page.locator('[data-activity-wall]').click()
        await page.locator('article.wall-tile').first().waitFor()
      },
    },
    {
      name: 'consumption-mobile',
      path: '/consumption',
      waitFor: '[data-consumption-chart]',
      viewport: MOBILE_VIEWPORT,
    },
    {
      name: 'card',
      path: `/p/${t.nimbus.id}/board?carte=2`,
      waitFor: 'role=button[name="Edit card"]',
      viewport: BOARD_VIEWPORT,
      // The drawer focuses its close button, whose tooltip shows up or not depending on timing.
      interact: async (page) => {
        await page.evaluate(() => document.activeElement?.blur())
      },
    },
    {
      name: 'search',
      path: `/p/${t.nimbus.id}/c/${t.hero.id}`,
      waitFor: 'text=Offline fallback is in place',
      interact: async (page) => {
        await page.keyboard.press('Control+k')
        const input = await page.waitForSelector('div[role="dialog"] input', { timeout: 10000 })
        await input.type('offline', { delay: 40 })
        // Results arrive in one request with no completion marker: allow a small margin.
        await page.waitForTimeout(1200)
      },
    },
    {
      name: 'schedule',
      path: `/p/${t.nimbus.id}/schedules`,
      waitFor: 'text=CLI release watch',
      interact: async (page) => {
        await page.locator('[data-schedule="CLI release watch"]').getByRole('link', { name: /^CLI release watch/ }).click()
        await page.locator('[data-run-line]').first().waitFor()
      },
    },
    {
      // Project settings, Worktrees category: compares each tree against main.
      name: 'worktrees',
      path: `/p/${t.nimbus.id}?section=worktrees`,
      waitFor: 'text=feat/radar-prefetch',
    },
    { name: 'settings-mcp', path: '/settings/mcp', waitFor: 'text=playwright' },
    { name: 'settings-appearance', path: '/settings/apparence', waitFor: 'role=heading[name="Appearance"]' },
    // Side-panel views go last: their `storage` (open panel) stays in context,
    // so nothing should be captured afterward.
    {
      name: 'panel-files',
      path: `/p/${t.nimbus.id}/c/${t.hero.id}`,
      waitFor: 'text=Offline fallback is in place',
      storage: { 'sillage.panelOpen': '1' },
      viewport: BOARD_VIEWPORT,
      interact: async (page) => {
        const panel = page.locator('[data-panel="workspace"]')
        await panel.waitFor({ timeout: 10000 })
        // Expand to the file, then wait for editor content.
        await panel.locator('text=src').first().click()
        await panel.locator('text=lib').first().click()
        await panel.locator('text=forecast.ts').first().click()
        await panel.locator('text=API_BASE').first().waitFor({ timeout: 10000 })
      },
    },
    {
      name: 'panel-git-mobile',
      path: `/p/${t.nimbus.id}/c/${t.hero.id}`,
      waitFor: 'text=Offline fallback is in place',
      viewport: MOBILE_VIEWPORT,
      interact: async (page) => {
        await page.getByRole('button', { name: 'Open the panel', exact: true }).first().click()
        const panel = page.locator('[data-panel="workspace"]')
        await panel.getByRole('button', { name: 'Git', exact: true }).click()
        await panel.getByRole('tab', { name: /^Changes/ }).click()
        await panel.getByRole('button', { name: /^forecast\.ts / }).click()
        // The phone opens the diff over the panel, in its own sheet.
        await page.getByText(/fromCache/).first().waitFor({ timeout: 10000 })
        await page.mouse.move(0, 0)
      },
    },
    {
      name: 'panel-git',
      path: `/p/${t.nimbus.id}/c/${t.hero.id}`,
      waitFor: 'text=Offline fallback is in place',
      // Keep the thread alongside the working tree.
      storage: { 'sillage.panelOpen': '1', 'sillage.panelDockedWidth': '1040' },
      viewport: BOARD_VIEWPORT,
      interact: async (page) => {
        const panel = page.locator('[data-panel="workspace"]')
        await panel.waitFor({ timeout: 10000 })
        // Panel rail has icons: tab name is its aria-label.
        await panel.getByRole('button', { name: 'Git', exact: true }).click()
        await panel.getByRole('tab', { name: /^Changes/ }).click()
        await panel.locator('.tool-file[data-path$="forecast.ts"]').getByRole('button').first().click()
        await panel.locator('[data-diff-file$="forecast.ts"] table').waitFor({ timeout: 10000 })
        await page.mouse.move(0, 0)
      },
    },
  ]
}

async function shoot(page, shot, file) {
  await page.setViewportSize(shot.viewport ?? VIEWPORT)
  await page.goto(`${BASE_URL}${shot.path}`)
  if (shot.storage) {
    // Keys read at module load (open panel…) require a reload.
    await page.evaluate((entries) => {
      for (const [key, value] of entries) localStorage.setItem(key, value)
    }, Object.entries(shot.storage))
    await page.reload()
  }
  if (shot.waitFor) await page.waitForSelector(shot.waitFor, { timeout: 15000 })
  if (shot.interact) await shot.interact(page)
  // Entry transitions and WebSocket stream settle quickly.
  await page.waitForTimeout(900)
  await writeCapture(page, file)
  console.log(`✓ ${file}`)
  if (shot.after) await shot.after(page)
}

async function writeCapture(page, file) {
  if (FORMAT === 'png') {
    await page.screenshot({ path: join(OUT_DIR, file) })
    return
  }
  // Chromium encodes the capture directly: no dependency or visual retouching.
  const png = await page.screenshot({ scale: HIGH_DENSITY ? 'device' : 'css' })
  const webp = await page.evaluate(async ({ base64, quality }) => {
    const bytes = Uint8Array.from(atob(base64), (character) => character.charCodeAt(0))
    const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/png' }))
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height)
    canvas.getContext('2d').drawImage(bitmap, 0, 0)
    bitmap.close()
    const blob = await canvas.convertToBlob({ type: 'image/webp', quality })
    return Array.from(new Uint8Array(await blob.arrayBuffer()))
  }, { base64: png.toString('base64'), quality: WEBP_QUALITY })
  writeFileSync(join(OUT_DIR, file), Buffer.from(webp))
}

async function captureTheme(browser, theme, shots) {
  const context = await browser.newContext({
    viewport: VIEWPORT,
    deviceScaleFactor: 2,
    locale: french ? 'fr-FR' : 'en-US',
    colorScheme: theme === 'light' ? 'light' : 'dark',
    serviceWorkers: 'block',
  })
  await context.addInitScript(({ theme, values, locale }) => {
    localStorage.setItem('sillage.locale', locale)
    localStorage.setItem('sillage.theme', theme)
    document.documentElement.dataset.theme = theme
    for (const [key, value] of Object.entries(values)) {
      localStorage.setItem(`sillage.${key}`, String(value))
    }
  }, { theme, values: APPEARANCE, locale: LOCALE })

  const page = await context.newPage()
  if (process.env.SILLAGE_DEMO_CATALOG === '1') {
    // Disposable instances do not use real CLI credentials. Match their seeded models.
    await context.route(/\/api\/agents\/(claude|codex)\/models(?:\?|$)/, (route) => {
      const claude = new URL(route.request().url()).pathname.includes('/claude/')
      return route.fulfill({ json: {
        models: [{
          value: claude ? 'claude-sonnet-5' : 'gpt-5.2-codex',
          displayName: claude ? 'Sonnet 5' : 'GPT-5.2 Codex',
          description: '', hint: null, isDefault: true,
          efforts: ['low', 'medium', 'high'].map((value) => ({ value, label: value, hint: '' })),
          defaultEffort: 'medium',
        }],
        modes: [], account: null, fetchedAt: Date.now(),
      } })
    })
    // Nor does a disposable instance install the six CLIs: show them as a set-up instance has
    // them, installed at the version Sillage targets, so no update notice dots the rail and
    // the dialogs that list agents offer all of them.
    await context.route(/\/api\/agents(?:\?|$)/, async (route) => {
      const response = await route.fetch()
      const body = await response.json()
      return route.fulfill({ response, json: {
        ...body,
        agents: body.agents.map((agent) => ({
          ...agent, installed: true, reason: null,
          version: agent.preferredVersion ?? agent.version,
          path: agent.path ?? `/usr/local/bin/${agent.binary}`,
        })),
      } })
    })
  }
  // Capture sign-in page before setting session cookie.
  for (const shot of shots.filter((s) => s.anonymous)) {
    await shoot(page, shot, fileName(shot.name, theme))
  }
  const login = await context.request.post(`${BASE_URL}/api/auth/login`, {
    data: { username: USERNAME, password: PASSWORD },
  })
  if (!login.ok()) throw new Error(`Login failed: ${login.status()} ${await login.text()}`)
  // Account is authoritative after sign-in: keep its copy synchronized with cache.
  const settings = await context.request.patch(`${BASE_URL}/api/me/settings`, {
    data: {
      appearance: { theme, syntax: 'sillage', values: APPEARANCE },
      whatsNew: { lastSeenVersion: null, showAfterUpdate: false },
    },
  })
  if (!settings.ok()) throw new Error(`Appearance update failed: ${settings.status()}`)
  for (const shot of shots.filter((s) => !s.anonymous)) {
    await shoot(page, shot, fileName(shot.name, theme))
  }
  await context.close()
}

async function main() {
  if (!['en', 'fr'].includes(LOCALE)) throw new Error('Unsupported SILLAGE_SHOT_LOCALE')
  if (french && process.env.SILLAGE_SHOTS !== 'handoff') {
    throw new Error('SILLAGE_SHOT_LOCALE=fr requires SILLAGE_SHOTS=handoff')
  }
  mkdirSync(OUT_DIR, { recursive: true })
  const browser = await chromium.launch({ channel: 'chromium', chromiumSandbox: true })

  try {
    // Ephemeral context resolves IDs valid for both themes.
    const probe = await browser.newContext()
    const login = await probe.request.post(`${BASE_URL}/api/auth/login`, {
      data: { username: USERNAME, password: PASSWORD },
    })
    if (!login.ok()) throw new Error(`Login failed: ${login.status()} ${await login.text()}`)
    // `SILLAGE_SHOTS=schedule,board` rebuilds only these views: other screenshots
    // stay unchanged when adding a site section.
    const only = process.env.SILLAGE_SHOTS?.split(',').map((name) => name.trim()).filter(Boolean)
    const shots = buildShots(await resolveTargets(probe)).filter((shot) =>
      only ? only.includes(shot.name) : !OPT_IN.includes(shot.name),
    )
    await probe.close()

    for (const theme of ['dark', 'light']) {
      await captureTheme(browser, theme, shots)
    }
  } finally {
    await browser.close()
  }
  console.log(`\nScreenshots written to ${OUT_DIR}`)
}

main().catch((err) => {
  console.error(err instanceof Error ? err.stack : err)
  process.exit(1)
})
