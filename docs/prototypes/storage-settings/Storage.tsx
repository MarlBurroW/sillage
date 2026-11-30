import * as Dialog from '@radix-ui/react-dialog'
import { Activity, ArrowUpRight, Bell, Check, Database, Feather, HardDrive, Image as ImageIcon, RefreshCw, Trash2, X } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { AgentIcon } from '../../../apps/web/src/components/AgentIcon'
import { Badge, Banner, Button, Card, CardBody, CardHeader, IconButton, Segmented, Switch, cx } from '../../../apps/web/src/components/ui'
import { Tooltip } from '../../../apps/web/src/components/ui/Tooltip'
import { formatBytes } from '../../../apps/web/src/lib/attachments'
import type { Edition, Part, Snapshot } from './data'

const GB = 1e9

const PARTS: Record<Part['key'], { label: string; detail: string; className: string }> = {
  images: { label: 'Images', detail: 'captures, images générées et fichiers lus par les agents, en base64', className: 'bg-accent' },
  raw: { label: 'Lignes brutes des CLI', detail: 'ce que chaque CLI a envoyé tel quel ; sert aux diffs et aux forks', className: 'bg-accent/60' },
  tools: { label: "Sorties d'outils", detail: 'résultats de commandes, fichiers lus, recherches', className: 'bg-accent/35' },
  events: { label: 'Messages et le reste', detail: 'messages, raisonnement, cycle de vie des tours', className: 'bg-ink-faint/50' },
}

/** Retention presets: what a rule would free today, estimated from the content split and archive ages. */
const RETENTION = {
  archive: { label: "Dès l'archivage", saving: 11.9 * GB, sessions: 1080 },
  '30d': { label: "30 jours après l'archivage", saving: 4.7 * GB, sessions: 686 },
  '90d': { label: "90 jours après l'archivage", saving: 0.2 * GB, sessions: 136 },
} as const
type Retention = keyof typeof RETENTION

const DELETE = {
  never: { label: 'Jamais', saving: 0, sessions: 0 },
  '90d': { label: "90 jours après l'archivage", saving: 0.6 * GB, sessions: 136 },
  '180d': { label: "180 jours après l'archivage", saving: 0, sessions: 0 },
} as const
type Delete = keyof typeof DELETE

const percent = (value: number) => `${Math.round(value)} %`

export function Storage({ data, edition }: { data: Snapshot; edition: Edition }) {
  const [convertOpen, setConvertOpen] = useState(false)
  return (
    <div className="flex flex-col gap-4">
      <header className="mb-2 flex flex-col gap-1">
        <h1 className="text-lg font-semibold">Stockage</h1>
        <p className="max-w-2xl text-sm text-ink-faint">
          Ce que Sillage garde sur le disque : la base des conversations et les fichiers qu'elle référence. Alléger, rendre la place, être prévenu avant que ça déborde.
        </p>
      </header>
      <Overview data={data} edition={edition} />
      <HeaviestCard data={data} />
      <LightenCard data={data} edition={edition} />
      <ReclaimCard data={data} edition={edition} onConvert={() => setConvertOpen(true)} />
      <WatchCard data={data} />
      <ConvertDialog open={convertOpen} onOpenChange={setConvertOpen} data={data} edition={edition} />
    </div>
  )
}

// ── Overview ──────────────────────────────────────────────────────────────────────────────────

function Overview({ data, edition }: { data: Snapshot; edition: Edition }) {
  const content = data.parts.reduce((sum, part) => sum + part.bytes, 0)
  const diskLow = data.disk.free < 25 * GB && edition === 'server'
  return (
    <Card>
      <CardHeader title="La base aujourd'hui" icon={<Database size={16} />}
        description={`Mesurée ${data.measuredAgo}, en basse priorité, sans bloquer les sessions.`}
        actions={<Button size="sm" variant="ghost" icon={<RefreshCw size={14} />}>Mesurer</Button>} />
      <CardBody className="flex flex-col gap-5">
        <dl className="grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-4">
          <Figure label="Fichier de la base" value={formatBytes(data.file)} />
          <Figure label="Libre à l'intérieur" value={formatBytes(data.freeInside)}
            hint="Place que SQLite a libérée mais garde dans son fichier. Elle sert aux prochaines écritures ; seule la section « Rendre la place » la rend au disque." />
          <Figure label="Images en fichiers" value={formatBytes(data.mediaFiles)} hint="Images sorties de la base, une seule fois par contenu." />
          <Figure label={`Disque ${data.disk.mount}`} value={`${formatBytes(data.disk.free)} libres`} tone={diskLow ? 'critical' : undefined} />
        </dl>
        <div className="flex flex-col gap-2">
          <div className="flex items-baseline justify-between text-xs text-ink-faint">
            <span>Contenu des journaux · {formatBytes(content)}</span>
            <span>{formatBytes(data.archived)} dans des sessions archivées</span>
          </div>
          <div role="img" aria-label="Répartition du contenu" className="flex h-3 w-full gap-[2px] overflow-hidden rounded-full">
            {data.parts.filter((part) => part.bytes > 0.05 * GB).map((part) => (
              <Tooltip key={part.key} label={`${PARTS[part.key].label} · ${formatBytes(part.bytes)} · ${PARTS[part.key].detail}`}>
                <span className={cx('h-full', PARTS[part.key].className)} style={{ width: `${(part.bytes / content) * 100}%` }} />
              </Tooltip>
            ))}
          </div>
          <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-ink-faint">
            {data.parts.map((part) => (
              <span key={part.key} className="flex items-center gap-1.5">
                <span aria-hidden className={cx('size-2 rounded-[2px]', PARTS[part.key].className)} />
                {PARTS[part.key].label} <span className="tabular-nums text-ink-soft">{formatBytes(part.bytes)}</span>
              </span>
            ))}
          </div>
        </div>
        <Growth growth={data.growth} />
      </CardBody>
    </Card>
  )
}

function Figure({ label, value, hint, tone }: { label: string; value: string; hint?: string; tone?: 'critical' }) {
  const body = (
    <div className="flex flex-col gap-0.5">
      <dt className={cx('text-xs text-ink-faint', hint && 'underline decoration-dotted underline-offset-2')}>{label}</dt>
      <dd className={cx('text-lg font-semibold tabular-nums', tone === 'critical' ? 'text-critical' : 'text-ink')}>{value}</dd>
    </div>
  )
  return hint ? <Tooltip label={hint}><div tabIndex={0} className="cursor-help">{body}</div></Tooltip> : body
}

/** Bytes journaled per month: what to expect next month. */
function Growth({ growth }: { growth: Snapshot['growth'] }) {
  const max = Math.max(...growth.map((entry) => entry.bytes))
  return (
    <div className="flex flex-col gap-2">
      <span className="text-xs text-ink-faint">Ajouté chaque mois</span>
      <div className="flex h-20 items-end gap-2">
        {growth.map((entry) => (
          <Tooltip key={entry.month} label={`${entry.month} · ${formatBytes(entry.bytes)} ajoutés`}>
            <div className="flex h-full flex-1 flex-col items-center justify-end gap-1">
              <span className="text-[0.6875rem] tabular-nums text-ink-faint">{formatBytes(entry.bytes)}</span>
              <span className="w-full max-w-12 rounded-t-[4px] bg-accent/70" style={{ height: `${Math.max(2, (entry.bytes / max) * 70)}%` }} />
            </div>
          </Tooltip>
        ))}
      </div>
      <div className="flex gap-2">{growth.map((entry) => <span key={entry.month} className="flex-1 text-center text-[0.6875rem] text-ink-faint">{entry.month}</span>)}</div>
    </div>
  )
}

// ── Heaviest sessions ─────────────────────────────────────────────────────────────────────────

function HeaviestCard({ data }: { data: Snapshot }) {
  const max = Math.max(...data.heavy.map((entry) => entry.bytes))
  return (
    <Card>
      <CardHeader title="Les sessions les plus lourdes" icon={<Activity size={16} />}
        description="Taille du journal de chaque conversation, images comprises tant qu'elles sont dans la base." />
      <ul className="divide-y divide-line">
        {data.heavy.slice(0, 8).map((entry) => (
          <li key={entry.id} className="grid grid-cols-[1.25rem_minmax(0,1fr)_5rem] items-center gap-x-3 px-5 py-2.5 sm:grid-cols-[1.25rem_minmax(0,1fr)_9rem]">
            <AgentIcon agent={entry.agent} size={15} />
            <div className="min-w-0">
              <a href="#" onClick={(event) => event.preventDefault()} className="flex min-w-0 items-center gap-1 text-sm font-medium hover:text-accent">
                <span className="truncate">{entry.title}</span><ArrowUpRight size={12} className="shrink-0 text-ink-faint" />
              </a>
              <div className="mt-0.5 flex min-w-0 flex-wrap gap-x-1.5 text-xs text-ink-faint">
                <span className="text-ink-soft">{entry.project}</span><span aria-hidden>·</span>
                <span>{entry.lastActivity}</span>
                {entry.archived ? <><span aria-hidden>·</span><span>archivée</span></> : null}
                {entry.imageShare > 0.5 ? <><span aria-hidden>·</span><span className="flex items-center gap-1"><ImageIcon size={11} />{percent(entry.imageShare * 100)} d'images</span></> : null}
              </div>
            </div>
            <div className="flex flex-col items-end gap-1.5">
              <span className="text-sm tabular-nums">{formatBytes(entry.bytes)}</span>
              <span className="h-1 w-full rounded-full bg-sunken"><span className="block h-full rounded-full bg-accent/70" style={{ width: `${(entry.bytes / max) * 100}%` }} /></span>
            </div>
          </li>
        ))}
      </ul>
    </Card>
  )
}

// ── Lighten ───────────────────────────────────────────────────────────────────────────────────

function LightenCard({ data, edition }: { data: Snapshot; edition: Edition }) {
  const [retentionOn, setRetentionOn] = useState(false)
  const [retention, setRetention] = useState<Retention>('30d')
  const [remove, setRemove] = useState<Delete>('never')
  const { move } = data
  const needed = move.files - move.files * (move.done / move.images) + 10 * GB
  return (
    <Card>
      <CardHeader title="Alléger" icon={<Feather size={16} />}
        description="Du plus sûr au plus radical. Chaque règle dit ce qu'elle libérerait aujourd'hui avant de s'appliquer." />
      <div className="divide-y divide-line">
        <Rule title="Sortir les images de la base" badge={<Badge tone="accent">Automatique</Badge>}
          description="Chaque image devient un fichier, stocké une seule fois même si dix sessions la montrent. Le fil l'affiche comme avant : rien ne disparaît.">
          <div className="flex flex-col gap-2">
            <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 text-xs tabular-nums text-ink-faint">
              <span className="text-sm font-medium text-ink">{move.done.toLocaleString('fr-FR')} / {move.images.toLocaleString('fr-FR')} images</span>
              <span>{formatBytes(move.files)} de fichiers</span>
              <span>la base perd {formatBytes(move.saving)}</span>
            </div>
            <span className="h-1.5 w-full rounded-full bg-sunken"><span className="block h-full rounded-full bg-accent transition-[width]" style={{ width: `${(move.done / move.images) * 100}%` }} /></span>
            {move.state === 'waiting-space' ? (
              <p className="text-xs text-caution">
                En attente de place : les fichiers s'écrivent avant que la base ne rétrécisse. Il faut {formatBytes(needed)} libres ({formatBytes(move.files)} d'images et 10 Go de marge), le disque en a {formatBytes(data.disk.free)}.
              </p>
            ) : move.state === 'running' ? (
              <p className="text-xs text-ink-faint">En cours, entre deux requêtes : les sessions ne ralentissent pas. Pause automatique sous 10 Go libres.</p>
            ) : (
              <p className="flex items-center gap-1.5 text-xs text-positive"><Check size={13} />Terminé. Les nouvelles images partent directement en fichier.</p>
            )}
          </div>
        </Rule>

        <Rule title="Alléger les anciennes sessions" control={<Switch checked={retentionOn} onCheckedChange={setRetentionOn} label="Alléger les anciennes sessions" />}
          description="Garde les messages, les appels d'outils et un aperçu de chaque résultat. Retire les sorties complètes et les lignes brutes des CLI : le diff exact d'une modification et le fork de ces sessions ne seront plus possibles.">
          <div className={cx('flex flex-col gap-2', !retentionOn && 'opacity-60')}>
            <Segmented label="Quand" value={retention} onChange={setRetention} className="self-start"
              options={(Object.keys(RETENTION) as Retention[]).map((key) => ({ value: key, label: RETENTION[key].label, text: RETENTION[key].label }))} />
            <p className="text-xs tabular-nums text-ink-faint">
              Aujourd'hui : environ <span className="text-ink-soft">{formatBytes(edition === 'desktop' ? RETENTION[retention].saving * 0.12 : RETENTION[retention].saving)}</span> sur {RETENTION[retention].sessions} sessions. Les sessions actives ne sont jamais touchées.
            </p>
          </div>
        </Rule>

        <Rule title="Supprimer les sessions archivées" badge={<Badge tone="caution">Définitif</Badge>}
          description="Efface la conversation et son journal. Les cartes, les worktrees et les fichiers des projets restent ; la consommation déjà comptée aussi.">
          <div className="flex flex-col gap-2">
            <Segmented label="Supprimer" value={remove} onChange={setRemove} className="self-start"
              options={(Object.keys(DELETE) as Delete[]).map((key) => ({ value: key, label: DELETE[key].label, text: DELETE[key].label }))} />
            <p className="text-xs tabular-nums text-ink-faint">
              {remove === 'never' ? 'Aucune session supprimée.' : DELETE[remove].sessions
                ? `Aujourd'hui : ${DELETE[remove].sessions} sessions, environ ${formatBytes(DELETE[remove].saving)}.`
                : "Aujourd'hui : aucune session n'est concernée."}
            </p>
          </div>
        </Rule>

        <Rule title="Fichiers orphelins" badge={<Badge tone="accent">Automatique</Badge>}
          description="Images qu'aucune conversation ne montre plus, après une suppression. Nettoyées chaque nuit, au bout de 24 h.">
          <p className="text-xs text-ink-faint">Aucun pour l'instant.</p>
        </Rule>
      </div>
    </Card>
  )
}

function Rule({ title, description, badge, control, children }: { title: string; description: string; badge?: ReactNode; control?: ReactNode; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-3 px-5 py-4">
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <h3 className="flex flex-wrap items-center gap-2 text-sm font-semibold">{title}{badge}</h3>
          <p className="mt-1 max-w-2xl text-xs leading-relaxed text-ink-faint">{description}</p>
        </div>
        {control}
      </div>
      {children}
    </section>
  )
}

// ── Reclaim ───────────────────────────────────────────────────────────────────────────────────

function ReclaimCard({ data, edition, onConvert }: { data: Snapshot; edition: Edition; onConvert: () => void }) {
  const incremental = data.vacuum.mode === 'incremental'
  return (
    <Card>
      <CardHeader title="Rendre la place au disque" icon={<HardDrive size={16} />}
        description="Ce qu'on retire libère de la place dans le fichier de la base ; le rendre au disque est une étape à part."
        actions={incremental ? <Badge tone="positive">Mode incrémental</Badge> : <Badge>Mode classique</Badge>} />
      <CardBody className="flex flex-col gap-4">
        {incremental ? (
          <>
            <p className="text-sm text-ink-soft">
              La place libérée revient au disque chaque nuit, par petits morceaux, sans arrêter Sillage.
            </p>
            <div className="flex flex-wrap items-center gap-3 text-xs text-ink-faint">
              <span className="tabular-nums">{formatBytes(data.freeInside)} à rendre</span>
              <Button size="sm" variant="secondary">Rendre maintenant</Button>
            </div>
          </>
        ) : (
          <>
            <p className="text-sm text-ink-soft">
              {data.freeInside > GB
                ? <>{formatBytes(data.freeInside)} sont libres dans le fichier, mais la base est en mode classique : SQLite ne rend jamais cette place seul.</>
                : <>La base est en mode classique : ce que les règles retireront restera dans son fichier.</>}{' '}
              Une conversion, faite une fois, la passe en mode incrémental ; ensuite chaque purge rend sa place d'elle-même.
            </p>
            <div className="grid gap-3 sm:grid-cols-3">
              <Need label="Base une fois compactée" value={formatBytes(data.vacuum.compacted)} />
              <Need label="Espace de travail nécessaire" value={formatBytes(data.vacuum.compacted)} hint="La copie compactée s'écrit à côté avant de remplacer l'ancienne." />
              <Need label="Arrêt de Sillage" value={edition === 'desktop' ? 'À la fermeture' : 'Le temps de la copie'} hint={edition === 'desktop' ? "Faite quand tu quittes l'app." : 'Les sessions en cours finissent leur tour, puis tout reprend.'} />
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <Button size="sm" onClick={onConvert}>Planifier la conversion…</Button>
              {data.freeInside < GB ? <span className="text-xs text-ink-faint">Plus utile une fois les images sorties : la copie sera {formatBytes(data.file - data.vacuum.compacted)} plus petite.</span> : null}
            </div>
          </>
        )}
      </CardBody>
    </Card>
  )
}

function Need({ label, value, hint }: { label: string; value: string; hint?: string }) {
  const body = (
    <div className="rounded-md border border-line bg-sunken/50 px-3 py-2">
      <div className={cx('text-xs text-ink-faint', hint && 'underline decoration-dotted underline-offset-2')}>{label}</div>
      <div className="text-sm font-medium tabular-nums">{value}</div>
    </div>
  )
  return hint ? <Tooltip label={hint}><div tabIndex={0} className="cursor-help">{body}</div></Tooltip> : body
}

function ConvertDialog({ open, onOpenChange, data, edition }: { open: boolean; onOpenChange: (open: boolean) => void; data: Snapshot; edition: Edition }) {
  const places = edition === 'desktop'
    ? [{ value: 'data', label: 'Dossier de Sillage', free: data.disk.free, note: data.disk.mount }]
    : [
        { value: 'data', label: 'Dossier de Sillage', free: data.disk.free, note: `disque ${data.disk.mount}` },
        { value: 'shm', label: '/dev/shm', free: 32 * GB, note: 'en mémoire, effacé au redémarrage' },
        { value: 'other', label: 'Autre dossier…', free: null, note: 'un autre disque monté' },
      ]
  const [place, setPlace] = useState(places.find((entry) => (entry.free ?? 0) >= data.vacuum.compacted)?.value ?? 'other')
  const [when, setWhen] = useState<'idle' | 'now'>('idle')
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-black/60 backdrop-blur-[2px]" />
        <Dialog.Content aria-describedby={undefined}
          className="surface fixed inset-x-0 bottom-0 z-50 flex max-h-[90dvh] flex-col rounded-t-xl border border-line shadow-pop sm:inset-auto sm:top-1/2 sm:left-1/2 sm:w-[min(34rem,calc(100vw-2rem))] sm:-translate-x-1/2 sm:-translate-y-1/2 sm:rounded-xl">
          <div className="flex items-center gap-2 border-b border-line px-5 py-3">
            <Dialog.Title className="text-sm font-semibold">Convertir la base en mode incrémental</Dialog.Title>
            <Dialog.Close asChild><IconButton label="Fermer" className="ml-auto"><X size={18} /></IconButton></Dialog.Close>
          </div>
          <div className="flex flex-col gap-5 overflow-y-auto px-5 py-4">
            <section className="flex flex-col gap-2">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-ink-faint">Où écrire la copie compactée ({formatBytes(data.vacuum.compacted)})</h3>
              {places.map((entry) => {
                const enough = entry.free === null || entry.free >= data.vacuum.compacted
                return (
                  <label key={entry.value} className={cx('flex cursor-pointer items-center gap-3 rounded-md border px-3 py-2', place === entry.value ? 'border-accent bg-accent-wash' : 'border-line', !enough && 'opacity-60')}>
                    <input type="radio" name="place" checked={place === entry.value} disabled={!enough} onChange={() => setPlace(entry.value)} className="accent-[var(--color-accent)]" />
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm">{entry.label}</span>
                      <span className="block text-xs text-ink-faint">{entry.note}</span>
                    </span>
                    {entry.free !== null ? <span className={cx('text-xs tabular-nums', enough ? 'text-ink-soft' : 'text-critical')}>{formatBytes(entry.free)} libres</span> : null}
                  </label>
                )
              })}
            </section>
            <section className="flex flex-col gap-2">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-ink-faint">Quand</h3>
              <Segmented label="Quand" value={when} onChange={setWhen} className="self-start"
                options={[{ value: 'idle', label: 'Au prochain moment calme', text: 'Au prochain moment calme' }, { value: 'now', label: 'Maintenant', text: 'Maintenant' }]} />
              <p className="text-xs text-ink-faint">
                {when === 'idle' ? "Dès qu'aucune session ne travaille. Tu reçois une notification au début et à la fin." : 'Les sessions en cours sont mises en pause le temps de la copie, puis reprennent.'}
              </p>
            </section>
            <Banner tone="info">
              La base d'origine n'est remplacée qu'une fois la copie vérifiée. Si quelque chose échoue, Sillage repart sur l'ancienne.
            </Banner>
          </div>
          <div className="flex justify-end gap-2 border-t border-line px-5 py-3">
            <Dialog.Close asChild><Button size="sm" variant="ghost">Annuler</Button></Dialog.Close>
            <Dialog.Close asChild><Button size="sm">{when === 'idle' ? 'Planifier' : 'Convertir maintenant'}</Button></Dialog.Close>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

// ── Watch ─────────────────────────────────────────────────────────────────────────────────────

function WatchCard({ data }: { data: Snapshot }) {
  const [dbAlert, setDbAlert] = useState(true)
  const [diskAlert, setDiskAlert] = useState(true)
  return (
    <Card>
      <CardHeader title="Surveillance" icon={<Bell size={16} />}
        description="Les règles passent chaque nuit avec l'archivage. Une alerte arrive dans Activité quand il faut agir." />
      <CardBody className="flex flex-col gap-3">
        <label className="flex items-center gap-3 text-sm">
          <Switch checked={dbAlert} onCheckedChange={setDbAlert} label="Alerte taille de la base" />
          <span className="flex-1">Prévenir quand la base dépasse</span>
          <span className="rounded-md border border-line px-2 py-1 text-xs tabular-nums">{formatBytes(Math.max(30 * GB, data.file * 1.2))}</span>
        </label>
        <label className="flex items-center gap-3 text-sm">
          <Switch checked={diskAlert} onCheckedChange={setDiskAlert} label="Alerte disque" />
          <span className="flex-1">Prévenir quand le disque passe sous sa marge</span>
          <span className="rounded-md border border-line px-2 py-1 text-xs tabular-nums">5 % · 10 Go min.</span>
        </label>
        <p className="flex items-center gap-1.5 text-xs text-ink-faint"><Trash2 size={12} />Prochain passage : cette nuit à 4 h 45, avec l'archivage automatique.</p>
      </CardBody>
    </Card>
  )
}
