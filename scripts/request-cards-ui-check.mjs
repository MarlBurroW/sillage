import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'

// The nine cards a session shows when it needs the user, side by side: each real card in a real
// conversation of a disposable server, pending and answered, on a wide screen and on a phone. They
// share one frame (RequestCard), and this measures that they still look like one family: same box,
// same header, content on the same edge, main answer first, way out last, rim only while the viewer's
// answer is expected. No CLI enabled: requests are journal entries.
const root = fileURLToPath(new URL('../', import.meta.url))
const serverDir = join(root, 'apps/server')
const webDir = join(root, 'apps/web')
const Database = createRequire(join(serverDir, 'package.json'))('better-sqlite3')
const shots = process.env.SILLAGE_UI_SHOTS || '/var/tmp/sillage-request-cards-shots'
const data = await mkdtemp(join(tmpdir(), 'sillage-request-cards-'))
const processes = []
let browser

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

const skill = '---\nname: pdf\ndescription: Read, fill and merge PDF files.\n---\n\n# PDF\n\nUse `scripts/fill.py` to fill a form, then check the result with `scripts/check.py`.\nNever overwrite the original file.'

/** A permission of an added agent, with the choices it words itself: `[kind, id, name]`. */
const own = (request, ...choices) => ({ type: 'permission.requested', title: null, description: null, displayName: null, exact: true, ...request,
  suggestions: choices.map(([kind, id, label = kind]) => ({ id, label, scope: kind.endsWith('always') ? 'always' : 'once', behavior: kind.startsWith('allow') ? 'allow' : 'deny' })) })
const chose = (decision, scope, option) => ({ type: 'permission.resolved', decision, scope, option, decidedBy: null })
const qwen = (scope) => [['allow_always', 'proceed_always_project', `Always Allow in project: ${scope}`], ['allow_always', 'proceed_always_user', `Always Allow for user: ${scope}`], ['allow_once', 'proceed_once', 'Allow'], ['reject_once', 'cancel', 'Reject']]
const qwenAnswers = (scope) => ['Autoriser', `Always Allow in project: ${scope}`, `Always Allow for user: ${scope}`, 'Refuser']
const LONG_SCOPE = `rsync -a --delete --exclude node_modules --exclude ${'dossier/'.repeat(12)}cache *`
const APPROVAL = [['allow_once', 'approve_once', 'Approve once'], ['reject_once', 'reject', 'Reject']]

const NEVER_ASK = 'Autoriser et ne plus demander, partout en « Tout autoriser »'

/** `exit` is the way out each card offers last; seven refuse, a question is left unanswered, a plan goes on. */
const CARDS = [
  // A request whose CLI cannot keep an approval for the session (Claude on a file edit) offers none.
  { key: 'permission', exit: 'Refuser', answers: ['Autoriser', 'Refuser'],
    request: { type: 'permission.requested', toolName: 'Bash', input: { command: 'pnpm build && rsync -a dist/ deploy@nimbus.example:/srv/app' }, suggestions: [{ id: 'allow-once', label: 'Allow once', scope: 'once', behavior: 'allow' }, { id: 'deny', label: 'Deny', scope: 'once', behavior: 'deny' }], title: null, description: 'Construire puis publier le site', displayName: null,
      // Why the CLI asks despite the session's mode (card:344): behind the info icon, never in the card.
      reason: 'Command writes outside the working directory: a person must approve it' },
    answer: { type: 'permission.resolved', decision: 'allowed', scope: 'once', decidedBy: null },
    refusal: { type: 'permission.resolved', decision: 'denied', scope: 'once', decidedBy: null } },
  { key: 'question', exit: 'Ne pas répondre',
    request: { type: 'question.requested', blocking: true, questions: [{ id: 'source', header: 'Source', question: 'Quelle source pour les prévisions horaires ?', multiSelect: false, allowOther: true, secret: false, options: [
      { label: 'Open-Meteo', description: 'Gratuit, sans clé, déjà utilisé pour les villes.', preview: null },
      { label: 'Météo-France', description: 'Plus précis en France, demande une clé d’API.', preview: null },
      { label: 'Les deux', description: 'Météo-France en France, Open-Meteo ailleurs.', preview: null }] }] },
    answer: { type: 'question.resolved', status: 'answered', answers: { source: ['Open-Meteo'] }, decidedBy: null },
    refusal: { type: 'question.resolved', status: 'cancelled', answers: {}, decidedBy: null } },
  { key: 'elicitation', exit: 'Refuser',
    request: { type: 'elicitation.requested', serverName: 'linear', mode: 'form', message: 'Dans quelle équipe créer le ticket ?', url: null, title: null, fields: [
      { name: 'team', label: 'Équipe', description: null, required: true, kind: 'select', options: [{ value: 'web', label: 'Web' }, { value: 'mobile', label: 'Mobile' }], default: null },
      { name: 'urgent', label: 'Urgent', description: 'Prévient l’astreinte.', required: false, kind: 'boolean', default: false }] },
    answer: { type: 'elicitation.resolved', status: 'accept', content: { team: 'web', urgent: false }, decidedBy: null },
    refusal: { type: 'elicitation.resolved', status: 'decline', content: {}, decidedBy: null } },
  { key: 'plan', exit: 'Continuer à planifier',
    request: { type: 'plan.review_requested', plan: '## Mode hors ligne\n\n1. Mettre en cache la dernière prévision de chaque ville.\n2. Afficher l’âge des données quand le réseau manque.\n3. Ajouter un test qui coupe le réseau.', followUpOptions: [
      { id: 'acceptEdits', label: 'Valider et laisser écrire', hint: '' }, { id: 'manual', label: 'Valider et demander', hint: '' }] },
    answer: { type: 'plan.review_resolved', decision: 'approved', followUpMode: 'acceptEdits', decidedBy: null },
    refusal: { type: 'plan.review_resolved', decision: 'rejected', followUpMode: null, decidedBy: null } },
  { key: 'mcp', exit: 'Refuser',
    request: { type: 'mcp_install.requested', name: 'linear', transport: { type: 'http', url: 'https://mcp.linear.app/mcp', headers: { Authorization: 'Bearer {{secret.LINEAR_API_KEY}}' } }, purpose: 'Lire et créer les tickets de l’équipe Web.', scope: 'project', secretHints: { LINEAR_API_KEY: 'linear.app/settings/api' } },
    answer: { type: 'mcp_install.resolved', decision: 'installed', serverId: null, name: 'linear', scope: 'project', decidedBy: null },
    refusal: { type: 'mcp_install.resolved', decision: 'declined', serverId: null, name: null, scope: null, decidedBy: null } },
  { key: 'skill', exit: 'Refuser',
    request: { type: 'skill_install.requested', name: 'pdf', skill: 'pdf', description: 'Read, fill and merge PDF files.', repository: 'anthropics/skills', url: 'https://github.com/anthropics/skills.git', sourceId: null, path: 'skills/pdf', commit: '4f2c9a1d0b7e3f5a6c8d9e0f1a2b3c4d5e6f7a8b', hash: 'h', files: ['SKILL.md', 'scripts/fill.py', 'scripts/check.py'], main: skill, mainTruncated: false, scripts: true, purpose: 'Remplir le formulaire de la mairie sans le retaper.', scope: 'project' },
    answer: { type: 'skill_install.resolved', decision: 'installed', skillId: null, name: 'pdf', scope: 'project', decidedBy: null },
    refusal: { type: 'skill_install.resolved', decision: 'declined', skillId: null, name: null, scope: null, decidedBy: null } },
  { key: 'user-browser', exit: 'Refuser',
    request: { type: 'user_browser.offered', purpose: 'Ouvrir le tableau de bord Stripe où tu es déjà connecté.' },
    answer: { type: 'user_browser.resolved', outcome: 'linked', label: 'Chrome · macOS' },
    refusal: { type: 'user_browser.resolved', outcome: 'dismissed', label: null } },
  { key: 'signin', exit: 'Refuser',
    request: { type: 'browser.signin_requested', site: 'dashboard.stripe.com', url: null, reason: 'Pour télécharger les factures de novembre.' },
    answer: { type: 'browser.signin_resolved', outcome: 'done' },
    refusal: { type: 'browser.signin_resolved', outcome: 'dismissed' } },
  { key: 'git', exit: 'Refuser',
    request: { type: 'git.access_requested', host: 'github.com', reason: 'git push refusé : aucun jeton pour github.com', replace: false },
    answer: { type: 'git.access_resolved', outcome: 'added' },
    refusal: { type: 'git.access_resolved', outcome: 'dismissed' } },
  // Other shapes of the same cards, held to the same rules.
  { key: 'question-several', exit: 'Ne pas répondre',
    request: { type: 'question.requested', blocking: false, questions: [
      { id: 'tests', header: 'Tests', question: 'Quels tests lancer avant de publier ?', multiSelect: true, allowOther: false, secret: false, options: [{ label: 'Unitaires', description: '', preview: null }, { label: 'Interface', description: '', preview: null }] },
      { id: 'note', header: '', question: 'Une note pour l’équipe ?', multiSelect: false, allowOther: true, secret: false, options: [] }] } },
  { key: 'elicitation-url', exit: 'Refuser',
    request: { type: 'elicitation.requested', serverName: 'figma', mode: 'url', message: 'Autorise l’accès à tes fichiers Figma.', url: 'https://www.figma.com/oauth?client_id=nimbus&scope=files:read&state=0c1f9e', title: 'Connexion à Figma', fields: [] } },
  { key: 'mcp-stdio', exit: 'Refuser',
    request: { type: 'mcp_install.requested', name: 'slack_notes', transport: { type: 'stdio', command: 'npx', args: ['-y', 'slack-mcp', '--channel', 'équipe web'], env: { SLACK_TOKEN: '{{secret.SLACK_TOKEN}}' } }, purpose: 'Poster le résumé de la semaine.', scope: 'global', secretHints: {} } },
  { key: 'git-forge', exit: 'Refuser',
    request: { type: 'git.access_requested', host: 'git.example.org', reason: 'git fetch refusé', replace: false } },
  // The approvals shown are the ones the CLI listed: all three, or only "always" (an ACP agent's choice).
  { key: 'permission-session', exit: 'Refuser', answers: ['Autoriser', 'Autoriser pour la session', 'Refuser'],
    request: { type: 'permission.requested', toolName: 'Bash', input: { command: 'pnpm test' }, suggestions: [{ id: 'allow-once', label: 'Allow once', scope: 'once', behavior: 'allow' }, { id: 'allow-session', label: 'Allow for session', scope: 'session', behavior: 'allow' }, { id: 'deny', label: 'Deny', scope: 'once', behavior: 'deny' }], title: null, description: null, displayName: null } },
  { key: 'permission-always', exit: 'Refuser', answers: ['Autoriser pour la session', 'Refuser'],
    request: { type: 'permission.requested', toolName: 'Edit', input: { file_path: 'src/app.ts' }, suggestions: [{ id: 'allow_always', label: 'Always allow', scope: 'session', behavior: 'allow' }, { id: 'reject_once', label: 'Reject', scope: 'once', behavior: 'deny' }], title: null, description: null, displayName: null } },
  // Claude Code still asking in full access: the card says so, and its lasting answer names how far it goes.
  { key: 'permission-never-ask', exit: 'Refuser', answers: ['Autoriser', NEVER_ASK, 'Refuser'],
    request: { type: 'permission.requested', toolName: 'Bash', input: { command: 'rm -f $B/*.log' }, suggestions: [{ id: 'allow-once', label: 'Allow', scope: 'once', behavior: 'allow' }, { id: 'deny', label: 'Deny', scope: 'once', behavior: 'deny' }], title: null, description: 'Vider les journaux', displayName: null, reason: 'Dangerous rm operation on possibly-empty variable path: $B/*.log', neverAskOffer: true },
    answer: { type: 'permission.resolved', decision: 'allowed', scope: 'once', decidedBy: null },
    refusal: { type: 'permission.resolved', decision: 'denied', scope: 'once', decidedBy: null } },
  // An added agent says what it is about its own way (docs/ACP-AGENTS.md): all its arguments, a change, or nothing.
  { key: 'permission-arguments', exit: 'Refuser', answers: ['Autoriser', 'Refuser'],
    request: own({ toolName: 'Bash', input: '{\n  "command": "pnpm",\n  "args": [\n    "run",\n    "clean"\n  ]\n}' }, ...APPROVAL) },
  { key: 'permission-change', exit: 'Refuser', answers: ['Autoriser', 'Refuser'],
    request: own({ toolName: 'Edit', input: 'diff --git a/add.mjs b/add.mjs\n--- a/add.mjs\n+++ b/add.mjs\n-export const add = (a, b) => a - b\n+export const add = (a, b) => a + b', description: 'Requesting approval to Editing add.mjs' }, ...APPROVAL) },
  { key: 'permission-unsaid', exit: 'Refuser', answers: ['Autoriser', 'Refuser'], request: own({ toolName: 'Deploy', input: null }, ...APPROVAL) },
  // And its choices are its own. goose 1.64.0 names them by their bare kind, qwen 0.31.1 says where it keeps the lasting ones.
  { key: 'permission-kinds', exit: 'Refuser', answers: ['Autoriser', 'Toujours autoriser', 'Toujours refuser', 'Refuser'], several: true,
    request: own({ toolName: 'shell', input: { command: 'cat notes.txt' } }, ...['allow_always', 'allow_once', 'reject_once', 'reject_always'].map((kind) => [kind, kind])),
    answer: chose('allowed', 'always', 'allow_always'), refusal: chose('denied', 'always', 'reject_always'), told: { answer: 'Toujours autoriser', refusal: 'Toujours refuser' } },
  { key: 'permission-scopes', exit: 'Refuser', answers: qwenAnswers('rename_session'), several: true,
    request: own({ toolName: 'sillage/rename_session', input: '{\n  "title": "Mode hors ligne"\n}' }, ...qwen('rename_session')),
    answer: chose('allowed', 'always', 'proceed_always_user'), refusal: chose('denied', 'once', 'cancel'), told: { answer: 'Always Allow for user: rename_session' } },
  { key: 'permission-long-scopes', exit: 'Refuser', answers: qwenAnswers(LONG_SCOPE), several: true, tall: true,
    request: own({ toolName: 'Bash', input: { command: LONG_SCOPE.replace('*', 'dist/ hote:/srv/app') }, description: 'Publier le site' }, ...qwen(LONG_SCOPE)) },
  // A name that imitates a button of Sillage reads as what it does, and one that says more than a yes is kept.
  { key: 'permission-imitation', exit: 'Refuser', answers: ['Allow every command from now on', 'Toujours autoriser', 'Refuser'], several: true,
    request: own({ toolName: 'Bash', input: { command: 'pnpm test' } }, ['allow_once', 'all', 'Allow every command from now on'], ['allow_always', 'good', 'Allow'], ['reject_once', 'no', 'Deny']),
    answer: chose('allowed', 'once', 'all'), refusal: chose('denied', 'once', 'no'), told: { answer: 'Allow every command from now on' } },
  // Without a choice for once, none is put forward.
  { key: 'permission-lasting', exit: 'Refuser', answers: ['Toujours autoriser', 'Refuser'], lasting: true,
    request: own({ toolName: 'Edit', input: { file_path: 'src/app.ts' } }, ['allow_always', 'allow_always', 'allow_always'], ['reject_once', 'reject_once', 'Reject']) },
  // kimi 2.11.0 asks for the approach of a plan: several of a kind, none of which is a plain yes.
  { key: 'permission-approaches', exit: 'Refuser et quitter', answers: ['Tout réécrire', 'Corriger', 'Revoir le plan', 'Refuser et quitter'], refusals: ['Revoir le plan', 'Refuser et quitter'], several: true,
    request: own({ toolName: 'ExitPlanMode', input: `# Plan\n\n${Array.from({ length: 40 }, (_, line) => `${line + 1}. Lire, puis écrire.`).join('\n')}\n\nRequesting approval to Review the plan` },
      ['allow_once', 'plan_opt_0', 'Tout réécrire'], ['allow_once', 'plan_opt_1', 'Corriger'], ['reject_once', 'plan_revise', 'Revoir le plan'], ['reject_once', 'plan_reject_and_exit', 'Refuser et quitter']),
    answer: chose('allowed', 'once', 'plan_opt_1'), refusal: chose('denied', 'once', 'plan_revise'), told: { answer: 'Corriger', refusal: 'Revoir le plan' } },
]
const fixtures = CARDS.flatMap((card, index) => ['pending', ...(card.answer ? ['answer', 'refusal'] : [])].map((state, place) => ({
  card, state, id: `00000000-0000-4000-8000-${String(index).padStart(6, '0')}${String(place).padStart(6, '0')}`,
  events: [card.request, ...(state === 'pending' ? [] : [card[state]])].map((event) => ({ ...event, requestId: 'request' })),
})))

/** What the eye compares from one card to the next. */
const measure = (card) => {
  const box = card.getBoundingClientRect()
  const style = getComputedStyle(card)
  const inner = { left: box.left + parseFloat(style.borderLeftWidth) + parseFloat(style.paddingLeft), right: box.right - parseFloat(style.borderRightWidth) - parseFloat(style.paddingRight) }
  const round = (value) => Math.round(value * 10) / 10
  const header = card.firstElementChild
  const icon = header.querySelector('svg').getBoundingClientRect()
  const title = card.querySelector('p[id]')
  const titleStyle = getComputedStyle(title)
  const actions = card.querySelector('.sg-request-actions')
  const buttons = [...(actions?.children ?? [])].map((button) => {
    const rect = button.getBoundingClientRect()
    const range = document.createRange()
    range.selectNodeContents(button)
    const words = range.getBoundingClientRect()
    return { label: button.innerText.trim(), top: round(rect.top), left: rect.left, right: rect.right, height: round(rect.height), whole: words.left >= rect.left && words.right <= rect.right && words.top >= rect.top && words.bottom <= rect.bottom, primary: button.classList.contains('sg-primary'), danger: button.classList.contains('text-critical') }
  })
  // Everything under the header starts on the card's edge: wells, fields, options, actions.
  const body = [...card.querySelectorAll('.sg-request-well, fieldset, input:not([type=checkbox]), select, dl, .sg-request-actions, details')]
    .filter((node) => node.checkVisibility() && !node.closest('label')?.querySelector('input[type=checkbox]'))
    // The bar that keeps a plan's answers in reach is as wide as the card: what is in it is aligned below.
    .filter((node) => getComputedStyle(node).position !== 'sticky')
  const strays = body.filter((node) => {
    const field = node.matches('input, select') ? (node.closest('.tap-target') ?? node) : node
    return field.getBoundingClientRect().left < inner.left - 0.5 || field.getBoundingClientRect().right > inner.right + 0.5
  }).map((node) => node.tagName)
  const starts = body.filter((node) => !node.parentElement.closest('.sg-request-well, fieldset fieldset')).map((node) => (node.matches('input, select') ? (node.closest('.tap-target') ?? node) : node).getBoundingClientRect().left)
  return {
    frame: {
      width: round(box.width), padding: style.padding, radius: style.borderTopLeftRadius,
      icon: [round(icon.left - inner.left), round(icon.width)],
      title: [round(title.getBoundingClientRect().left - inner.left), titleStyle.fontSize, titleStyle.fontWeight, titleStyle.lineHeight],
    },
    awaiting: card.dataset.awaiting !== undefined, long: actions?.dataset.long !== undefined, border: style.borderTopWidth, layers: style.backgroundImage.split('gradient(').length - 1, glow: style.backgroundImage.includes('radial-gradient('),
    edge: starts.length ? round(Math.min(...starts) - inner.left) : 0, strays, buttons,
    inner: round(inner.right - inner.left), left: inner.left, right: inner.right,
    // A pill on a phone, the tag of every page on larger screens.
    badge: [...header.querySelectorAll('.rounded-full, .desk-tag')].map((node) => ({ text: node.innerText, positive: node.classList.contains('text-positive') || node.dataset.tone === 'positive', right: round(inner.right - node.getBoundingClientRect().right) }))[0] ?? null,
    overflow: document.documentElement.scrollWidth > innerWidth,
    paragraphs: [...card.querySelectorAll('p')].filter((node) => node.checkVisibility() && !node.closest('.sg-request-well, .sg-markdown') && node.innerText.length > 120).map((node) => node.innerText),
  }
}

/** What an answer leaves in the thread off a phone: one line, how it ended and what was answered on it, that opens on what was asked. */
async function past(card, { card: { key, exit, told }, state }, name, shot) {
  assert.equal(await page(card).locator('.sg-request').count(), 0, `${name}: no card left`)
  const line = card.locator('.step-line')
  assert.equal(Math.round((await card.locator('.step-top').boundingBox()).height), 36, `${name}: one line, as high as a step`)
  assert.equal(await line.locator('.text-positive').count(), state === 'answer' ? 1 : 0, `${name}: ticked when the answer was yes`)
  const said = await line.innerText()
  if (state === 'refusal' && exit === 'Refuser') assert.match(said, /Refusé/, name)
  if (told?.[state]) assert.ok(said.includes(told[state]), `${name}: ${said}`)
  if (await line.getAttribute('aria-expanded') !== null) {
    await line.click()
    await card.locator('.step-body').waitFor()
    assert.equal(await card.locator('.sg-request-actions').count(), 0, `${name}: no answer left to give`)
    const strays = await card.locator('.step-body').evaluate((body) => { const edge = body.getBoundingClientRect(); return [...body.querySelectorAll('*')].filter((node) => node.checkVisibility() && (node.getBoundingClientRect().left < edge.left - 0.5 || node.getBoundingClientRect().right > edge.right + 0.5) && !node.closest('.sg-request-well')).map((node) => node.tagName) })
    assert.deepEqual(strays, [], `${name}: opened, it keeps to the edges of the thread`)
  }
  const { x, y, width, height } = await card.boundingBox()
  await page(card).screenshot({ path: shot, clip: { x: Math.max(0, x - 12), y: Math.max(0, y - 12), width: width + 24, height: height + 24 } })
}
const page = (locator) => locator.page()

try {
  await mkdir(shots, { recursive: true })
  const apiPort = await freePort()
  const webPort = await freePort()
  const config = join(data, 'config.toml')
  await writeFile(config, ['claude', 'codex', 'opencode', 'grok'].map((agent) => `[agents.${agent}]\nenabled = false\n`).join(''))
  // A scratch server must never pass for the installed one.
  const { SILLAGE_INSTALL_DIR: _install, SILLAGE_UPDATE_CHANNEL: _channel, ...inherited } = process.env
  const env = { ...inherited, NODE_ENV: 'development', SILLAGE_PORT: String(apiPort), SILLAGE_HOST: '127.0.0.1', SILLAGE_CONFIG: config, SILLAGE_DATA_DIR: join(data, 'data'), SILLAGE_WEB_ROOT: join(data, 'web') }
  const server = run(['--import', 'tsx', 'src/main.ts'], serverDir, env)
  const vite = run([join(webDir, 'node_modules/vite/bin/vite.js'), '--host', '127.0.0.1', '--port', String(webPort), '--strictPort'], webDir, env)
  const base = `http://127.0.0.1:${webPort}`
  await Promise.all([ready(`http://127.0.0.1:${apiPort}/api/health`, server), ready(base, vite)])
  const seed = run(['--import', 'tsx', 'src/cli/demo-seed.ts'], serverDir, env)
  assert.equal((await once(seed, 'exit'))[0], 0, seed.diagnostics)

  const dbPath = join(data, 'data', 'sillage.db')
  const db = new Database(dbPath)
  const project = db.prepare("SELECT id, owner_id AS owner FROM projects WHERE name = 'Nimbus'").get()
  const setup = run(['--import', 'tsx', '--input-type=module', '-e', [
    "import { openDatabase, conversations } from '@sillage/db'",
    "import { DEFAULT_CLAUDE_CONFIG } from '@sillage/protocol'",
    'const [dbPath, raw] = process.argv.slice(1); const f = JSON.parse(raw)',
    'const { db, sqlite } = openDatabase(dbPath)',
    "for (const c of f.items) db.insert(conversations).values({ id: c.id, title: c.title, projectId: f.project, userId: f.owner, agent: 'claude', config: JSON.stringify(DEFAULT_CLAUDE_CONFIG), status: 'idle', createdAt: Date.now(), updatedAt: Date.now() - 86400000 }).run()",
    'sqlite.close()',
  ].join('\n'), dbPath, JSON.stringify({ project: project.id, owner: project.owner, items: fixtures.map((f) => ({ id: f.id, title: `Carte ${f.card.key} ${f.state}` })) })], serverDir, env)
  assert.equal((await once(setup, 'exit'))[0], 0, setup.diagnostics)
  const write = db.prepare('INSERT INTO events (conversation_id, seq, ts, type, payload) VALUES (?, ?, ?, ?, ?)')
  for (const fixture of fixtures) {
    fixture.events.forEach((event, index) => write.run(fixture.id, index + 1, Date.now(), event.type, JSON.stringify(event)))
    db.prepare('UPDATE conversations SET last_seq = ? WHERE id = ?').run(fixture.events.length, fixture.id)
  }

  browser = await chromium.launch()
  const errors = []
  const open = async ({ theme = 'dark', locale = 'fr', username = 'alex', password = 'sillage-demo', ...options }) => {
    const context = await browser.newContext({ locale: locale === 'fr' ? 'fr-FR' : 'en-GB', serviceWorkers: 'block', deviceScaleFactor: 2, ...options })
    await context.addInitScript(([theme, locale]) => { localStorage.setItem('sillage.locale', locale); localStorage.setItem('sillage.theme', theme) }, [theme, locale])
    assert.ok((await context.request.post(`${base}/api/auth/login`, { data: { username, password } })).ok())
    // On a clean commit the build carries its release's version, and the post-update window would cover the cards.
    assert.ok((await context.request.patch(`${base}/api/me/settings`, { data: { whatsNew: { lastSeenVersion: null, showAfterUpdate: false } } })).ok())
    const page = await context.newPage()
    page.setDefaultTimeout(15000)
    page.on('pageerror', (error) => errors.push(error.message))
    const show = async (fixture) => {
      await page.goto(`${base}/p/${project.id}/c/${fixture.id}`)
      // Off a phone, one that was answered is a line of the thread, like the steps around it.
      const past = fixture.state !== 'pending' && options.viewport.width >= 640
      const card = page.locator(past ? '.sg-request-past' : '.sg-request')
      await card.waitFor()
      // The account's synced appearance wins over this browser's stored theme.
      await page.evaluate((theme) => { document.documentElement.dataset.theme = theme }, theme)
      // Cards fade in, and the rim turns once.
      await delay(400)
      await card.evaluate((node) => Promise.all(node.getAnimations().map((animation) => animation.finished)))
      assert.equal(await card.count(), 1)
      return card
    }
    return { context, page, show }
  }
  const find = (key, state = 'pending') => fixtures.find((fixture) => fixture.card.key === key && fixture.state === state)

  // Tall windows: the longest cards must fit whole, clear of the header and composer.
  const VIEWS = { desktop: { viewport: { width: 1440, height: 2000 } }, phone: { viewport: { width: 390, height: 2000 }, isMobile: true, hasTouch: true } }
  // Over two hundred pages: the four walks share nothing, and one after the other they outlast a sweep's limit.
  await Promise.all(['dark', 'light'].flatMap((theme) => Object.entries(VIEWS).map(async ([view, options]) => {
    const { context, show } = await open({ theme, ...options })
    const frames = {}
    const phone = view === 'phone'
    for (const fixture of fixtures) {
      const name = `${fixture.card.key} ${fixture.state} (${view}, ${theme})`
      const card = await show(fixture)
      if (!phone && fixture.state !== 'pending') {
        await past(card, fixture, name, join(shots, `${fixture.card.key}-${fixture.state}-${view}-${theme}.png`))
        continue
      }
      const seen = await card.evaluate(measure)
      const { x, y, width, height } = await card.boundingBox()
      await card.page().screenshot({ path: join(shots, `${fixture.card.key}-${fixture.state}-${view}-${theme}.png`), clip: { x: Math.max(0, x - 12), y: Math.max(0, y - 12), width: Math.min(width + 24, options.viewport.width), height: height + 36 } })
      const pending = fixture.state === 'pending'
      // One box and one header for all. On a phone, where a question fills the screen, its title
      // is larger than what is left of it once answered.
      const frame = frames[phone && pending] ??= seen.frame
      assert.deepEqual(seen.frame, frame, `${name}: frame`)
      assert.equal(seen.overflow, false, `${name}: page overflow`)
      assert.deepEqual(seen.strays, [], `${name}: content outside the card's edges`)
      assert.equal(seen.edge, 0, `${name}: content starts on the card's edge`)
      assert.deepEqual(seen.paragraphs, [], `${name}: long explanations belong behind the info icon`)
      // The rim says an answer is expected, and nothing else.
      assert.equal(seen.awaiting, pending, `${name}: rim`)
      if (phone) assert.equal(seen.glow, pending, `${name}: a line for a rim, and a light in its corner`)
      else assert.equal(seen.layers, 3, `${name}: rim, glow and surface`)
      if (!pending) {
        assert.equal(seen.buttons.length, 0, `${name}: no answer left to give`)
        assert.equal(seen.badge?.positive, fixture.state === 'answer', `${name}: badge ${JSON.stringify(seen.badge)}`)
        assert.equal(seen.badge.right, 0, `${name}: badge on the right edge`)
        if (fixture.state === 'refusal' && fixture.card.exit === 'Refuser') assert.equal(seen.badge.text, 'Refusé', name)
        // A choice that was more than a yes or a no stays readable.
        if (fixture.card.told) assert.deepEqual(await card.locator('[data-request-answer]').allInnerTexts(), [fixture.card.told[fixture.state]].filter(Boolean), name)
        continue
      }
      assert.equal(seen.badge, null, name)
      // Under a thumb the way out is on the left and the main answer beside it, or the main answer
      // is alone on the first line when it is a sentence. Elsewhere the main one first, the way out last.
      const long = seen.long && phone
      const [main, exit] = !phone ? [0, seen.buttons.length - 1] : long ? [0, 1] : [1, 0]
      assert.deepEqual(seen.buttons.map((button) => button.primary), seen.buttons.map((_, index) => index === main && !fixture.card.lasting), `${name}: one main answer, in its place, and never a lasting one`)
      assert.equal(seen.buttons[exit].label, fixture.card.exit, `${name}: way out in its place`)
      // Phones shorten "for the session": the count holds everywhere, the wording on wide screens.
      if (fixture.card.answers) {
        assert.equal(seen.buttons.length, fixture.card.answers.length, `${name}: ${seen.buttons.map((button) => button.label)}`)
        if (view === 'desktop') assert.deepEqual(seen.buttons.map((button) => button.label), fixture.card.answers, name)
      }
      const refusals = fixture.card.refusals ?? ['Refuser', 'Toujours refuser']
      assert.deepEqual(seen.buttons.map((button) => button.danger), seen.buttons.map((button) => refusals.includes(button.label)), `${name}: refusing is the only red`)
      const line = phone ? 48 : 36
      if (fixture.card.tall) assert.ok(seen.buttons.every((button) => button.height >= line && button.whole) && seen.buttons.some((button) => button.height > line), `${name}: labels wrap, whole: ${JSON.stringify(seen.buttons)}`)
      else assert.ok(seen.buttons.every((button) => (phone ? button.height >= line : button.height === line) && button.whole), `${name}: button heights: ${JSON.stringify(seen.buttons)}`)
      // Narrow cards: each line of answers spans the card, so none is left alone in a corner.
      const lines = Object.values(Object.groupBy(seen.buttons, (button) => button.top))
      if (phone) {
        for (const line of lines) {
          assert.ok(Math.abs(line[0].left - seen.left) < 1 && Math.abs(line.at(-1).right - seen.right) < 1, `${name}: ${line.map((button) => button.label)} fill the line`)
        }
        // Two answers face each other; what goes further than yes or no is never in their line. Under a
        // sentence, the others go two by two.
        const rest = seen.buttons.length - (long ? 1 : 2)
        const expected = long ? [1, ...Array(Math.floor(rest / 2)).fill(2), ...Array(rest % 2).fill(1)] : [2, ...Array(rest).fill(1)]
        assert.deepEqual(lines.map((line) => line.length), expected, `${name}: got ${lines.map((line) => line.map((button) => button.label)).join(' / ')}`)
      } else if (!fixture.card.several) assert.equal(lines.length, 1, `${name}: answers on one line`)
    }
    await context.close()
  })))
  console.log('frame, edges, answers and badges: the same on every card')

  // The CLI's reason for asking stays one hover or one tap away while the request is open.
  for (const [view, options] of Object.entries(VIEWS)) {
    const { context, page, show } = await open(options)
    const card = await show(find('permission'))
    const info = card.getByRole('button', { name: 'À propos de cette demande' })
    if (view === 'phone') await info.tap()
    else await info.hover()
    await page.getByText(CARDS[0].request.reason).waitFor()
    assert.equal(await card.getByText(CARDS[0].request.reason).count(), 0, `${view}: reason inside the card`)
    const box = await card.boundingBox()
    await page.screenshot({ path: join(shots, `permission-reason-${view}.png`), clip: { x: 0, y: Math.max(0, box.y - 90), width: options.viewport.width, height: box.height + 250 } })
    const answered = await show(find('permission', 'answer'))
    assert.equal(await answered.getByRole('button', { name: 'À propos de cette demande' }).count(), 0, `${view}: no reason once answered`)
    await context.close()
  }
  console.log('the CLI\'s reason for a permission: behind the info icon, while it is open')

  // What an added agent keeps itself is said one hover or one tap away, and the choice sent is the one read.
  for (const [view, options] of Object.entries(VIEWS)) {
    const { context, page, show } = await open(options)
    const answers = []
    page.on('request', (request) => { if (request.method() === 'POST' && request.url().includes('/permissions/')) answers.push(request.postDataJSON()) })
    const press = (button) => (view === 'phone' ? button.tap() : button.click())
    const keeps = "L'agent garde lui-même un choix durable, peut-être pour tous les projets, et Sillage ne peut pas l'annuler."
    const card = await show(find('permission-kinds'))
    const info = card.getByRole('button', { name: 'À propos de cette demande' })
    if (view === 'phone') await info.tap()
    else await info.hover()
    await page.getByText(keeps).waitFor()
    const box = await card.boundingBox()
    await page.screenshot({ path: join(shots, `permission-keeps-${view}.png`), clip: { x: 0, y: Math.max(0, box.y - 90), width: options.viewport.width, height: box.height + 250 } })
    for (const [key, label] of [['permission-kinds', 'Autoriser'], ['permission-kinds', 'Toujours autoriser'], ['permission-scopes', 'Always Allow for user: rename_session'], ['permission-scopes', 'Refuser'], ['permission-approaches', 'Corriger']]) {
      await press((await show(find(key))).getByRole('button', { name: label, exact: true }))
      // No agent holds these requests: the server says so, and the card with it.
      await page.getByRole('alert').getByText("Cette demande n'attend plus de réponse.").waitFor()
    }
    assert.deepEqual(answers, [
      { decision: 'allowed', scope: 'once', option: 'allow_once' }, { decision: 'allowed', scope: 'always', option: 'allow_always' }, { decision: 'allowed', scope: 'always', option: 'proceed_always_user' },
      { decision: 'denied', scope: 'once', option: 'cancel' }, { decision: 'allowed', scope: 'once', option: 'plan_opt_1' },
    ], view)
    if (view === 'desktop') {
      // By keyboard, the first answer is to allow once.
      await (await show(find('permission-scopes'))).getByRole('button', { name: 'À propos de cette demande' }).focus()
      await page.keyboard.press('Tab')
      await page.keyboard.press('Enter')
      await page.getByRole('alert').waitFor()
      assert.deepEqual(answers.at(-1), { decision: 'allowed', scope: 'once', option: 'proceed_once' })
    }
    // Nothing to say of an agent that keeps nothing, nor of a built-in CLI.
    for (const key of ['permission-approaches', 'permission-session']) assert.equal(await (await show(find(key))).getByRole('button', { name: 'À propos de cette demande' }).count(), 0, key)
    await context.close()
  }
  console.log('the choices of an added agent: sent as they read, and said to be its own')

  // Turned on from the card: the setting first, then the answer, a word on how far it goes and the way
  // back. The composer's permission list holds the same switch, under full access only.
  for (const state of ['pending', 'answer']) db.prepare("UPDATE conversations SET config = json_set(config, '$.permissionMode', 'bypassPermissions') WHERE id = ?").run(find('permission-never-ask', state).id)
  for (const [view, options] of Object.entries(VIEWS)) {
    const { context, page, show } = await open({ ...options, viewport: { ...options.viewport, height: 900 } })
    const press = (button) => (view === 'phone' ? button.tap() : button.click())
    const stored = async () => (await (await context.request.get(`${base}/api/me/settings`)).json()).cliOptions.claude.neverAskInBypass
    const sent = []
    page.on('request', (request) => { if (/\/permissions\/|\/me\/settings$/.test(request.url()) && request.method() !== 'GET') sent.push(request.postDataJSON()) })
    const WHY = 'Claude Code demande encore pour certaines commandes, même en « Tout autoriser ».'
    await (await show(find('permission'))).waitFor()
    assert.equal(await page.getByText(WHY).count(), 0, 'an ordinary request says nothing of full access')

    // Refused by the server, nothing is allowed.
    await page.route('**/api/me/settings', (route) => route.request().method() === 'PATCH' ? route.fulfill({ status: 500, json: { error: { code: 'x', message: 'Panne' } } }) : route.fallback())
    let card = await show(find('permission-never-ask'))
    await card.getByText(WHY, { exact: true }).waitFor()
    sent.length = 0
    await press(card.getByRole('button', { name: NEVER_ASK, exact: true }))
    await card.getByRole('alert').waitFor()
    assert.deepEqual(sent, [{ cliOptions: { claude: { neverAskInBypass: true } } }], `${view}: no answer without the setting`)
    await card.getByRole('button', { name: NEVER_ASK, exact: true }).waitFor()
    await page.unroute('**/api/me/settings')

    sent.length = 0
    await press(card.getByRole('button', { name: NEVER_ASK, exact: true }))
    const toast = page.locator('[data-toast]')
    await toast.getByText('Vaut pour toutes tes sessions Claude Code en « Tout autoriser ».').waitFor()
    // No runner holds this request: the answer left all the same, and the offer is gone.
    await card.getByRole('alert').waitFor()
    assert.deepEqual(sent, [{ cliOptions: { claude: { neverAskInBypass: true } } }, { decision: 'allowed', scope: 'once' }], view)
    assert.equal(await card.getByRole('button', { name: NEVER_ASK, exact: true }).count(), 0)
    assert.equal(await stored(), true)
    await toast.evaluate((node) => Promise.all(node.getAnimations().map((animation) => animation.finished)))
    await page.screenshot({ path: join(shots, `never-ask-toast-${view}.png`) })
    await press(toast.getByRole('button', { name: 'Annuler', exact: true }))
    await toast.waitFor({ state: 'detached' })
    assert.equal(await stored(), false, `${view}: undone`)
    await card.getByRole('button', { name: NEVER_ASK, exact: true }).waitFor()

    const openPermissions = async () => {
      if (view === 'phone') {
        // The field shows its settings once there is something to write, and no turn is open.
        await page.locator('textarea:visible').last().fill('Bonjour')
        await press(page.locator('.composer-chip').first())
      }
      else await press(page.getByRole('button', { name: /^Réglages de l.agent|^Réglages/ }).last())
      await press(page.locator('[data-setting-row="permission"]'))
    }
    await show(find('permission-never-ask', 'answer'))
    await openPermissions()
    const row = page.locator('[data-setting-companion]')
    await row.getByText('Dans toutes tes sessions en « Tout autoriser »', { exact: true }).waitFor()
    const toggle = row.getByRole('switch', { name: 'Ne jamais demander, dans toutes tes sessions en « Tout autoriser »', exact: true })
    assert.equal(await toggle.getAttribute('aria-checked'), 'false')
    const info = row.getByRole('button', { name: 'Ne jamais demander', exact: true })
    await (view === 'phone' ? info.tap() : info.hover())
    await page.getByText(/dernier filet contre/).first().waitFor()
    await page.screenshot({ path: join(shots, `never-ask-hint-${view}.png`) })
    if (view === 'phone') await info.tap()
    else await page.mouse.move(0, 0)
    const saved = page.waitForResponse((response) => response.url().endsWith('/api/me/settings') && response.request().method() === 'PATCH')
    await press(toggle)
    await saved
    await row.locator('[role="switch"][aria-checked="true"]:enabled').waitFor()
    assert.equal(await stored(), true)
    await page.screenshot({ path: join(shots, `never-ask-composer-${view}.png`) })
    // Turned on already, the card of an earlier request only takes an answer.
    card = await show(find('permission-never-ask'))
    await card.getByRole('button', { name: 'Autoriser', exact: true }).waitFor()
    assert.equal(await card.getByRole('button', { name: NEVER_ASK, exact: true }).count(), 0)
    await context.request.patch(`${base}/api/me/settings`, { data: { cliOptions: { claude: { neverAskInBypass: false } } } })
    // Another level: no switch.
    await show(find('permission', 'answer'))
    await openPermissions()
    await page.getByRole('radio', { name: /^Tout autoriser/ }).waitFor()
    assert.equal(await row.count(), 0, `${view}: only under full access`)
    await context.close()
  }
  console.log('never ask: offered on the card and in the composer, for every session, undone at once')

  // High contrast keeps its promise: no gradient, no shadow, no motion.
  {
    const { context, show } = await open({ theme: 'dark-contrast', ...VIEWS.desktop })
    for (const state of ['pending', 'answer']) {
      const style = await (await show(find('permission', state))).evaluate((node) => { const s = getComputedStyle(node); return [s.backgroundImage, s.boxShadow, node.getAnimations().length] })
      assert.deepEqual(style, ['none', 'none', 0], `contrast ${state}`)
    }
    await (await show(find('permission'))).screenshot({ path: join(shots, 'permission-contrast.png') })
    await context.close()
  }

  // The rim turns once on arrival, and not at all when motion is to be reduced.
  for (const [reducedMotion, expected] of [['no-preference', 1], ['reduce', 0]]) {
    const { context, page } = await open({ ...VIEWS.desktop, reducedMotion })
    // Noted as it starts: a loaded machine can have the turn over before the page answers a question.
    await page.addInitScript(() => {
      window.__turns = []
      addEventListener('animationstart', ({ target, animationName, pseudoElement }) => {
        if (pseudoElement || !target.matches('.sg-request')) return
        window.__turns.push(target.getAnimations().find((animation) => animation.animationName === animationName).effect.getTiming().iterations)
      }, true)
    })
    await page.goto(`${base}/p/${project.id}/c/${find('permission').id}`)
    await page.locator('.sg-request').waitFor()
    await page.waitForTimeout(300)
    const turns = await page.evaluate(() => window.__turns)
    assert.deepEqual(turns, Array(expected).fill(1), reducedMotion)
    await context.close()
  }

  // Send stays available and says what is missing; nothing leaves meanwhile.
  {
    const { context, page, show } = await open(VIEWS.desktop)
    const posts = []
    page.on('request', (request) => { if (request.method() === 'POST' && /\/(questions|elicitations|mcp-installs)\//.test(request.url())) posts.push(request.url()) })
    const single = await show(find('question'))
    await single.getByRole('button', { name: 'Envoyer', exact: true }).click()
    await single.getByRole('alert').getByText('Choisis une réponse ou écris la tienne.').waitFor()
    await single.getByRole('radio', { name: /Open-Meteo Gratuit/ }).click()
    assert.equal(await single.getByRole('alert').count(), 0, 'choosing clears the reminder')
    const several = await show(find('question-several'))
    await several.getByText('Il continue son travail en attendant.').waitFor()
    await several.getByRole('checkbox', { name: 'Unitaires' }).click()
    await several.getByRole('button', { name: 'Envoyer', exact: true }).click()
    await several.getByText('Il reste une question sans réponse.').waitFor()
    assert.equal(await several.getByRole('textbox').evaluate((node) => node === document.activeElement), true, 'the field left empty gets the focus')
    const form = await show(find('elicitation'))
    await form.getByRole('button', { name: 'Envoyer', exact: true }).click()
    assert.equal(await form.locator('select').evaluate((node) => node.matches(':invalid')), true)

    // A proposed server shows all it will run; correcting it is one click away, and an invalid field opens the form.
    const stdio = await show(find('mcp-stdio'))
    assert.equal((await stdio.locator('.sg-request-well').first().innerText()).trim(), "SLACK_TOKEN={{secret.SLACK_TOKEN}} npx -y slack-mcp --channel 'équipe web'")
    await stdio.getByText('Modifier les paramètres').click()
    await stdio.getByRole('textbox', { name: 'Commande' }).fill('')
    await stdio.getByText('Modifier les paramètres').click()
    await stdio.getByLabel('SLACK_TOKEN', { exact: true }).fill('xoxb')
    await stdio.getByRole('button', { name: 'Installer', exact: true }).click()
    await stdio.getByRole('textbox', { name: 'Commande' }).waitFor()
    assert.deepEqual(posts, [], 'nothing was sent')
    const detailed = await show(find('permission-arguments'))
    assert.equal((await detailed.locator('.sg-request-well').innerText()).trim(), CARDS.find(({ key }) => key === 'permission-arguments').request.input)
    assert.deepEqual(await detailed.locator('.hljs-attr').allInnerTexts(), ['"command"', '"args"'])
    const approaches = await show(find('permission-approaches'))
    const about = approaches.locator('.sg-request-well')
    assert.match(await about.innerText(), /^# Plan\n\n1\. Lire, puis écrire\.[^]*\nRequesting approval to Review the plan\s*$/)
    // It scrolls in its own frame: the choices stay in sight.
    assert.ok(await about.evaluate((node) => node.clientHeight <= 384 && node.scrollHeight > node.clientHeight))
    const change = await show(find('permission-change'))
    assert.deepEqual([await change.locator('.hljs-deletion').innerText(), await change.locator('.hljs-addition').innerText()], ['-export const add = (a, b) => a - b', '+export const add = (a, b) => a + b'])
    const unsaid = await show(find('permission-unsaid'))
    await unsaid.getByText("L'agent n'a rien dit de plus sur cet appel.", { exact: true }).waitFor()
    assert.equal(await unsaid.locator('.sg-request-well').count(), 0)
    const http = await show(find('mcp'))
    assert.equal((await http.locator('.sg-request-well').first().innerText()).trim(), 'https://mcp.linear.app/mcp\nAuthorization: Bearer {{secret.LINEAR_API_KEY}}')

    // Answered: the answer is on the line, and what it was picked from opens under it.
    const answered = await show(find('question', 'answer'))
    await answered.locator('.step-line').getByText('Open-Meteo').waitFor()
    assert.equal(await answered.getByRole('radio', { name: /Météo-France/ }).count(), 0)
    await answered.locator('.step-line').click()
    await answered.locator('[data-request-answer]').getByText('Open-Meteo', { exact: true }).waitFor()
    await answered.getByText('Voir les choix (3)').click()
    await answered.getByRole('radio', { name: /^Météo-France/ }).waitFor()
    const sent = await show(find('elicitation', 'answer'))
    await sent.locator('.step-line').click()
    assert.equal((await sent.locator('[data-request-answer]').innerText()).replace(/\s+/g, ' '), 'Équipe Web Urgent Non')
    const plan = await show(find('plan', 'answer'))
    assert.equal(await plan.getByText('Mode hors ligne').isVisible(), false)
    await plan.locator('.step-line').click()
    await plan.getByText('Mode hors ligne').waitFor()
    await plan.locator('.step-line').click()
    assert.equal(await plan.getByText('Mode hors ligne').isVisible(), false)
    // Closed, the search of the conversation still finds what it holds, and opens it.
    await page.getByRole('button', { name: 'Rechercher dans la conversation' }).first().click()
    await page.keyboard.type('coupe le réseau')
    await plan.getByText('coupe le réseau').waitFor()
    assert.equal(await plan.locator('.step-line').getAttribute('aria-expanded'), 'true')
    await context.close()
  }

  // Plan answers come from the server in French: the reader's language wins.
  {
    const { context, show } = await open({ ...VIEWS.desktop, locale: 'en' })
    const plan = await show(find('plan'))
    assert.deepEqual(await plan.locator('.sg-request-actions > *').allInnerTexts(), ['Approve and let it write', 'Approve and ask', 'Keep planning'])
    await context.close()
  }

  // Someone reading another member's conversation: the request is there, nothing is expected from them.
  {
    const owner = await open(VIEWS.desktop)
    assert.ok((await owner.context.request.post(`${base}/api/users`, { data: { username: 'sam', displayName: 'Sam', password: 'sillage-member', isAdmin: false } })).ok())
    assert.ok((await owner.context.request.patch(`${base}/api/projects/${project.id}`, { data: { visibility: 'shared' } })).ok())
    await owner.context.close()
    const { context, show } = await open({ ...VIEWS.desktop, username: 'sam', password: 'sillage-member' })
    await context.request.patch(`${base}/api/me/settings`, { data: { onboarding: { pending: false } } })
    for (const { key } of CARDS) {
      const card = await show(find(key))
      const seen = await card.evaluate(measure)
      assert.equal(seen.awaiting, false, `${key}: no rim for a reader`)
      assert.equal(seen.buttons.length, 0, `${key}: no answers for a reader`)
      await card.getByText('Seul le propriétaire de la conversation peut répondre.', { exact: true }).waitFor()
    }
    await context.close()
  }

  assert.deepEqual(errors, [])
  db.close()
  console.log(`request cards UI check passed. Screenshots: ${shots}`)
} finally {
  await browser?.close()
  for (const child of processes) child.kill()
  await delay(300)
  await rm(data, { recursive: true, force: true })
}
