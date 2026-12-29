import type { DiskUsageDto, ResourcesDto, ServerHeapDto } from '@sillage/protocol'
import { RefreshCw } from 'lucide-react'
import { useEffect } from 'react'
import { Link } from 'react-router-dom'
import { formatTime } from '../../lib/dates'
import { heapCommand } from '../../lib/heap-command'
import { useTranslate } from '../../lib/i18n'
import { PLACE_LABELS, memorySize, useDiskUsage, useMeasureDisk } from '../../lib/resources'
import { FormDialog } from '../settings/SettingsKit'
import { Button, CodeBlock, ListBones, Meter, PageNotice, buttonClass } from '../ui'
import * as Sheet from '../ui/Sheet'

interface WindowProps { open: boolean; onOpenChange: (open: boolean) => void }

/** What to run or write on this installation, ready to copy. */
export function HeapWindow({ raise, ...window }: WindowProps & { raise: NonNullable<ServerHeapDto['raise']> }) {
  const t = useTranslate()
  const { code } = heapCommand(raise)
  return (
    <FormDialog {...window} width="parts" title={t('resources.heap.dialog.title', { limit: memorySize(raise.toMb * 1024 ** 2, true) })} footer={null}>
      <p className="text-13 text-ink-soft">{t(`resources.heap.how.${raise.how}`)}</p>
      <CodeBlock code={code} label={t('resources.heap.command')} />
      <PageNotice box tone="caution">{t('resources.heap.dialog.restart')}</PageNotice>
    </FormDialog>
  )
}

/** What fills the disk: opening it is the request, the server measures unless a recent result stands. */
export function DiskWindow({ disk, ...window }: WindowProps & { disk: NonNullable<ResourcesDto['disk']> }) {
  const t = useTranslate()
  const { data } = useDiskUsage(window.open)
  const { mutate, isPending } = useMeasureDisk()
  useEffect(() => { if (window.open) mutate(false) }, [window.open, mutate])
  const measuring = data?.state === 'measuring' || isPending
  const found = data && data.state !== 'failed' && data.home.length + data.sillage.length > 0
  return (
    <FormDialog {...window} width="parts" title={t('resources.diskDialog.title', { mount: disk.mount })} footer={
      <Sheet.Footer><Link to="/settings/stockage" className={buttonClass({ variant: 'secondary', size: 'sm' })}>{t('resources.diskDialog.storage')}</Link></Sheet.Footer>
    }>
      <div className="-mr-2 flex items-center gap-2 text-13 text-ink-soft">
        <span className="tabular-nums">{t('resources.disk.usedOf', { used: memorySize(disk.total - disk.free), total: memorySize(disk.total, true) })}</span>
        <span role="status" className="ml-auto text-ink-faint">{measuring ? t('resources.diskDialog.measuringShort') : data?.measuredAt ? t('resources.diskDialog.measuredAt', { time: formatTime(data.measuredAt) }) : null}</span>
        <Button type="button" size="low" variant="ghost" icon={<RefreshCw size={14} />} busy={measuring} onClick={() => mutate(true)}>{t('resources.diskDialog.remeasure')}</Button>
      </div>
      {data?.state === 'failed' ? <PageNotice box tone="critical">{t('resources.diskDialog.failed')} {data.error}</PageNotice> : found ? <Folders usage={data} />
        : <div className="flex flex-col gap-2"><p className="text-13 text-ink-faint">{t('resources.diskDialog.measuring')}</p><ListBones rows={6} /></div>}
    </FormDialog>
  )
}

function Folders({ usage }: { usage: DiskUsageDto }) {
  const t = useTranslate()
  const most = Math.max(1, ...usage.home.map((entry) => entry.bytes), ...usage.sillage.map((entry) => entry.bytes))
  const groups = [
    { title: t('resources.diskDialog.sillage'), entries: usage.sillage.map((entry) => ({ ...entry, name: entry.place === 'other' ? entry.path.split('/').at(-1) ?? entry.path : t(PLACE_LABELS[entry.place]), mono: false })) },
    { title: t('resources.diskDialog.home'), entries: usage.home.map((entry) => ({ ...entry, name: entry.path, mono: true })) },
  ].filter((group) => group.entries.length > 0)
  return groups.map((group) => (
    <section key={group.title} className="use-folders">
      <h3>{group.title}<span className="tabular-nums">{memorySize(group.entries.reduce((sum, entry) => sum + entry.bytes, 0))}</span></h3>
      <ul>{group.entries.map((entry) => (
        <li key={entry.path}>
          <span className={entry.mono ? 'truncate font-mono text-xs' : 'truncate'} title={entry.path}>{entry.name}</span>
          <Meter aria-hidden="true" value={entry.bytes / most} />
          <b className="text-right font-medium text-ink tabular-nums">{memorySize(entry.bytes)}</b>
        </li>
      ))}</ul>
    </section>
  ))
}
