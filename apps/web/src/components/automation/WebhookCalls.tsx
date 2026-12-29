import { ArrowUpRight, FlaskConical, RotateCcw, Webhook } from 'lucide-react'
import type { AutomationDeliveryDto } from '@sillage/protocol'
import { describeReason, useReplayDelivery } from '../../lib/automations'
import { formatDateTime, relativeDate } from '../../lib/dates'
import { lowerFirst } from '../../lib/format'
import { useTranslate } from '../../lib/i18n'
import { Button, ContextMenuItem, DataTable, IconButton, IconLink, ListCard, PageNotice, PageState, Tooltip } from '../ui'
import { VERDICTS, callName, callSession, refusedCall } from './bench'
import type { WebhookEditorModel } from './use-webhook-editor'

/** « #131 », or what else the service names things by. */
const subject = ({ subject: about }: AutomationDeliveryDto) => (!about ? '' : /^\d+$/.test(about) ? `#${about} ` : `${about} `)

/** The calls that really came, the last first, and what became of each. */
export function WebhookCalls({ editor }: { editor: WebhookEditorModel }) {
  const t = useTranslate()
  const { task, deliveries, list, loadDelivery, navigate } = editor
  const replay = useReplayDelivery(task.id)
  const attempt = (row: AutomationDeliveryDto) => { loadDelivery(row.id); navigate('test') }
  const outcome = (row: AutomationDeliveryDto) => {
    const { label, tone } = VERDICTS[row.verdict]
    const reason = row.reason ? describeReason(row.reason, t) : ''
    const word = t(label)
    // The reason says the outcome itself: it stands alone rather than twice.
    const after = reason && !reason.startsWith(word) ? `, ${lowerFirst(reason).replace(/\.$/, '')}` : ''
    const words = <span className="hook-outcome truncate" data-tone={tone}><span>{reason && !after ? reason.replace(/\.$/, '') : word}</span>{after}</span>
    return reason ? <Tooltip label={<><p>{word}</p><p className="max-w-80 text-ink-faint">{reason}</p></>}>{words}</Tooltip> : words
  }
  return (
    <PageState query={deliveries} rows={6} table failed={t('automations.hook.calls.failed')} icon={<Webhook size={22} />}
      empty={list.length === 0 && {
        icon: <Webhook size={22} />, title: t('automations.hook.calls.none'), text: t('automations.hook.calls.none.text'),
        action: <Button size="sm" variant="secondary" onClick={() => navigate('configuration', 'connection')}>{t('automations.hook.calls.none.action')}</Button>,
      }}>
      {replay.error ? <PageNotice box tone="critical" className="mb-4">{t('automations.hook.calls.replayFailed', { error: replay.error.message })}</PageNotice> : null}
      <ListCard content="bare" aria-label={t('automations.hook.calls')}>
        <DataTable label={t('automations.hook.calls')} rows={list} rowKey={(row) => row.id} name="call" className="hook-calls" columns={[
          { id: 'mark', label: t('automations.hook.calls.outcome'), silent: true, width: '1rem', align: 'center', cell: (row) => <span className="hook-dot" data-tone={VERDICTS[row.verdict].tone} /> },
          { id: 'call', label: t('automations.hook.calls.call'), width: 'minmax(0, 1.2fr)', cell: (row) => <span className="hook-call truncate">{subject(row)}{callName(row, t)}</span> },
          { id: 'outcome', label: t('automations.hook.calls.outcome'), width: 'minmax(0, 1.4fr)', cell: outcome },
          { id: 'received', label: t('automations.hook.calls.received'), width: '6.5rem', figures: true, from: 620, cell: (row) => <Tooltip label={formatDateTime(row.receivedAt)}><span className="truncate">{relativeDate(row.receivedAt)}</span></Tooltip> },
          { id: 'keys', label: t('automations.columns.keys'), silent: true, keys: 3, align: 'end', cell: (row) => {
            const session = callSession(row, task.projectId)
            return <>
              {refusedCall(row) ? null : <>
                <IconButton size="sm" label={t('automations.hook.calls.try')} data-hook-try="" onClick={() => attempt(row)}><FlaskConical size={16} /></IconButton>
                {/* It keeps the focus while the call goes out again. */}
                <IconButton size="sm" label={t('automation.deliveries.replay')} aria-disabled={replay.isPending || undefined} className={replay.isPending ? 'opacity-45' : undefined} data-hook-replay=""
                  onClick={() => { if (!replay.isPending) replay.mutate(row.id) }}><RotateCcw size={16} /></IconButton>
              </>}
              {session ? <IconLink size="sm" to={session} label={t('automation.deliveries.openSession')}><ArrowUpRight size={16} /></IconLink> : <span aria-hidden className="hook-no-key" />}
            </>
          } },
        ]} line={(row) => ({
          data: { 'data-hook-call': row.verdict },
          onOpen: refusedCall(row) ? undefined : () => attempt(row),
          menu: refusedCall(row) ? undefined : <>
            <ContextMenuItem icon={<FlaskConical size={16} />} onSelect={() => attempt(row)}>{t('automations.hook.calls.try')}</ContextMenuItem>
            <ContextMenuItem icon={<RotateCcw size={16} />} disabled={replay.isPending} onSelect={() => replay.mutate(row.id)}>{t('automation.deliveries.replay')}</ContextMenuItem>
          </>,
        })} />
      </ListCard>
      <p className="hook-end">{t('automations.hook.calls.kept')}</p>
    </PageState>
  )
}
