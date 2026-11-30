// Mockup data. "today" is marldev on 30 Nov 2026: database file size, a single sort-free pass
// over `events` for the content split, `conversations.journal_bytes` for the heaviest sessions
// and growth, and a read-only dry run of the image move (26,655 unique images, 14 GB of files,
// 31.3 GB less in the database). The other scenarios are derived from it.
import type { AgentKind } from '@sillage/protocol'

export type Scenario = 'today' | 'moving' | 'moved' | 'incremental'
export type Edition = 'server' | 'desktop'

const GB = 1e9

export interface Part { key: 'images' | 'tools' | 'raw' | 'events'; bytes: number }

export interface Heavy {
  id: string
  agent: AgentKind
  title: string
  project: string
  bytes: number
  imageShare: number
  lastActivity: string
  archived: boolean
}

export interface Snapshot {
  file: number
  /** Pages SQLite keeps free inside the file. */
  freeInside: number
  parts: Part[]
  mediaFiles: number
  disk: { mount: string; free: number; total: number }
  archived: number
  growth: { month: string; bytes: number }[]
  heavy: Heavy[]
  move: { state: 'waiting-space' | 'running' | 'done'; images: number; done: number; files: number; saving: number }
  vacuum: { mode: 'classic' | 'incremental'; compacted: number }
  measuredAgo: string
}

const HEAVY: Heavy[] = [
  { id: '2efd2baf', agent: 'codex', title: 'Accessoires — revue artistique indépendante', project: 'Ferraille', bytes: 4.4 * GB, imageShare: 0.93, lastActivity: '10 nov.', archived: true },
  { id: 'b346be75', agent: 'codex', title: 'Accessoires — Whitebeam et Blackvein', project: 'Ferraille', bytes: 2.94 * GB, imageShare: 0.92, lastActivity: '10 nov.', archived: true },
  { id: 'b824ffa6', agent: 'codex', title: 'Finition V2 — géométrie, poignées et optiques', project: 'Ferraille', bytes: 2.15 * GB, imageShare: 0.9, lastActivity: '10 nov.', archived: true },
  { id: 'c830a225', agent: 'codex', title: 'Accessoires — Ironfang, Undertow et Cinderworks', project: 'Ferraille', bytes: 2.04 * GB, imageShare: 0.91, lastActivity: '10 nov.', archived: true },
  { id: '09fb3ea6', agent: 'codex', title: 'Accessoires — Red Giant et Arcwell', project: 'Ferraille', bytes: 1.91 * GB, imageShare: 0.9, lastActivity: '10 nov.', archived: true },
  { id: '23485f04', agent: 'codex', title: 'Prison : images lot 5B, rond-point, sas, escalier', project: 'Sandbox', bytes: 1.88 * GB, imageShare: 0.88, lastActivity: '21 nov.', archived: false },
  { id: '93c375f6', agent: 'codex', title: 'Il va falloir bosser sur la génération procédurale', project: 'RLMaillon V2', bytes: 1.36 * GB, imageShare: 0.74, lastActivity: '1 oct.', archived: false },
  { id: 'a8cb2797', agent: 'codex', title: "Il faut générer des bâtiments d'habitation", project: 'RLMaillon V2', bytes: 1.15 * GB, imageShare: 0.71, lastActivity: '29 sept.', archived: true },
  { id: '223e9b12', agent: 'codex', title: 'Prison : images lot 5C, cour et étages', project: 'Sandbox', bytes: 1.06 * GB, imageShare: 0.87, lastActivity: '21 nov.', archived: false },
  { id: '6e77f19a', agent: 'codex', title: 'Rue, soleil et éclairage', project: 'Appartement 3D', bytes: 1.05 * GB, imageShare: 0.82, lastActivity: '31 oct.', archived: true },
]

const TODAY: Snapshot = {
  file: 52.6 * GB,
  freeInside: 0,
  parts: [
    { key: 'images', bytes: 26.9 * GB },
    { key: 'raw', bytes: 8.6 * GB },
    { key: 'events', bytes: 8.7 * GB },
    { key: 'tools', bytes: 7.1 * GB },
  ],
  mediaFiles: 0,
  disk: { mount: '/', free: 15 * GB, total: 500.7 * GB },
  archived: 38.5 * GB,
  growth: [
    { month: 'juil.', bytes: 0.1 * GB },
    { month: 'août', bytes: 1.5 * GB },
    { month: 'sept.', bytes: 11.3 * GB },
    { month: 'oct.', bytes: 8.8 * GB },
    { month: 'nov.', bytes: 29.0 * GB },
  ],
  heavy: HEAVY,
  move: { state: 'waiting-space', images: 26_655, done: 0, files: 14 * GB, saving: 31.3 * GB },
  vacuum: { mode: 'classic', compacted: 21.3 * GB },
  measuredAgo: 'il y a 12 min',
}

/** Space was freed elsewhere (old worktrees, temporary folders): the move runs. */
const MOVING: Snapshot = {
  ...TODAY,
  freeInside: 13.1 * GB,
  parts: [{ key: 'images', bytes: 15.6 * GB }, ...TODAY.parts.slice(1)],
  mediaFiles: 5.9 * GB,
  disk: { ...TODAY.disk, free: 26.1 * GB },
  move: { ...TODAY.move, state: 'running', done: 11_240 },
}

/** Images are files now; the database holds 31 GB of free pages it cannot give back by itself. */
const MOVED: Snapshot = {
  ...TODAY,
  freeInside: 31.3 * GB,
  parts: [{ key: 'images', bytes: 0.1 * GB }, { key: 'raw', bytes: 4.9 * GB }, { key: 'events', bytes: 8.7 * GB }, { key: 'tools', bytes: 7.6 * GB }],
  mediaFiles: 14 * GB,
  disk: { ...TODAY.disk, free: 21 * GB },
  heavy: HEAVY.map((entry) => ({ ...entry, bytes: entry.bytes * (1 - entry.imageShare) + 0.02 * GB, imageShare: 0.01 })).sort((a, b) => b.bytes - a.bytes),
  move: { ...TODAY.move, state: 'done', done: 26_655 },
}

/** After the one-time conversion: a compact file that gives space back by itself. */
const INCREMENTAL: Snapshot = {
  ...MOVED,
  file: 21.4 * GB,
  freeInside: 0.1 * GB,
  disk: { ...TODAY.disk, free: 52.2 * GB },
  vacuum: { mode: 'incremental', compacted: 21.3 * GB },
}

export const SCENARIOS: Record<Scenario, { label: string; hint: string; snapshot: Snapshot }> = {
  today: { label: "marldev aujourd'hui", hint: 'Relevé réel : images dans la base, 15 Go libres.', snapshot: TODAY },
  moving: { label: 'Images en cours de sortie', hint: 'De la place a été libérée ailleurs, le déplacement avance.', snapshot: MOVING },
  moved: { label: 'Images sorties, base pas compactée', hint: '31 Go libres dans le fichier, que SQLite ne rend pas seul.', snapshot: MOVED },
  incremental: { label: 'Après la conversion', hint: 'Mode incrémental : la place revient au disque chaque nuit.', snapshot: INCREMENTAL },
}

/** Desktop: a laptop, its data under the user's Library folder. Values invented. */
export function desktopVariant(snapshot: Snapshot): Snapshot {
  const scale = 0.12
  return {
    ...snapshot,
    file: snapshot.file * scale,
    freeInside: snapshot.freeInside * scale,
    parts: snapshot.parts.map((part) => ({ ...part, bytes: part.bytes * scale })),
    mediaFiles: snapshot.mediaFiles * scale,
    disk: { mount: 'Macintosh HD', free: 180 * GB, total: 994 * GB },
    archived: snapshot.archived * scale,
    growth: snapshot.growth.map((entry) => ({ ...entry, bytes: entry.bytes * scale })),
    heavy: snapshot.heavy.map((entry) => ({ ...entry, bytes: entry.bytes * scale })),
    move: { ...snapshot.move, images: Math.round(snapshot.move.images * scale), done: Math.round(snapshot.move.done * scale), files: snapshot.move.files * scale, saving: snapshot.move.saving * scale, state: snapshot.move.state === 'waiting-space' ? 'running' : snapshot.move.state },
    vacuum: { ...snapshot.vacuum, compacted: snapshot.vacuum.compacted * scale },
  }
}
