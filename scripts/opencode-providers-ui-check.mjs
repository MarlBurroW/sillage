import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { chmod, copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer as createHttpServer } from 'node:http'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'

// Settings › OpenCode, its Providers, Endpoints and Models tabs, through the real routes and a fake
// OpenCode 2 server (the tests' fixture): a provider connected by key, with the details its method
// asks, by device code and by a browser sign-in whose landing address is pasted back; several
// accounts of one provider; then a custom endpoint whose models are detected, which OpenCode
// receives in its launch configuration; last, which models of a provider the pickers offer.
// Disposable database and servers; no real provider is contacted.
const root = fileURLToPath(new URL('../', import.meta.url))
const serverDir = join(root, 'apps/server')
const webDir = join(root, 'apps/web')
const data = await mkdtemp(join(tmpdir(), 'sillage-opencode-providers-ui-'))
const shots = process.env.OPENCODE_PROVIDERS_SHOTS ?? join(root, '.artifacts')
const children = []
let browser
let endpoint

async function port() {
  const socket = createServer().listen(0, '127.0.0.1')
  await once(socket, 'listening')
  const number = socket.address().port
  await new Promise((resolve) => socket.close(resolve))
  return number
}

function run(args, cwd, env) {
  const child = spawn(process.execPath, args, { cwd, env, stdio: 'pipe' })
  children.push(child)
  child.diagnostics = ''
  for (const stream of [child.stdout, child.stderr]) {
    stream.on('data', (chunk) => { child.diagnostics = (child.diagnostics + chunk).slice(-6000) })
  }
  return child
}

async function ready(url, child) {
  for (let i = 0; i < 150; i++) {
    if (child.exitCode !== null) throw new Error(child.diagnostics)
    if (await fetch(url).then((response) => response.ok).catch(() => false)) return
    await delay(100)
  }
  throw new Error(`Service did not start: ${child.diagnostics}`)
}

try {
  await mkdir(shots, { recursive: true })
  // The fake OpenCode keeps its credentials and its launch configuration beside itself.
  const opencode = join(data, 'opencode.mjs')
  await copyFile(join(serverDir, 'test/fixtures/opencode2-server.mjs'), opencode)
  await chmod(opencode, 0o700)
  const launched = async () => JSON.parse(await readFile(join(data, 'launch.json'), 'utf8')).config
  const sentToOpencode = async () => (await readFile(join(data, 'http.jsonl'), 'utf8')).trim().split('\n').map((line) => JSON.parse(line))

  // A server speaking OpenAI's API, for the endpoint declared below: it lists two models.
  const asked = []
  endpoint = createHttpServer((request, response) => {
    asked.push([request.url, request.headers.authorization ?? null])
    response.setHeader('content-type', 'application/json')
    response.end(JSON.stringify({ data: [{ id: 'qwen3-coder' }, { id: 'tiny' }] }))
  }).listen(0, '127.0.0.1')
  await once(endpoint, 'listening')
  const endpointUrl = `http://127.0.0.1:${endpoint.address().port}/v1`

  const [apiPort, webPort] = await Promise.all([port(), port()])
  const config = join(data, 'config.toml')
  await writeFile(config, `[agents.claude]\nenabled = false\n[agents.codex]\nenabled = false\n[agents.opencode]\nbinary = ${JSON.stringify(opencode)}\n`)
  // A scratch server must not take itself for the installed one (update channel, install folder).
  const { SILLAGE_INSTALL_DIR: _install, SILLAGE_UPDATE_CHANNEL: _channel, ...inherited } = process.env
  const env = { ...inherited, NODE_ENV: 'development', SILLAGE_PORT: String(apiPort), SILLAGE_HOST: '127.0.0.1', SILLAGE_CONFIG: config, SILLAGE_DATA_DIR: join(data, 'data'), SILLAGE_WEB_ROOT: join(data, 'web') }
  const seed = run(['--import', 'tsx', 'src/cli/demo-seed.ts'], serverDir, env)
  assert.equal((await once(seed, 'exit'))[0], 0, seed.diagnostics)

  const server = run(['--import', 'tsx', 'src/main.ts'], serverDir, env)
  const vite = run([join(webDir, 'node_modules/vite/bin/vite.js'), '--host', '127.0.0.1', '--port', String(webPort), '--strictPort'], webDir, env)
  const base = `http://127.0.0.1:${webPort}`
  await Promise.all([ready(`http://127.0.0.1:${apiPort}/api/health`, server), ready(base, vite)])

  browser = await chromium.launch()
  for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
    const phone = viewport.width < 600
    const shot = (name, options = {}) => page.screenshot({ path: join(shots, `opencode-providers-${name}-${phone ? 'phone' : 'desktop'}.png`), ...options })
    const context = await browser.newContext({ viewport, locale: 'fr-FR', serviceWorkers: 'block', hasTouch: phone, isMobile: phone })
    await context.addInitScript(() => localStorage.setItem('sillage.locale', 'fr'))
    assert.ok((await context.request.post(`${base}/api/auth/login`, { data: { username: 'alex', password: 'sillage-demo' } })).ok())

    const page = await context.newPage()
    const errors = []
    page.on('pageerror', (error) => errors.push(error.message))
    // The former providers page is OpenCode's settings page now, opened on its Providers tab.
    await page.goto(`${base}/settings/fournisseurs-opencode`)
    await page.waitForURL((address) => address.pathname === '/settings/opencode' && address.search === '?section=accounts')
    await page.getByRole('heading', { name: 'OpenCode', exact: true }).waitFor()
    // An administrator manages the providers on three tabs of the page: accounts, declared endpoints, models offered.
    const tabs = page.getByRole('tablist', { name: 'OpenCode', exact: true })
    await tabs.getByRole('tab', { name: 'Fournisseurs', exact: true, selected: true }).waitFor()
    assert.deepEqual(await tabs.getByRole('tab').allInnerTexts(), ['Général', 'Par défaut', 'Fournisseurs', 'Adresses', 'Modèles'])
    /** Tabs live in the address, so a link or a reload opens the same one. */
    const openTab = async (name, section) => {
      await tabs.getByRole('tab', { name, exact: true }).click()
      await tabs.getByRole('tab', { name, exact: true, selected: true }).waitFor()
      assert.equal(new URL(page.url()).searchParams.get('section'), section)
    }
    // The environment variable counts as a connection, without a disconnect button.
    await page.getByText('GOOGLE_CLOUD_PROJECT').waitFor()
    assert.equal(await page.getByRole('button', { name: 'Déconnecter' }).count(), 0)

    const dialog = page.getByRole('dialog')
    const row = (text) => page.getByRole('listitem').filter({ hasText: text })
    /** The providers offered: a list of the window's own on a phone, the picker of every long list on a computer. */
    const choices = phone ? dialog.getByRole('option') : dialog.locator('[data-choice]')
    const searchProvider = (text) => dialog.locator('input').first().fill(text)
    const openConnect = async (search, name) => {
      await page.getByRole('button', { name: 'Connecter un fournisseur' }).first().click()
      await dialog.waitFor()
      await searchProvider(search)
      await choices.filter({ hasText: name }).click()
    }
    const field = (name) => dialog.getByRole('textbox', { name, exact: true })
    const key = dialog.locator('input[name=provider-key]')
    /** An act on a connected account: a button of its line on a phone, in the menu of the line on a computer. */
    const act = async (line, name) => {
      if (phone) return line.getByRole('button', { name, exact: true }).click()
      await line.getByRole('button', { name: /^Actions de / }).click()
      await page.getByRole('menuitem', { name, exact: true }).click()
    }

    // 1. An API key, typed once. A provider with nothing to start from here is not offered.
    await page.getByRole('button', { name: 'Connecter un fournisseur' }).first().click()
    await dialog.waitFor()
    await choices.first().waitFor()
    assert.equal(await choices.filter({ hasText: 'Vertex' }).count(), 0)
    await searchProvider('anth')
    await choices.nth(1).waitFor({ state: 'detached' })
    assert.equal(await choices.count(), 1)
    await choices.filter({ hasText: 'Anthropic' }).click()
    await key.fill('sk-ant-typed')
    await field('Nom').fill('Travail')
    await shot('key')
    await dialog.getByRole('button', { name: 'Connecter', exact: true }).click()
    await dialog.waitFor({ state: 'detached' })
    await row('Anthropic').getByText(/^Travail(,|$)/).waitFor()
    // The key never comes back to the page.
    assert.equal((await page.content()).includes('sk-ant-typed'), false)

    // 2. What the method asks besides the key (an Azure resource name) is asked, and required.
    await openConnect('azu', /Azure/)
    await key.fill('azure-key')
    assert.equal(await dialog.getByRole('button', { name: 'Connecter', exact: true }).isDisabled(), true)
    await dialog.getByLabel('Enter Azure Resource Name').fill('my-models')
    await dialog.getByRole('button', { name: 'Connecter', exact: true }).click()
    await dialog.waitFor({ state: 'detached' })
    await row('Azure').waitFor()
    assert.deepEqual((await sentToOpencode()).findLast((request) => request.path === '/api/integration/azure/connect/key').body,
      { key: 'azure-key', answer: { resourceName: 'my-models' } })

    // 3. A device code: the code to type and the page to open, then the wait ends by itself.
    await openConnect('copilot', /GitHub Copilot/)
    await dialog.getByText('Login with GitHub Copilot').waitFor()
    // The second field only shows for an enterprise deployment.
    assert.equal(await dialog.getByLabel('Enter your GitHub Enterprise URL or domain').count(), 0)
    await field('Nom').fill('Perso')
    await dialog.getByRole('button', { name: 'Continuer' }).click()
    await dialog.getByText('6D96-40AE').waitFor()
    assert.equal(await dialog.getByRole('link', { name: 'Ouvrir la page' }).getAttribute('href'), 'https://github.com/login/device')
    await shot('device-code')
    await dialog.waitFor({ state: 'detached', timeout: 15_000 })
    await row('GitHub Copilot').getByText('octocat').waitFor()

    // 4. A browser sign-in that ends on the server's own localhost: its address is pasted back.
    await openConnect('openai', /OpenAI/)
    await dialog.getByRole('radio', { name: /Sign in with ChatGPT/ }).click()
    await shot('methods')
    await dialog.getByRole('button', { name: 'Continuer' }).click()
    // The terms the provider attaches to this sign-in are shown before the page is opened.
    await dialog.getByText('Requests on this plan follow the Unpaid Services Terms.').waitFor()
    await field('Adresse de la dernière page').fill('http://localhost:1455/auth/callback?code=abc')
    await shot('redirect')
    await dialog.getByRole('button', { name: 'Valider' }).click()
    await dialog.waitFor({ state: 'detached', timeout: 15_000 })
    await row('OpenAI').waitFor()

    // 5. A second account of a provider: the one in use is marked, and can be changed and renamed.
    await openConnect('anth', /Anthropic/)
    await key.fill('sk-ant-second')
    await field('Nom').fill('Maison')
    await dialog.getByRole('button', { name: 'Connecter', exact: true }).click()
    await dialog.waitFor({ state: 'detached' })
    await row('Maison').getByText('Utilisé').waitFor()
    assert.equal(await row('Travail').getByText('Utilisé').count(), 0)
    await act(row('Travail'), 'Utiliser ce compte')
    await row('Travail').getByText('Utilisé').waitFor()
    await act(row('Travail'), 'Renommer')
    await field('Nom').fill('Bureau')
    await dialog.getByRole('button', { name: 'Enregistrer' }).click()
    await dialog.waitFor({ state: 'detached' })
    await row('Bureau').getByText('Utilisé').waitFor()
    await shot('connected', { fullPage: true })

    // 6. A custom endpoint: its models are read from it, then OpenCode receives it at launch.
    await openTab('Adresses', 'endpoints')
    await page.getByText('Aucune adresse personnalisée').waitFor()
    await page.getByRole('button', { name: 'Ajouter une adresse' }).first().click()
    await dialog.waitFor()
    await field('Nom').fill('Acme Local')
    await dialog.getByText('acme-local/…').waitFor()
    await dialog.getByLabel('Adresse de l’API').fill(endpointUrl)
    await dialog.locator('input[type=password]').fill('sk-acme')
    await dialog.getByRole('button', { name: 'Détecter' }).click()
    await dialog.getByText('2 modèles trouvés.').waitFor()
    assert.equal(await field('Modèles').inputValue(), 'qwen3-coder\ntiny')
    // The typed key is used to ask, as it will be to answer.
    assert.deepEqual(asked.at(-1), ['/v1/models', 'Bearer sk-acme'])
    await shot('custom-add')
    await dialog.getByRole('button', { name: 'Ajouter', exact: true }).click()
    await dialog.waitFor({ state: 'detached' })
    await row('Acme Local').getByText('2 modèles').waitFor()
    await shot('custom', { fullPage: true })
    // Declared, and connected with its key like any provider.
    await openTab('Fournisseurs', 'accounts')
    await row('Acme Local').getByText('Clé API').waitFor()
    assert.deepEqual((await launched()).providers['acme-local'], {
      name: 'Acme Local', package: '@opencode/ai/providers/openai-compatible', settings: { baseURL: endpointUrl }, models: { 'qwen3-coder': {}, tiny: {} },
    })
    assert.deepEqual((await sentToOpencode()).findLast((request) => request.path === '/api/integration/acme-local/connect/key').body, { key: 'sk-acme' })

    // 7. A runtime on another machine takes an address only; removing an endpoint drops its key.
    await openTab('Adresses', 'endpoints')
    await page.getByRole('button', { name: 'Ajouter une adresse' }).first().click()
    await dialog.getByRole('combobox', { name: 'Type' }).click()
    await page.getByRole('option', { name: /Ollama/ }).click()
    assert.equal(await field('Nom').count(), 0)
    assert.equal(await dialog.getByRole('textbox', { name: 'Modèles' }).count(), 0)
    await dialog.getByLabel('Adresse de l’API').fill('http://192.168.1.20:11434/v1')
    await shot('custom-runtime')
    await dialog.getByRole('button', { name: 'Ajouter', exact: true }).click()
    await dialog.waitFor({ state: 'detached' })
    await row('Ollama').getByText('http://192.168.1.20:11434/v1').waitFor()
    for (const name of ['Acme Local', 'Ollama']) {
      await row(name).getByRole('button', { name: 'Supprimer' }).click()
      await page.getByRole('alertdialog').or(dialog).getByRole('button', { name: 'Supprimer' }).click()
      await row(name).waitFor({ state: 'detached' })
    }
    await page.getByText('Aucune adresse personnalisée').waitFor()

    // 8. Which models of a provider are offered: a search narrows the list, the boxes act on it,
    // and the pickers follow at once. Everything checked again offers all of them.
    const offered = async () => (await (await context.request.get(`${base}/api/agents/opencode/models`)).json()).models.map((model) => model.value)
    await openTab('Modèles', 'models')
    const every = (count) => phone ? `Tous proposés (${count})` : `Tous proposés, ${count}`
    await row('Fixture Cloud').getByText(every(1)).waitFor()
    await row('GitHub Copilot').getByText(every(2)).waitFor()
    // The id in front of its models, where its name does not say it.
    await row('GitHub Copilot').getByText('github-copilot', { exact: true }).waitFor()
    await row('GitHub Copilot').getByRole('button', { name: /^Choisir les modèles/ }).click()
    await dialog.getByRole('radio', { name: 'Cochés (2)' }).waitFor()
    await dialog.getByRole('checkbox', { name: 'Tous les modèles' }).uncheck()
    await dialog.getByText('Aucun modèle de GitHub Copilot ne sera proposé.').waitFor()
    // The box above the list acts on what the search leaves.
    await dialog.getByLabel('Chercher un modèle').fill('clau')
    await dialog.getByRole('checkbox', { name: 'Le modèle trouvé' }).check()
    await dialog.getByLabel('Chercher un modèle').fill('')
    assert.equal(await dialog.getByRole('checkbox', { name: /^Auto/ }).isChecked(), false)
    assert.equal(await dialog.getByRole('checkbox', { name: /^Claude/ }).isChecked(), true)
    assert.equal(await dialog.getByRole('checkbox', { name: 'Tous les modèles' }).evaluate((box) => box.indeterminate ?? box.getAttribute('aria-checked') === 'mixed'), true)
    // « Checked » lists the selection, and keeps a row unticked there until the view changes.
    await dialog.getByRole('radio', { name: 'Cochés (1)' }).click()
    assert.equal(await dialog.getByRole('checkbox', { name: /^Auto/ }).count(), 0)
    await dialog.getByRole('checkbox', { name: /^Claude/ }).uncheck()
    await dialog.getByRole('checkbox', { name: /^Claude/ }).check()
    await dialog.getByRole('radio', { name: 'Tous (2)' }).click()
    // Enter in the search field does not save half a choice.
    await dialog.getByLabel('Chercher un modèle').press('Enter')
    await shot('models-choose')
    await dialog.getByRole('button', { name: 'Enregistrer' }).click()
    await dialog.waitFor({ state: 'detached' })
    await row('GitHub Copilot').getByText(phone ? 'Proposés : 1 sur 2' : '1 proposé sur 2').waitFor()
    assert.deepEqual(await offered(), ['fixture/small', 'github-copilot/claude'])
    await shot('models', { fullPage: true })
    await row('GitHub Copilot').getByRole('button', { name: /^Choisir les modèles/ }).click()
    await dialog.getByRole('checkbox', { name: 'Tous les modèles' }).check()
    await dialog.getByRole('button', { name: 'Enregistrer' }).click()
    await dialog.waitFor({ state: 'detached' })
    await row('GitHub Copilot').getByText(every(2)).waitFor()
    assert.deepEqual(await offered(), ['fixture/small', 'github-copilot/auto', 'github-copilot/claude'])

    // 9. Everything disconnected again, after confirmation: the next viewport starts clean.
    await openTab('Fournisseurs', 'accounts')
    await page.getByText('GOOGLE_CLOUD_PROJECT').waitFor()
    // The list is read again from an OpenCode started without the endpoint: its row leaves then.
    await row('Acme Local').waitFor({ state: 'detached' })
    const connected = page.getByRole('listitem').filter({ has: page.getByRole('button', { name: phone ? 'Déconnecter' : /^Actions de / }) })
    for (let left = await connected.count(); left > 0; left--) {
      await act(connected.first(), 'Déconnecter')
      await page.getByRole('alertdialog').or(dialog).getByRole('button', { name: 'Déconnecter' }).click()
      await connected.nth(left - 1).waitFor({ state: 'detached' })
    }
    assert.equal('providers' in (await launched()), false)
    assert.deepEqual(errors, [])
    await context.close()
  }
  console.log('OpenCode providers UI check passed')
} finally {
  await browser?.close()
  endpoint?.close()
  for (const child of children) child.kill()
  await rm(data, { recursive: true, force: true })
}
