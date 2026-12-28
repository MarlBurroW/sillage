import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { REPOS, scenePulls, writeServices } from './edges.mjs'
import { addConversation, CLAUDE, CODEX, DAY, HOUR, MINUTE, openStore, sceneId } from './store.mjs'

/**
 * A working month on top of the demo (apps/server/src/cli/demo-seed.ts), for the pages it leaves
 * empty: a page with nothing in it hides its functions, and whoever redesigns it believes they are
 * gone. Every list gets several entries, every state one of its own.
 *
 * What a route creates goes through the API, so that it is what the server would have written. The
 * rest, states that take a real CLI or dates in the past, goes to the database. The server must be
 * running: starting it settles the sessions left running.
 */

const LOGIN = { username: 'alex', password: 'sillage-demo' }
const GIT = { GIT_AUTHOR_NAME: 'Alex Demo', GIT_AUTHOR_EMAIL: 'alex@example.com', GIT_COMMITTER_NAME: 'Alex Demo', GIT_COMMITTER_EMAIL: 'alex@example.com' }

/** `accounts`: how many Claude accounts, from one to three; the Codex ones follow, up to two. */
export async function seedScenes({ base, dataDir, edges, accounts = 3, live = true, log = () => {} }) {
  const api = await signedIn(base, LOGIN)
  const store = openStore(dataDir)
  const step = async (name, run) => {
    const started = Date.now()
    const made = await run()
    log(`${name} (${Date.now() - started} ms)`)
    return made
  }
  try {
    const user = store.one('select id from users where username = ?', LOGIN.username).id
    const projects = Object.fromEntries((await api('GET', '/api/projects')).map((project) => [project.name, project]))
    const world = { api, store, user, edges, dataDir, base, nimbus: projects.Nimbus, atlas: projects['Atlas API'], docs: projects.Docs }
    await step('people and projects', () => people(world))
    await step('accounts', () => signIns(world, accounts))
    await step('repositories', () => repositories(world))
    await step('trees', () => trees(world))
    await step('added agents', () => addedAgents(world))
    await step('board', () => board(world))
    await step('sessions', () => sessions(world))
    await step('knowledge', () => knowledge(world))
    await step('automations', () => automations(world))
    await step('pull requests', () => pullRequests(world))
    await step('benchmarks', () => benchmarks(world))
    await step('services', () => services(world))
    await step('messages', () => messages(world))
    if (live) await step('live sessions', () => liveSessions(world))
    return world
  } finally {
    store.close()
  }
}

/** The API as someone sees it; a refusal stops the seed with what the server said. */
async function signedIn(base, credentials) {
  const headers = { 'content-type': 'application/json', origin: base }
  const answer = await fetch(`${base}/api/auth/login`, { method: 'POST', headers, body: JSON.stringify(credentials) })
  if (!answer.ok) throw new Error(`Sign-in of ${credentials.username}: ${await answer.text()}`)
  headers.cookie = answer.headers.getSetCookie().map((cookie) => cookie.split(';')[0]).join('; ')
  return async (method, path, body) => {
    const response = await fetch(base + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) })
    const text = await response.text()
    if (!response.ok) throw new Error(`${method} ${path} answered ${response.status}: ${text.slice(0, 600)}`)
    if (!text) return null
    const read = JSON.parse(text)
    return path === '/api/projects' && method === 'GET' ? read.projects ?? read : read
  }
}

const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, ...GIT } })
const write = (root, files) => {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true })
    writeFileSync(join(root, path), text)
  }
}

/** A second member in a shared project, someone who only has an account, and projects with nothing in them yet. */
async function people(world) {
  const { api, store, nimbus } = world
  const member = async (username, displayName) => (await api('POST', '/api/users', { username, displayName, password: LOGIN.password })).id
    ?? store.one('select id from users where username = ?', username).id
  world.camille = await member('camille', 'Camille Roy')
  world.sam = await member('sam', 'Sam Keller')
  await api('PATCH', `/api/projects/${nimbus.id}`, { visibility: 'shared' })
  await api('PATCH', `/api/projects/${world.atlas.id}`, { visibility: 'shared' })
  const parentDir = dirname(nimbus.workspacePath)
  for (const [name, directory] of [['Carnet de terrain', 'carnet'], ['Bac à sable', 'sandbox']]) {
    mkdirSync(join(parentDir, directory), { recursive: true })
    await api('POST', '/api/projects', { name, workspacePath: join(parentDir, directory) })
  }
  mkdirSync(join(parentDir, 'nimbus-v1'), { recursive: true })
  const old = await api('POST', '/api/projects', { name: 'Nimbus v1', workspacePath: join(parentDir, 'nimbus-v1') })
  await api('PATCH', `/api/projects/${(old.project ?? old).id}`, { archived: true })
}

/** One account in the middle of its limits, one at the end of them, one whose limits nobody told yet. */
async function signIns({ api, store, user, dataDir }, count) {
  const extra = [['Équipe', 'nearly-empty'], ['Perso', 'unread']].slice(0, count - 1)
  for (const [label, end] of extra) await api('POST', '/api/claude-accounts', { label, token: `sk-ant-oat01-${'scene'.repeat(12)}-${end}` })
  if (count > 1) {
    const id = sceneId('codex studio')
    const now = Date.now()
    store.insert('codex_accounts', { id, ownerId: user, label: 'Studio', authMode: 'chatgpt', email: 'studio@example.com', planType: 'plus', createdAt: now, updatedAt: now })
    write(join(dataDir, 'codex-accounts', id), { 'auth.json': '{"scene":"spent"}' })
  }
  await api('PUT', '/api/git-credentials', { host: 'github.com', username: 'you', token: 'fake-token' })
}

/** Two agents an administrator added: one ready, one that waits for its sign-in. */
async function addedAgents({ api, edges }) {
  const script = join(edges.folder, 'acp', 'acp-agent.mjs')
  const add = async (name, scenario) => {
    const folder = join(edges.folder, 'acp', name.toLowerCase().replaceAll(' ', '-'))
    write(folder, { 'scenario.json': JSON.stringify(scenario), 'trace.jsonl': '' })
    return api('POST', '/api/acp-agents', { source: 'command', name, launch: { command: process.execPath, args: [script, join(folder, 'scenario.json')] }, secrets: {} })
  }
  const agentInfo = (name, version) => ({ agentInfo: { name, version }, agentCapabilities: { loadSession: true, promptCapabilities: { image: true } } })
  await add('Agent maison', { initialize: agentInfo('maison', '2.3.0'), session: { models: { currentModelId: 'local-70b', availableModels: [{ modelId: 'local-70b', name: 'Local 70B' }, { modelId: 'local-8b', name: 'Local 8B' }] } } })
  await add('Kimi CLI', { initialize: { ...agentInfo('kimi', '1.9.2'), authMethods: [{ id: 'login', name: 'Kimi', type: 'terminal', args: ['login'] }] }, signIn: { error: { code: -32000, message: 'Authentication required' }, kept: true } })
}

/** Each project gets its origin, in a folder that stands for GitHub (edges.mjs), in SSH so that no request leaves. */
function repositories({ edges, nimbus, atlas, docs }) {
  for (const [project, repo] of [[nimbus, REPOS.nimbus], [atlas, REPOS['atlas-api']], [docs, REPOS.docs]]) {
    const origin = join(edges.origins, `${repo}.git`)
    mkdirSync(origin, { recursive: true })
    git(origin, 'init', '-q', '--bare', '-b', 'main')
    git(project.workspacePath, 'remote', 'add', 'origin', `git@github.com:${repo}.git`)
    git(project.workspacePath, 'config', 'url.' + join(edges.origins, '') + '/.insteadOf', 'https://github.com/')
    git(project.workspacePath, 'push', '-q', origin, 'main')
    git(project.workspacePath, 'fetch', '-q', origin, '+refs/heads/*:refs/remotes/origin/*')
    git(project.workspacePath, 'branch', '-q', '--set-upstream-to=origin/main', 'main')
  }
}

/** A tree in each state of its own, besides the two of the demo: work to commit and commits to merge. */
async function trees(world) {
  const { api, store, edges, nimbus, atlas } = world
  const root = nimbus.workspacePath
  const tree = async (project, name) => {
    const made = await api('POST', `/api/projects/${project.id}/worktrees`, { name, baseRef: 'main' })
    return made.worktree ?? made
  }
  const commit = (cwd, files, message) => {
    write(cwd, files)
    git(cwd, 'add', '-A')
    git(cwd, 'commit', '-qm', message)
  }
  const push = () => {
    git(root, 'push', '-q', join(edges.origins, `${REPOS.nimbus}.git`), 'main')
    git(root, 'fetch', '-q', join(edges.origins, `${REPOS.nimbus}.git`), '+refs/heads/*:refs/remotes/origin/*')
  }

  const conflict = await tree(nimbus, 'fix/forecast-errors')
  commit(conflict.path, { 'README.md': '# Nimbus\n\nA weather app that says when it cannot answer.\n' }, 'Say why a forecast is missing')
  const merged = await tree(nimbus, 'fix/units-toggle')
  commit(merged.path, { 'src/lib/units.ts': "export type Unit = 'celsius' | 'fahrenheit'\n\nexport const inUnit = (celsius: number, unit: Unit) => unit === 'celsius' ? celsius : celsius * 9 / 5 + 32\n" }, 'Keep the unit someone chose')
  git(root, 'merge', '-q', '--no-ff', '-m', 'Merge fix/units-toggle', 'fix/units-toggle')
  const leftovers = await tree(nimbus, 'docs/quickstart')
  commit(leftovers.path, { 'docs/quickstart.md': '# Quickstart\n\n```sh\npnpm install && pnpm dev\n```\n' }, 'Write the quickstart')
  git(root, 'merge', '-q', '--no-ff', '-m', 'Merge docs/quickstart', 'docs/quickstart')
  write(leftovers.path, { 'docs/brouillon.md': 'Idées pour la suite.\n', 'capture.txt': 'une capture oubliée\n' })
  commit(root, { 'README.md': '# Nimbus\n\nA small offline-first weather PWA, one card per city.\n' }, 'Describe the city cards')
  push()
  const unpushed = await tree(nimbus, 'chore/vite-7')
  commit(unpushed.path, { 'vite.config.ts': "import { defineConfig } from 'vite'\nimport react from '@vitejs/plugin-react'\n\nexport default defineConfig({ plugins: [react()], build: { target: 'es2022' } })\n" }, 'Build for the browsers we support')
  git(root, 'merge', '-q', '--no-ff', '-m', 'Merge chore/vite-7', 'chore/vite-7')
  const untouched = await tree(nimbus, 'feat/wind-arrows')
  const missing = await tree(nimbus, 'spike/map-canvas')
  rmSync(missing.path, { recursive: true, force: true })
  // One the shell made, which Sillage only finds in Git, with a name longer than any column.
  const outside = join(dirname(root), 'nimbus-hotfix')
  git(root, 'worktree', 'add', '-q', '-b', 'hotfix/2026-12-crash-on-first-launch-when-the-location-permission-is-refused', outside, 'main')
  write(outside, { 'src/lib/location.ts': 'export const FALLBACK_CITY = \'Lyon\'\n' })
  const atlasTree = await tree(atlas, 'feat/places-index')
  commit(atlasTree.path, { 'src/lib/index.ts': 'export const buildIndex = (places: string[]) => new Set(places)\n' }, 'Index the places once at boot')

  world.trees = {
    conflict: conflict.id, merged: merged.id, leftovers: leftovers.id, unpushed: unpushed.id, untouched: untouched.id, missing: missing.id, atlas: atlasTree.id,
    dirty: store.one("select id from worktrees where name = 'feat/offline-cache'").id, unmerged: store.one("select id from worktrees where name = 'feat/radar-prefetch'").id,
  }
  world.treePaths = Object.fromEntries(store.all('select id, path from worktrees').map(({ id, path }) => [id, path]))
}

/** Every lane filled, with what holds a card back, what it is linked to, its tags, its notes, its pull request and its issue. */
async function board(world) {
  const { api, store, user, camille, nimbus, atlas, docs } = world
  const tags = {}
  for (const [name, color] of [['bug', '#E5484D'], ['mobile', '#5B9DF9'], ['accessibilité', '#30A46C'], ['données', '#E8894F'], ['à décider', '#8E4EC6']]) {
    tags[name] = (await api('POST', `/api/projects/${nimbus.id}/card-tags`, { name, color })).id
  }
  const make = async (project, title, column, description = '', names = []) => {
    const made = await api('POST', `/api/projects/${project.id}/cards`, { title, column, description, tagIds: names.map((name) => tags[name]).filter(Boolean) })
    return made.card ?? made
  }
  const cards = world.cards = {}
  cards.crash = await make(nimbus, 'Plantage au premier lancement quand la localisation est refusée', 'in_progress', 'Vu sur trois téléphones. La page reste blanche : `city` vaut `undefined`.\n\n- [x] reproduire\n- [ ] ville par défaut\n- [ ] test de bout en bout', ['bug', 'mobile'])
  cards.units = await make(nimbus, 'Garder l’unité choisie d’une visite à l’autre', 'review', 'Celsius ou Fahrenheit, retenu par compte.', ['mobile'])
  cards.contrast = await make(nimbus, 'Contraste insuffisant des heures passées', 'review', 'Les heures passées sont à 2,8:1.', ['accessibilité', 'bug'])
  cards.index = await make(nimbus, 'Décider où vit l’index des lieux', 'todo', 'Dans Atlas, ou dans l’application pour rester hors ligne ?', ['à décider', 'données'])
  cards.tiles = await make(nimbus, 'Découper les tuiles du radar par zone, avec une limite de mémoire que chacun peut régler depuis les préférences de la carte', 'todo', '', ['données', 'mobile'])
  cards.share = await make(nimbus, 'Partager une prévision par un lien', 'todo')
  cards.locale = await make(nimbus, 'Traduire l’application en espagnol', 'done', 'Relu par Camille.')
  cards.log = await make(nimbus, 'Retirer les traces de développement', 'done')
  cards.widget = await make(nimbus, 'Version pour montre', 'abandoned', 'Trop peu de personnes la demandent.')
  cards.limits = await make(atlas, 'Répondre 429 avec un délai', 'in_progress')
  cards.cache = await make(atlas, 'Garder les réponses dix minutes', 'review')
  cards.guide = await make(docs, 'Expliquer le mode hors ligne', 'in_progress')
  const demo = (number) => store.one('select id, number from cards where project_id = ? and number = ?', nimbus.id, number)
  const relate = (card, target, kind) => api('POST', `/api/cards/${card.id}/relations`, { target: target.number, kind })
  await relate(cards.crash, cards.units, 'blocks')
  await relate(cards.index, cards.tiles, 'blocks')
  await relate(cards.index, cards.share, 'blocks')
  await relate(cards.contrast, demo(6), 'related')
  await relate(cards.tiles, demo(4), 'parent')
  await relate(cards.widget, demo(9), 'duplicates')
  await api('POST', `/api/cards/${cards.crash.id}/notes`, { body: 'Reproduit sur Android 14 : la permission refusée ne rend **rien**, pas une erreur.' })
  await api('POST', `/api/cards/${cards.crash.id}/notes`, { body: 'Ville par défaut retenue : la dernière consultée, sinon Lyon.' })
  store.insert('card_notes', { id: sceneId('note camille'), cardId: cards.crash.id, userId: camille, body: 'Je peux tester demain matin sur les deux téléphones du bureau.', createdAt: Date.now() - 3 * HOUR })
  store.insert('card_pulls', { cardId: cards.units.id, repo: REPOS.nimbus, number: 474, title: 'Group the morning’s notifications', createdBy: user, createdAt: Date.now() - DAY })
  // The project's board on GitHub: its issues come in as cards, which nothing here starts a session for.
  await api('PUT', `/api/projects/${atlas.id}/board-link`, { ...(await boardDefaults()), repo: REPOS.nimbus })
}

async function boardDefaults() {
  return {
    labelFilter: '', closedDays: 14, newCards: 'local', progressLabel: 'in progress', reviewLabel: 'review', onIssue: false, issueInstructions: '', onComment: false, commentInstructions: '',
    commentDelivery: 'queue', replyStyle: '', identity: 'ai', signature: '', sessionAgent: 'claude', sessionConfig: null, workspace: 'worktree', maxSessionsPerHour: 10, decisionsEnabled: false, decisionMaxHours: 24,
  }
}

/** A session in every state its row can show, on every CLI, in a tree of every state; the live ones come last (liveSessions). */
function sessions(world) {
  const { store, user, camille, nimbus, atlas, docs, trees: tree, cards } = world
  const add = (name, { project = nimbus, tree: where, ...options }) => {
    const id = tree[where]
    return addConversation(store, name, { userId: user, projectId: project.id, cwd: world.treePaths[id] ?? project.workspacePath, ...(id ? { worktreeId: id } : {}), ...options })
  }
  const [offline, radar] = ['Offline mode', 'Radar map'].map((name) => store.one('select id from topics where name = ?', name)?.id ?? null)
  const made = world.sessions = {
    failed: add('failed', { agent: 'codex', title: 'Mettre à jour les dépendances de test', ask: 'Mets à jour vitest et ses greffons.', error: 'Le CLI s’est arrêté : stream disconnected before completion', status: 'error', unread: true, ago: 25 * MINUTE }),
    stopped: add('stopped', { title: 'Réécrire la page des réglages', ask: 'Réécris la page des réglages avec des sections.', answer: 'Je commence par les sections, puis', status: 'interrupted', ago: 50 * MINUTE }),
    unread: add('unread', { title: 'Garder l’unité choisie', cardId: cards.units.id, tree: 'merged', ask: 'Retiens l’unité choisie.', answer: 'L’unité est retenue par compte. Le test couvre les deux sens de conversion et une visite sans compte.', tool: { name: 'Edit', input: { file_path: 'src/lib/units.ts', old_string: 'a', new_string: 'b' }, file: 'src/lib/units.ts' }, unread: true, ago: 12 * MINUTE }),
    long: add('long', { title: 'Comprendre pourquoi les tuiles du radar sont redemandées à chaque mouvement de la carte alors qu’elles sont déjà en mémoire, puis proposer une limite réglable', cardId: cards.tiles.id, topicId: radar, tree: 'unmerged', ask: 'Pourquoi les tuiles sont-elles redemandées ?', answer: 'La clé du cache contient la position exacte du doigt : deux mouvements ne donnent jamais la même.', unread: true, ago: 2 * HOUR }),
    conflict: add('conflict', { title: 'Dire pourquoi une prévision manque', topicId: offline, tree: 'conflict', ask: 'Montre la raison quand une prévision manque.', answer: 'La carte dit maintenant « pas de réseau » ou « ville inconnue ». La branche touche le même passage du README que `main`.', ago: 5 * HOUR }),
    unpushed: add('unpushed', { agent: 'codex', title: 'Passer à Vite 7', tree: 'unpushed', ask: 'Passe le projet à Vite 7.', answer: 'C’est fusionné dans `main`, pas encore poussé.', ago: 7 * HOUR }),
    leftovers: add('leftovers', { title: 'Écrire le démarrage rapide', tree: 'leftovers', ask: 'Écris un démarrage rapide.', answer: 'La page est en place. Deux fichiers de brouillon restent dans la copie.', ago: 26 * HOUR }),
    untouched: add('untouched', { agent: 'grok', title: 'Flèches du vent sur la carte', topicId: radar, tree: 'untouched', ask: 'Quelles bibliothèques dessinent un champ de vent ?', answer: 'Deux pistes tiennent en moins de 12 kB.', ago: 30 * HOUR }),
    missing: add('missing', { agent: 'opencode', title: 'Essai de la carte sur un canvas', tree: 'missing', ask: 'Essaie la carte sur un canvas.', answer: 'Trois fois plus rapide au zoom, mais le texte perd en netteté.', ago: 4 * DAY }),
    dirty: add('dirty', { agent: 'copilot', title: 'Badge de l’âge des prévisions', tree: 'dirty', cardId: cards.crash.id, ask: 'Ajoute le badge.', answer: 'Le badge apparaît après dix minutes.', ago: 3 * HOUR }),
    background: add('background', { title: 'Surveiller la publication de la version 0.9', ask: 'Préviens-moi quand la publication est finie.', answer: 'Je regarde toutes les dix minutes.', ago: 4 * MINUTE, loopCount: 1 }),
    atlas: add('atlas', { project: atlas, agent: 'codex', title: 'Indexer les lieux au démarrage', tree: 'atlas', cardId: cards.cache.id, ask: 'Construis l’index au démarrage.', answer: 'L’index prend 80 ms pour 140 000 lieux.', unread: true, ago: 90 * MINUTE }),
    docs: add('docs', { project: docs, title: 'Expliquer le mode hors ligne', cardId: cards.guide.id, ask: 'Écris la page du mode hors ligne.', answer: 'La page suit l’ordre des questions qu’on se pose.', ago: 9 * HOUR }),
    archived: add('archived', { title: 'Première maquette de la carte', ask: 'Dessine la carte.', answer: 'Voici la maquette.', ago: 20 * DAY, archivedAt: Date.now() - 19 * DAY }),
    archived2: add('archived2', { agent: 'codex', title: 'Comparer les fonds de carte', ask: 'Compare les fonds de carte.', answer: 'Protomaps convient.', ago: 24 * DAY, archivedAt: Date.now() - 22 * DAY }),
    camille: add('camille', { userId: camille, title: 'Tester le refus de la localisation', cardId: cards.crash.id, ask: 'Écris le test de bout en bout.', answer: 'Le test passe sur les deux tailles d’écran.', ago: 35 * MINUTE }),
    camille2: add('camille2', { userId: camille, agent: 'codex', title: 'Relire la traduction espagnole', cardId: cards.locale.id, ask: 'Relis la traduction.', answer: 'Trois formules à revoir, corrigées.', ago: 2 * DAY }),
  }
  // Discussions belong to someone, not to a project; two share the folder of the first.
  const folder = join(world.dataDir, 'personal-workspaces', sceneId('folder'))
  mkdirSync(folder, { recursive: true })
  store.insert('personal_workspaces', { id: sceneId('folder'), userId: user, name: 'Voyage en Islande', path: folder, createdAt: Date.now() - 6 * DAY })
  const talk = (name, options) => addConversation(store, name, { userId: user, cwd: folder, workspaceId: sceneId('folder'), ...options })
  made.talk = talk('talk', { title: 'Itinéraire de six jours en Islande', ask: 'Propose un itinéraire de six jours.', answer: 'Je pars de Reykjavik et je longe la côte sud, sans plus de trois heures de route par jour.', ago: 3 * HOUR, unread: true })
  talk('talk2', { title: 'Liste du matériel', agent: 'codex', ask: 'Que prendre en décembre ?', answer: 'Des couches fines, une coque et des crampons légers.', ago: 28 * HOUR })
  talk('talk3', { title: 'Résumer un article sur les aurores boréales et vérifier ses trois chiffres', ask: 'Résume cet article.', answer: 'Deux chiffres sur trois tiennent.', ago: 5 * DAY })
  talk('talk4', { title: 'Traduire une lettre', ask: 'Traduis cette lettre.', answer: 'Voici la traduction.', ago: 40 * DAY, archivedAt: Date.now() - 38 * DAY })

  for (const name of ['unread', 'atlas', 'talk']) store.insert('conversation_favorites', { conversationId: made[name], userId: user, createdAt: Date.now() - HOUR })
  for (const [index, project] of [nimbus, atlas, docs].entries()) store.insert('project_pins', { projectId: project.id, userId: user, createdAt: Date.now() - DAY + index * MINUTE })
  const say = (name, from, to, kind, body, ago, more = {}) => store.insert('session_messages', {
    id: sceneId(name), projectId: nimbus.id, fromConversationId: made[from], toConversationId: made[to], kind, body, createdAt: Date.now() - ago, deliveredAt: Date.now() - ago + 2000, deliveredVia: 'wake', ...more,
  })
  say('message 1', 'long', 'unread', 'message', 'Tu touches encore à `units.ts` ? J’en ai besoin pour les tuiles.', 80 * MINUTE)
  say('message 2', 'unread', 'long', 'message', 'Non, c’est fusionné dans main.', 78 * MINUTE, { replyTo: sceneId('message 1') })
  say('message 3', 'conflict', 'unread', 'done', '« Dire pourquoi une prévision manque » a fini son tour.', 70 * MINUTE)
}

/** Skills, instructions, memories, servers, secrets, tokens, browsers and the project's actions. */
async function knowledge({ api, store, user, nimbus, atlas, sessions: made }) {
  for (const [name, description] of [
    ['release-notes', 'Écrit les notes de version depuis le dernier tag, une phrase par changement visible.'],
    ['accessibility-pass', 'Vérifie contrastes, focus et lecteur d’écran d’une page avant sa fusion.'],
    ['postgres-migrations', 'Relit une migration : verrous, retour en arrière et temps sur une grande table.'],
  ]) await api('POST', '/api/skill-library', { scope: 'global', name, description, body: `# ${name}\n\n1. Lire le changement.\n2. Vérifier.\n3. Répondre en trois lignes.\n` })
  for (const [name, description] of [
    ['radar-tiles', 'Règles du cache des tuiles : taille des zones, durée et limite de mémoire.'],
    ['open-meteo', 'Champs de l’API Open-Meteo que Nimbus utilise, avec leurs unités.'],
  ]) await api('POST', '/api/skill-library', { scope: 'project', projectId: nimbus.id, name, description, body: `# ${name}\n\nVoir \`src/lib\`.\n` })

  await api('PUT', '/api/instructions', { content: '# Partout\n\n- Réponds en français, court d’abord.\n- Aucune dépendance sans la proposer avant.\n' })
  await api('PUT', '/api/instructions/personal', { content: 'Je préfère les explications avec un exemple.\n' })
  await api('PATCH', `/api/projects/${nimbus.id}/instructions`, { mode: 'sillage', content: '# Nimbus\n\nApplication météo hors ligne. Les tests : `pnpm test`.\n' })
  const note = (name, description, body) => `---\nname: ${name}\ndescription: ${description}\nmetadata:\n  type: project\n---\n\n${body}\n`
  await api('PUT', '/api/me/memory/voyages.md', { content: note('voyages', 'Préférences de voyage', 'Pas plus de trois heures de route par jour.') })
  await api('PUT', '/api/me/memory/ecriture.md', { content: note('ecriture', 'Ton des messages', 'Phrases courtes, tutoiement.') })
  await api('PUT', `/api/projects/${nimbus.id}/memory/tuiles-du-radar.md`, { content: note('tuiles-du-radar', 'Pourquoi les tuiles étaient redemandées', 'La clé du cache doit arrondir la position.') })
  await api('PUT', `/api/projects/${nimbus.id}/memory/publication.md`, { content: note('publication', 'Étapes d’une publication', 'Tag, notes, puis mise en ligne le matin.') })

  await api('PUT', '/api/secrets', { name: 'LINEAR_TOKEN', value: 'fake-linear-token' })
  await api('PUT', '/api/secrets', { name: 'SENTRY_AUTH_TOKEN', value: 'fake-sentry-token' })
  const server = (name, transport, options = {}) => api('POST', '/api/mcp/servers', { name, transport, ...options })
  await server('linear', { type: 'http', url: 'http://127.0.0.1:9/mcp', headers: { Authorization: 'Bearer ${LINEAR_TOKEN}' } })
  await server('sentry', { type: 'stdio', command: 'sentry-mcp', args: ['--stdio'], env: { SENTRY_AUTH_TOKEN: '${SENTRY_AUTH_TOKEN}', SENTRY_ORG: '${SENTRY_ORG}' } }, { enabled: false })
  await server('radar-data', { type: 'stdio', command: 'node', args: ['tools/radar-mcp.mjs'], env: {} }, { projectId: nimbus.id })

  const token = (label, scopes, options = {}) => api('POST', '/api/tokens', { label, scopes, agent: 'claude', config: CLAUDE, ...options })
  await token('Raccourcis du téléphone', ['projects:read', 'tasks:read', 'tasks:write'])
  await token('Intégration continue', ['mcp', 'projects:read'], { projectIds: [nimbus.id], expiresAt: Date.now() + 20 * DAY })
  await token('Ancien script de sauvegarde', ['projects:read'])
  store.update('api_tokens', store.one("select id from api_tokens where label = 'Ancien script de sauvegarde'").id, { expiresAt: Date.now() - 3 * DAY })

  const profile = async (name, description, projectId, sites) => {
    const { id } = await api('POST', '/api/browser-profiles', { name, description, projectId })
    store.update('browser_profiles', id, { lastUsedAt: Date.now() - 2 * HOUR, signedInSites: sites })
    return id
  }
  await profile('Personnel', 'Mes comptes', null, ['github.com', 'example.com'])
  await profile('Recette', 'Comptes d’essai de Nimbus', nimbus.id, ['staging.nimbus.example'])

  for (const action of [
    { label: 'Lancer les tests', kind: 'task', command: 'pnpm test' },
    { label: 'Serveur de développement', kind: 'service', command: 'pnpm dev --port 5173', url: 'http://localhost:5173', description: 'La page se recharge seule.' },
    { label: 'Mesurer le poids de la page', kind: 'task', command: 'pnpm build && du -sh dist', subdir: 'src' },
  ]) await api('POST', `/api/projects/${nimbus.id}/actions`, action)
  store.insert('project_actions', { id: sceneId('proposed action'), projectId: nimbus.id, label: 'Purger le cache des tuiles', kind: 'task', command: 'rm -rf .cache/tiles', approvedAt: null, agentConversationId: made.long, createdAt: Date.now() - HOUR, updatedAt: Date.now() - HOUR })
  await api('POST', `/api/projects/${atlas.id}/actions`, { label: 'Lancer l’API', kind: 'service', command: 'pnpm dev', url: 'http://localhost:3000' })

  // Read from the database, never from the network: checked « tomorrow », so that no refresh is due.
  const feed = 'https://news.example.com/feed.xml'
  const { news } = await api('PUT', '/api/me/news', { enabled: false, sources: [{ url: feed, enabled: true }] })
  const article = (title, hours) => ({ url: `https://news.example.com/${sceneId(title)}`, title, summary: 'Un résumé de deux lignes, tel que le flux le donne, pour voir où la carte le coupe.', imageUrl: null, publishedAt: Date.now() - hours * HOUR, source: 'Le Fil technique' })
  store.insert('news_feeds', { url: feed, checkedAt: Date.now() + DAY, error: null, data: { title: 'Le Fil technique', fetchedAt: Date.now(), articles: [
    article('Des modèles plus courts pour les mêmes réponses', 3), article('Ce que change la nouvelle version de SQLite', 9), article('Mesurer la mémoire d’une application web', 27), article('Une carte du vent en moins de 12 kB', 50),
  ] } })
  await api('PUT', '/api/me/news', { ...news, enabled: true })
}

/** Tasks that succeed, fail, wait for a trigger, are paused or refuse a call, with a month of runs. */
async function automations(world) {
  const { api, store, user, nimbus, atlas } = world
  const task = async (project, input) => {
    const made = await api('POST', project ? `/api/projects/${project.id}/schedules` : '/api/schedules', { agent: 'claude', config: CLAUDE, maxDurationMinutes: 20, ...input })
    return made.schedule ?? made.task ?? made
  }
  const run = (id, name, status, ago, more = {}) => store.insert('scheduled_runs', {
    id: sceneId(`run ${name}`), taskId: id, trigger: 'schedule', status, scheduledFor: Date.now() - ago, startedAt: Date.now() - ago, finishedAt: status === 'running' ? null : Date.now() - ago + 3 * MINUTE, ...more,
  })
  const session = (name, id, title, options) => addConversation(store, name, { userId: user, projectId: nimbus.id, scheduleId: id, title, cwd: nimbus.workspacePath, ask: 'Exécution planifiée.', ...options })

  const triage = await task(nimbus, { name: 'Tri des issues du matin', prompt: 'Lis les nouvelles issues et range-les dans le board.', cadence: { kind: 'cron', expression: '30 8 * * 1-5' } })
  for (let day = 1; day <= 6; day++) {
    const failed = day === 2
    const conversationId = session(`triage ${day}`, triage.id, 'Tri des issues du matin', { ago: day * DAY, status: failed ? 'error' : 'idle', ...(failed ? { error: 'Le CLI n’a pas répondu en 20 minutes.' } : { answer: `${day + 1} issues rangées, aucune urgente.` }) })
    run(triage.id, `triage ${day}`, failed ? 'failed' : 'succeeded', day * DAY, { conversationId, ...(failed ? { error: 'Le CLI n’a pas répondu en 20 minutes.' } : { summary: `${day + 1} issues rangées, aucune urgente.` }) })
  }
  store.update('scheduled_tasks', triage.id, { lastRunAt: Date.now() - DAY })

  const store24 = await task(nimbus, { name: 'Veille de la fiche du store', agent: 'codex', config: CODEX, prompt: 'Préviens-moi si la fiche change.', cadence: { kind: 'interval', minutes: 360 }, checkScript: '#!/bin/sh\ncurl -sf https://store.example/nimbus | sha256sum\n', decisionsEnabled: true })
  store.update('scheduled_tasks', store24.id, { checkApprovedAt: Date.now() - 9 * DAY, lastRunAt: Date.now() - 2 * HOUR })
  run(store24.id, 'store 1', 'skipped', 2 * HOUR, { checkExitCode: 1, checkOutput: 'inchangée', checkDurationMs: 420 })
  run(store24.id, 'store 2', 'notified', 8 * HOUR, { checkExitCode: 11, checkOutput: 'La fiche a changé', summary: 'La fiche a changé', checkDurationMs: 510 })
  run(store24.id, 'store 3', 'timed_out', 14 * HOUR, { error: 'Durée maximale atteinte.', checkExitCode: 0, checkDurationMs: 380 })

  const paused = await task(atlas, { name: 'Rafraîchir les lieux, puis reconstruire l’index et comparer le nombre d’entrées avec la veille', prompt: 'Rafraîchis les lieux.', cadence: { kind: 'cron', expression: '0 3 * * *' } })
  run(paused.id, 'places', 'failed', 3 * DAY, { error: 'getaddrinfo ENOTFOUND download.example' })
  await api('PATCH', `/api/schedules/${paused.id}`, { enabled: false })
  store.update('scheduled_tasks', paused.id, { lastRunAt: Date.now() - 3 * DAY })

  const hook = await task(nimbus, { name: 'Répondre aux avis', prompt: 'Réponds à l’avis reçu.', cadence: { kind: 'webhook' } })
  const delivery = (name, verdict, ago, more = {}) => store.insert('automation_deliveries', {
    id: sceneId(`delivery ${name}`), taskId: hook.id, receivedAt: Date.now() - ago, headers: { 'content-type': 'application/json', 'user-agent': 'store-hooks/2' }, body: '{"rating":2,"text":"La carte ne s’ouvre plus"}', bytes: 49, verdict, subject: 'avis 1204', ...more,
  })
  const answered = session('review', hook.id, 'Répondre aux avis', { answer: 'Réponse publiée, et une carte ouverte.', ago: 4 * HOUR })
  run(hook.id, 'review', 'succeeded', 4 * HOUR, { conversationId: answered, trigger: 'webhook', summary: 'Réponse publiée, et une carte ouverte.' })
  delivery('1', 'launched', 4 * HOUR, { runId: sceneId('run review'), conversationId: answered, summary: 'Avis à deux étoiles' })
  delivery('2', 'filtered', 6 * HOUR, { reason: 'rating > 3' })
  delivery('3', 'unauthorized', 9 * HOUR)
  await task(null, { name: 'Résumé personnel du vendredi', prompt: 'Résume ma semaine.', cadence: { kind: 'cron', expression: '0 17 * * 5' } })
  world.tasks = { triage: triage.id, store: store24.id, paused: paused.id, hook: hook.id }
}

/** One followed in each state, for the panel of its session and the page of the pull requests. */
function pullRequests({ store, user, nimbus, atlas, sessions: made }) {
  const watch = (name, number, state, { project = nimbus, repo = REPOS.nimbus, issue = null, checks = 'success', history = [], more = {}, ...snapshot }) => store.insert('pull_request_watches', {
    id: sceneId(`watch ${name}`), projectId: project.id, conversationId: made[name], userId: user, repo, number, automatic: number % 2 === 0, state, issue,
    createdAt: Date.now() - 2 * DAY, checkedAt: Date.now() - 2 * MINUTE,
    // Far enough for nothing here to be checked, nor to wake its session.
    nextCheckAt: Date.now() + 365 * DAY,
    progress: { attempts: issue === 'attempts' ? 3 : 0, errors: 0, ...more, snapshot: { branch: 'feat/scene', base: 'main', head: String(number).padStart(40, '0'), draft: false, queued: false, checks, failures: [], conflict: false, changesRequested: false, seen: [], ...snapshot } },
    history: [{ at: Date.now() - 2 * DAY, action: 'started' }, ...history],
  })
  const ago = (minutes, action, more) => ({ at: Date.now() - minutes * MINUTE, action, ...more })
  watch('unread', 474, 'active', { branch: 'fix/units-toggle', history: [ago(90, 'woke', { events: ['failed'] }), ago(40, 'notified', { events: ['passed'] })] })
  watch('long', 482, 'active', { branch: 'feat/radar-prefetch', checks: 'failure', failures: ['Unit tests'], history: [ago(30, 'woke', { events: ['failed', 'comment'] })] })
  watch('conflict', 475, 'paused', { branch: 'fix/forecast-errors', issue: 'attempts', conflict: true, checks: 'failure', history: [ago(200, 'woke', { events: ['conflict'] }), ago(100, 'paused', { issue: 'attempts' })] })
  watch('unpushed', 470, 'active', { branch: 'chore/vite-7', draft: true, checks: 'pending' })
  watch('leftovers', 471, 'merged', { branch: 'docs/quickstart', history: [ago(1500, 'merging'), ago(1490, 'merged')] })
  watch('stopped', 468, 'closed', { branch: 'refactor/settings', history: [ago(900, 'closed')] })
  watch('atlas', 481, 'active', { project: atlas, repo: REPOS['atlas-api'], branch: 'feat/places-index', queued: true, more: { mergeHead: '1'.repeat(40) }, history: [ago(12, 'queued')] })
  const known = new Set(scenePulls().map(({ number }) => number))
  if (!known.has(482) || !known.has(481)) throw new Error('The pull requests followed no longer exist on the fake GitHub')
}

/** One finished with ratings and a failure, one running, one of a single model. */
function benchmarks({ store, user, dataDir }) {
  const config = (model) => ({ ...CLAUDE, model, permissionMode: 'bypassPermissions' })
  const variants = [
    { id: 'v1', label: 'Opus 5.6 · moyen', config: config('claude-opus-5-6') },
    { id: 'v2', label: 'Sonnet 5 · moyen', config: config('claude-sonnet-5') },
    { id: 'v3', label: 'GPT-6 Codex · moyen', config: { ...CODEX, askForApproval: 'never' } },
  ]
  const measured = (minutes, costUsd, model, toolCalls) => ({
    version: 3, durationMs: minutes * MINUTE, waitingMs: 0, firstTextMs: 2400, inputTokens: minutes * 90_000, outputTokens: minutes * 4200, cacheReadTokens: minutes * 60_000, cacheCreationTokens: 22_512,
    costUsd, toolCalls, toolErrors: 1, toolDurationMs: 9000, assistantMessages: 4, outputChars: 2400, contextTokens: 35_000, model, toolsByName: { Write: 4, Bash: toolCalls - 4 },
  })
  const add = (name, title, lineup, runs, ago) => {
    const id = sceneId(`benchmark ${name}`)
    store.insert('benchmarks', { id, userId: user, name: title, prompt: 'Crée la page d’accueil d’un café de quartier : un titre fort, la carte et un bouton de réservation.', variants: lineup, repetitions: runs.length / lineup.length, concurrency: 'parallel', maxConcurrentRuns: 2, maxDurationMinutes: 180, createdAt: Date.now() - ago, updatedAt: Date.now() - ago + 10 * MINUTE })
    for (const [index, [status, minutes, cost, rating]] of runs.entries()) {
      const variant = lineup[index % lineup.length]
      const runId = sceneId(`${name} run ${index}`)
      const going = status === 'running' || status === 'pending'
      const folder = join(dataDir, 'scene-runs', runId)
      write(folder, { 'index.html': `<!doctype html><html lang="fr"><meta charset="utf-8"><title>Café</title><body style="margin:0;font:20px system-ui;background:hsl(${index * 70} 45% 94%)"><main style="padding:12vh 8vw"><h1>Café Lenteur ${index + 1}</h1><p>Torréfaction maison et pâtisseries du matin.</p><button>Réserver une table</button></main></body></html>` })
      store.insert('personal_workspaces', { id: runId, userId: user, name: runId, path: folder, createdAt: Date.now() - ago })
      const conversationId = status === 'pending' ? null : addConversation(store, `${name} run ${index}`, { userId: user, workspaceId: runId, benchmarkId: id, agent: variant.config.agent, config: variant.config, title: `${variant.label} · ${Math.floor(index / lineup.length) + 1}`, cwd: folder, ask: 'Crée la page.', answer: status === 'running' ? 'Je commence par la carte.' : 'La page est prête.', ago, status: status === 'running' ? 'running' : 'idle' })
      store.insert('benchmark_runs', {
        id: runId, benchmarkId: id, variantId: variant.id, repetition: Math.floor(index / lineup.length) + 1, conversationId, status, startedAt: status === 'pending' ? null : Date.now() - ago, finishedAt: going ? null : Date.now() - ago + minutes * MINUTE,
        cliVersion: '2.1.358', metrics: going ? null : measured(minutes, cost, variant.config.model, 12 + index * 3), response: going ? null : 'Page construite, avec un bouton de réservation.', rating, error: status === 'failed' ? 'Le CLI a quitté avec le code 1' : null,
        previewToken: going ? null : sceneId(`preview ${runId}`), files: going ? null : [{ path: 'index.html', sizeBytes: 420, kind: 'page' }],
      })
    }
    return id
  }
  add('cafe', 'Page d’accueil d’un café', variants, [['succeeded', 6, 1.84, 5], ['succeeded', 4, 0.62, 4], ['succeeded', 3, 0.41, null], ['succeeded', 7, 1.7, null], ['succeeded', 4, 0.66, null], ['failed', 1, 0.12, null]], 3 * HOUR)
  add('forecast', 'Dessiner une courbe de température', variants, [['succeeded', 3, 0.9, null], ['running'], ['running']], 4 * MINUTE)
  add('parser', 'Écrire un parseur de formules', variants.slice(0, 2), [['succeeded', 9, 2.1, null], ['timed_out', 20, 3.4, null]], 2 * DAY)
}

/** The machine's services: what runs for each project, one that failed, one stopped, one nobody claims. */
function services({ edges, dataDir, nimbus, atlas, sessions: made }) {
  const origin = (name, projectId, conversationId) => {
    const token = sceneId(`origin ${name}`)
    write(join(dataDir, 'process-origins'), { [`${token}.json`]: JSON.stringify({ projectId, conversationId }) })
    return token
  }
  const unit = (name, description, state, more) => ({ name: `sillage-app-${name}.service`, description, state, subState: { active: 'running', failed: 'failed', inactive: 'dead', activating: 'auto-restart' }[state], minutes: 90, journal: [`${name} prêt`, 'GET / 200 12 ms', 'GET /api/forecast 200 48 ms'], ...more })
  writeServices(edges.folder, [
    unit('nimbus-preview', 'Aperçu de Nimbus', 'active', { command: '/usr/bin/node server.mjs --port 5173', cwd: nimbus.workspacePath, megabytes: 212, minutes: 26 * 60, enabled: true, ...(existsSync(join(edges.folder, 'group')) ? { group: readFileSync(join(edges.folder, 'group'), 'utf8').trim() } : {}), origin: origin('nimbus', nimbus.id, made.unread) }),
    unit('nimbus-tiles', 'Serveur de tuiles du radar', 'failed', { command: '/usr/bin/python3 -m http.server 8090', cwd: nimbus.workspacePath, result: 'exit-code', journal: ['Traceback (most recent call last):', 'OSError: [Errno 98] Address already in use'], origin: origin('tiles', nimbus.id, null) }),
    unit('atlas-api', 'API des lieux', 'active', { command: '/usr/bin/node src/main.js', cwd: atlas.workspacePath, megabytes: 148, minutes: 40, transient: true, origin: origin('atlas', atlas.id, made.atlas) }),
    unit('atlas-worker', 'Reconstruction de l’index', 'inactive', { command: '/usr/bin/node src/worker.js', cwd: atlas.workspacePath, origin: origin('worker', atlas.id, null) }),
    unit('notes', 'Carnet partagé de la maison', 'active', { command: '/usr/bin/python3 -m http.server 8181', cwd: '/srv/notes', megabytes: 21, minutes: 12 * 24 * 60, enabled: true }),
  ])
}

/** A message of every kind, with who sent it, read and unread, and the decisions some of them ask for. */
function messages(world) {
  const { store, user, nimbus, atlas, sessions: made, tasks, cards } = world
  const now = Date.now()
  const add = (name, kind, source, data, { ago = HOUR, read = false, project = nimbus.id, actions = [], title = 'Sillage', body = '', markdown = null, url = '/', ...more } = {}) => store.insert('notification_records', {
    id: sceneId(`message ${name}`), userId: user, projectId: project, kind, sourceType: source[0], sourceId: source[1], tag: sceneId(`tag ${name}`), title, body, url, data, actions, markdown,
    createdAt: now - ago, updatedAt: now - ago, readAt: read ? now - ago + MINUTE : null, ...more,
  })
  const decide = (name, { question, context = '', options, source, label, hours = 20, status = 'pending', project = nimbus, conversation = 'unread', ...more }) => {
    const id = sceneId(`decision ${name}`)
    store.insert('decisions', { id, projectId: project.id, conversationId: made[conversation], userId: user, sourceKind: source, sourceLabel: label, question, context, options, expiresAt: now + hours * HOUR, status, createdAt: now - 40 * MINUTE, ...more })
    return { id, data: { kind: 'decision', decisionId: id, question, sourceLabel: label, sourceKind: source, projectName: project.name } }
  }
  const replies = (options) => options.map((option, index) => ({ id: `option-${index}`, kind: 'reply', option }))

  const publish = decide('publish', { question: 'Publier la version 0.9 ce soir ?', context: 'Les tests passent. Il reste un avertissement de contraste sur les heures passées.', options: ['Ce soir', 'Demain matin', 'Attendre'], defaultOption: 'Demain matin', source: 'schedule', label: 'Veille de la fiche du store', taskId: tasks.store })
  add('publish', 'decision', ['decision', publish.id], publish.data, { ago: 6 * MINUTE, actions: replies(['Ce soir', 'Demain matin', 'Attendre']) })
  const branches = decide('branches', { question: 'Supprimer les deux fichiers oubliés de docs/quickstart ?', options: ['Oui', 'Non'], source: 'worktree', label: 'docs/quickstart', hours: 3, worktreePath: world.treePaths[world.trees.leftovers] })
  add('branches', 'decision', ['decision', branches.id], branches.data, { ago: 38 * MINUTE, actions: replies(['Oui', 'Non']) })
  const place = decide('place', { question: 'Garder l’index des lieux dans l’application ?', context: '4 Mo de plus, mais la recherche marche hors ligne.', options: ['Dans l’application', 'Dans Atlas'], source: 'board', label: `#${cards.index.number}`, cardId: cards.index.id, project: atlas, conversation: 'atlas' })
  add('place', 'decision', ['decision', place.id], place.data, { ago: 2 * HOUR, project: atlas.id, actions: replies(['Dans l’application', 'Dans Atlas']) })
  decide('answered', { question: 'Quel fond de carte garder ?', options: ['Protomaps', 'OpenFreeMap'], source: 'webhook', label: 'Répondre aux avis', status: 'answered', answerOption: 'Protomaps', answeredBy: user, resolvedAt: now - 5 * HOUR, deliveredAt: now - 5 * HOUR })

  add('request', 'cliRequest', ['conversation', made.dirty], { kind: 'cliRequest', request: 'permission', conversationId: made.dirty, projectId: nimbus.id, conversationTitle: 'Badge de l’âge des prévisions', detail: 'Bash : pnpm test' }, { ago: 3 * HOUR, read: true, resolvedAt: now - 3 * HOUR + 2 * MINUTE })
  add('turn', 'turnCompleted', ['conversation', made.unread], null, { ago: 12 * MINUTE, title: 'Garder l’unité choisie', body: 'L’unité est retenue par compte.' })
  add('limit', 'usageLimit', ['conversation', made.atlas], { kind: 'usageLimit', conversationId: made.atlas, projectId: atlas.id, conversationTitle: 'Indexer les lieux au démarrage', resetsAt: now + 2 * HOUR, resumeAt: now + 2 * HOUR + MINUTE, reason: null }, { ago: 80 * MINUTE, project: atlas.id })
  add('expiry', 'credentialExpiry', ['system', 'claude-login'], { kind: 'credentialExpiry', agent: 'claude', loginExpiresAt: new Date(now + 3 * DAY).toISOString() }, { ago: 5 * HOUR, project: null })
  add('failed', 'scheduleFailed', ['schedule', tasks.triage], { kind: 'scheduleFailed', taskId: tasks.triage, projectId: nimbus.id, taskName: 'Tri des issues du matin', error: 'Le CLI n’a pas répondu en 20 minutes.' }, { ago: 2 * DAY, actions: [{ id: 'retry', kind: 'run', label: 'retry', operation: { type: 'schedule.rerun', taskId: tasks.triage } }] })
  add('breaker', 'scheduleFailed', ['schedule', tasks.hook], { kind: 'scheduleFailed', taskId: tasks.hook, projectId: nimbus.id, taskName: 'Répondre aux avis', error: null, pausedAfter: 20 }, { ago: 3 * DAY, read: true })
  add('pull', 'pullRequest', ['conversation', made.long], { kind: 'pullRequest', conversationId: made.long, projectId: nimbus.id, repo: REPOS.nimbus, number: 482, events: ['failed', 'comment'], issue: null }, { ago: 30 * MINUTE })
  add('disk', 'storage', ['system', 'storage-disk'], { kind: 'storage', reason: 'disk', bytes: 3 * 1024 ** 3 }, { ago: 7 * HOUR, project: null })
  add('memory', 'sessionMemory', ['conversation', made.long], { kind: 'sessionMemory', conversationId: made.long, projectId: nimbus.id, conversationTitle: 'Les tuiles du radar', reason: 'near', limitMb: 6144 }, { ago: 8 * HOUR, read: true })
  add('update', 'update', ['system', 'update'], { kind: 'update', version: '0.64.0' }, { ago: 9 * HOUR, project: null, actions: [{ id: 'update', kind: 'open', label: 'update', to: '/settings/a-propos?update=1' }] })
  add('site', 'browserSite', ['system', 'site'], { kind: 'browserSite', profileId: store.one("select id from browser_profiles where name = 'Recette'").id, profileName: 'Recette', domain: 'staging.nimbus.example', state: 'signed_out' }, { ago: 11 * HOUR })
  add('bell', 'terminal', ['system', 'terminal'], { kind: 'terminal', projectId: nimbus.id, projectName: 'Nimbus', terminalId: sceneId('terminal'), terminalTitle: 'pnpm test --watch' }, { ago: 13 * HOUR, read: true })
  const notice = (name, title, body, options) => add(name, 'notice', ['schedule', tasks.store], { kind: 'notice', title, body, conversationId: made.unread, taskId: tasks.store, projectId: nimbus.id, projectName: 'Nimbus', sourceLabel: 'Veille de la fiche du store', sourceKind: 'schedule' }, { ...options, markdown: `${options.markdown ?? body}\n\nSuivi dans card:${cards.contrast.number}.` })
  notice('store', 'La fiche du store a changé', 'La nouvelle capture est en ligne depuis 14 h 02.', { ago: 8 * HOUR, markdown: 'La nouvelle capture est en ligne **depuis 14 h 02**.', repeatCount: 4, actions: [{ id: 'link-0', kind: 'open', to: 'https://store.example/nimbus', text: 'Voir la fiche' }] })
  notice('report', 'Rapport du matin : treize prévisions servies hors ligne, deux erreurs, et une page de réglages ouverte plus longtemps que d’habitude', 'Neuf points, dont deux à regarder.', { ago: 25 * HOUR, read: true, markdown: Array.from({ length: 9 }, (_, index) => `- Point ${index + 1} du rapport.`).join('\n') })
}

/** Sessions held where they need someone, by the CLI itself: their buttons work. One keeps running until it is stopped. */
async function liveSessions({ api, store, nimbus, atlas, trees: tree, cards }) {
  const start = async (project, title, text, more = {}) => {
    const made = await api('POST', `/api/projects/${project.id}/conversations`, { agent: 'claude', config: CLAUDE, title, firstMessage: { clientMessageId: sceneId(title), text, attachments: [] }, ...more })
    return (made.conversation ?? made).id
  }
  const waits = [
    await start(nimbus, 'Combien de prévisions garder', 'question sur le cache', { cardId: cards.index.id }),
    await start(nimbus, 'Installer la bibliothèque hors ligne', 'permission pour installer', { worktreeId: tree.untouched }),
    await start(atlas, 'Garder les réponses dix minutes', 'plan du cache'),
  ]
  const runs = [
    await start(nimbus, 'Tests de bout en bout du premier lancement', 'attends la fin des tests', { cardId: cards.crash.id, worktreeId: tree.conflict }),
    await start(nimbus, 'Relire avec le serveur ouvert', 'fond'),
  ]
  await api('POST', `/api/projects/${nimbus.id}/terminals`, {})
  const waiting = () => waits.filter((id) => store.one('select status from conversations where id = ?', id).status === 'awaiting_input').length
  for (let tries = 0; waiting() < waits.length && tries < 120; tries++) await delay(250)
  if (waiting() < waits.length || !existsSync(nimbus.workspacePath)) throw new Error('The live sessions did not reach the point where they wait')
  await delay(4000)
  return { waits, runs }
}
