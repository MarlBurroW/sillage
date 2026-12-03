// Fictional data for the session sections study. Session fields follow what SessionRow reads;
// `section` is the proposed `conversations.section_id`, null for sessions outside any section.

// Two projects: several repositories worked on by subject (the request that started the study),
// and this repository, where sections would be areas of the product.
export const projects = {
  work: {
    id: 'plateforme', name: 'Plateforme', color: '#6bb8f5', path: '~/work/plateforme',
    board: { todo: 4, in_progress: 2, review: 1 }, trees: ['dirty', 'unmerged', 'merged'], automations: 1, archived: 37,
  },
  sillage: {
    id: 'sillage', name: 'sillage', logo: true, color: '#8f9bff', path: '~/projects/sillage',
    board: { todo: 15, in_progress: 2, review: 6 }, trees: ['dirty', 'unmerged', 'merged', 'merged'], automations: 6, archived: 212,
  },
}

// color: only variant D shows it, chosen per section like a project's colour.
export const sections = {
  work: [
    { id: 'kafka', name: 'Migration Kafka', color: '#6bb8f5' },
    { id: 'pg', name: 'Latence PostgreSQL', color: '#e0a64f' },
    { id: 'oncall', name: 'Astreinte', color: '#e5727a' },
    { id: 'tooling', name: 'Outillage interne', color: '#6fd3a8' },
  ],
  sillage: [
    { id: 'desktop', name: 'Desktop', color: '#8f9bff' },
    { id: 'clis', name: 'Intégration des CLI', color: '#e58fd0' },
    { id: 'site', name: 'Site web', color: '#6fd3a8' },
  ],
}

// status: running | awaiting | idle. git: merged | dirty | unmerged | leftovers (absent: no worktree).
export const sessions = {
  work: [
    { id: 'w1', section: null, agent: 'claude', title: 'Revue des PR du jour', status: 'running', age: '1 min' },
    { id: 'w2', section: null, agent: 'codex', title: 'Question sur le state Terraform', age: '2 h' },
    { id: 'w3', section: 'kafka', agent: 'claude', title: 'Producteur Go : nouveaux topics', git: 'unmerged', branch: 'feat/kafka-producer', age: '12 min' },
    { id: 'w4', section: 'kafka', agent: 'codex', title: 'Chart Helm du consumer', status: 'awaiting', age: '25 min' },
    { id: 'w5', section: 'kafka', agent: 'claude', title: 'Runbook de bascule', card: 41, age: '3 h' },
    { id: 'w6', section: 'pg', agent: 'claude', title: 'Analyse pg_stat_statements', unread: true, age: '40 min' },
    { id: 'w7', section: 'pg', agent: 'claude', title: 'Pool PgBouncer', status: 'running', git: 'dirty', branch: 'fix/pgbouncer-pool', age: '3 min' },
    { id: 'w8', section: 'pg', agent: 'copilot', title: 'Dashboard Grafana latence', age: '1 j' },
    { id: 'w9', section: 'oncall', agent: 'claude', title: 'Incident disque node-07', unread: true, age: '5 h' },
    { id: 'w10', section: 'oncall', agent: 'codex', title: 'Post-mortem du 28/11', git: 'merged', branch: 'docs/postmortem-1128', age: '2 j' },
    { id: 'w11', section: 'tooling', agent: 'claude', title: 'Script de rotation des secrets', age: '4 j' },
    { id: 'w12', section: 'tooling', agent: 'opencode', title: 'CLI interne : sous-commande deploy', git: 'merged', branch: 'feat/cli-deploy', age: '1 sem' },
    { id: 'w13', section: 'tooling', agent: 'claude', title: 'Lint des manifests Kubernetes', age: '2 sem' },
  ],
  sillage: [
    { id: 's1', section: null, agent: 'claude', title: 'Sections de sessions', status: 'running', git: 'dirty', branch: 'design/session-sections', age: '1 min' },
    { id: 's2', section: null, agent: 'claude', title: 'Revue PR #27 node-pty / npm 12', status: 'awaiting', age: '9 h' },
    { id: 's3', section: 'desktop', agent: 'claude', title: 'Écran de démarrage Desktop', git: 'leftovers', branch: 'design/desktop-splash', age: '3 j' },
    { id: 's4', section: 'desktop', agent: 'codex', title: 'Mise à jour auto sous Windows', unread: true, age: '1 j' },
    { id: 's5', section: 'desktop', agent: 'claude', title: 'Barre de titre dédiée', git: 'merged', branch: 'feat/desktop-titlebar', age: '5 j' },
    { id: 's6', section: 'clis', agent: 'claude', title: 'Veille Grok', age: '13 h' },
    { id: 's7', section: 'clis', agent: 'claude', title: 'Veille OpenCode', age: '13 h' },
    { id: 's8', section: 'clis', agent: 'grok', title: 'Réveils des sous-agents Grok', status: 'running', age: '4 min' },
    { id: 's9', section: 'clis', agent: 'copilot', title: 'Comptes Copilot', git: 'merged', branch: 'feat/copilot-accounts', age: '6 j' },
    { id: 's10', section: 'site', agent: 'claude', title: 'Visite commentée du site', age: '4 j' },
    { id: 's11', section: 'site', agent: 'claude', title: 'Refonte du site', git: 'merged', branch: 'feat/site-redesign', age: '2 sem' },
  ],
}

// Rail decoration only: the study is about the column.
export const railProjects = [
  { id: 'plateforme', name: 'Plateforme', color: '#6bb8f5', dot: 'running' },
  { id: 'sillage', name: 'sillage', logo: true, color: '#8f9bff', dot: 'awaiting' },
  { id: 'chaos', name: 'Chaosfolk', color: '#6fd3a8' },
  { id: 'photos', name: 'Photos', color: '#e58fd0' },
]

// Board: the project's tag catalog (unchanged by the proposal) and its cards. `topic` is the
// proposed single topic of a card; `sessions` are the conversations attached to it.
export const tags = {
  work: [
    { id: 'infra', name: 'infra', color: '#6bb8f5' },
    { id: 'perf', name: 'perf', color: '#e0a64f' },
    { id: 'bug', name: 'bug', color: '#e5727a' },
    { id: 'doc', name: 'doc', color: '#9aa3b5' },
    { id: 'feature', name: 'feature', color: '#6fd3a8' },
  ],
  sillage: [
    { id: 'claude', name: 'claude', color: '#d97757' },
    { id: 'grok', name: 'grok', color: '#9aa3b5' },
    { id: 'robustesse', name: 'robustesse', color: '#e5727a' },
    { id: 'feature', name: 'feature', color: '#6fd3a8' },
  ],
}

export const cards = {
  work: [
    { number: 44, column: 'todo', title: 'Rejouer les messages en échec', topic: 'kafka', tags: ['feature'], excerpt: 'Une commande pour renvoyer les messages de la dead letter queue après correction.', sessions: [] },
    { number: 47, column: 'todo', title: 'Index manquant sur orders.created_at', topic: 'pg', tags: ['perf'], excerpt: 'Repéré dans pg_stat_statements : 38 % du temps d’écriture.', sessions: [] },
    { number: 49, column: 'todo', title: 'Alerte disque à 80 %', topic: 'oncall', tags: ['infra'], excerpt: '', sessions: [] },
    { number: 50, column: 'todo', title: 'Nettoyer les vieux charts', topic: null, tags: ['infra'], excerpt: 'Supprimer les releases Helm sans déploiement depuis six mois.', sessions: [] },
    { number: 52, column: 'todo', title: 'Doc d’onboarding de l’astreinte', topic: 'oncall', tags: ['doc'], excerpt: '', sessions: [] },
    { number: 43, column: 'in_progress', title: 'Producteur Go : topics v2', topic: 'kafka', tags: ['feature'], excerpt: 'Écrire sur les nouveaux topics partitionnés par client.', sessions: ['w3'] },
    { number: 41, column: 'in_progress', title: 'Runbook de bascule Kafka', topic: 'kafka', tags: ['doc'], excerpt: 'Étapes de bascule vers le nouveau cluster, retour arrière compris.', sessions: ['w5'] },
    { number: 45, column: 'in_progress', title: 'Pool PgBouncer saturé', topic: 'pg', tags: ['perf', 'bug'], excerpt: 'Les connexions restent ouvertes après un timeout côté API.', sessions: ['w7', 'w6'] },
    { number: 46, column: 'review', title: 'Dashboard latence p99', topic: 'pg', tags: ['perf'], excerpt: '', sessions: ['w8'] },
    { number: 40, column: 'done', title: 'Post-mortem du 28/11', topic: 'oncall', tags: ['doc'], excerpt: '', sessions: ['w10'] },
  ],
  sillage: [
    { number: 190, column: 'todo', title: 'Reprise de la mise à jour auto après échec', topic: 'desktop', tags: ['robustesse'], excerpt: '', sessions: [] },
    { number: 188, column: 'todo', title: 'Compaction à la reprise (idleCompaction)', topic: 'clis', tags: ['claude', 'feature'], excerpt: 'Relevé par la veille planifiée du 3 déc.', sessions: [] },
    { number: 192, column: 'todo', title: 'Changelog du site en français', topic: 'site', tags: ['feature'], excerpt: '', sessions: [] },
    { number: 189, column: 'in_progress', title: 'Réveils des sous-agents Grok', topic: 'clis', tags: ['grok'], excerpt: '', sessions: ['s8'] },
    { number: 191, column: 'in_progress', title: 'Barre de titre dédiée', topic: 'desktop', tags: ['feature'], excerpt: '', sessions: ['s5'] },
    { number: 186, column: 'review', title: 'Visite commentée du site', topic: 'site', tags: ['feature'], excerpt: '', sessions: ['s10'] },
    { number: 185, column: 'done', title: 'Comptes Copilot', topic: 'clis', tags: ['feature'], excerpt: '', sessions: ['s9'] },
  ],
}
