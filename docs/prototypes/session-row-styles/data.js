// Fictional data for the session row styles study. Fields follow what SessionRow can read today
// (status, signals, card, favorite, worktree state and branch, metrics), plus `excerpt`, which no
// DTO carries yet: only the Preview variant needs it.
//
// status: running | awaiting | error | idle. loop: armed loops. context: share of the context window
// in use (metrics.context). git: dirty | unmerged | merged |
// leftovers | missing | untouched (absent: main tree). excerpt.from: agent | user.

export const projects = {
  sillage: { id: 'sillage', name: 'sillage', logo: true, color: '#8f9bff', path: '~/projects/sillage', board: { todo: 15, in_progress: 2, review: 6 }, trees: 9, treesDone: 4, automations: 6, archived: 212 },
  plateforme: { id: 'plateforme', name: 'Plateforme', color: '#6bb8f5', path: '~/work/plateforme' },
  recettes: { id: 'recettes', name: 'Recettes', color: '#e0a64f', path: '~/projects/recettes' },
}

export const railProjects = [
  { id: 'sillage', name: 'sillage', logo: true, color: '#8f9bff' },
  { id: 'plateforme', name: 'Plateforme', color: '#6bb8f5', dot: 'awaiting' },
  { id: 'recettes', name: 'Recettes', color: '#e0a64f' },
]

export const topics = [
  { id: 'site', name: 'Site web', color: '#6fd3a8' },
  { id: 'clis', name: 'Intégration des CLI', color: '#e58fd0' },
  { id: 'desktop', name: 'Desktop', color: '#8f9bff' },
]

export const sessions = [
  { id: 's1', context: 0.18, topic: null, agent: 'claude', title: 'Variantes d’affichage des sessions', status: 'running', git: 'dirty', branch: 'design/session-row-styles', modified: 4, age: '1min', model: 'Opus 5.5', turns: 3,
    excerpt: { from: 'agent', text: 'Je prépare une maquette avec six présentations de ligne, branchée sur la vraie feuille de style de la sidebar.' } },
  { id: 's2', context: 0.07, topic: null, agent: 'claude', title: 'Idées de chantiers', status: 'running', age: '3min', model: 'Opus 5.5', turns: 2,
    excerpt: { from: 'agent', text: 'Voici cinq pistes classées par effort. 1. Recherche plein texte dans les archives, 2. Export d’une session en Markdown…' } },
  { id: 's3', context: 0.42, topic: null, agent: 'claude', title: 'Revue PR #29 de Loïc', status: 'awaiting', card: 204, age: '12min', model: 'Sonnet 5.5', turns: 6,
    excerpt: { from: 'agent', text: 'J’ai deux remarques bloquantes sur la reprise des sessions. Je les poste en commentaire sur la PR ?' } },
  { id: 's4', context: 0.81, topic: null, agent: 'codex', title: 'Uniformiser les écrans de réglages', unread: true, git: 'unmerged', branch: 'deploy/settings-uniform', ahead: 6, age: '2h', model: 'GPT-5.5', turns: 14,
    excerpt: { from: 'agent', text: 'C’est fait : les huit écrans suivent le même gabarit. Typecheck, lint et tests passent, la branche attend ta relecture.' } },
  { id: 's5', context: 0.93, topic: null, agent: 'claude', title: 'Proposition extension Chrome', loop: 1, favorite: true, card: 192, git: 'dirty', branch: 'feat/chrome-web-store', modified: 2, age: '1h', model: 'Opus 5.5', turns: 41,
    excerpt: { from: 'agent', text: 'Je revérifie l’état de la fiche sur le Chrome Web Store dans 30 minutes et je te préviens si elle est publiée.' } },
  { id: 's6', context: 0.12, topic: null, agent: 'claude', title: 'Nom de domaine du site', age: '6h', model: 'Opus 5.5', turns: 5,
    excerpt: { from: 'user', text: 'ok on garde usesillage.com, tu peux fermer' } },

  { id: 's7', context: 0.55, topic: 'site', agent: 'claude', title: 'Mise à jour du site web', git: 'merged', branch: 'site/december-refresh', age: '40min', model: 'Opus 5.5', turns: 18,
    excerpt: { from: 'agent', text: 'Publié : 80 fonctionnalités, captures refaites en clair et en sombre. Le site est en ligne.' } },
  { id: 's8', context: 0.62, topic: 'site', agent: 'claude', title: 'Visite commentée du site', age: '5j', model: 'Opus 5.5', turns: 22,
    excerpt: { from: 'user', text: 'parfait, merci !' } },

  { id: 's9', context: 0.04, topic: 'clis', agent: 'claude', title: 'Veille Claude Code', git: 'untouched', branch: 'veille/claude-code', age: '13h', model: 'Sonnet 5.5', turns: 1,
    excerpt: { from: 'agent', text: 'Rien de neuf depuis la 2.1.336 : aucune montée de version à faire aujourd’hui.' } },
  { id: 's10', context: 0.33, topic: 'clis', agent: 'grok', title: 'Réveils des sous-agents Grok', status: 'error', age: '2h', model: 'Grok 5', turns: 9,
    excerpt: { from: 'agent', text: 'Le CLI s’est arrêté (code 1) pendant la reprise du sous-agent.' } },
  { id: 's11', context: 0.71, topic: 'clis', agent: 'copilot', title: 'Comptes Copilot', git: 'leftovers', branch: 'feat/copilot-accounts', age: '6j', model: 'Claude Sonnet 5.5', turns: 27,
    excerpt: { from: 'agent', text: 'Fusionné dans main. Il reste deux fichiers de sonde dans l’arbre, je peux les supprimer.' } },
  { id: 's12', context: 0.09, topic: 'clis', agent: 'codex', title: 'Bump Codex 0.174.0', card: 197, git: 'merged', branch: 'chore/codex-0.174', age: '8h', model: 'GPT-5.5', turns: 4,
    excerpt: { from: 'agent', text: 'Version 0.174.0 en place, tests verts, poussé sur main.' } },
  { id: 's13', context: 0.48, topic: 'clis', agent: 'opencode', title: 'OpenCode 2 : modèles par fournisseur', git: 'missing', branch: 'feat/opencode-providers', age: '8j', model: 'Kimi K3', turns: 12,
    excerpt: { from: 'agent', text: 'Les modèles sont maintenant groupés par fournisseur dans le sélecteur.' } },

  { id: 's14', context: 0.88, topic: 'desktop', agent: 'claude', title: 'Mise à jour auto sous Windows', unread: true, git: 'dirty', branch: 'feat/desktop-autoupdate', modified: 7, age: '1j', model: 'Opus 5.5', turns: 33,
    excerpt: { from: 'agent', text: 'Trouvé : NSIS garde le dossier ouvert pendant la copie. Correctif prêt, à tester sur la VM Windows.' } },
  { id: 's15', context: 0.26, topic: 'desktop', agent: 'antigravity', title: 'Barre de titre dédiée', git: 'merged', branch: 'feat/desktop-titlebar', age: '5j', model: 'Gemini 3.5 Pro', turns: 8,
    excerpt: { from: 'agent', text: 'La barre prend la couleur du rail, sur Windows comme sur Linux.' } },
  { id: 's16', context: 0.5, topic: 'desktop', agent: 'claude', title: 'Écran de démarrage Desktop', age: '3j', model: 'Opus 5.5', turns: 15,
    excerpt: { from: 'user', text: 'on garde la version eau + logo' } },
]

// What the information proposals add, per session: time in the current state (`since`), creation,
// Git detail and pull request (worktree status), effort and account (conversation config), usage
// (`costUsd`, tokens, metrics), card title, origin and owner (the DTO and the project's members).
// origin.kind: automation | schedule | handoff | fork. owner: null for the reader's own sessions.
const details = {
  s1: { since: '2 min', created: 'aujourd’hui', effort: 'élevé', account: 'Perso', cost: 3.1, tokens: 2_100_000 },
  s2: { since: '1 min', created: 'aujourd’hui', effort: 'moyen', account: 'Perso', cost: 0.42, tokens: 180_000 },
  s3: { since: '12 min', created: 'hier', effort: 'moyen', account: 'Travail', cost: 0.88, tokens: 640_000, cardTitle: 'Relire la PR #29 de Loïc', origin: { kind: 'automation', label: 'Automatisation : PR ouverte' } },
  s4: { created: '2 déc.', effort: 'élevé', account: 'Pro', cost: 4.2, tokens: 3_400_000, pr: { number: 31, state: 'open', checks: 'success' } },
  s5: { since: 'réveil dans 30 min', created: '2 déc.', effort: 'élevé', account: 'Perso', cost: 18.6, tokens: 21_000_000, ahead: 1, behind: 4, cardTitle: 'Publier l’extension sur le Chrome Web Store' },
  s6: { created: 'hier', effort: 'moyen', account: 'Perso', cost: 0.35, tokens: 120_000 },
  s7: { created: 'hier', effort: 'élevé', account: 'Perso', cost: 6.8, tokens: 7_900_000, pr: { number: 30, state: 'merged', checks: 'success' } },
  s8: { created: '25 nov.', effort: 'moyen', account: 'Perso', cost: 9.1, tokens: 9_600_000, owner: 'Lou' },
  s9: { created: 'ce matin', effort: 'faible', account: 'Travail', cost: 0.12, tokens: 40_000, origin: { kind: 'schedule', label: 'Tâche planifiée : Veille Claude Code' } },
  s10: { since: '2 h', created: '3 déc.', effort: 'élevé', account: 'xAI', cost: 1.2, tokens: 1_300_000 },
  s11: { created: '27 nov.', effort: 'moyen', account: 'GitHub', cost: 7.4, tokens: 8_200_000, owner: 'Loïc', pr: { number: 26, state: 'merged', checks: 'success' } },
  s12: { created: 'ce matin', effort: 'moyen', account: 'Pro', cost: 0.4, tokens: 210_000, cardTitle: 'Passer Codex en 0.174.0', origin: { kind: 'schedule', label: 'Tâche planifiée : Veille Codex' } },
  s13: { created: '24 nov.', effort: 'max', account: 'Moonshot', cost: 2.1, tokens: 2_600_000, owner: 'Bardak' },
  s14: { created: '1 déc.', effort: 'élevé', account: 'Perso', cost: 12.3, tokens: 14_000_000, conflicts: true, pr: { number: 32, state: 'draft', checks: 'failure' } },
  s15: { created: '29 nov.', effort: 'élevé', account: 'Google', cost: 1.9, tokens: 2_000_000, pr: { number: 28, state: 'merged', checks: 'success' } },
  s16: { created: '28 nov.', effort: 'élevé', account: 'Perso', cost: 4.4, tokens: 5_100_000, origin: { kind: 'handoff', label: 'Suite d’une session Codex' } },
  p1: { since: '25 min', created: 'aujourd’hui', effort: 'moyen', account: 'Travail', cost: 0.7, tokens: 520_000, origin: { kind: 'automation', label: 'Automatisation : CI échouée' } },
  p2: { since: '4 min', created: 'aujourd’hui', effort: 'élevé', account: 'Travail', cost: 2.3, tokens: 1_800_000, ahead: 2 },
  p3: { created: 'hier', effort: 'moyen', account: 'Travail', cost: 0.5, tokens: 410_000, owner: 'Bardak' },
  p4: { created: '3 déc.', effort: 'faible', account: 'Perso', cost: 0.05, tokens: 30_000, origin: { kind: 'fork', label: 'Fork de « Menus de décembre »' } },
}
for (const session of sessions) Object.assign(session, details[session.id])

// Activity spans projects: the same rows with the project they live in.
const elsewhere = [
  { id: 'p1', context: 0.22, project: 'plateforme', agent: 'codex', title: 'Chart Helm du consumer', status: 'awaiting', age: '25min', model: 'GPT-5.5', turns: 7,
    excerpt: { from: 'agent', text: 'Le namespace kafka-prod n’existe pas sur ce cluster. Je le crée ou tu préfères cibler kafka ?' } },
  { id: 'p2', context: 0.37, project: 'plateforme', agent: 'claude', title: 'Pool PgBouncer', status: 'running', git: 'dirty', branch: 'fix/pgbouncer-pool', modified: 3, age: '3min', model: 'Opus 5.5', turns: 11,
    excerpt: { from: 'agent', text: 'Je compare les temps d’attente du pool avant et après le passage en mode transaction.' } },
  { id: 'p3', context: 0.15, project: 'plateforme', agent: 'claude', title: 'Analyse pg_stat_statements', unread: true, age: '40min', model: 'Sonnet 5.5', turns: 5,
    excerpt: { from: 'agent', text: 'Trois requêtes font 70 % du temps total. La première manque d’un index sur orders(created_at).' } },
  { id: 'p4', context: 0.05, project: 'recettes', agent: 'claude', title: 'Liste de courses de la semaine', favorite: true, age: '2j', model: 'Haiku 5.5', turns: 3,
    excerpt: { from: 'agent', text: 'Voilà la liste, rangée par rayon. J’ai retiré ce qui reste dans le placard.' } },
]

for (const session of elsewhere) Object.assign(session, details[session.id])

const byId = (id) => sessions.find((session) => session.id === id)
const here = (id) => ({ ...byId(id), project: 'sillage' })
export const activity = [
  { id: 'awaiting', label: 'À débloquer', tone: 'caution', rows: [here('s3'), elsewhere[0]] },
  { id: 'running', label: 'En cours', rows: [here('s1'), here('s2'), elsewhere[1]] },
  { id: 'unread', label: 'Non lues', rows: [here('s4'), elsewhere[2], here('s14')] },
  { id: 'favorites', label: 'Favoris', rows: [here('s5'), elsewhere[3]] },
]
