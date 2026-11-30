import * as Dialog from '@radix-ui/react-dialog'
import { STORAGE_DELETE_DAYS, STORAGE_RETENTION_DAYS, conversationPath, type StorageDto, type StoragePlaceDto } from '@sillage/protocol'
import { Activity, ArrowUpRight, Bell, Check, Database, Feather, HardDrive, Image as ImageIcon, RefreshCw, ShieldCheck, X } from 'lucide-react'
import { useEffect, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { AgentIcon } from '../components/AgentIcon'
import { Badge, Banner, Button, Card, CardBody, CardHeader, EmptyState, IconButton, Segmented, Switch, cx } from '../components/ui'
import { Tooltip } from '../components/ui/Tooltip'
import { formatBytes } from '../lib/attachments'
import { locale, useTranslate, type MessageKey } from '../lib/i18n'
import { useCurrentUser } from '../lib/session'
import { useCancelCompaction, useScheduleCompaction, useStorage, useStorageTask, useUpdateStorageSettings } from '../lib/storage'
import { SectionHeader } from './SettingsPage'

type Translate = ReturnType<typeof useTranslate>
type Parts = NonNullable<StorageDto['measure']['parts']>

const PARTS: { key: keyof Parts; label: MessageKey; detail: MessageKey; className: string }[] = [
  { key: 'images', label: 'storage.part.images', detail: 'storage.part.images.detail', className: 'bg-accent' },
  { key: 'raw', label: 'storage.part.raw', detail: 'storage.part.raw.detail', className: 'bg-accent/60' },
  { key: 'tools', label: 'storage.part.tools', detail: 'storage.part.tools.detail', className: 'bg-accent/35' },
  { key: 'events', label: 'storage.part.events', detail: 'storage.part.events.detail', className: 'bg-ink-faint/50' },
]

const GB = 1e9

/**
 * Settings › Storage: what the database holds, rules that lighten it, giving the space back to
 * the disk, and alerts. Instance-wide, so administrators only.
 */
export function StorageSettingsPage() {
  const t = useTranslate()
  const { data: me } = useCurrentUser()
  const query = useStorage(me?.isAdmin === true)
  const [convertOpen, setConvertOpen] = useState(false)
  if (me && !me.isAdmin) return <EmptyState icon={<ShieldCheck size={22} />} title={t('storage.adminOnly.title')} description={t('storage.adminOnly.description')} />
  const data = query.data
  return (
    <div className="flex flex-col gap-4">
      <SectionHeader title={t('storage.section.title')} description={t('storage.section.description')} />
      {query.error ? <Banner>{t('storage.loadError')} {query.error.message}</Banner> : null}
      {!data ? <p role="status" className="text-sm text-ink-faint">{t('storage.loading')}</p> : (
        <>
          <Overview data={data} />
          <Heaviest data={data} />
          <Lighten data={data} />
          <Reclaim data={data} onConvert={() => setConvertOpen(true)} />
          <Watch data={data} />
          <ConvertDialog open={convertOpen} onOpenChange={setConvertOpen} data={data} />
        </>
      )}
    </div>
  )
}

const ago = (t: Translate, at: number) => {
  const minutes = Math.max(0, Math.round((Date.now() - at) / 60000))
  return minutes < 60 ? t('storage.ago.minutes', { count: minutes }) : minutes < 48 * 60 ? t('storage.ago.hours', { count: Math.round(minutes / 60) }) : new Date(at).toLocaleDateString(locale())
}

// ── Overview ──────────────────────────────────────────────────────────────────────────────────

function Overview({ data }: { data: StorageDto }) {
  const t = useTranslate()
  const measure = useStorageTask('measure')
  const { parts } = data.measure
  const measuring = data.measure.state === 'measuring' || measure.isPending
  const content = parts ? Object.values(parts).reduce((sum, value) => sum + value, 0) : 0
  const diskLow = !!data.disk && data.disk.free < data.disk.margin
  return (
    <Card>
      <CardHeader title={t('storage.overview.title')} icon={<Database size={16} />}
        description={measuring ? t('storage.overview.measuring') : data.measure.measuredAt ? t('storage.overview.measured', { when: ago(t, data.measure.measuredAt) }) : t('storage.overview.unmeasured')}
        actions={<Button size="sm" variant="ghost" icon={<RefreshCw size={14} className={cx(measuring && 'motion-safe:animate-spin')} />} disabled={measuring} onClick={() => measure.mutate()}>{t('storage.overview.measure')}</Button>} />
      <CardBody className="flex flex-col gap-5">
        {data.measure.state === 'failed' ? <Banner>{t('storage.overview.failed')} {data.measure.error}</Banner> : null}
        <dl className="grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-4">
          <Figure label={t('storage.figure.file')} value={formatBytes(data.database.fileBytes)} />
          <Figure label={t('storage.figure.freeInside')} value={formatBytes(data.database.freeBytes)} hint={t('storage.figure.freeInside.hint')} />
          <Figure label={t('storage.figure.media')} value={data.measure.mediaBytes === null ? '—' : formatBytes(data.measure.mediaBytes)} hint={t('storage.figure.media.hint')} />
          {data.disk ? <Figure label={t('storage.figure.disk', { mount: data.disk.mount })} value={t('storage.figure.diskFree', { free: formatBytes(data.disk.free) })} critical={diskLow} /> : null}
        </dl>
        {parts ? (
          <div className="flex flex-col gap-2">
            <div className="flex flex-wrap items-baseline justify-between gap-x-4 text-xs text-ink-faint">
              <span>{t('storage.content', { size: formatBytes(content) })}</span>
              <span>{t('storage.archived', { size: formatBytes(data.archivedBytes) })}</span>
            </div>
            <div role="img" aria-label={PARTS.map((part) => `${t(part.label)} ${formatBytes(parts[part.key])}`).join(', ')} className="flex h-3 w-full gap-[2px] overflow-hidden rounded-full">
              {PARTS.filter((part) => parts[part.key] > content / 500).map((part) => (
                <Tooltip key={part.key} label={`${t(part.label)} · ${formatBytes(parts[part.key])} · ${t(part.detail)}`}>
                  <span className={cx('h-full', part.className)} style={{ width: `${(parts[part.key] / content) * 100}%` }} />
                </Tooltip>
              ))}
            </div>
            <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-ink-faint">
              {PARTS.map((part) => (
                <span key={part.key} className="flex items-center gap-1.5">
                  <span aria-hidden className={cx('size-2 rounded-[2px]', part.className)} />
                  {t(part.label)} <span className="tabular-nums text-ink-soft">{formatBytes(parts[part.key])}</span>
                </span>
              ))}
            </div>
          </div>
        ) : null}
        <Growth growth={data.growth} />
      </CardBody>
    </Card>
  )
}

function Figure({ label, value, hint, critical }: { label: string; value: string; hint?: string; critical?: boolean }) {
  const body = (
    <div className="flex flex-col gap-0.5">
      <dt className={cx('text-xs text-ink-faint', hint && 'underline decoration-dotted underline-offset-2')}>{label}</dt>
      <dd className={cx('text-lg font-semibold tabular-nums', critical ? 'text-critical' : 'text-ink')}>{value}</dd>
    </div>
  )
  return hint ? <Tooltip label={hint}><div tabIndex={0} className="cursor-help">{body}</div></Tooltip> : body
}

/** Journal bytes by month of conversation creation: the trend to expect. */
function Growth({ growth }: { growth: StorageDto['growth'] }) {
  const t = useTranslate()
  if (growth.length < 2) return null
  const max = Math.max(1, ...growth.map((entry) => entry.bytes))
  const month = (value: string) => new Date(`${value}-15`).toLocaleDateString(locale(), { month: 'short' })
  return (
    <div className="flex flex-col gap-2">
      <span className="text-xs text-ink-faint">{t('storage.growth')}</span>
      <div className="flex h-20 items-end gap-2">
        {growth.map((entry) => (
          <Tooltip key={entry.month} label={t('storage.growth.month', { month: month(entry.month), size: formatBytes(entry.bytes) })}>
            <div className="flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-1">
              <span className="truncate text-[0.6875rem] tabular-nums text-ink-faint">{formatBytes(entry.bytes)}</span>
              <span className="w-full max-w-12 rounded-t-[4px] bg-accent/70" style={{ height: `${Math.max(2, (entry.bytes / max) * 70)}%` }} />
            </div>
          </Tooltip>
        ))}
      </div>
      <div className="flex gap-2">{growth.map((entry) => <span key={entry.month} className="min-w-0 flex-1 truncate text-center text-[0.6875rem] text-ink-faint">{month(entry.month)}</span>)}</div>
    </div>
  )
}

// ── Heaviest sessions ─────────────────────────────────────────────────────────────────────────

function Heaviest({ data }: { data: StorageDto }) {
  const t = useTranslate()
  const rows = data.heaviest.filter((entry) => entry.bytes > 0).slice(0, 8)
  if (!rows.length) return null
  const max = Math.max(...rows.map((entry) => entry.bytes))
  return (
    <Card>
      <CardHeader title={t('storage.heaviest.title')} icon={<Activity size={16} />} description={t('storage.heaviest.description')} />
      <ul className="divide-y divide-line">
        {rows.map((entry) => (
          <li key={entry.id} className="grid grid-cols-[1.25rem_minmax(0,1fr)_5rem] items-center gap-x-3 px-5 py-2.5 sm:grid-cols-[1.25rem_minmax(0,1fr)_9rem]">
            <AgentIcon agent={entry.agent} size={15} />
            <div className="min-w-0">
              <Link to={conversationPath({ projectId: entry.projectId, id: entry.id })} className="flex min-w-0 items-center gap-1 text-sm font-medium hover:text-accent">
                <span className="truncate">{entry.title || t('storage.untitled')}</span><ArrowUpRight size={12} className="shrink-0 text-ink-faint" />
              </Link>
              <div className="mt-0.5 flex min-w-0 flex-wrap gap-x-1.5 text-xs text-ink-faint">
                {entry.projectName ? <><span className="text-ink-soft">{entry.projectName}</span><span aria-hidden>·</span></> : null}
                <span>{new Date(entry.updatedAt).toLocaleDateString(locale(), { day: 'numeric', month: 'short' })}</span>
                {entry.archived ? <><span aria-hidden>·</span><span>{t('storage.heaviest.archived')}</span></> : null}
                {entry.imageShare !== null && entry.imageShare > 0.3 ? <><span aria-hidden>·</span><span className="flex items-center gap-1"><ImageIcon size={11} />{t('storage.heaviest.images', { percent: Math.round(entry.imageShare * 100) })}</span></> : null}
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

const delayLabel = (t: Translate, days: number) => days === 0 ? t('storage.delay.archive') : t('storage.delay.days', { count: days })

function Lighten({ data }: { data: StorageDto }) {
  const t = useTranslate()
  const update = useUpdateStorageSettings()
  const lighten = useStorageTask('lighten')
  const { settings, move } = data
  const [retention, setRetention] = useState(String(settings.retentionDays ?? 30))
  useEffect(() => { if (settings.retentionDays !== null) setRetention(String(settings.retentionDays)) }, [settings.retentionDays])
  const estimate = (list: StorageDto['retention'], days: number | null) => list.find((entry) => entry.days === days)
  const kept = estimate(data.retention, Number(retention))
  const deletion = estimate(data.deletion, settings.deleteArchivedDays)
  const needed = move.pendingBytes + move.floor
  return (
    <Card>
      <CardHeader title={t('storage.lighten.title')} icon={<Feather size={16} />} description={t('storage.lighten.description')} />
      <div className="divide-y divide-line">
        <Rule title={t('storage.images.title')} badge={<Badge tone="accent">{t('storage.automatic')}</Badge>} description={t('storage.images.description')}>
          {move.pendingConversations === 0 ? (
            <p className="flex items-center gap-1.5 text-xs text-positive"><Check size={13} />{t('storage.images.done')}</p>
          ) : (
            <p className={cx('text-xs', move.paused ? 'text-caution' : 'text-ink-faint')}>
              {move.paused
                ? t('storage.images.paused', { count: move.pendingConversations, needed: formatBytes(needed), free: formatBytes(data.disk?.free ?? 0) })
                : move.running ? t('storage.images.running', { count: move.pendingConversations }) : t('storage.images.pending', { count: move.pendingConversations })}
            </p>
          )}
        </Rule>

        <Rule title={t('storage.retention.title')} description={t('storage.retention.description')}
          control={<Switch checked={settings.retentionDays !== null} label={t('storage.retention.title')}
            onCheckedChange={(on) => update.mutate({ retentionDays: on ? Number(retention) : null })} />}>
          <div className={cx('flex flex-col gap-2', settings.retentionDays === null && 'opacity-70')}>
            <Segmented label={t('storage.retention.when')} value={retention} className="self-start"
              onChange={(value) => { setRetention(value); if (settings.retentionDays !== null) update.mutate({ retentionDays: Number(value) }) }}
              options={STORAGE_RETENTION_DAYS.map((days) => ({ value: String(days), label: delayLabel(t, days), text: delayLabel(t, days) }))} />
            <div className="flex flex-wrap items-center gap-3">
              <p className="text-xs tabular-nums text-ink-faint">
                {kept && kept.sessions
                  ? kept.bytes === null ? t('storage.estimate.sessionsOnly', { count: kept.sessions }) : t('storage.estimate', { count: kept.sessions, size: formatBytes(kept.bytes) })
                  : t('storage.estimate.none')}
              </p>
              {settings.retentionDays !== null && kept?.sessions ? (
                <Button size="sm" variant="secondary" disabled={lighten.isPending} onClick={() => lighten.mutate()}>{t('storage.retention.now')}</Button>
              ) : null}
            </div>
          </div>
        </Rule>

        <Rule title={t('storage.delete.title')} badge={<Badge tone="caution">{t('storage.delete.badge')}</Badge>} description={t('storage.delete.description')}>
          <div className="flex flex-col gap-2">
            <Segmented label={t('storage.delete.title')} value={String(settings.deleteArchivedDays ?? 'never')} className="self-start"
              onChange={(value) => update.mutate({ deleteArchivedDays: value === 'never' ? null : Number(value) })}
              options={[{ value: 'never', label: t('storage.delete.never'), text: t('storage.delete.never') },
                ...STORAGE_DELETE_DAYS.map((days) => ({ value: String(days), label: delayLabel(t, days), text: delayLabel(t, days) }))]} />
            <p className="text-xs tabular-nums text-ink-faint">
              {settings.deleteArchivedDays === null ? t('storage.delete.off')
                : deletion?.sessions ? t('storage.delete.estimate', { count: deletion.sessions, size: formatBytes(deletion.bytes ?? 0) }) : t('storage.estimate.none')}
            </p>
          </div>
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

function Reclaim({ data, onConvert }: { data: StorageDto; onConvert: () => void }) {
  const t = useTranslate()
  const reclaim = useStorageTask('reclaim')
  const cancel = useCancelCompaction()
  const { database, compaction } = data
  const incremental = database.mode === 'incremental'
  return (
    <Card>
      <CardHeader title={t('storage.reclaim.title')} icon={<HardDrive size={16} />} description={t('storage.reclaim.description')}
        actions={incremental ? <Badge tone="positive">{t('storage.mode.incremental')}</Badge> : <Badge>{t('storage.mode.classic')}</Badge>} />
      <CardBody className="flex flex-col gap-4">
        {compaction.state === 'done' && compaction.result ? (
          <Banner tone="positive">{t('storage.convert.done', { before: formatBytes(compaction.result.before), after: formatBytes(compaction.result.after) })}</Banner>
        ) : null}
        {compaction.state === 'failed' ? <Banner>{t('storage.convert.failed')} {compaction.error}</Banner> : null}
        {incremental ? (
          <div className="flex flex-wrap items-center gap-3">
            <p className="text-sm text-ink-soft">{t('storage.reclaim.incremental')}</p>
            <span className="text-xs tabular-nums text-ink-faint">{t('storage.reclaim.pending', { size: formatBytes(database.freeBytes) })}</span>
            {database.freeBytes > 0 ? (
              <Button size="sm" variant="secondary" disabled={data.reclaiming || reclaim.isPending} onClick={() => reclaim.mutate()}>
                {data.reclaiming ? t('storage.reclaim.running') : t('storage.reclaim.now')}
              </Button>
            ) : null}
          </div>
        ) : compaction.state === 'scheduled' ? (
          <div className="flex flex-wrap items-center gap-3">
            <p className="text-sm text-ink-soft">
              {!data.canRestart ? t('storage.convert.scheduledLaunch') : compaction.when === 'idle' ? t('storage.convert.scheduledIdle') : t('storage.convert.scheduledNow')}
            </p>
            <Button size="sm" variant="ghost" disabled={cancel.isPending} onClick={() => cancel.mutate()}>{t('storage.convert.cancel')}</Button>
          </div>
        ) : (
          <>
            <p className="text-sm text-ink-soft">
              {database.freeBytes > GB ? t('storage.reclaim.classicFree', { size: formatBytes(database.freeBytes) }) : t('storage.reclaim.classic')}
            </p>
            <div className="grid gap-3 sm:grid-cols-3">
              <Need label={t('storage.need.compacted')} value={formatBytes(database.compactedBytes)} />
              <Need label={t('storage.need.space')} value={formatBytes(database.compactedBytes)} hint={t('storage.need.space.hint')} />
              <Need label={t('storage.need.stop')} value={data.canRestart ? t('storage.need.stop.server') : t('storage.need.stop.desktop')} hint={data.canRestart ? t('storage.need.stop.server.hint') : t('storage.need.stop.desktop.hint')} />
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <Button size="sm" onClick={onConvert}>{t('storage.convert.open')}</Button>
              {data.move.pendingConversations > 0 ? <span className="text-xs text-ink-faint">{t('storage.convert.afterImages')}</span> : null}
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

function ConvertDialog({ open, onOpenChange, data }: { open: boolean; onOpenChange: (open: boolean) => void; data: StorageDto }) {
  const t = useTranslate()
  const schedule = useScheduleCompaction()
  const needed = data.database.compactedBytes * 1.02
  const fits = (place: StoragePlaceDto) => place.free >= needed
  const [path, setPath] = useState<string | null>(null)
  const [when, setWhen] = useState<'idle' | 'now'>('idle')
  const [accepted, setAccepted] = useState(false)
  const chosen = data.places.find((place) => place.path === path) ?? data.places.find((place) => fits(place) && !place.volatile) ?? null
  const ready = !!chosen && fits(chosen) && (!chosen.volatile || accepted)
  return (
    <Dialog.Root open={open} onOpenChange={(next) => { onOpenChange(next); if (!next) schedule.reset() }}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-black/60 backdrop-blur-[2px]" />
        <Dialog.Content aria-describedby={undefined}
          className="surface fixed inset-x-0 bottom-0 z-50 flex max-h-[90dvh] flex-col rounded-t-xl border border-line shadow-pop sm:inset-auto sm:top-1/2 sm:left-1/2 sm:w-[min(34rem,calc(100vw-2rem))] sm:-translate-x-1/2 sm:-translate-y-1/2 sm:rounded-xl">
          <div className="flex items-center gap-2 border-b border-line px-5 py-3">
            <Dialog.Title className="text-sm font-semibold">{t('storage.convert.title')}</Dialog.Title>
            <Dialog.Close asChild><IconButton label={t('common.close')} className="ml-auto"><X size={18} /></IconButton></Dialog.Close>
          </div>
          <div className="flex flex-col gap-5 overflow-y-auto px-5 py-4">
            <section className="flex flex-col gap-2">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-ink-faint">{t('storage.convert.where', { size: formatBytes(data.database.compactedBytes) })}</h3>
              {data.places.map((place) => {
                const enough = fits(place)
                return (
                  <label key={place.path} className={cx('flex items-center gap-3 rounded-md border px-3 py-2', chosen?.path === place.path ? 'border-accent bg-accent-wash' : 'border-line', enough ? 'cursor-pointer' : 'opacity-60')}>
                    <input type="radio" name="storage-place" checked={chosen?.path === place.path} disabled={!enough} onChange={() => { setPath(place.path); setAccepted(false) }} className="accent-[var(--color-accent)]" />
                    <span className="min-w-0 flex-1">
                      <code className="block truncate font-mono text-[0.8125rem]">{place.path}</code>
                      <span className="block text-xs text-ink-faint">{place.volatile ? t('storage.place.volatile') : place.sameDisk ? t('storage.place.same') : t('storage.place.other')}</span>
                    </span>
                    <span className={cx('shrink-0 text-xs tabular-nums', enough ? 'text-ink-soft' : 'text-critical')}>{t('storage.figure.diskFree', { free: formatBytes(place.free) })}</span>
                  </label>
                )
              })}
              {!data.places.some(fits) ? <p className="text-xs text-critical">{t('storage.convert.noRoom', { size: formatBytes(needed) })}</p> : null}
              {chosen?.volatile ? (
                <label className="flex items-start gap-2 text-xs text-caution">
                  <input type="checkbox" checked={accepted} onChange={(event) => setAccepted(event.target.checked)} className="mt-0.5 accent-[var(--color-accent)]" />
                  {t('storage.place.volatile.accept')}
                </label>
              ) : null}
            </section>
            {data.canRestart ? (
              <section className="flex flex-col gap-2">
                <h3 className="text-xs font-semibold uppercase tracking-wide text-ink-faint">{t('storage.convert.when')}</h3>
                <Segmented label={t('storage.convert.when')} value={when} onChange={setWhen} className="self-start"
                  options={[{ value: 'idle', label: t('storage.convert.idle'), text: t('storage.convert.idle') }, { value: 'now', label: t('storage.convert.now'), text: t('storage.convert.now') }]} />
                <p className="text-xs text-ink-faint">{when === 'idle' ? t('storage.convert.idle.hint') : t('storage.convert.now.hint')}</p>
              </section>
            ) : <p className="text-xs text-ink-faint">{t('storage.convert.desktop')}</p>}
            <Banner tone="info">{t('storage.convert.safety')}</Banner>
            {schedule.error ? <Banner>{schedule.error.message}</Banner> : null}
          </div>
          <div className="flex justify-end gap-2 border-t border-line px-5 py-3">
            <Dialog.Close asChild><Button size="sm" variant="ghost">{t('common.cancel')}</Button></Dialog.Close>
            <Button size="sm" disabled={!ready || schedule.isPending}
              onClick={() => chosen && schedule.mutate({ workDir: chosen.path, when: data.canRestart ? when : 'idle' }, { onSuccess: () => onOpenChange(false) })}>
              {data.canRestart && when === 'now' ? t('storage.convert.confirmNow') : t('storage.convert.confirm')}
            </Button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

// ── Watch ─────────────────────────────────────────────────────────────────────────────────────

const ALERT_SIZES = [20, 50, 100, 200].map((size) => size * 1024 ** 3)

function Watch({ data }: { data: StorageDto }) {
  const t = useTranslate()
  const update = useUpdateStorageSettings()
  const { settings } = data
  const suggested = ALERT_SIZES.find((size) => size > data.database.fileBytes * 1.2) ?? ALERT_SIZES.at(-1)!
  return (
    <Card>
      <CardHeader title={t('storage.watch.title')} icon={<Bell size={16} />} description={t('storage.watch.description')} />
      <CardBody className="flex flex-col gap-4">
        <div className="flex flex-wrap items-center gap-3 text-sm">
          <Switch checked={settings.alertDatabaseBytes !== null} label={t('storage.watch.database')}
            onCheckedChange={(on) => update.mutate({ alertDatabaseBytes: on ? suggested : null })} />
          <span className="flex-1">{t('storage.watch.database')}</span>
          {settings.alertDatabaseBytes !== null ? (
            <Segmented label={t('storage.watch.database')} value={String(settings.alertDatabaseBytes)} onChange={(value) => update.mutate({ alertDatabaseBytes: Number(value) })}
              options={[...new Set([...ALERT_SIZES, settings.alertDatabaseBytes])].sort((a, b) => a - b).map((size) => ({ value: String(size), label: formatBytes(size), text: formatBytes(size) }))} />
          ) : null}
        </div>
        <div className="flex items-center gap-3 text-sm">
          <Switch checked={settings.alertDisk} label={t('storage.watch.disk')} onCheckedChange={(on) => update.mutate({ alertDisk: on })} />
          <span className="flex-1">{t('storage.watch.disk')}</span>
          {data.disk ? <span className="text-xs tabular-nums text-ink-faint">{t('storage.watch.diskMargin', { size: formatBytes(data.disk.margin) })}</span> : null}
        </div>
        <p className="text-xs text-ink-faint">{t('storage.watch.where')}</p>
      </CardBody>
    </Card>
  )
}
