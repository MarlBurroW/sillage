import * as Dialog from '@radix-ui/react-dialog'
import { STORAGE_DELETE_DAYS, STORAGE_RETENTION_DAYS, conversationPath, type StorageDto, type StoragePlaceDto } from '@sillage/protocol'
import { ArrowUpRight, Bell, Check, HardDrive, Image as ImageIcon, Play, RefreshCw, Scissors, ShieldCheck, Trash2, X } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { AgentIcon } from '../components/AgentIcon'
import { Banner, Button, Card, EmptyState, IconButton, InfoHint, Segmented, Select, Switch, cx } from '../components/ui'
import { Tooltip } from '../components/ui/Tooltip'
import { formatBytes } from '../lib/attachments'
import { locale, useTranslate, type MessageKey } from '../lib/i18n'
import { useCurrentUser } from '../lib/session'
import { useCancelCompaction, useScheduleCompaction, useStorage, useStorageTask, useUpdateStorageSettings } from '../lib/storage'
import { SectionHeader } from './SettingsPage'

type Translate = ReturnType<typeof useTranslate>
type Parts = NonNullable<StorageDto['measure']['parts']>

const PARTS: { key: keyof Parts; label: MessageKey; hint: MessageKey; className: string }[] = [
  { key: 'images', label: 'storage.part.images', hint: 'storage.part.images.hint', className: 'bg-accent' },
  { key: 'raw', label: 'storage.part.raw', hint: 'storage.part.raw.hint', className: 'bg-accent/60' },
  { key: 'tools', label: 'storage.part.tools', hint: 'storage.part.tools.hint', className: 'bg-accent/35' },
  { key: 'events', label: 'storage.part.events', hint: 'storage.part.events.hint', className: 'bg-ink-faint/50' },
]

/** Alert sizes offered, in the binary gigabytes formatBytes prints. */
const ALERT_SIZES = [20, 50, 100, 200].map((size) => size * 1024 ** 3)

/**
 * Settings › Storage. Read at a glance: the database's size and what fills it, one line per
 * action with its effect and a single control, alerts. Explanations sit behind info icons: the
 * page shows, it does not lecture.
 */
export function StorageSettingsPage() {
  const t = useTranslate()
  const { data: me } = useCurrentUser()
  const query = useStorage(me?.isAdmin === true)
  const [compactOpen, setCompactOpen] = useState(false)
  if (me && !me.isAdmin) return <EmptyState icon={<ShieldCheck size={22} />} title={t('storage.adminOnly.title')} description={t('storage.adminOnly.description')} />
  const data = query.data
  return (
    <div className="flex flex-col gap-4">
      <SectionHeader title={t('storage.section.title')} description={t('storage.section.description')} />
      {query.error ? <Banner>{t('storage.loadError')} {query.error.message}</Banner> : null}
      {!data ? <p role="status" className="text-sm text-ink-faint">{t('storage.loading')}</p> : (
        <>
          <Overview data={data} />
          <Actions data={data} onCompact={() => setCompactOpen(true)} />
          <Alerts data={data} />
          <Heaviest data={data} />
          <CompactDialog open={compactOpen} onOpenChange={setCompactOpen} data={data} />
        </>
      )}
    </div>
  )
}

// ── The database ──────────────────────────────────────────────────────────────────────────────

function Overview({ data }: { data: StorageDto }) {
  const t = useTranslate()
  const measure = useStorageTask('measure')
  const measuring = data.measure.state === 'measuring' || measure.isPending
  const parts = data.measure.parts
  const content = parts ? Object.values(parts).reduce((sum, value) => sum + value, 0) : 0
  const diskLow = !!data.disk && data.disk.free < data.disk.margin
  return (
    <Card className="flex flex-col gap-4 p-5">
      <div className="flex items-start gap-6">
        <Figure label={t('storage.database')} value={formatBytes(data.database.fileBytes)} />
        {data.disk ? (
          <Figure label={t('storage.disk', { mount: data.disk.mount })} value={t('storage.free', { size: formatBytes(data.disk.free) })}
            critical={diskLow} hint={diskLow ? t('storage.disk.low', { margin: formatBytes(data.disk.margin) }) : undefined} />
        ) : null}
        <div className="ml-auto">
          <Tooltip label={measuring ? t('storage.measuring') : t('storage.measure')}>
            <IconButton label={t('storage.measure')} disabled={measuring} onClick={() => measure.mutate()}>
              <RefreshCw size={16} className={cx(measuring && 'motion-safe:animate-spin')} />
            </IconButton>
          </Tooltip>
        </div>
      </div>
      {parts && content > 0 ? (
        <div className="flex flex-col gap-2">
          <div role="img" aria-label={PARTS.map((part) => `${t(part.label)} ${formatBytes(parts[part.key])}`).join(', ')} className="flex h-2.5 w-full gap-[2px] overflow-hidden rounded-full">
            {PARTS.filter((part) => parts[part.key] > content / 300).map((part) => (
              <span key={part.key} className={cx('h-full', part.className)} style={{ width: `${(parts[part.key] / content) * 100}%` }} />
            ))}
          </div>
          <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-ink-faint">
            {PARTS.map((part) => (
              <Tooltip key={part.key} label={t(part.hint)}>
                <span tabIndex={0} className="flex cursor-help items-center gap-1.5">
                  <span aria-hidden className={cx('size-2 rounded-[2px]', part.className)} />
                  {t(part.label)} <span className="tabular-nums text-ink-soft">{formatBytes(parts[part.key])}</span>
                </span>
              </Tooltip>
            ))}
          </div>
        </div>
      ) : (
        <button type="button" disabled={measuring} onClick={() => measure.mutate()} className="self-start text-xs text-accent hover:underline disabled:text-ink-faint">
          {measuring ? t('storage.measuring') : t('storage.measureToSee')}
        </button>
      )}
    </Card>
  )
}

function Figure({ label, value, critical, hint }: { label: string; value: string; critical?: boolean; hint?: string }) {
  const body = (
    <div className="flex flex-col">
      <span className="text-xs text-ink-faint">{label}</span>
      <span className={cx('text-xl font-semibold tabular-nums', critical ? 'text-critical' : 'text-ink')}>{value}</span>
    </div>
  )
  return hint ? <Tooltip label={hint}><div tabIndex={0} className="cursor-help">{body}</div></Tooltip> : body
}

// ── Actions ───────────────────────────────────────────────────────────────────────────────────

/** One action: what it is, its effect today, one control. The why lives behind the info icon. */
function Row({ icon, title, hint, status, children }: { icon: ReactNode; title: string; hint: string; status?: ReactNode; children?: ReactNode }) {
  return (
    <li className="flex min-h-14 flex-wrap items-center gap-x-3 gap-y-2 px-5 py-2.5">
      <span className="flex size-5 shrink-0 items-center justify-center text-ink-faint">{icon}</span>
      <span className="flex min-w-[11rem] flex-1 items-center gap-0.5 text-sm font-medium">
        <span className="truncate">{title}</span>
        <InfoHint label={title} size={13}>{hint}</InfoHint>
      </span>
      {/* One group pushed right: on a phone it wraps under the title and stays on the right edge. */}
      {status || children ? (
        <span className="ml-auto flex shrink-0 items-center gap-3">
          {status ? <span className="text-xs tabular-nums text-ink-faint">{status}</span> : null}
          {children ? <span className="flex items-center gap-1">{children}</span> : null}
        </span>
      ) : null}
    </li>
  )
}

const delayOption = (t: Translate, days: number | null): string =>
  days === null ? t('storage.never') : days === 0 ? t('storage.atArchive') : days >= 365 ? t('storage.afterYear') : t('storage.afterDays', { count: days })

function Actions({ data, onCompact }: { data: StorageDto; onCompact: () => void }) {
  const t = useTranslate()
  const update = useUpdateStorageSettings()
  const lighten = useStorageTask('lighten')
  const reclaim = useStorageTask('reclaim')
  const cancel = useCancelCompaction()
  const { settings, move, database, compaction } = data
  const gain = (list: StorageDto['retention'], days: number | null) => {
    const entry = days === null ? undefined : list.find((item) => item.days === days)
    if (!entry || !entry.sessions) return null
    return entry.bytes === null ? t('storage.sessions', { count: entry.sessions }) : `≈ ${formatBytes(entry.bytes)}`
  }
  const retention = settings.retentionDays
  const retentionGain = gain(data.retention, retention)
  const lightenable = retention !== null && data.retention.find((entry) => entry.days === retention)?.sessions
  const incremental = database.mode === 'incremental'
  return (
    <Card>
      <ul className="divide-y divide-line">
        <Row icon={<ImageIcon size={16} />} title={t('storage.images')} hint={t('storage.images.hint')}
          status={move.pendingConversations === 0 ? <span className="flex items-center gap-1 text-positive"><Check size={13} />{t('storage.done')}</span>
            : move.paused ? (
              <Tooltip label={t('storage.images.waitingHint', { free: formatBytes(data.disk?.free ?? 0), floor: formatBytes(move.floor) })}>
                <span tabIndex={0} className="cursor-help text-caution">{t('storage.images.waiting')}</span>
              </Tooltip>
            ) : t('storage.images.running')} />

        <Row icon={<Scissors size={16} />} title={t('storage.lighten')} hint={t('storage.lighten.hint')} status={retentionGain}>
          {lightenable ? (
            <Tooltip label={t('storage.applyNow')}>
              <IconButton size="sm" label={t('storage.applyNow')} disabled={lighten.isPending} onClick={() => lighten.mutate()}><Play size={14} /></IconButton>
            </Tooltip>
          ) : null}
          <Select className="w-44" placeholder={t('storage.lighten')} value={String(retention ?? 'never')}
            onChange={(value) => update.mutate({ retentionDays: value === 'never' ? null : Number(value) })}
            options={[{ value: 'never', label: delayOption(t, null) }, ...STORAGE_RETENTION_DAYS.map((days) => ({ value: String(days), label: delayOption(t, days), hint: gain(data.retention, days) ?? undefined }))]} />
        </Row>

        <Row icon={<Trash2 size={16} />} title={t('storage.delete')} hint={t('storage.delete.hint')} status={gain(data.deletion, settings.deleteArchivedDays)}>
          <Select className="w-44" placeholder={t('storage.delete')} value={String(settings.deleteArchivedDays ?? 'never')}
            onChange={(value) => update.mutate({ deleteArchivedDays: value === 'never' ? null : Number(value) })}
            options={[{ value: 'never', label: delayOption(t, null) }, ...STORAGE_DELETE_DAYS.map((days) => ({ value: String(days), label: delayOption(t, days), hint: gain(data.deletion, days) ?? undefined }))]} />
        </Row>

        <Row icon={<HardDrive size={16} />} title={t('storage.compact')} hint={t('storage.compact.hint')}
          status={incremental
            ? (database.freeBytes > 0 ? t('storage.compact.pending', { size: formatBytes(database.freeBytes) }) : <span className="flex items-center gap-1 text-positive"><Check size={13} />{t('storage.compact.automatic')}</span>)
            : compaction.state === 'scheduled' ? t(data.canRestart ? (compaction.when === 'now' ? 'storage.compact.now' : 'storage.compact.idle') : 'storage.compact.launch')
            : compaction.state === 'failed' ? (
              <Tooltip label={compaction.error ?? ''}><span tabIndex={0} className="cursor-help text-critical">{t('storage.compact.failed')}</span></Tooltip>
            ) : database.fileBytes - database.compactedBytes > 1024 ** 3 ? `≈ ${formatBytes(database.fileBytes - database.compactedBytes)}` : null}>
          {incremental ? (database.freeBytes > 0 ? (
            <Button size="sm" variant="secondary" disabled={data.reclaiming || reclaim.isPending} onClick={() => reclaim.mutate()}>{t('storage.compact.reclaim')}</Button>
          ) : null) : compaction.state === 'scheduled' ? (
            <Tooltip label={t('storage.compact.cancel')}>
              <IconButton size="sm" label={t('storage.compact.cancel')} disabled={cancel.isPending} onClick={() => cancel.mutate()}><X size={14} /></IconButton>
            </Tooltip>
          ) : <Button size="sm" variant="secondary" onClick={onCompact}>{t('storage.compact.open')}</Button>}
        </Row>
      </ul>
    </Card>
  )
}

// ── Alerts ────────────────────────────────────────────────────────────────────────────────────

function Alerts({ data }: { data: StorageDto }) {
  const t = useTranslate()
  const update = useUpdateStorageSettings()
  const { settings } = data
  const sizes = [...new Set([...ALERT_SIZES, ...(settings.alertDatabaseBytes ? [settings.alertDatabaseBytes] : [])])].sort((a, b) => a - b)
  return (
    <Card>
      <ul className="divide-y divide-line">
        <Row icon={<Bell size={16} />} title={t('storage.alert.database')} hint={t('storage.alert.hint')}>
          <Select className="w-44" placeholder={t('storage.alert.database')} value={String(settings.alertDatabaseBytes ?? 'off')}
            onChange={(value) => update.mutate({ alertDatabaseBytes: value === 'off' ? null : Number(value) })}
            options={[{ value: 'off', label: t('storage.never') }, ...sizes.map((size) => ({ value: String(size), label: t('storage.alert.above', { size: formatBytes(size) }) }))]} />
        </Row>
        <Row icon={<Bell size={16} />} title={t('storage.alert.disk')} hint={t('storage.alert.hint')}
          status={data.disk ? t('storage.alert.diskMargin', { size: formatBytes(data.disk.margin) }) : null}>
          <Switch checked={settings.alertDisk} label={t('storage.alert.disk')} onCheckedChange={(on) => update.mutate({ alertDisk: on })} />
        </Row>
      </ul>
    </Card>
  )
}

// ── Heaviest sessions ─────────────────────────────────────────────────────────────────────────

function Heaviest({ data }: { data: StorageDto }) {
  const t = useTranslate()
  const rows = data.heaviest.filter((entry) => entry.bytes > 0).slice(0, 5)
  if (!rows.length) return null
  const max = Math.max(...rows.map((entry) => entry.bytes))
  return (
    <section aria-labelledby="storage-heaviest" className="flex flex-col gap-2">
      <h3 id="storage-heaviest" className="px-1 text-xs font-semibold uppercase tracking-wide text-ink-faint">{t('storage.heaviest')}</h3>
      <Card>
        <ul className="divide-y divide-line">
          {rows.map((entry) => (
            <li key={entry.id} className="grid grid-cols-[1.25rem_minmax(0,1fr)_5rem] items-center gap-x-3 px-5 py-2.5 sm:grid-cols-[1.25rem_minmax(0,1fr)_8rem]">
              <AgentIcon agent={entry.agent} size={15} />
              <div className="min-w-0">
                <Link to={conversationPath({ projectId: entry.projectId, id: entry.id })} className="flex min-w-0 items-center gap-1 text-sm hover:text-accent">
                  <span className="truncate">{entry.title || t('storage.untitled')}</span><ArrowUpRight size={12} className="shrink-0 text-ink-faint" />
                </Link>
                <span className="block truncate text-xs text-ink-faint">
                  {[entry.projectName, new Date(entry.updatedAt).toLocaleDateString(locale(), { day: 'numeric', month: 'short' }), entry.archived ? t('storage.archived') : null].filter(Boolean).join(' · ')}
                </span>
              </div>
              <div className="flex flex-col items-end gap-1.5">
                <span className="text-sm tabular-nums">{formatBytes(entry.bytes)}</span>
                <span className="h-1 w-full rounded-full bg-sunken"><span className="block h-full rounded-full bg-accent/70" style={{ width: `${(entry.bytes / max) * 100}%` }} /></span>
              </div>
            </li>
          ))}
        </ul>
      </Card>
    </section>
  )
}

// ── Compaction ────────────────────────────────────────────────────────────────────────────────

function CompactDialog({ open, onOpenChange, data }: { open: boolean; onOpenChange: (open: boolean) => void; data: StorageDto }) {
  const t = useTranslate()
  const schedule = useScheduleCompaction()
  const needed = data.database.compactedBytes * 1.02
  const fits = (place: StoragePlaceDto) => place.free >= needed
  const [path, setPath] = useState<string | null>(null)
  const [when, setWhen] = useState<'idle' | 'now'>('idle')
  const [accepted, setAccepted] = useState(false)
  const chosen = data.places.find((place) => place.path === path) ?? data.places.find((place) => fits(place) && !place.volatile) ?? data.places.find(fits) ?? null
  const ready = !!chosen && fits(chosen) && (!chosen.volatile || accepted)
  return (
    <Dialog.Root open={open} onOpenChange={(next) => { onOpenChange(next); if (!next) schedule.reset() }}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-black/60 backdrop-blur-[2px]" />
        <Dialog.Content aria-describedby={undefined}
          className="surface fixed inset-x-0 bottom-0 z-50 flex max-h-[90dvh] flex-col rounded-t-xl border border-line shadow-pop sm:inset-auto sm:top-1/2 sm:left-1/2 sm:w-[min(30rem,calc(100vw-2rem))] sm:-translate-x-1/2 sm:-translate-y-1/2 sm:rounded-xl">
          <div className="flex items-center gap-1 border-b border-line px-5 py-3">
            <Dialog.Title className="text-sm font-semibold">{t('storage.compact')}</Dialog.Title>
            <InfoHint label={t('storage.compact')} size={13}>{t('storage.compact.safety')}</InfoHint>
            <Dialog.Close asChild><IconButton label={t('common.close')} className="ml-auto"><X size={18} /></IconButton></Dialog.Close>
          </div>
          <div className="flex flex-col gap-4 overflow-y-auto px-5 py-4">
            <fieldset className="flex flex-col gap-1.5">
              <legend className="mb-1 text-xs text-ink-faint">{t('storage.compact.where', { size: formatBytes(data.database.compactedBytes) })}</legend>
              {data.places.map((place) => {
                const enough = fits(place)
                return (
                  <label key={place.path} className={cx('flex items-center gap-3 rounded-md border px-3 py-2', chosen?.path === place.path ? 'border-accent bg-accent-wash' : 'border-line', enough ? 'cursor-pointer' : 'opacity-50')}>
                    <input type="radio" name="storage-place" checked={chosen?.path === place.path} disabled={!enough} onChange={() => { setPath(place.path); setAccepted(false) }} className="accent-[var(--color-accent)]" />
                    <code className="min-w-0 flex-1 truncate font-mono text-[0.8125rem]">{place.path}</code>
                    {place.volatile ? <span className="text-xs text-caution">{t('storage.compact.memory')}</span> : null}
                    <span className={cx('shrink-0 text-xs tabular-nums', enough ? 'text-ink-faint' : 'text-critical')}>{t('storage.free', { size: formatBytes(place.free) })}</span>
                  </label>
                )
              })}
              {!data.places.some(fits) ? <p className="text-xs text-critical">{t('storage.compact.noRoom')}</p> : null}
              {chosen?.volatile ? (
                <label className="mt-1 flex items-start gap-2 text-xs text-ink-soft">
                  <input type="checkbox" checked={accepted} onChange={(event) => setAccepted(event.target.checked)} className="mt-0.5 accent-[var(--color-accent)]" />
                  {t('storage.compact.memoryRisk')}
                </label>
              ) : null}
            </fieldset>
            {data.canRestart ? (
              <Segmented label={t('storage.compact.when')} value={when} onChange={setWhen} className="self-start"
                options={[{ value: 'idle', label: t('storage.compact.whenIdle'), text: t('storage.compact.whenIdle') }, { value: 'now', label: t('storage.compact.whenNow'), text: t('storage.compact.whenNow') }]} />
            ) : <p className="text-xs text-ink-faint">{t('storage.compact.launch')}</p>}
            {schedule.error ? <Banner>{schedule.error.message}</Banner> : null}
          </div>
          <div className="flex justify-end gap-2 border-t border-line px-5 py-3">
            <Dialog.Close asChild><Button size="sm" variant="ghost">{t('common.cancel')}</Button></Dialog.Close>
            <Button size="sm" disabled={!ready || schedule.isPending}
              onClick={() => chosen && schedule.mutate({ workDir: chosen.path, when: data.canRestart ? when : 'idle' }, { onSuccess: () => onOpenChange(false) })}>
              {t('storage.compact.confirm')}
            </Button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
