import { STORAGE_DELETE_DAYS, STORAGE_RETENTION_DAYS, conversationPath, type StorageDto, type StorageEstimateDto } from '@sillage/protocol'
import { Bell, Check, HardDrive, Image as ImageIcon, LoaderCircle, Play, RefreshCw, Scissors, Trash2, TriangleAlert } from 'lucide-react'
import { useState } from 'react'
import { AgentIcon } from '../AgentIcon'
import { formatDate, relativeDate } from '../../lib/dates'
import { formatBytes, formatCount } from '../../lib/format'
import { useTranslate } from '../../lib/i18n'
import { ALERT_SIZES, delayOption, gainOf, STORAGE_PARTS, useCancelCompaction, useCompactionPlan, useStorage, useStorageTask, useUpdateStorageSettings } from '../../lib/storage'
import { Button, CheckBox, ChoiceList, ConfirmDialog, CutText, FieldLabel, Figure, InfoHint, IconButton, ListCard, ListRow, Meter, PageState, RowCause, Segmented, Select, Switch } from '../ui'
import { FormDialog, SettingsGroup, SettingsHeader, SettingsRow, SettingsStack } from './SettingsKit'
import { ShareCard } from './Shares'

/**
 * Settings › Storage on larger screens: what the database weighs and what fills it, what keeps it
 * light, one line each with what it will do next, then the alerts and the heaviest conversations.
 */
export function DeskStorage() {
  const t = useTranslate()
  const query = useStorage()
  const measure = useStorageTask('measure')
  const [compacting, setCompacting] = useState(false)
  const { data } = query
  const measuring = data?.measure.state === 'measuring' || measure.isPending
  return (
    <>
      <SettingsHeader title={t('storage.section.title')} description={t('storage.section.description')}
        keys={data ? [{ id: 'measure', icon: <RefreshCw size={18} />, label: t('storage.measure'), busy: measuring, state: data.measure.measuredAt ? t('storage.measuredAt', { when: relativeDate(data.measure.measuredAt) }) : undefined, onSelect: () => measure.mutate() }] : undefined} />
      <PageState query={query} rows={8} tall failed={t('storage.loadError')}>
        {(data) => (
          <SettingsStack>
            <Overview data={data} measuring={measuring} onMeasure={() => measure.mutate()} />
            <Upkeep data={data} onCompact={() => setCompacting(true)} />
            <Alerts data={data} />
            <Heaviest data={data} />
            {compacting ? <CompactDialog data={data} onClose={() => setCompacting(false)} /> : null}
          </SettingsStack>
        )}
      </PageState>
    </>
  )
}

function Overview({ data: { database, disk, measure, archivedBytes, retention }, measuring, onMeasure }: { data: StorageDto; measuring: boolean; onMeasure: () => void }) {
  const t = useTranslate()
  const low = disk !== null && disk.free < disk.margin
  const { parts } = measure
  // As soon as they are archived: all of them.
  const archived = retention.find((entry) => entry.days === 0)?.sessions
  return (
    <ShareCard legend title={t('storage.section.title')}
      shares={parts ? STORAGE_PARTS.map(({ key, label, hint }) => ({ key, label: t(label), hint: t(hint), value: parts[key], size: formatBytes(parts[key]) })) : []}
      figures={<>
        <Figure label={t('storage.database')} value={formatBytes(database.fileBytes)} />
        {disk ? (
          <Figure label={t('storage.diskFree', { mount: disk.mount })} value={formatBytes(disk.free)} tone={low ? 'caution' : undefined}
            unit={<>{t('storage.ofDisk', { size: formatBytes(disk.total) })}{low ? (
              <InfoHint label={t('storage.disk.low', { margin: formatBytes(disk.margin) })} glyph={<TriangleAlert size={16} className="text-caution" />}>{t('storage.disk.low', { margin: formatBytes(disk.margin) })}</InfoHint>
            ) : null}</>} />
        ) : null}
        <Figure label={t('storage.archives')} value={formatBytes(archivedBytes)} unit={archived ? t(archived > 1 ? 'storage.archives.count' : 'storage.archives.one', { count: formatCount(archived) }) : undefined} />
      </>}
      empty={
        <div className="mt-3 flex min-h-7 items-center">
          {measure.state === 'failed' && !measuring ? <RowCause tone="critical" action={<Button size="low" variant="secondary" onClick={onMeasure}>{t('hostLogin.retry')}</Button>}>{measure.error ?? t('storage.loadError')}</RowCause>
            : <Button size="low" variant="ghost" className="-ml-2" busy={measuring} onClick={onMeasure}>{measuring ? t('storage.measuring') : t('storage.measureToSee')}</Button>}
        </div>
      } />
  )
}

const Done = ({ children }: { children: string }) => <><Check size={14} aria-hidden className="text-positive" />{children}</>

function Upkeep({ data, onCompact }: { data: StorageDto; onCompact: () => void }) {
  const t = useTranslate()
  const keep = useUpdateStorageSettings()
  const clear = useUpdateStorageSettings()
  const lighten = useStorageTask('lighten')
  const reclaim = useStorageTask('reclaim')
  const cancel = useCancelCompaction()
  /** What is about to go for good: asked first, whether by the key or by the menu that would start it tonight. */
  const [asking, setAsking] = useState<{ days: number; what: 'lighten' | 'delete' } | null>(null)
  const { settings: { retentionDays, deleteArchivedDays }, move, database, compaction } = data
  const concerned = (list: StorageEstimateDto[], days: number | null) => list.find((entry) => entry.days === days && entry.sessions > 0)
  const heavy = concerned(data.retention, retentionDays)
  const old = concerned(data.deletion, deleteArchivedDays)
  const words = (entry: StorageEstimateDto) => t(entry.bytes === null ? entry.sessions > 1 ? 'storage.next.many' : 'storage.next.one' : entry.sessions > 1 ? 'storage.next.sized' : 'storage.next.oneSized', { count: formatCount(entry.sessions), size: formatBytes(entry.bytes ?? 0) })
  const doomed = asking ? concerned(asking.what === 'lighten' ? data.retention : data.deletion, asking.days) : undefined
  const setDelete = (days: number | null) => clear.mutate({ deleteArchivedDays: days })
  const slack = database.fileBytes - database.compactedBytes
  const scheduled = compaction.state === 'scheduled' ? t(data.canRestart ? compaction.when === 'now' ? 'storage.compact.now' : 'storage.compact.idle' : 'storage.compact.launch') : null

  return (
    <SettingsGroup title={t('storage.upkeep')}>
      <SettingsRow icon={<ImageIcon size={16} />} title={t('storage.images')} hint={t('storage.images.hint')}
        status={move.pendingConversations === 0 ? <Done>{t('storage.done')}</Done> : move.paused ? null : <><LoaderCircle size={14} aria-hidden className="motion-safe:animate-spin" />{t('storage.images.running')}</>}
        below={move.pendingConversations > 0 && move.paused ? <RowCause>{t('storage.images.waitingHint', { free: formatBytes(data.disk?.free ?? 0), floor: formatBytes(move.floor) })}</RowCause> : undefined} />

      <SettingsRow icon={<Scissors size={16} />} title={t('storage.lighten')} hint={t('storage.lighten.hint')} save={keep}
        detail={lighten.isPending ? t('storage.lighten.running') : retentionDays === null ? t('storage.lighten.never') : heavy ? words(heavy) : t('storage.lighten.done')}
        below={lighten.error ? <RowCause live tone="critical">{lighten.error.message}</RowCause> : undefined}>
        {heavy ? <IconButton size="sm" label={t('storage.applyNow')} disabled={lighten.isPending} onClick={() => setAsking({ days: heavy.days, what: 'lighten' })}><Play size={16} /></IconButton> : null}
        <Select className="w-50" placeholder={t('storage.lighten')} value={String(retentionDays ?? 'never')}
          onChange={(value) => keep.mutate({ retentionDays: value === 'never' ? null : Number(value) })}
          options={[{ value: 'never', label: delayOption(t, null) }, ...STORAGE_RETENTION_DAYS.map((days) => ({ value: String(days), label: delayOption(t, days), hint: gainOf(t, data.retention, days) ?? undefined }))]} />
      </SettingsRow>

      <SettingsRow icon={<Trash2 size={16} />} title={t('storage.delete')} hint={t('storage.delete.hint')} save={clear}
        detail={deleteArchivedDays === null ? t('storage.delete.never') : old ? words(old) : t('storage.delete.none')}>
        <Select className="w-50" placeholder={t('storage.delete')} value={String(deleteArchivedDays ?? 'never')}
          onChange={(value) => {
            const days = value === 'never' ? null : Number(value)
            // Some are old enough already: they would go tonight.
            if (days !== null && concerned(data.deletion, days)) setAsking({ days, what: 'delete' })
            else setDelete(days)
          }}
          options={[{ value: 'never', label: delayOption(t, null) }, ...STORAGE_DELETE_DAYS.map((days) => ({ value: String(days), label: delayOption(t, days), hint: gainOf(t, data.deletion, days) ?? undefined }))]} />
      </SettingsRow>

      <SettingsRow icon={<HardDrive size={16} />} title={t('storage.compact')} hint={t('storage.compact.hint')}
        detail={scheduled ?? (database.mode === 'incremental' ? database.freeBytes > 0 ? t('storage.compact.pending', { size: formatBytes(database.freeBytes) }) : undefined
          : slack > 1024 ** 2 ? t('storage.compact.gain', { size: formatBytes(slack) }) : undefined)}
        status={database.mode === 'incremental' && database.freeBytes === 0 ? <Done>{t('storage.compact.automatic')}</Done> : undefined}
        below={[reclaim.error?.message, cancel.error?.message, compaction.state === 'failed' ? compaction.error ?? t('storage.compact.failed') : null].filter(Boolean).map((text) => <RowCause key={text} tone="critical">{text}</RowCause>)[0]}>
        {scheduled ? <Button size="sm" variant="secondary" busy={cancel.isPending} onClick={() => cancel.mutate()}>{t('storage.compact.cancel')}</Button>
          : database.mode !== 'incremental' ? <Button size="sm" variant="secondary" onClick={onCompact}>{t('storage.compact.open')}</Button>
            : database.freeBytes > 0 ? <Button size="sm" variant="secondary" busy={data.reclaiming || reclaim.isPending} onClick={() => reclaim.mutate()}>{t('storage.compact.reclaim')}</Button> : null}
      </SettingsRow>

      {asking && doomed ? (
        <ConfirmDialog open tone="critical" onOpenChange={() => setAsking(null)}
          title={t(asking.what === 'lighten' ? doomed.sessions > 1 ? 'storage.lighten.ask' : 'storage.lighten.askOne' : doomed.sessions > 1 ? 'storage.delete.ask' : 'storage.delete.askOne', { count: formatCount(doomed.sessions) })}
          confirmLabel={t(asking.what === 'lighten' ? 'storage.lighten.confirm' : 'storage.delete.confirm')}
          onConfirm={() => { if (asking.what === 'lighten') lighten.mutate(); else setDelete(asking.days); setAsking(null) }}>
          <p>{t(asking.what === 'lighten' ? 'storage.lighten.lost' : 'storage.delete.lost')}</p>
        </ConfirmDialog>
      ) : null}
    </SettingsGroup>
  )
}

function Alerts({ data: { settings, disk } }: { data: StorageDto }) {
  const t = useTranslate()
  const size = useUpdateStorageSettings()
  const full = useUpdateStorageSettings()
  const sizes = [...new Set([...ALERT_SIZES, ...(settings.alertDatabaseBytes ? [settings.alertDatabaseBytes] : [])])].sort((a, b) => a - b)
  return (
    <SettingsGroup title={t('storage.alerts')} hint={t('storage.alert.hint')}>
      <SettingsRow icon={<Bell size={16} />} title={t('storage.alerts.database')} save={size}>
        <Select className="w-50" placeholder={t('storage.alert.database')} value={String(settings.alertDatabaseBytes ?? 'off')}
          onChange={(value) => size.mutate({ alertDatabaseBytes: value === 'off' ? null : Number(value) })}
          options={[{ value: 'off', label: t('storage.never') }, ...sizes.map((bytes) => ({ value: String(bytes), label: t('storage.alert.above', { size: formatBytes(bytes) }) }))]} />
      </SettingsRow>
      <SettingsRow icon={<Bell size={16} />} title={t('storage.alerts.disk')} detail={disk ? t('storage.alerts.margin', { size: formatBytes(disk.margin) }) : undefined} save={full}>
        <Switch checked={settings.alertDisk} disabled={full.isPending} label={t('storage.alert.disk')} onCheckedChange={(on) => full.mutate({ alertDisk: on })} />
      </SettingsRow>
    </SettingsGroup>
  )
}

function Heaviest({ data }: { data: StorageDto }) {
  const t = useTranslate()
  const rows = data.heaviest.filter((entry) => entry.bytes > 0).slice(0, 5)
  if (rows.length === 0) return null
  const most = Math.max(...rows.map((entry) => entry.bytes))
  return (
    <ListCard title={t('storage.heaviest')}>
      {rows.map(({ id, agent, projectId, projectName, title, updatedAt, archived, bytes }) => (
        <ListRow key={id} to={conversationPath({ projectId, id })} icon={<AgentIcon agent={agent} size={16} />} title={title || t('storage.untitled')}
          detail={<CutText text={[projectName, formatDate(updatedAt, { day: 'numeric', month: 'short' }), archived ? t('storage.archived') : null].filter(Boolean).join(', ')} />}
          trailing={<span className="desk-weight"><span className="text-13 text-ink-soft tabular-nums">{formatBytes(bytes)}</span><Meter value={bytes / most} aria-hidden /></span>} />
      ))}
    </ListCard>
  )
}

function CompactDialog({ data, onClose }: { data: StorageDto; onClose: () => void }) {
  const t = useTranslate()
  const { chosen, choose, fits, when, setWhen, accepted, accept, ready, schedule, start } = useCompactionPlan(data, onClose)
  const room = data.places.filter(fits)
  return (
    <FormDialog open onOpenChange={onClose} title={t('storage.compact')} hint={t('storage.compact.safety')} submitLabel={t('storage.compact.confirm')} busy={schedule.isPending} dirty={false} submitDisabled={!ready} onSubmit={start}>
      {room.length > 0 ? (
        <ChoiceList label={t('storage.compact.copy', { size: formatBytes(data.database.compactedBytes) })} value={chosen?.path ?? ''} onChange={choose}
          options={room.map((place) => ({ value: place.path, label: place.path, hint: [t('storage.free', { size: formatBytes(place.free) }), place.volatile ? t('storage.compact.memory') : null].filter(Boolean).join(', ') }))} />
      ) : null}
      {/* Said rather than offered: what cannot take the copy is no choice. */}
      {data.places.some((place) => !fits(place)) ? <RowCause tone={room.length > 0 ? 'info' : 'critical'}>{room.length > 0 ? t('storage.compact.tooSmall', { places: data.places.filter((place) => !fits(place)).map((place) => `${place.path} (${formatBytes(place.free)})`).join(', ') }) : t('storage.compact.noRoom')}</RowCause> : null}
      {chosen?.volatile ? <CheckBox checked={accepted} onChange={accept}>{t('storage.compact.memoryRisk')}</CheckBox> : null}
      {data.canRestart ? (
        <div className="flex items-center justify-between gap-4">
          <FieldLabel>{t('storage.compact.when')}</FieldLabel>
          <Segmented label={t('storage.compact.when')} value={when} onChange={setWhen}
            options={[{ value: 'idle', label: t('storage.compact.whenIdle'), text: t('storage.compact.whenIdle') }, { value: 'now', label: t('storage.compact.whenNow'), text: t('storage.compact.whenNow') }]} />
        </div>
      ) : <RowCause tone="info">{t('storage.compact.launch')}</RowCause>}
      {schedule.error ? <RowCause live tone="critical">{schedule.error.message}</RowCause> : null}
    </FormDialog>
  )
}
