import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import { GOOD_KEY, startVoiceProviders } from '../apps/server/test/fixtures/voice-providers.ts'

// Everything one says to Sillage and hears from it: dictation, voice mode from its setup to a walk,
// and their settings. A real voice (the site's narration) reaches Chromium's microphone from a file,
// ElevenLabs, Mistral and Google are stand-ins on this machine speaking their own formats, and a
// fixture CLI answers. Checks what the person hears and sees, and what the agent is told. Needs ffmpeg.
const root = fileURLToPath(new URL('../', import.meta.url))
const serverDir = join(root, 'apps/server')
const webDir = join(root, 'apps/web')
const data = await mkdtemp(join(tmpdir(), 'sillage-voice-check-'))
const shots = process.env.SILLAGE_UI_SHOTS || '/var/tmp/sillage-voice-shots'
const narration = join(root, 'site/film/fr/tour.mp4')
const trace = join(data, 'trace.jsonl')
const processes = []
const browsers = []
let providers

async function freePort() {
  const socket = createServer().listen(0, '127.0.0.1')
  await once(socket, 'listening')
  const port = socket.address().port
  await new Promise((resolve) => socket.close(resolve))
  return port
}

function run(args, cwd, env) {
  const child = spawn(process.execPath, args, { cwd, env, stdio: 'pipe' })
  processes.push(child)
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
  throw new Error(`Server did not start: ${child.diagnostics}`)
}

const narrated = (start, length, format) => execFileSync('ffmpeg', ['-v', 'error', '-ss', String(start), '-t', String(length), '-i', narration, '-vn', '-ac', '1', ...format, '-'], { maxBuffer: 1e8 })

/** A microphone recording: seconds of silence, and stretches of the narration given as [start, length]. */
async function microphone(name, parts) {
  const rate = 48_000
  const samples = Buffer.concat(parts.map((part) => typeof part === 'number' ? Buffer.alloc(Math.round(rate * part) * 2) : narrated(...part, ['-ar', String(rate), '-f', 's16le'])))
  const header = Buffer.alloc(44)
  header.write('RIFF', 0); header.writeUInt32LE(36 + samples.length, 4); header.write('WAVEfmt ', 8)
  header.writeUInt32LE(16, 16); header.writeUInt16LE(1, 20); header.writeUInt16LE(1, 22)
  header.writeUInt32LE(rate, 24); header.writeUInt32LE(rate * 2, 28); header.writeUInt16LE(2, 32); header.writeUInt16LE(16, 34)
  header.write('data', 36); header.writeUInt32LE(samples.length, 40)
  const path = join(data, `${name}.wav`)
  await writeFile(path, Buffer.concat([header, samples]))
  return path
}

async function browserHearing(path) {
  const browser = await chromium.launch({ args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', `--use-file-for-fake-audio-capture=${path}`] })
  browsers.push(browser)
  return browser
}

const told = async () => (await readFile(trace, 'utf8').catch(() => '')).split('\n').filter(Boolean).map((line) => JSON.parse(line))
  .filter((message) => message.type === 'user').map((message) => JSON.stringify(message.message.content))
const calls = (path) => providers.calls.filter((call) => call.path.includes(path))
const recordings = () => calls('v1/speech-to-text').filter(({ path }) => !path.endsWith('realtime')).length
const spoken = () => calls('text-to-speech').map(({ path, body }) => ({ voice: path.split('/').at(-2), ...body }))
const spokenByGoogle = () => calls('interactions').filter(({ body }) => body.response_format?.type === 'audio').map(({ body }) => {
  const [{ text, annotations }] = body.input[0].content
  return { model: body.model, text, tone: annotations?.[0].style, ...body.generation_config.speech_config[0] }
})

try {
  await mkdir(shots, { recursive: true })
  providers = await startVoiceProviders()
  providers.speech = async function* (text, format) {
    const audio = narrated(5 + text.length * 7 % 90, Math.min(8, Math.max(0.8, text.length / 15)), format === 'mp3' ? ['-f', 'mp3', '-b:a', '64k'] : ['-ar', '24000', '-f', 's16le'])
    for (let at = 0; at < audio.length; at += 4_096) {
      yield audio.subarray(at, at + 4_096)
      await delay(25)
    }
  }

  const apiPort = await freePort()
  const webPort = await freePort()
  const config = join(data, 'config.toml')
  await writeFile(config, ['codex', 'opencode', 'grok', 'copilot', 'antigravity'].map((agent) => `[agents.${agent}]\nenabled = false\n`).join('')
    + `[agents.claude]\nbinary = "${join(serverDir, 'test/fixtures/claude-voice-agent.mjs')}"\n`)
  // A scratch server must never pass for the installed one, nor read the host's Claude account.
  const { SILLAGE_INSTALL_DIR: _install, SILLAGE_UPDATE_CHANNEL: _channel, ...inherited } = process.env
  const env = { ...inherited, NODE_ENV: 'development', SILLAGE_PORT: String(apiPort), SILLAGE_HOST: '127.0.0.1', SILLAGE_CONFIG: config, SILLAGE_DATA_DIR: join(data, 'data'), SILLAGE_WEB_ROOT: join(data, 'web'), CLAUDE_CONFIG_DIR: join(data, 'claude'), CLAUDE_FIXTURE_TRACE: trace, SILLAGE_FAKE_VOICE_URL: providers.url }
  const server = run(['--import', 'tsx', '--import', './test/fixtures/voice-providers.ts', 'src/main.ts'], serverDir, env)
  const vite = run([join(webDir, 'node_modules/vite/bin/vite.js'), '--host', '127.0.0.1', '--port', String(webPort), '--strictPort'], webDir, env)
  const base = `http://127.0.0.1:${webPort}`
  await Promise.all([ready(`http://127.0.0.1:${apiPort}/api/health`, server), ready(base, vite)])
  const seed = run(['--import', 'tsx', 'src/cli/demo-seed.ts'], serverDir, env)
  assert.equal((await once(seed, 'exit'))[0], 0, seed.diagnostics)

  const errors = []
  const signIn = async (browser, options, language = 'fr') => {
    const context = await browser.newContext({ locale: 'fr-FR', serviceWorkers: 'block', ...options })
    await context.addInitScript((locale) => { localStorage.setItem('sillage.locale', locale); localStorage.setItem('sillage.theme', 'dark'); delete window.webkitSpeechRecognition; delete window.SpeechRecognition }, language)
    assert.ok((await context.request.post(`${base}/api/auth/login`, { data: { username: 'alex', password: 'sillage-demo' } })).ok())
    assert.ok((await context.request.patch(`${base}/api/me/settings`, { data: { whatsNew: { lastSeenVersion: null, showAfterUpdate: false }, onboarding: { completedAt: Date.now() } } })).ok())
    const page = await context.newPage()
    page.setDefaultTimeout(15_000)
    page.on('pageerror', (error) => errors.push(error.message))
    return page
  }
  const desktop = { viewport: { width: 1440, height: 900 } }
  const phone = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }
  const cover = (page) => page.locator('[data-voice=cover]')
  const state = (page, text) => page.locator('[data-voice] [role=status]').filter({ hasText: text }).first().waitFor()
  const shot = async (page, name) => { await delay(350); await page.screenshot({ path: join(shots, `${name}.png`) }) }
  const fits = async (page, what) => {
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)
    assert.ok(overflow <= 0, `${what} scrolls sideways by ${overflow}px`)
  }
  const voiceSettings = async (page) => (await (await page.request.get(`${base}/api/settings`)).json()).voice
  /** What no element of the page shows: a request that left, a choice that was saved. */
  const until = async (read, wanted) => {
    let value
    for (let i = 0; i < 80; i++) {
      value = await read()
      if (value !== undefined && wanted(value)) return value
      await delay(100)
    }
    assert.fail(`Still not there: ${wanted} in ${JSON.stringify(value)}`)
  }
  const saved = (page, wanted) => until(async () => (await (await page.request.get(`${base}/api/me/settings`)).json()).voice, wanted)
  const row = (page, title) => page.getByRole('listitem').filter({ hasText: title })
  const onPhone = (page) => page.viewportSize().width < 768
  /** A provider's line: a table of them on a computer, whose actions are in the menu at its end. */
  const provider = (page, name) => onPhone(page) ? row(page, name) : page.locator('[data-voice-provider]').filter({ hasText: name })
  const leave = async (page, name, action) => {
    if (onPhone(page)) return provider(page, name).getByRole('button', { name: action }).click()
    await provider(page, name).getByRole('button', { name: `Actions pour ${name}`, exact: true }).click()
    await page.getByRole('menuitem', { name: action, exact: true }).click()
  }
  const field = (page) => page.locator('[data-composer-input]')
  const written = (page, wanted) => until(() => field(page).inputValue(), (value) => wanted.test(value))
  const dictate = (page) => page.getByRole('button', { name: 'Dicter un message' })
  const recording = (page) => page.getByRole('button', { name: 'Arrêter la dictée' })
  const microphoneOff = (page) => page.locator('button[aria-label="Dicter un message"][aria-busy=false]').waitFor()
  const pick = async (page, name, option) => {
    await page.getByRole('combobox', { name, exact: true }).click()
    await page.getByRole('option', { name: option }).click()
  }

  // --- Dictation, from the microphone ---------------------------------------------------

  const talk = await browserHearing(await microphone('talk', [[5.4, 60]]))
  let page = await signIn(talk, desktop)
  const project = (await (await page.request.get(`${base}/api/projects`)).json()).find((entry) => entry.name === 'Nimbus')
  const draft = `${base}/p/${project.id}/c/new?agent=claude`

  // Another account is told whom to ask, with no form to fill. Its own browser could listen
  // (browser-dictation-ui-check): here it cannot.
  const asMember = async (route) => {
    const response = await route.fetch()
    const body = await response.json()
    await route.fulfill({ response, json: body.user ? { ...body, user: { ...body.user, isAdmin: false } } : { ...body, isAdmin: false } })
  }
  await page.route('**/api/auth/me', asMember)
  await page.goto(draft)
  for (const name of ['Dicter un message', 'Passer en mode vocal']) {
    await page.getByRole('button', { name }).click()
    // In the window itself: the one just closed is still on its way out, with the same words.
    await page.getByRole('dialog').getByText("Demande à un administrateur de ce Sillage de l'activer.").waitFor()
    assert.equal(await page.getByRole('dialog').locator('input').count(), 0)
    await page.keyboard.press('Escape')
  }
  // The settings say the same, without asking for what only an administrator is answered.
  const refused = []
  const asks = (request) => { if (request.url().includes('/api/voice/parakeet')) refused.push(request.url()) }
  page.on('request', asks)
  await page.goto(`${base}/settings/voix`)
  await page.getByText("Demande à un administrateur de ce Sillage de l'activer.").waitFor()
  await page.waitForLoadState('networkidle')
  page.off('request', asks)
  assert.deepEqual(refused, [], 'a member asked for the engine an administrator installs')
  await page.unroute('**/api/auth/me', asMember)
  await page.goto(draft)

  // Neither control should open the microphone before knowing whether setup is needed.
  const settings = Promise.withResolvers()
  await page.route('**/api/settings', async (route) => {
    await settings.promise
    await route.continue()
  }, { times: 1 })
  await page.reload()
  const startTalk = page.getByRole('button', { name: 'Passer en mode vocal' })
  try {
    await startTalk.waitFor()
    assert.ok(await startTalk.isDisabled())
    assert.ok(await dictate(page).isDisabled())
  } finally { settings.resolve() }

  // Free, without an account, comes first. A stand-in for the engine is put in place while the page
  // is told of a download, which weighs 700 MB; Piper answers for Edge TTS, which is online.
  await startTalk.click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('combobox', { name: 'Fournisseur', exact: true }).filter({ hasText: 'Parakeet' }).waitFor()
  await dialog.getByText(/^Edge TTS lira les réponses/).waitFor()
  assert.equal(await dialog.locator('input').count(), 0, 'nothing to type')
  await shot(page, 'connect-free')
  const coming = { state: 'absent', unsupported: null, received: 0, total: 683_580_345, error: null }
  const asked = []
  const download = (route) => {
    const path = new URL(route.request().url()).pathname.split('/').at(-1)
    if (path === 'install') { asked.push(route.request().postDataJSON()); coming.state = 'installing'; coming.received = 281_000_000 }
    if (path === 'cancel') coming.state = 'absent'
    return route.fulfill({ json: coming })
  }
  const asPiper = async (route) => route.fulfill({ response: await page.request.put(`${base}/api/voice/providers/piper`, { data: { baseUrl: `${providers.url}/piper` } }) })
  await page.route('**/api/voice/parakeet{,/*}', download)
  await page.route('**/api/voice/providers/edge', asPiper)
  await dialog.getByRole('button', { name: 'Installer', exact: true }).click()
  await dialog.getByRole('progressbar', { name: 'Téléchargement du modèle' }).waitFor()
  await dialog.getByText('268,0 Mo sur 651,9 Mo').waitFor()
  await shot(page, 'parakeet-download')
  await dialog.getByRole('button', { name: 'Arrêter', exact: true }).click()
  await dialog.getByRole('button', { name: 'Installer', exact: true }).click()
  // Closed and opened again: it went on meanwhile.
  await dialog.getByRole('button', { name: 'Continuer en arrière-plan' }).click()
  await dialog.waitFor({ state: 'hidden' })
  await startTalk.click()
  await dialog.getByRole('progressbar').waitFor()
  assert.deepEqual(asked, [{ takes: [] }, { takes: [] }])
  const installed = join(data, 'data/voice/parakeet')
  await mkdir(join(installed, 'node_modules/sherpa-onnx-node'), { recursive: true })
  await writeFile(join(installed, 'node_modules/sherpa-onnx-node/index.js'), `exports.OfflineRecognizer = class {
    createStream() { return { acceptWaveform({ samples, sampleRate }) { this.seconds = Math.round(samples.length / sampleRate) } } }
    decode() {}
    getResult({ seconds }) { return { text: 'Entendu ' + seconds + ' secondes.' } }
  }`)
  await writeFile(join(installed, 'installed'), `${process.platform}-${process.arch}`)
  await page.request.post(`${base}/api/voice/parakeet/install`, { data: {} })
  await page.unroute('**/api/voice/parakeet{,/*}', download)
  await dialog.getByText('Le mode vocal est prêt.').waitFor()
  await page.unroute('**/api/voice/providers/edge', asPiper)
  await page.keyboard.press('Escape')
  await dictate(page).click()
  await recording(page).waitFor()
  await delay(1_500)
  await recording(page).click()
  await written(page, /^Entendu \d secondes\.$/)
  await field(page).fill('')
  await page.goto(`${base}/settings/voix?section=providers`)
  await provider(page, 'Parakeet').getByText('Installé', { exact: true }).waitFor()
  await shot(page, 'settings-parakeet')
  await leave(page, 'Parakeet', 'Désinstaller')
  await dialog.getByRole('button', { name: 'Désinstaller' }).click()
  await dialog.waitFor({ state: 'hidden' })
  await provider(page, 'Parakeet').getByRole('button', { name: 'Installer' }).waitFor()
  assert.equal((await voiceSettings(page)).providers.parakeet, null)
  await assert.rejects(readFile(join(installed, 'installed')), { code: 'ENOENT' }, 'and gives the disk back')
  assert.ok((await page.request.delete(`${base}/api/voice/providers/piper`)).ok())
  await page.goto(draft)

  // One key, followed by a keyless speaker. A missing job is not a permission denied.
  await startTalk.click()
  await pick(page, 'Fournisseur', /^Groq/)
  await dialog.getByText(/^Quota gratuit pour la transcription/).waitFor()
  await dialog.getByLabel("Clé d'API", { exact: true }).fill(GOOD_KEY)
  await dialog.getByRole('button', { name: 'Connecter', exact: true }).click()
  await dialog.getByText('La transcription est prête.').waitFor()
  await dialog.getByText(/Microsoft reçoit/).waitFor()
  assert.equal(await dialog.locator('input').count(), 0)
  await shot(page, 'connect-edge')
  await dialog.getByRole('combobox', { name: 'Service de synthèse vocale' }).click()
  assert.equal(await page.getByRole('option', { name: /^Groq/ }).count(), 0)
  await page.getByRole('option', { name: /^Piper/ }).click()
  await dialog.getByLabel("Adresse de l'API").fill(`${providers.url}/piper`)
  await dialog.getByRole('button', { name: 'Connecter', exact: true }).click()
  await dialog.getByText('Le mode vocal est prêt.').waitFor()
  const pair = await voiceSettings(page)
  assert.ok(pair.providers.groq && pair.providers.piper && !pair.providers.piper.secret)
  await page.keyboard.press('Escape')
  // A voice can be tried before the microphone is set up.
  const disconnect = async (id) => assert.ok((await page.request.delete(`${base}/api/voice/providers/${id}`)).ok())
  await disconnect('groq')
  await page.goto(`${base}/settings/voix`)
  await page.getByText('La synthèse vocale est prête.').waitFor()
  await page.getByRole('tab', { name: 'Mode vocal' }).click()
  await page.getByRole('button', { name: 'Écouter avec ces réglages' }).waitFor()
  await shot(page, 'settings-speaking')
  await disconnect('piper')
  await page.reload()

  // Dictation alone is a complete setup, both from settings and from the microphone.
  await page.getByRole('button', { name: 'Configurer le mode vocal' }).waitFor()
  await shot(page, 'settings-empty')
  await page.getByRole('button', { name: 'Configurer la dictée' }).click()
  await dialog.getByRole('combobox', { name: 'Service de transcription' }).filter({ hasText: 'Parakeet' }).waitFor()
  await pick(page, 'Service de transcription', /^Groq/)
  await dialog.getByText(/À l’arrêt du micro.*Quota gratuit/).waitFor()
  await dialog.getByLabel("Clé d'API", { exact: true }).fill(GOOD_KEY)
  await dialog.getByRole('button', { name: 'Connecter', exact: true }).click()
  await dialog.waitFor({ state: 'hidden' })
  await page.getByText('La dictée est prête.').waitFor()
  await shot(page, 'settings-listening')
  await page.getByRole('button', { name: 'Configurer la synthèse vocale' }).click()
  await dialog.getByRole('combobox', { name: 'Service de synthèse vocale' }).filter({ hasText: 'Edge TTS' }).waitFor()
  await dialog.getByText('La transcription est prête.').waitFor()
  assert.equal(await dialog.locator('input').count(), 0, 'resuming after Groq needs no second key')
  await page.keyboard.press('Escape')
  await disconnect('groq')
  await page.goto(draft)

  await page.getByRole('button', { name: 'Dicter un message' }).click()
  await dialog.getByRole('heading', { name: 'Configurer la dictée' }).waitFor()
  assert.doesNotMatch(await dialog.innerText(), /Edge TTS|réponses/i, 'dictation needs no voice')
  await pick(page, 'Service de transcription', /^Groq/)
  assert.equal(await dialog.getByRole('link', { name: 'Obtenir une clé Groq' }).getAttribute('href'), 'https://console.groq.com/keys')
  await dialog.getByText(/utilisée pour tous les comptes/).waitFor()
  assert.doesNotMatch(await dialog.innerText(), /voix|réponses|synthèse/i)
  const connect = dialog.getByRole('button', { name: 'Connecter', exact: true })
  assert.ok(await connect.isDisabled(), 'nothing to connect without a key')
  await shot(page, 'connect')
  await dialog.getByRole('combobox', { name: 'Service de transcription' }).click()
  const choices = page.getByRole('listbox')
  await choices.getByRole('option', { name: /^Groq/ }).getByText(/À l’arrêt du micro.*Quota gratuit/).waitFor()
  await choices.getByRole('option', { name: /^ElevenLabs/ }).getByText(/En direct/).waitFor()
  assert.doesNotMatch(await choices.innerText(), /voix|réponses|Edge TTS|Piper|Kokoro/i)
  await choices.getByRole('option', { name: /^ElevenLabs/ }).click()
  assert.equal(await dialog.getByRole('link', { name: 'Obtenir une clé ElevenLabs' }).getAttribute('href'), 'https://elevenlabs.io/app/developers/api-keys')
  const key = dialog.getByLabel("Clé d'API", { exact: true })
  await key.fill('bad-key')
  await key.press('Enter')
  await dialog.getByText('Le fournisseur a refusé cette clé.').waitFor()
  await shot(page, 'connect-refused')
  assert.equal((await voiceSettings(page)).providers.elevenlabs, null)
  await key.fill(GOOD_KEY)
  await key.press('Enter')
  await dialog.getByText('La dictée est prête.').waitFor()
  await shot(page, 'connect-done')
  // Each key was tried with one.
  let sent = recordings()
  providers.words = ['Ajoute un bouton de partage à droite du titre de la page']
  await dialog.getByRole('button', { name: 'Dicter maintenant' }).click()

  // The words are written in the field as they are said, marked for as long as they may change.
  await written(page, /^Ajoute un (?!.*page)/)
  await recording(page).waitFor()
  const marked = () => page.locator('[data-composer-highlights] mark[data-kind=dictation]').allInnerTexts()
  assert.match((await marked()).join(), /^Ajoute un/)
  await written(page, /titre de la page$/)
  assert.equal(await page.getByRole('button', { name: 'Passer en mode vocal' }).count(), 0, 'the strip has the toolbar')
  await shot(page, 'dictation')
  await recording(page).click()
  await microphoneOff(page)
  assert.equal(await field(page).inputValue(), 'Ajoute un bouton de partage à droite du titre de la page')
  assert.deepEqual(await marked(), [])
  // The window's submit must not reach the composer's form around the microphone.
  assert.deepEqual(await told(), [], 'nothing was sent')
  assert.equal(calls('realtime').at(-1).query.language_code, 'fr')
  assert.equal(recordings(), sent, 'nothing is sent a second time')

  // Wherever the caret is, spaced as typing would be, and the caret follows.
  await page.keyboard.press('Home')
  for (let i = 0; i < 'Ajoute'.length; i++) await page.keyboard.press('ArrowRight')
  providers.words = ['bien vite']
  await dictate(page).click()
  await written(page, /^Ajoute bien vite un bouton/)
  await page.keyboard.press('Escape')
  await microphoneOff(page)
  await page.keyboard.type(', et proprement,')
  await written(page, /^Ajoute bien vite, et proprement, un bouton/)

  // Typing takes over: the microphone closes, the words said by then stay where they are.
  await field(page).fill('')
  providers.words = ['Change la couleur du bouton']
  await dictate(page).click()
  await written(page, /^Change la couleur/)
  await page.keyboard.type(' !')
  await microphoneOff(page)
  await written(page, /^Change la couleur du bouton !$/)

  // From the keyboard, the key that starts it stops it: the button keeps the focus.
  await field(page).fill('')
  providers.words = ['Au clavier']
  await dictate(page).focus()
  await page.keyboard.press('Space')
  await written(page, /^Au clavier$/)
  await page.keyboard.press('Space')
  await microphoneOff(page)

  // A connection that drops on the way costs no word: the recording gives them back.
  await field(page).fill('')
  providers.words = ['Le début de la phrase', 'et sa fin']
  sent = recordings()
  await dictate(page).click()
  await written(page, /^Le début de/)
  providers.hangUp()
  await written(page, /^Le début de la phrase et sa fin$/)
  await recording(page).click()
  await microphoneOff(page)
  assert.equal(await field(page).inputValue(), 'Le début de la phrase et sa fin')
  assert.equal(recordings(), sent + 1)

  // In a long text, the newest words stay in sight, unless one scrolls away from them.
  await field(page).fill(Array.from({ length: 14 }, (_, index) => `Ligne ${index + 1}\n`).join(''))
  const scroll = () => field(page).evaluate((node) => ({ height: node.scrollHeight, top: node.scrollTop, below: node.scrollHeight - node.clientHeight - node.scrollTop }))
  await field(page).evaluate((node) => { node.style.width = '14rem'; node.scrollTop = 0 })
  providers.words = ['Voici une phrase qui prend bien plus de place que la largeur du champ et continue encore un peu']
  await dictate(page).click()
  await written(page, /Voici une/)
  const { height, below } = await scroll()
  assert.ok(below < 5, `the first words are ${below}px under the edge`)
  assert.ok((await until(scroll, (now) => now.height > height)).below < 5, 'the next line follows')
  await field(page).evaluate((node) => { node.scrollTop = 0 })
  await written(page, /encore un peu$/)
  assert.equal((await scroll()).top, 0, 'reading the beginning is left alone')
  await page.keyboard.press('Escape')
  await microphoneOff(page)
  await field(page).fill('')

  // Sending does not wait for the dictation to be stopped first: the last words leave with it.
  providers.words = ['Merci à toi pour tout']
  await dictate(page).click()
  await written(page, /^Merci à/)
  await page.keyboard.press('Enter')
  await page.waitForURL((url) => !url.pathname.endsWith('/new'))
  await until(told, ([first]) => /Merci à toi pour tout/.test(first))
  await written(page, /^$/)
  await page.close()
  await rm(trace)

  // --- Voice mode -----------------------------------------------------------------------

  // 4 s to open, a sentence, then a second one spoken over the reply, then « oui », once the question
  // was read whole even on a busy machine.
  const walk = await browserHearing(await microphone('walk', [4, [1.35, 3.9], 6.5, [5.4, 2.5], 16, [0.6, 0.7], 90]))
  page = await signIn(walk, desktop)
  await page.goto(draft)
  providers.calls.length = 0
  // As many words as these stretches of speech hold: the last one comes out with their end.
  providers.words = ["Ajoute un bouton de partage à droite du titre de la page s'il te plaît", "Attends, supprime aussi les anciennes captures s'il te plaît", 'Oui']
  // The same key gives the voice: no other setup.
  await page.getByRole('button', { name: 'Passer en mode vocal' }).click()
  await state(page, 'À toi')
  await state(page, "Je t'écoute")
  // Words show while they are being said.
  await cover(page).getByText(/^Ajoute un bouton de partage(?!.*plaît)/).waitFor()
  await shot(page, 'hearing')

  // The first words create the conversation, and the talk goes on there.
  await page.waitForURL((url) => !url.pathname.endsWith('/new'))
  await state(page, 'Réponse')
  await cover(page).getByText('Je regarde comment la page est construite.').waitFor()
  await delay(600)
  await shot(page, 'speaking')
  const [first] = await told()
  assert.match(first, /Ajoute un bouton de partage/)
  assert.match(first, /read aloud by a speech synthesizer/, 'the agent knows it is heard')
  const [listening] = calls('realtime')
  assert.deepEqual([listening.query.model_id, listening.query.language_code], ['scribe_v3_live', 'fr'])
  assert.equal(recordings(), 0, 'no sentence is sent a second time')
  assert.ok(spoken().length > 0 && spoken().every(({ text }) => !/[*`#]/.test(text)), 'no Markdown reaches the voice')
  assert.deepEqual([spoken()[0].voice, spoken()[0].model_id, spoken()[0].language_code], ['camille', 'eleven_v4_turbo', 'fr'])

  // Speaking over the reply silences it, and the rest of it is never read.
  await state(page, "Je t'écoute")
  await cover(page).getByText('Attends, supprime aussi les anciennes captures').waitFor()
  await cover(page).getByText('Je peux vider le dossier des anciennes captures.').waitFor({ timeout: 25_000 })
  assert.match((await told())[1], /Spoken in voice mode again/, 'a short reminder from the second message on')
  await state(page, "J'attends ta réponse")
  assert.ok(spoken().some(({ text }) => /Oui ou non/.test(text)), 'the permission is asked aloud')
  assert.ok(!spoken().some(({ text }) => /Markdown|synthesizer/.test(text)))
  await shot(page, 'asking')
  await cover(page).getByText("C'est fait, le dossier est vide.").waitFor({ timeout: 25_000 })

  // The thread stays at hand: a strip above the composer, with the same conversation going on.
  await page.getByRole('button', { name: 'Voir le fil' }).click()
  const strip = page.locator('[data-voice=strip]')
  await strip.waitFor()
  await state(page, 'À toi')
  // The note stays between Sillage and the agent.
  assert.equal(await page.getByText('read aloud').count(), 0)
  await shot(page, 'strip')
  await strip.getByRole('button', { name: 'Couper le micro' }).click()
  await state(page, 'Micro coupé')
  await strip.getByRole('button', { name: 'Revenir en plein écran' }).click()

  // --- Its settings, without leaving it ---------------------------------------------------

  await page.getByRole('button', { name: 'Réglages de la voix' }).click()
  const panel = page.locator('[data-voice-options]')
  await panel.getByRole('radio', { name: 'Longue' }).click()
  await panel.getByRole('button', { name: /^Voix: Camille \(auto\)/ }).click()
  const picker = page.getByRole('dialog', { name: 'Voix', exact: true })
  await picker.getByRole('button', { name: 'Écouter Sarah' }).click()
  await picker.getByRole('button', { name: 'Arrêter' }).waitFor()
  // Her free recording, in the language spoken.
  await until(() => calls('samples/').at(-1)?.path, (path) => path === 'samples/sarah-fr.mp3')
  await shot(page, 'panel-voices')
  await picker.getByRole('textbox').fill('anglais mature')
  assert.deepEqual(await picker.locator('[data-choice]').evaluateAll((all) => all.map((choice) => choice.dataset.choice)), ['sarah'])
  await picker.getByRole('textbox').press('Enter')
  await panel.getByRole('button', { name: /^Voix: Sarah/ }).waitFor()
  const stability = panel.getByRole('slider', { name: 'Stabilité' })
  await stability.focus()
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('ArrowRight')
  const prefs = await saved(page, ({ tuning }) => tuning.eleven_v4_turbo?.stability === 0.6)
  assert.deepEqual([prefs.pause, prefs.voices], ['long', { elevenlabs: 'sarah' }])
  await panel.getByRole('button', { name: 'Écouter avec ces réglages' }).click()
  await until(() => spoken().at(-1), ({ voice, voice_settings: parameters }) => voice === 'sarah' && parameters?.stability === 0.6)
  await panel.getByRole('button', { name: 'Écouter avec ces réglages' }).waitFor()
  await pick(page, 'Modèle de voix', /^Flash v2\.5/)
  await panel.getByRole('button', { name: 'Écouter avec ces réglages' }).click()
  // The next words already follow it.
  await until(() => spoken().at(-1), ({ model_id: model }) => model === 'eleven_flash_v2_5')
  assert.equal(await stability.getAttribute('aria-valuetext'), 'Auto', 'parameters belong to their model')
  await shot(page, 'panel')
  // The conversation was only resting.
  await state(page, 'Micro coupé')

  // The way to every setting: voice mode ends with the thread.
  await page.getByRole('button', { name: /^Tous les réglages de la voix/ }).click()
  await page.getByRole('heading', { name: 'Voix', exact: true }).waitFor()
  assert.equal(await page.locator('[data-voice]').count(), 0)
  await page.getByRole('slider', { name: 'Similarité' }).or(page.getByRole('slider', { name: 'Ressemblance' })).waitFor()
  await shot(page, 'settings-mode')
  // Dictation has a tab of its own on a computer, where it can be tried.
  await page.getByRole('tab', { name: 'Dictée' }).click()
  await row(page, 'Transcription').getByText('ElevenLabs, En direct').waitFor()
  await row(page, 'Transcription').getByText('Prête').waitFor()
  await row(page, 'Transcription').getByRole('button', { name: 'Essayer', exact: true }).waitFor()
  await shot(page, 'settings-dictation')

  // --- Providers --------------------------------------------------------------------------

  await page.getByRole('tab', { name: 'Fournisseurs' }).click()
  const does = (provider, ...jobs) => Promise.all(jobs.map((job) => page.getByRole('combobox', { name: job, exact: true }).filter({ hasText: provider }).waitFor()))
  await does('ElevenLabs', 'Transcription', 'Synthèse vocale')
  await shot(page, 'settings-providers-one')
  // Only live providers get the live label.
  await page.getByRole('combobox', { name: 'Transcription', exact: true }).click()
  for (const [name, hint] of [['ElevenLabs', 'En direct'], ['Mistral', 'En direct · Pas encore connecté'], ['Google', 'En direct · Pas encore connecté'], ['Autre serveur', /^Pas en direct/]]) {
    await page.getByRole('option', { name }).getByText(hint, { exact: true }).waitFor()
  }
  await page.getByRole('option', { name: /^Groq/ }).getByText(/^À la fin de chaque prise de parole/).waitFor()
  assert.equal(await page.getByRole('option', { name: /^Edge TTS/ }).count(), 0)
  await shot(page, 'settings-listening-choices')
  await page.keyboard.press('Escape')
  // One without a key is asked for it on the spot, and takes that job alone.
  await pick(page, 'Synthèse vocale', /^Mistral/)
  await shot(page, 'connect-for-voice')
  await page.getByRole('dialog', { name: 'Mistral' }).getByLabel("Clé d'API", { exact: true }).fill(GOOD_KEY)
  await page.keyboard.press('Enter')
  await does('Mistral', 'Synthèse vocale')
  await does('ElevenLabs', 'Transcription')
  await provider(page, 'ElevenLabs').getByText('Connecté', { exact: true }).waitFor()
  await shot(page, 'settings-providers')

  // Each provider brings its own models and parameters.
  const model = (title, name) => row(page, title).getByText(name, { exact: true }).waitFor()
  await page.getByRole('tab', { name: 'Mode vocal' }).click()
  await page.getByRole('slider', { name: 'Expressivité' }).waitFor()
  assert.equal(await page.getByRole('slider', { name: 'Stabilité' }).count(), 0)
  await page.getByRole('button', { name: /^Voix: Marie \(auto\)/ }).waitFor()
  await model('Modèle de voix', 'Voxtral TTS 3')
  // Said once for its group on a computer, by the voice itself.
  await page.getByRole('region', { name: 'Réponses', exact: true }).getByText('Mistral', { exact: true }).waitFor()
  await model('Modèle de transcription', 'Scribe v3 Live')
  await row(page, 'Modèle de transcription').getByText('ElevenLabs', { exact: true }).waitFor()
  await page.getByRole('tab', { name: 'Fournisseurs' }).click()
  await pick(page, 'Synthèse vocale', /^ElevenLabs/)
  await provider(page, 'Mistral').getByText('Connecté, inutilisé').waitFor()
  await pick(page, 'Synthèse vocale', /^Mistral/)
  await does('Mistral', 'Synthèse vocale')
  // ElevenLabs listens, Mistral may correct what it wrote: only when asked, as it takes a moment more.
  const correct = page.getByRole('switch', { name: 'Correction' })
  assert.equal(await correct.getAttribute('aria-checked'), 'false')
  await correct.click()
  await row(page, 'Correction').getByText('mistral-small-latest').waitFor()
  await shot(page, 'settings-correction')

  // Leaving one hands its work to the other.
  await pick(page, 'Synthèse vocale', /^ElevenLabs/)
  await provider(page, 'Mistral').getByText('Connecté', { exact: true }).waitFor()
  assert.equal(await page.getByText('Connecté, inutilisé').count(), 0, 'it still corrects dictated text')
  await leave(page, 'ElevenLabs', 'Déconnecter')
  await page.getByRole('alertdialog').or(page.getByRole('dialog')).getByRole('button', { name: 'Déconnecter', exact: true }).click()
  await does('Mistral', 'Transcription', 'Synthèse vocale')
  await page.getByRole('tab', { name: 'Mode vocal' }).click()
  await model('Modèle de transcription', 'Voxtral Realtime 3')
  await row(page, 'Modèle de transcription').getByText('Mistral', { exact: true }).waitFor()
  await page.getByRole('tab', { name: 'Fournisseurs' }).click()

  // A server of one's own, for the voice only.
  await pick(page, 'Synthèse vocale', /^Autre serveur/)
  await page.getByRole('dialog').getByLabel("Adresse de l'API").fill(`${providers.url}/openai/v1`)
  await page.getByRole('dialog').getByLabel('Modèle de voix').fill('kokoro')
  await page.getByRole('dialog').getByLabel('Nom de la voix').fill('ff_siwis')
  await page.getByRole('dialog').getByLabel("Clé d'API", { exact: true }).fill(GOOD_KEY)
  await shot(page, 'connect-server')
  await page.keyboard.press('Enter')
  await does('Autre serveur', 'Synthèse vocale')
  await page.getByText(`${providers.url}/openai/v1`).first().waitFor()
  await page.getByRole('listitem').filter({ hasText: `${providers.url}/openai/v1` }).getByText(/kokoro/).waitFor()
  await shot(page, 'settings-server')
  await page.getByRole('button', { name: 'Retirer', exact: true }).click()
  // Asked first: its key goes with it.
  await page.getByRole('dialog', { name: 'Retirer ce serveur ?' }).getByRole('button', { name: 'Retirer', exact: true }).click()
  await does('Mistral', 'Synthèse vocale')
  await page.goto(`${base}/settings/secrets`)
  await page.getByText(/Employé par Voix/).first().waitFor()
  assert.equal(await page.getByText(/Employé par Voix/).count(), 1, 'keys leave with what used them')
  // Where dictation's settings used to be.
  await page.goto(`${base}/settings/dictee`)
  await page.getByRole('tab', { name: 'Fournisseurs', selected: true }).waitFor()
  await page.close()

  // --- Dictation with the other ways to listen --------------------------------------------

  // Mistral writes live too, then corrects the whole once it is over.
  page = await signIn(talk, desktop)
  await page.goto(draft)
  providers.words = ['Corrige ce texte']
  await dictate(page).click()
  await written(page, /^Corrige ce texte$/)
  await recording(page).click()
  await microphoneOff(page)
  assert.equal(await field(page).inputValue(), 'Corrige ce texte.')
  // Sent in a hurry, it leaves as it was said.
  await field(page).fill('')
  await page.route('**/api/stt/correct', () => {})
  providers.words = ['Sans attendre la correction']
  await dictate(page).click()
  await written(page, /^Sans attendre la correction$/)
  await page.keyboard.press('Enter')
  await page.getByText('Je corrige le texte…').waitFor()
  await shot(page, 'dictation-correcting')
  await page.keyboard.press('Enter')
  await page.waitForURL((url) => !url.pathname.endsWith('/new'))
  await until(told, (messages) => messages.some((message) => /Sans attendre la correction/.test(message)))
  await page.unroute('**/api/stt/correct')

  // A server of one's own writes everything at the end, and says so.
  await page.goto(`${base}/settings/voix?section=providers`)
  await pick(page, 'Transcription', /^Autre serveur/)
  await page.getByRole('dialog').getByLabel("Adresse de l'API").fill(`${providers.url}/openai/v1`)
  await page.getByRole('dialog').getByLabel('Modèle de transcription').fill('whisper')
  await page.getByRole('dialog').getByLabel("Clé d'API", { exact: true }).fill(GOOD_KEY)
  await page.keyboard.press('Enter')
  await does('Autre serveur', 'Transcription')
  await page.goto(draft)
  providers.words = ['Tout à la fin']
  await dictate(page).click()
  await recording(page).waitFor()
  assert.equal(await field(page).getAttribute('placeholder'), 'Parle, le texte arrive quand tu arrêtes')
  await delay(1_500)
  assert.equal(await field(page).inputValue(), '')
  await shot(page, 'dictation-recorded')
  await recording(page).click()
  await microphoneOff(page)
  assert.equal(await field(page).inputValue(), 'Tout à la fin.', 'Mistral still corrects')
  await page.goto(`${base}/settings/voix?section=providers`)
  await pick(page, 'Transcription', /^Mistral/)
  await does('Mistral', 'Transcription')
  await page.close()

  // --- Reading in one language, speaking in another ---------------------------------------

  page = await signIn(walk, desktop, 'en')
  await page.goto(`${base}/settings/voix`)
  await pick(page, 'Spoken language', /^Français$/)
  await saved(page, ({ language }) => language === 'fr')
  providers.calls.length = 0
  providers.words = ["Ajoute un bouton de partage à droite du titre de la page s'il te plaît"]
  await page.goto(draft)
  await page.getByRole('button', { name: 'Start voice mode' }).click()
  await state(page, 'Your turn')
  await state(page, 'Speaking')
  assert.equal(calls('realtime').at(-1).body.language, 'fr')
  assert.equal(calls('audio/speech').at(-1).body.voice_id, 'voice_592', 'a French voice')
  await page.getByRole('button', { name: 'End voice mode' }).click()
  await cover(page).waitFor({ state: 'detached' })
  await page.close()

  // --- Google: told how to speak, and few requests a day ------------------------------------

  page = await signIn(walk, desktop)
  await page.goto(`${base}/settings/voix?section=providers`)
  // A day's allowance already used up does not keep its key from being connected.
  providers.limits = ({ body }) => body.response_format?.type === 'audio'
  await pick(page, 'Synthèse vocale', /^Google/)
  const google = page.getByRole('dialog', { name: 'Google' })
  assert.equal(await google.getByRole('link', { name: 'Obtenir une clé Google' }).getAttribute('href'), 'https://aistudio.google.com/apikey')
  await google.getByLabel("Clé d'API", { exact: true }).fill('bad-key')
  await page.keyboard.press('Enter')
  await google.getByText('Le fournisseur a refusé cette clé.').waitFor()
  await google.getByLabel("Clé d'API", { exact: true }).fill(GOOD_KEY)
  await page.keyboard.press('Enter')
  await does('Google', 'Synthèse vocale')
  await pick(page, 'Transcription', /^Google/)
  await does('Google', 'Transcription')
  await shot(page, 'settings-google')

  await page.getByRole('tab', { name: 'Mode vocal' }).click()
  await page.getByRole('button', { name: /^Voix: Digital Assistant 2 \(auto\)/ }).waitFor()
  await model('Modèle de transcription', 'Gemini Transcribe Live 1')
  await row(page, 'Modèle de transcription').getByText('Google', { exact: true }).waitFor()
  assert.equal(await page.getByRole('slider').count(), 0, 'words rather than sliders')
  const listen = (name = 'Écouter avec ces réglages') => page.getByRole('button', { name, exact: true })
  await listen().click()
  await page.getByText(/^La limite du fournisseur est atteinte : .*100 requests per day/).waitFor()
  await shot(page, 'google-limit')
  providers.limits = () => false

  // How to speak is one's own words, kept for this provider, and heard at once.
  const tone = page.getByRole('textbox', { name: 'Ton', exact: true })
  await tone.fill('enjoué, ')
  await saved(page, ({ tones }) => tones.google === 'enjoué,')
  await tone.pressSequentially('un peu pressé')
  assert.equal(await tone.inputValue(), 'enjoué, un peu pressé', 'what is saved leaves the field alone')
  await saved(page, ({ tones }) => tones.google === 'enjoué, un peu pressé')
  providers.calls.length = 0
  await listen().click()
  await page.getByRole('button', { name: 'Arrêter' }).waitFor()
  await listen().waitFor()
  const [said] = spokenByGoogle()
  assert.deepEqual([said.model, said.voice, said.language, said.tone], ['gemini-3.8-flash-lite-tts', 'fr-fr-assistant-2', 'fr-FR', 'enjoué, un peu pressé'])

  // Its voices have no recording: each says a sentence, once however often it is listened to.
  await page.getByRole('button', { name: /^Voix: / }).click()
  const voices = page.getByRole('dialog', { name: 'Voix', exact: true })
  for (let i = 0; i < 2; i++) {
    await voices.getByRole('button', { name: 'Écouter Digital Assistant 3', exact: true }).click()
    await voices.getByRole('button', { name: 'Arrêter' }).waitFor()
    await voices.getByRole('button', { name: 'Écouter Digital Assistant 3', exact: true }).waitFor()
  }
  assert.deepEqual(spokenByGoogle().map(({ voice, language }) => [voice, language]), [['fr-fr-assistant-2', 'fr-FR'], ['fr-fr-assistant-3', 'fr-FR']])
  await shot(page, 'google-voices')

  // There are two thousand, which would hold the page for half a second: only those around the view are drawn.
  const onVoice = async (id) => {
    const [row, whole] = await Promise.all([voices.locator(`[data-choice="${id}"]`), voices].map((element) => element.boundingBox()))
    assert.ok(row.y > whole.y && row.y + row.height < whole.y + whole.height, `${id} is in view`)
    const drawn = await voices.locator('[data-choice]').count()
    assert.ok(drawn < 60, `${drawn} voices drawn`)
  }
  const search = voices.getByRole('textbox')
  await search.press('ArrowDown')
  await onVoice('')
  await page.keyboard.press('ArrowUp')
  assert.equal(await page.evaluate(() => document.activeElement.dataset.choice), 'ja-jp-storyteller-160', 'from the first, up reaches the last')
  await onVoice('ja-jp-storyteller-160')
  // The keyboard keeps its place however far the list goes without it.
  await voices.locator('[data-choice="ja-jp-storyteller-158"]').hover()
  await page.mouse.wheel(0, -100_000)
  await voices.locator('[data-choice="fr-fr-assistant-5"]').waitFor()
  await page.keyboard.press('ArrowUp')
  await onVoice('ja-jp-storyteller-159')
  await search.fill('montreal storyteller 7 femme')
  await onVoice('fr-ca-storyteller-7')
  await search.press('Enter')
  await saved(page, ({ voices: chosen }) => chosen.google === 'fr-ca-storyteller-7')
  await page.getByRole('button', { name: 'Voix: Storyteller 7', exact: true }).click()
  await onVoice('fr-ca-storyteller-7')
  assert.ok(await search.evaluate((field) => field === document.activeElement), 'ready to search')
  await page.keyboard.press('Escape')
  await page.waitForFunction(() => document.activeElement.getAttribute('aria-label') === 'Voix: Storyteller 7')
  // The voice does not change with the model, nor how it speaks.
  await pick(page, 'Modèle de voix', /^Gemini 3\.8 Flash TTS/)
  await until(() => voiceSettings(page), ({ speaking }) => speaking.model === 'gemini-3.8-flash-tts')
  assert.equal(await tone.inputValue(), 'enjoué, un peu pressé')
  await shot(page, 'settings-mode-google')
  // It only says when words are final: the pause is the one asked for, whatever the sentence.
  await page.getByRole('radio', { name: 'Normale' }).click()
  await saved(page, ({ pause }) => pause === 'normal')

  // A walk with Google alone.
  providers.calls.length = 0
  providers.words = ["Ajoute un bouton de partage à droite du titre de la page s'il te plaît", "Attends, supprime aussi les anciennes captures s'il te plaît", 'Oui']
  await page.goto(draft)
  await page.getByRole('button', { name: 'Passer en mode vocal' }).click()
  await state(page, 'À toi')
  await cover(page).getByText(/^Ajoute un bouton de partage(?!.*plaît)/).waitFor()
  await state(page, 'Réponse')
  await shot(page, 'speaking-google')
  const [session] = calls('BidiGenerateContent')
  assert.deepEqual([session.body.model, session.body.inputAudioTranscription.languageCodes], ['models/gemini-transcribe-live-1', ['fr-FR']])
  assert.ok(!calls('BidiGenerateContent').some(({ query }) => Object.keys(query).length > 0), 'its key stays out of addresses')
  await cover(page).getByText('Je peux vider le dossier des anciennes captures.').waitFor({ timeout: 25_000 })
  await state(page, "J'attends ta réponse")
  await cover(page).getByText("C'est fait, le dossier est vide.").waitFor({ timeout: 25_000 })
  await state(page, 'Réponse')
  const passages = spokenByGoogle()
  assert.ok(passages.every(({ voice, tone: asked }) => voice === 'fr-ca-storyteller-7' && asked === 'enjoué, un peu pressé'))
  assert.equal(passages.filter(({ text }) => /Oui ou non/.test(text)).length, 1)
  assert.ok(!passages.some(({ text }) => /Oui ou non/.test(text) && /Je peux vider/.test(text)), 'a question is asked on its own')
  assert.equal(calls('interactions').length, passages.length, 'no sentence is sent a second time')
  await page.getByRole('button', { name: 'Quitter le mode vocal' }).click()
  await cover(page).waitFor({ state: 'detached' })

  // Dictation writes live with it, then corrects, as it has a model for that.
  await page.goto(draft)
  providers.words = ['Avec Google aussi']
  await dictate(page).click()
  await written(page, /^Avec Google/)
  await written(page, /aussi$/)
  await recording(page).click()
  await microphoneOff(page)
  await written(page, /^Avec Google aussi\.$/)
  await page.close()

  page = await signIn(talk, phone)
  for (const section of ['mode', 'providers']) {
    await page.goto(`${base}/settings/voix?section=${section}`)
    await page.getByRole('tab', { selected: true }).waitFor()
    await fits(page, `${section} with Google`)
    await shot(page, `phone-google-${section}`)
  }
  await pick(page, 'Synthèse vocale', /^Edge TTS/)
  await page.getByRole('dialog').getByText(/Microsoft reçoit/).waitFor()
  await fits(page, 'Edge TTS on a phone')
  await shot(page, 'phone-edge')
  await page.keyboard.press('Escape')
  await pick(page, 'Synthèse vocale', /^Mistral/)
  await pick(page, 'Transcription', /^Mistral/)
  await does('Mistral', 'Transcription', 'Synthèse vocale')
  await page.close()

  // --- On a phone -------------------------------------------------------------------------

  page = await signIn(talk, phone)
  await page.goto(draft)
  // One place for the button, from its first press to its last, whatever the others do.
  const place = async (button) => { const { x, width } = await button.boundingBox(); return Math.round(x + width / 2) }
  const idle = await place(dictate(page))
  await shot(page, 'phone-composer')
  providers.words = ['Ajoute un bouton de partage à droite du titre de la page']
  await dictate(page).tap()
  await written(page, /^Ajoute un bouton de partage/)
  assert.equal(await place(recording(page)), idle)
  const sizes = await page.evaluate(() => ['[data-composer-input]', 'mark[data-kind=dictation]'].map((selector) => getComputedStyle(document.querySelector(selector)).fontSize))
  assert.equal(sizes[0], sizes[1], 'the marks lie under their words')
  await fits(page, 'dictation')
  await shot(page, 'phone-dictation')
  await recording(page).tap()
  await microphoneOff(page)
  assert.equal(await place(dictate(page)), idle)
  assert.ok(!await field(page).evaluate((node) => document.activeElement === node), 'no keyboard comes up over the words')
  await shot(page, 'phone-dictated')
  await page.close()

  const quiet = await browserHearing(await microphone('quiet', [120]))
  page = await signIn(quiet, phone)
  for (const section of ['mode', 'providers']) {
    await page.goto(`${base}/settings/voix?section=${section}`)
    await page.getByRole('tab', { selected: true }).waitFor()
    await fits(page, section)
    await shot(page, `phone-settings-${section}`)
  }
  await page.goto(draft)
  await page.getByRole('button', { name: 'Passer en mode vocal' }).click()
  await state(page, 'À toi')
  await fits(page, 'voice mode')
  // Mounted in the dock of the message field, which must not hold it.
  const covers = async (what) => {
    const { x, y, width, height } = await cover(page).boundingBox()
    assert.deepEqual([x, y, width, height].map(Math.round), [0, 0, 390, 844], `${what} covers the screen`)
  }
  await covers('voice mode in a draft')
  await shot(page, 'phone')
  await page.getByRole('button', { name: 'Réglages de la voix' }).click()
  const sheet = page.getByRole('dialog', { name: 'Réglages de la voix' })
  await sheet.waitFor()
  await fits(page, 'the options')
  await shot(page, 'phone-panel')
  // The voices open over the sheet, and close back to it.
  await sheet.getByRole('button', { name: /^Voix: / }).click()
  await page.getByRole('dialog', { name: 'Voix', exact: true }).locator('[data-choice=voice_592]').click()
  await sheet.getByRole('button', { name: 'Voix: Marie', exact: true }).waitFor()
  await sheet.getByRole('button', { name: 'Fermer' }).click()
  await sheet.waitFor({ state: 'detached' })
  await state(page, 'À toi')
  // The pocket lock lets go only under a held finger.
  await page.getByRole('button', { name: /^Mode poche/ }).click()
  const lock = page.locator('[data-voice=pocket]')
  await lock.waitFor()
  await shot(page, 'pocket')
  await lock.click()
  assert.ok(await lock.isVisible(), 'a tap does not unlock')
  await lock.dispatchEvent('pointerdown')
  await lock.waitFor({ state: 'detached' })
  await cover(page).waitFor()
  await page.getByRole('button', { name: 'Quitter le mode vocal' }).click()
  await cover(page).waitFor({ state: 'detached' })

  // Over a thread, then folded into a strip that leaves the message field in reach.
  const conversations = await (await page.request.get(`${base}/api/conversations`)).json()
  const quietThread = conversations.find(({ title }) => title === 'Release notes for v0.9')
  await page.goto(`${base}/p/${project.id}/c/${quietThread.id}`)
  await page.getByRole('button', { name: 'Passer en mode vocal' }).click()
  await state(page, 'À toi')
  await covers('voice mode in a conversation')
  await shot(page, 'phone-conversation')
  await page.getByRole('button', { name: 'Voir le fil' }).click()
  const folded = page.locator('[data-voice=strip]')
  await folded.waitFor()
  const [stripBox, lineBox] = [await folded.boundingBox(), await page.locator('[data-session-line]').boundingBox()]
  assert.ok(stripBox.y + stripBox.height <= lineBox.y + 1, 'the strip stands above the session line')
  await fits(page, 'the strip')
  await shot(page, 'phone-strip')
  await folded.getByRole('button', { name: 'Revenir en plein écran' }).click()
  await covers('voice mode opened again')

  assert.deepEqual(errors, [])
  console.log(`Voice checks passed. Screenshots: ${shots}`)
} finally {
  for (const browser of browsers) await browser.close()
  for (const child of processes) child.kill('SIGTERM')
  await providers?.close()
  await delay(300)
  await rm(data, { recursive: true, force: true })
}
