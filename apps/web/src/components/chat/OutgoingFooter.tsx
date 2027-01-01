import { CircleAlert, CloudOff, Pencil, RotateCw, X } from 'lucide-react'
import { useContext } from 'react'
import { ThreadDelivery, type DeliveryControls } from '../../lib/thread-host'
import { prefillComposer } from '../../lib/composer-ref'
import { useTranslate } from '../../lib/i18n'
import { resend, useOutgoing, withdraw } from '../../lib/outbox'
import { useReachable } from '../../lib/use-reachable'
import { IconButton, cx } from '../ui'

/**
 * Below a message still on its way: nothing while it takes the usual moment, then what holds it.
 * It has the height of the footer the message gets once the journal holds it, so nothing moves.
 */
export function OutgoingFooter({ id, align = 'end' }: { id: string; align?: 'start' | 'end' }) {
  const delivery = useContext(ThreadDelivery)
  return delivery ? <DeliveryStatus align={align} controls={delivery(id)} reachable /> : <LocalFooter id={id} align={align} />
}

function LocalFooter({ id, align }: { id: string; align: 'start' | 'end' }) {
  const found = useOutgoing(id)
  const reachable = useReachable()
  const controls = found ? {
    state: found.message.state, error: found.message.error,
    retry: () => resend(found.conversationId, id),
    edit: () => {
      const back = withdraw(found.conversationId, id)
      if (back) prefillComposer(back.text, back.attachments)
    },
    discard: () => withdraw(found.conversationId, id),
  } : undefined
  return <DeliveryStatus {...{ align, controls, reachable }} />
}

function DeliveryStatus({ align, controls, reachable }: { align: 'start' | 'end'; controls?: DeliveryControls; reachable: boolean }) {
  const t = useTranslate()

  // A request without an answer takes a minute to fail, where the lost connection is known at once.
  // The first message has no outbox entry until creation gives it a conversation ID.
  if (!controls || controls.state === 'sent' || (controls.state === 'sending' && reachable)) {
    return <p role="status" className={cx('sg-message-footer sg-outgoing-late flex min-h-6 items-center px-1.5 text-[0.6875rem] text-ink-faint roomy:min-h-4 roomy:px-0', align === 'end' && 'justify-end')}>
      {t('outbox.sending')}
    </p>
  }

  const { state, error, retry, edit, discard } = controls
  const failed = state === 'failed'
  return <div role={failed ? 'alert' : 'status'} className={cx('flex max-w-full flex-wrap items-center gap-1 px-1.5 text-xs roomy:px-0', align === 'end' && 'justify-end', failed ? 'text-critical' : 'text-ink-soft')}>
    {failed ? <CircleAlert size={14} aria-hidden="true" className="shrink-0" /> : <CloudOff size={14} aria-hidden="true" className="shrink-0" />}
    <span className="min-w-0 break-words">{failed ? [t(controls.uncertain ? 'machines.unconfirmed' : 'outbox.failed'), error].filter(Boolean).join(' · ') : t('outbox.waiting')}</span>
    <span className="flex shrink-0">
      {failed ? <IconButton size="sm" label={t('outbox.resend')} disabled={!retry} onClick={retry} className="text-accent"><RotateCw size={15} className="roomy:size-4" /></IconButton> : null}
      <IconButton size="sm" label={t('queued.edit')} onClick={edit}><Pencil size={14} /></IconButton>
      <IconButton size="sm" label={t('outbox.discard')} onClick={discard}><X size={15} className="roomy:size-4" /></IconButton>
    </span>
  </div>
}
