// Fictional data for the column head study. Shapes follow what ProjectColumn already reads:
// board card counts per column, worktree states, automation count, visibility, live terminals.

// trees: one entry per extra worktree, by state (WorktreeTag vocabulary).
export const projects = {
  busy: {
    id: 'sillage', name: 'sillage', logo: true, color: '#8f9bff', path: '~/projects/sillage',
    visibility: 'private', members: 1, terminals: 1,
    board: { todo: 15, in_progress: 2, review: 77 },
    trees: ['dirty', 'unmerged', 'merged', 'merged', 'merged', 'merged', 'merged', 'leftovers', 'leftovers'],
    automations: 6, paused: 1, nextRun: '14:00', archived: 212,
  },
  calm: {
    id: 'photos', name: 'Photos', color: '#e58fd0', path: '~/projects/photos',
    visibility: 'shared', members: 3, terminals: 0,
    board: {}, trees: [], automations: 0, paused: 0, nextRun: null, archived: 9,
  },
}

// Rail decoration only: the study is about the column.
export const railProjects = [
  { id: 'sillage', name: 'sillage', logo: true, color: '#8f9bff', dot: 'running' },
  { id: 'power', name: 'Power Rush', color: '#f59e6b', dot: 'awaiting' },
  { id: 'chaos', name: 'Chaosfolk', color: '#6fd3a8' },
  { id: 'atlas', name: 'Atlas API', color: '#6bb8f5', dot: 'running' },
  { id: 'photos', name: 'Photos', color: '#e58fd0' },
  { id: 'infra', name: 'Infra marldev', color: '#d9c36a' },
]

// status: running | awaiting | idle. git: merged | dirty | unmerged | leftovers | missing (absent: no worktree).
export const sessions = {
  busy: [
    { id: 's1', agent: 'claude', title: 'Header de la colonne projet', status: 'running', git: 'dirty', branch: 'design/column-head', age: '1 min' },
    { id: 's2', agent: 'codex', title: 'Extension de contrôle du navigateur', status: 'running', age: '2 min' },
    { id: 's3', agent: 'claude', title: 'Worktrees et accès GitHub', unread: true, git: 'merged', branch: 'feat/worktrees-table', age: '1 h' },
    { id: 's4', agent: 'claude', title: 'OAuth pour les serveurs MCP', git: 'merged', branch: 'feat/mcp-oauth', card: 181, age: '3 h' },
    { id: 's5', agent: 'claude', title: 'Revue PR #27 node-pty / npm 12', status: 'awaiting', age: '9 h' },
    { id: 's6', agent: 'claude', title: 'Veille Grok', age: '13 h' },
    { id: 's7', agent: 'claude', title: 'Veille OpenCode', age: '13 h' },
    { id: 's8', agent: 'codex', title: 'Tuiles des agents', favorite: true, git: 'merged', branch: 'design/agent-cards', age: '1 j' },
    { id: 's9', agent: 'claude', title: 'Variantes d’alerte', git: 'unmerged', branch: 'design/alert-variants', age: '1 j' },
    { id: 's10', agent: 'claude', title: 'Écran de démarrage Desktop', git: 'leftovers', branch: 'design/desktop-splash', age: '3 j' },
    { id: 's11', agent: 'grok', title: 'Contributeurs dans À propos', git: 'merged', branch: 'feat/about-contributors', age: '3 j' },
    { id: 's12', agent: 'claude', title: 'Dossier média des conversations', git: 'merged', branch: 'feat/conversation-media', age: '4 j' },
    { id: 's13', agent: 'opencode', title: 'Invite de mise à jour', git: 'leftovers', branch: 'feat/update-prompt', age: '4 j' },
    { id: 's14', agent: 'claude', title: 'Purge de la base', card: 176, git: 'merged', branch: 'feat/storage', age: '1 sem' },
    { id: 's15', agent: 'codex', title: 'Lancement rapide depuis le board', git: 'merged', branch: 'feat/board-quick-launch', age: '2 sem' },
    { id: 's16', agent: 'claude', title: 'Onglet Ressources', age: '2 sem' },
    { id: 's17', agent: 'claude', title: 'Bouton principal Aurore', git: 'merged', branch: 'design/primary-button', age: '2 sem' },
    { id: 's18', agent: 'claude', title: 'Film Sillage, novembre', age: '3 sem' },
  ],
  calm: [
    { id: 'p1', agent: 'claude', title: 'Grille adaptée au téléphone', age: '2 j' },
    { id: 'p2', agent: 'claude', title: 'Import par glisser-déposer', age: '1 sem' },
    { id: 'p3', agent: 'codex', title: 'Miniatures plus rapides', age: '3 sem' },
  ],
}
