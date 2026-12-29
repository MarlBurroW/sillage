/**
 * Every screen of the router at desk size, on an instance seeded by seed.mjs: its name, its address
 * and the screen of the approved drawing that shows it (by the identifier of its switcher; a second
 * value lays a state over it). One list, for the check of the frame, the captures side by side
 * and the console of every page, so that a new route is added once and seen everywhere.
 *
 * `kind` is the width its content takes: `read`, `manage` or `survey`.
 */

const SETTINGS = {
  compte: 'r-compte', general: null, apparence: 'r-apparence', fonctionnalites: 'r-fonct', veille: 'r-veille', sons: 'r-sons', radio: 'r-radio', navigateur: 'r-nav',
  'navigateurs-sillage': 'r-navs', notifications: 'r-notif', claude: 'cli', codex: 'r-codex', opencode: 'r-opencode', grok: 'r-grok', antigravity: 'r-anti', copilot: 'r-copilot',
  'other-agents': 'r-acp', limites: 'r-limites', mcp: 'mcp', consignes: 'r-consignes', skills: 'r-skills', api: 'r-api', git: 'r-git', secrets: ['etats', { st: 'rempli' }], voix: 'r-voix',
  archivage: 'r-archivage', stockage: 'r-stockage', 'acces-distant': 'r-distant', sessions: 'r-sessions', fichiers: 'r-fichiers', apercus: 'r-apercus', 'outils-agents': 'r-outils',
  comptes: 'r-comptes', 'a-propos': 'r-apropos', 'notes-de-version': 'r-notes',
}

const PROJECT_TABS = { instructions: 'consignes', memory: 'memoire', skills: 'skills', mcp: 'mcp', browsers: 'navigateurs', agents: 'agents', pullRequests: 'pulls' }

/** The tools of the panel, under the names the drawing gives them. */
const PANEL = { files: 'files', git: 'git', history: 'history', terminals: 'terms', actions: 'acts', preview: 'preview', card: 'card', agents: 'agents', browser: 'browser', mcp: 'mcp' }

/** `get` reads the API of the instance, signed in: `(path) => json`. */
export async function deskScreens(get) {
  const list = async (path, key) => {
    const read = await get(path).catch(() => null)
    return Array.isArray(read) ? read : read?.[key] ?? []
  }
  const projects = await list('/api/projects', 'projects')
  const project = projects.find(({ name }) => name === 'Nimbus') ?? projects[0]
  const at = `/p/${project.id}`
  const [sessions, schedules, everywhere, notifications, benchmarks, skills, mine, profiles, pulls, folders] = await Promise.all([
    list(`/api/projects/${project.id}/conversations`, 'conversations'), list('/api/schedules', 'schedules'), list(`/api/projects/${project.id}/schedules`, 'schedules'), list('/api/notifications', 'notifications'),
    list('/api/benchmarks', 'benchmarks'), list('/api/skill-library', 'skills'), list('/api/conversations', 'conversations'), list('/api/browser-profiles', 'profiles'), list('/api/pull-requests', 'pulls'), list('/api/discussions/workspaces', 'workspaces'),
  ])
  // A discussion is a conversation without a project; so is each run of a benchmark, which has a page of its own.
  const discussion = mine.find(({ projectId, title }) => !projectId && title.startsWith('Itinéraire'))
  const added = await list('/api/acp-agents', 'agents')
  const remote = (await get('/api/system/instance').catch(() => null))?.profile === 'desktop'
  const titled = (title) => sessions.find((session) => session.title.startsWith(title))
  const talk = (name, session, drawn) => session ? [{ name, path: `${at}/c/${session.id}`, kind: 'read', drawn }] : []
  const task = (name, found, drawn, search = '') => found ? [{ name, path: `${found.projectId ? `/p/${found.projectId}/schedules` : '/automations'}/${found.id}${search}`, kind: 'manage', drawn }] : []
  const one = (name, found, path, kind, drawn) => found ? [{ name, path, kind, drawn }] : []
  const tasks = [...schedules, ...everywhere]
  const hook = tasks.find(({ cadence }) => cadence?.kind === 'webhook')
  const checked = tasks.find(({ checkScript, name }) => checkScript || name.startsWith('Veille de la fiche'))
  return [
    { name: 'home', path: '/home', kind: 'read', drawn: 'ed-accueil' },
    { name: 'draft', path: `${at}/c/new`, kind: 'read', drawn: 'new' },
    { name: 'draft-card', path: `${at}/c/new?card=7`, kind: 'read', drawn: 'ed-carte' },
    ...talk('conversation', titled('Garder l’unité choisie') ?? sessions.find(({ status }) => status === 'idle'), 'conv'),
    ...talk('conversation-failed', titled('Mettre à jour les dépendances'), null),
    ...talk('request-permission', titled('Installer la bibliothèque'), 'run'),
    ...talk('request-question', titled('Combien de prévisions'), 'th-question'),
    ...talk('running', titled('Tests de bout en bout'), ['conv', { conv: 'run' }]),
    { name: 'discussion-draft', path: '/discussions/new', kind: 'read', drawn: 'ed-discussion' },
    ...one('discussion', discussion, `/discussions/${discussion?.id}`, 'read', 'disc'),
    { name: 'discussion-files', path: '/discussions/files', kind: 'manage', drawn: 'discfiles' },
    ...one('discussion-folder', folders[0], `/discussions/files/${folders[0]?.id}`, 'read', 'discfolder'),
    { name: 'personal-memory', path: '/discussions/memory', kind: 'manage', drawn: 'memoire' },
    { name: 'project-new', path: '/projects/new', kind: 'read', drawn: 'ed-projet' },
    { name: 'project', path: at, kind: 'manage', drawn: 'projet' },
    // The panel has no address: checks/frame/site.mjs opens it on the tool asked for.
    ...Object.entries(PANEL).flatMap(([tool, pane]) => talk(`panel-${tool}`, titled('Add offline caching'), ['conv', { panel: 1, pane }]).map((screen) => ({ ...screen, path: `${screen.path}?panel=${tool}` }))),
    { name: 'worktrees', path: `${at}/worktrees`, kind: 'manage', drawn: 'trees' },
    { name: 'board', path: `${at}/board`, kind: 'survey', drawn: 'board' },
    { name: 'card', path: `${at}/board?carte=11`, kind: 'survey', drawn: 'card' },
    { name: 'project-automations', path: `${at}/schedules`, kind: 'manage', drawn: 'autos' },
    ...task('schedule', tasks.find(({ name }) => name.startsWith('Tri des issues')) ?? tasks[0], ['autos', { auto: 'veille' }]),
    ...task('schedule-check', checked, 'ed-tache'),
    ...task('webhook', hook, 'ed-webhook'),
    ...task('webhook-runs', hook, 'ed-journal', '?view=history'),
    ...task('automation', tasks.find(({ projectId }) => !projectId), null),
    { name: 'automations', path: '/automations', kind: 'manage', drawn: 'automations' },
    { name: 'project-pulls', path: `${at}/pulls`, kind: 'manage', drawn: 'projpulls' },
    { name: 'project-pull', path: `${at}/pulls/${pulls.find(({ projectId }) => projectId === project.id)?.number ?? 482}`, kind: 'read', drawn: 'pr' },
    { name: 'pulls', path: '/pulls', kind: 'manage', drawn: 'prs' },
    { name: 'pull', path: `/pulls/acme/nimbus/${pulls[0]?.number ?? 482}`, kind: 'read', drawn: 'pr' },
    { name: 'activity', path: '/wall', kind: 'survey', drawn: 'act' },
    { name: 'notifications', path: '/notifications', kind: 'manage', drawn: 'notif' },
    ...one('notification', notifications[0], `/notifications/${(notifications.find(({ kind }) => kind === 'notice') ?? notifications[0])?.id}`, 'manage', 'notifmsg'),
    { name: 'decisions', path: '/decisions', kind: 'manage', drawn: 'decisions' },
    { name: 'services', path: '/services', kind: 'survey', drawn: 'services' },
    { name: 'resources', path: '/resources', kind: 'survey', drawn: 'resources' },
    { name: 'consumption', path: '/consumption', kind: 'survey', drawn: 'consumption' },
    { name: 'benchmarks', path: '/benchmarks', kind: 'manage', drawn: 'benchs' },
    { name: 'benchmark-new', path: '/benchmarks/new', kind: 'manage', drawn: 'benchnew' },
    ...one('benchmark', benchmarks[0], `/benchmarks/${(benchmarks.find(({ name }) => name.startsWith('Page d’accueil')) ?? benchmarks[0])?.id}`, 'survey', 'bench'),
    ...one('skill', skills[0], `/skills/${skills[0]?.id}`, 'manage', 'ed-skill'),
    ...one('browser-profile', profiles[0], `/browser-profiles/${profiles[0]?.id}`, 'manage', 'ed-profil'),
    ...Object.entries(PROJECT_TABS).map(([section, tab]) => ({ name: `project-${section.toLowerCase()}`, path: `${at}?section=${section}`, kind: 'manage', drawn: ['projet', { tab }] })),
    ...added.map(({ key }, index) => ({ name: `settings-${key}`, path: `/settings/${key}`, kind: 'manage', drawn: index ? 'r-kimi' : 'r-maison' })),
    // Remote access belongs to Sillage Desktop, whose server alone answers it.
    ...Object.entries(SETTINGS).filter(([section]) => section !== 'acces-distant' || remote).map(([section, drawn]) => ({ name: `settings-${section}`, path: `/settings/${section}`, kind: 'manage', drawn })),
    { name: 'not-found', path: '/nowhere', kind: 'manage', drawn: null },
    // The parts themselves, with every state of theirs.
    ...['foundations', 'bars', 'lists', 'forms', 'states', 'layers', 'column'].map((part) => ({ name: `design-${part}`, path: `/design?part=${part}`, kind: 'manage', drawn: null })),
  ]
}
