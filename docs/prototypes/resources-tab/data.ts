// Snapshot data for the mockup. "now" is a real reading of marldev taken on 30 Nov 2026 around
// 01:40 (cgroup v2 files, /proc, df, du); the other scenarios are derived from it. Values are
// jittered at each tick so the page looks live.
import type { AgentKind } from '@sillage/protocol'

export type Scenario = 'now' | 'pressure' | 'calm'
export type Role = 'admin' | 'member'
export type Edition = 'server' | 'desktop'

const MB = 1e6
const GB = 1e9
/** Margins are round binary sizes, the unit the app's formatBytes prints. */
const GIB = 1024 ** 3

export type ConsumerKind = 'session' | 'app' | 'daemon' | 'other'

export interface Consumer {
  id: string
  kind: ConsumerKind
  name: string
  agent?: AgentKind
  project?: string
  /** Unit, folder or command shown under the name. */
  detail: string
  /** Percent of one core, as top shows it: 100 = one core busy. */
  cpu: number
  /** Memory the process really holds (cgroup `anon`); cache can be reclaimed. */
  anon: number
  cache: number
  pids: number
  /** Belongs to the account looking at the page (member view). */
  mine: boolean
  /** Port, for the existing preview badge. */
  port?: number
}

export interface DiskEntry {
  label: string
  path: string
  bytes: number
  /** A Sillage-owned place, which Sillage could help clean. */
  sillage?: boolean
  hint?: string
}

export interface Snapshot {
  host: { name: string; cpu: string; threads: number; uptime: string; load: [number, number, number] }
  /** Whole-machine busy percent, 0–100. */
  cpu: number
  memory: { total: number; used: number; cache: number; swapTotal: number; swapUsed: number }
  disk: { mount: string; total: number; used: number; margin: number; marginReason: string }
  net: { rx: number; tx: number }
  sillage: { anon: number; cache: number; high: number; cpu: number; pids: number; pressure: number }
  consumers: Consumer[]
  diskEntries: DiskEntry[]
}

const app = (unit: string, anon: number, cache: number, pids: number, detail: string, project: string, cpu = 0.2, port?: number): Consumer =>
  ({ id: unit, kind: 'app', name: unit.replace('sillage-app-', ''), detail, project, cpu, anon: anon * MB, cache: cache * MB, pids, mine: project === 'Sillage', port })

const other = (unit: string, anon: number, cache: number, pids: number, cpu: number): Consumer =>
  ({ id: unit, kind: 'other', name: unit, detail: `${unit}.service`, cpu, anon: anon * MB, cache: cache * MB, pids, mine: false })

const REAL_APPS: Consumer[] = [
  app('sillage-app-sandbox-youtube-browser', 1249, 397, 225, '~ · Chromium + noVNC', 'Sandbox', 0.3, 6087),
  app('sillage-app-sandbox-studio', 337, 8797, 11, '~/projects/sandbox/captation', 'Sandbox', 0.1, 4890),
  app('sillage-app-catch-viewer', 177, 16, 53, '~/projects/catch-rl/viewer', 'catch-rl', 0.1),
  app('sillage-app-site-demo', 127, 6, 51, '~/projects/sillage/site', 'Sillage', 0.1, 5180),
  app('sillage-app-appart-collab', 113, 53, 11, '~/projects/appartement-3d/collab', 'Appartement 3D', 0.2, 7745),
  app('sillage-app-demo-video', 55, 43, 1, '~/projects/sillage-demo-video/deliver', 'Sillage', 0, 8633),
  app('sillage-app-sandbox-regie', 50, 3, 11, '~/projects/sandbox/regie', 'Sandbox'),
  app('sillage-app-sillage-film', 43, 2, 1, '~/projects/sillage-film-2026', 'Sillage', 0),
  app('sillage-app-noel-22', 33, 1, 13, '~/projects/appartement-3d/simulations/noel-22', 'Appartement 3D'),
  app('sillage-app-sandbox-site', 16, 6, 27, '~/services/sandbox-podcast-site', 'Sandbox'),
  app('sillage-app-sandbox-studio-recorder', 13, 8, 25, '~/projects/sandbox/captation/recorder', 'Sandbox'),
  app('sillage-app-prison-visu', 13, 5, 7, '~/projects/prison-bench', 'prison-bench'),
  app('sillage-app-site-credibility', 13, 0, 1, '/var/tmp/sillage-site-cred', 'Sillage', 0),
  app('sillage-app-mot-de-passe', 12, 6, 7, '~/projects/mot-de-passe', 'mot-de-passe'),
  app('sillage-app-taupe', 11, 5, 7, '~/projects/taupe', 'taupe'),
  app('sillage-app-dernier-charge', 8, 8, 7, '~/projects/dernier-charge', 'dernier-charge'),
]

const REAL_OTHERS: Consumer[] = [
  other('maybe-brain', 1305, 145, 69, 0.4),
  other('maybe-console', 725, 13, 25, 0.8),
  other('kinbot', 345, 49, 47, 1.5),
  other('marlagent', 179, 49, 32, 0.3),
  other('kubedash', 47, 43, 2, 13.4),
  other('cleanroom-fluid-codex-server', 10, 1, 20, 43),
  { id: 'containerd', kind: 'other', name: 'Docker', detail: 'containerd + 3 conteneurs', cpu: 0.5, anon: 590 * MB, cache: 146 * MB, pids: 61, mine: false },
]

const DAEMON: Consumer = { id: 'sillage', kind: 'daemon', name: 'Sillage', detail: 'sillage.service · serveur, base, aperçus', cpu: 3.1, anon: 305 * MB, cache: 788 * MB, pids: 18, mine: false }

/** The one agent running at the time of the reading: this very session. */
const REAL_SESSIONS: Consumer[] = [
  { id: 's-this', kind: 'session', name: 'Dashboard ressources machine', agent: 'claude', project: 'Sillage', detail: 'claude · 2 shells', cpu: 38, anon: 267 * MB, cache: 0, pids: 47, mine: true },
]

const DISK: DiskEntry[] = [
  { label: 'Projets', path: '~/projects', bytes: 165 * GB },
  { label: 'Base de Sillage', path: '~/.local/share/sillage/sillage.db', bytes: 52.6 * GB, sillage: true, hint: '4,7 M événements · 33 Go de contenu, 18 Go de lignes brutes des CLI' },
  { label: 'Codex (historique)', path: '~/.codex', bytes: 30 * GB },
  { label: 'Worktrees de Sillage', path: '~/.local/share/sillage/worktrees', bytes: 19 * GB, sillage: true, hint: '17 Go dans un seul projet' },
  { label: 'Temporaires', path: '/var/tmp', bytes: 18 * GB },
  { label: 'ts-bot', path: '~/ts-bot', bytes: 14 * GB },
  { label: 'work', path: '~/work', bytes: 8.6 * GB },
  { label: 'Caches', path: '~/.cache', bytes: 7.7 * GB },
  { label: 'Données des CLI de Sillage', path: '~/.local/share/sillage/{agents,…-accounts}', bytes: 5.7 * GB, sillage: true },
  { label: 'Releases de Sillage', path: '~/.local/share/sillage/app', bytes: 3.3 * GB, sillage: true, hint: 'releases précédentes gardées pour revenir en arrière' },
]

const NOW: Snapshot = {
  host: { name: 'marldev', cpu: 'AMD Ryzen 7 9700X', threads: 16, uptime: '4 j 21 h', load: [1.2, 0.97, 0.87] },
  cpu: 7,
  memory: { total: 67.0 * GB, used: 10.4 * GB, cache: 37.5 * GB, swapTotal: 8.6 * GB, swapUsed: 4.9 * GB },
  disk: { mount: '/', total: 500.7 * GB, used: 483.8 * GB, margin: 25 * GIB, marginReason: 'la sauvegarde horaire a besoin de 25 Go libres' },
  net: { rx: 153 * 1000, tx: 114 * 1000 },
  sillage: { anon: 572 * MB, cache: 788 * MB, high: 25.8 * GB, cpu: 42, pids: 65, pressure: 0 },
  consumers: [DAEMON, ...REAL_SESSIONS, ...REAL_APPS, ...REAL_OTHERS],
  diskEntries: DISK,
}

/** A busy evening: a video render and two test runs push the Sillage cgroup toward memory.high. */
const PRESSURE: Snapshot = {
  ...NOW,
  host: { ...NOW.host, load: [11.8, 9.4, 6.1] },
  cpu: 74,
  memory: { ...NOW.memory, used: 41.2 * GB, cache: 12.1 * GB, swapUsed: 7.9 * GB },
  sillage: { anon: 22.9 * GB, cache: 1.6 * GB, high: 25.8 * GB, cpu: 1040, pids: 412, pressure: 18 },
  consumers: [
    { ...DAEMON, cpu: 9 },
    { id: 's-video', kind: 'session', name: 'Vidéo démo : finition pro et sons', agent: 'claude', project: 'Sillage', detail: 'claude · remotion render · 9 Chromium', cpu: 690, anon: 14.2 * GB, cache: 0.6 * GB, pids: 188, mine: true },
    { id: 's-tests', kind: 'session', name: 'Chargement de l’interface des projets', agent: 'codex', project: 'Sillage', detail: 'codex · pnpm test (vitest, 15 workers)', cpu: 310, anon: 5.1 * GB, cache: 0.2 * GB, pids: 96, mine: false },
    { id: 's-ui', kind: 'session', name: 'Maquette nouveaux styles de bouton', agent: 'claude', project: 'Sillage', detail: 'claude · playwright (3 Chromium)', cpu: 28, anon: 2.1 * GB, cache: 0.1 * GB, pids: 74, mine: true },
    { id: 's-idle', kind: 'session', name: 'Pistes d’évolution de Sillage', agent: 'claude', project: 'Sillage', detail: 'claude · au repos', cpu: 0.3, anon: 240 * MB, cache: 0, pids: 12, mine: false },
    ...REAL_APPS,
    ...REAL_OTHERS,
  ],
}

/** Night: nothing but the services. */
const CALM: Snapshot = {
  ...NOW,
  host: { ...NOW.host, load: [0.31, 0.4, 0.52] },
  cpu: 2,
  sillage: { ...NOW.sillage, anon: 305 * MB, cpu: 2, pids: 18 },
  disk: { ...NOW.disk, used: 431 * GB },
  consumers: [{ ...DAEMON, cpu: 1.2 }, ...REAL_APPS, ...REAL_OTHERS],
}

export const SCENARIOS: Record<Scenario, { label: string; hint: string; snapshot: Snapshot }> = {
  now: { label: 'Maintenant (relevé réel)', hint: 'marldev le 30 nov. à 01 h 40 : disque à 97 %.', snapshot: NOW },
  pressure: { label: 'Mémoire sous pression', hint: 'Un rendu vidéo et des tests approchent le plafond de Sillage.', snapshot: PRESSURE },
  calm: { label: 'Nuit calme', hint: 'Aucune session active, disque nettoyé.', snapshot: CALM },
}

/** Desktop edition: no cgroup, no systemd units, a laptop. Values are invented. */
export function desktopVariant(snapshot: Snapshot): Snapshot {
  return {
    ...snapshot,
    host: { name: 'MacBook Pro', cpu: 'Apple M3 Pro', threads: 12, uptime: '2 j 3 h', load: snapshot.host.load },
    memory: { total: 36 * GB, used: Math.min(30 * GB, snapshot.memory.used * 0.55), cache: 8 * GB, swapTotal: 4 * GB, swapUsed: 1.1 * GB },
    disk: { mount: 'Macintosh HD', total: 994 * GB, used: 610 * GB, margin: 10 * GIB, marginReason: 'macOS ralentit sous 10 Go libres' },
    consumers: [
      ...snapshot.consumers.filter((entry) => entry.kind === 'daemon' || entry.kind === 'session'),
      { id: 'others', kind: 'other', name: 'Autres programmes', detail: 'tout ce qui ne vient pas de Sillage', cpu: 34, anon: 9.4 * GB, cache: 0, pids: 412, mine: false },
    ],
    diskEntries: [
      { label: 'Base de Sillage', path: '~/Library/Application Support/Sillage/sillage.db', bytes: 3.1 * GB, sillage: true },
      { label: 'Worktrees de Sillage', path: '~/Library/Application Support/Sillage/worktrees', bytes: 6.4 * GB, sillage: true },
    ],
  }
}
