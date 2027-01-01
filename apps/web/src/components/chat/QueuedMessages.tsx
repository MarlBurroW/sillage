import { Clock, FastForward, Paperclip, Pencil, Play, RotateCw, X } from 'lucide-react'
import { useState, type MouseEvent } from 'react'
import { parseSessionMessage } from '@sillage/protocol'
import type { QueuedMessage } from '../../lib/chat-fold'
import { useThreadActions } from '../../lib/thread-host'
import { focusComposer } from '../../lib/composer-focus'
import { isOutgoing } from '../../lib/outbox'
import { ConfirmDialog, IconButton, cx } from '../ui'
import { useTranslate } from '../../lib/i18n'
import { usePhoneLayout } from '../../lib/viewport'
import { OutgoingFooter } from './OutgoingFooter'

/**
 * Messages written during a running turn appear below activity, signaling the agent has not read
 * them; placing them above would imply processing. Waiting remains default. Offer steering here on
 * already-written messages rather than during composition when turn duration is unknown.
 */
export function QueuedMessages({
  conversationId,
  messages,
  canCancel,
  canSteer,
  running,
}: {
  conversationId: string
  messages: QueuedMessage[]
  canCancel: boolean
  canSteer: boolean
  /** A turn holds them. Otherwise it is the network, for those this device could not send yet. */
  running: boolean
}) {
  const { cancelQueuedMessage, resumeQueuedMessage, steerQueuedMessage, prefillComposer } = useThreadActions()
  const t = useTranslate()
  const phone = usePhoneLayout()
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const [confirmToken, setConfirmToken] = useState<string | null>(null)
  const confirmMessage = canCancel && messages.find((message) => message.recoveryToken === confirmToken && message.recovery === 'uncertain')

  if (messages.length === 0) return null

  // Await message.dequeued to remove entries, preserving display as a pure log fold.
  const run = async (queueId: string, action: () => Promise<unknown>, fallback: string) => {
    setBusy(queueId)
    setError(null)
    try {
      await action()
    } catch (err) {
      setError(err instanceof Error ? err.message : fallback)
    } finally {
      setBusy(null)
    }
  }

  const resume = ({ queueId, recoveryToken }: QueuedMessage) => {
    if (!recoveryToken) return
    setConfirmToken(null)
    void run(queueId, () => resumeQueuedMessage(conversationId, queueId, recoveryToken), t('queued.resume.failed'))
  }

  const steer = ({ queueId }: QueuedMessage) => void run(queueId, () => steerQueuedMessage(conversationId, queueId), t('queued.steer.failed'))
  const remove = ({ queueId }: QueuedMessage) => void run(queueId, () => cancelQueuedMessage(conversationId, queueId), t('queued.remove.failed'))
  const edit = ({ queueId, text }: QueuedMessage) => void run(queueId, async () => {
    await cancelQueuedMessage(conversationId, queueId)
    prefillComposer(text)
  }, t('queued.edit.failed'))
  // Not with attachments: the queue keeps only their count, so they would be lost.
  const editable = (message: QueuedMessage) => canCancel && message.recovery !== 'uncertain' && message.attachmentCount === 0 && !parseSessionMessage(message.text)
  const attached = ({ attachmentCount: count }: QueuedMessage) => count > 0 ? t(count > 1 ? 'queued.attachments.many' : 'queued.attachments.one', { count }) : null

  const confirmation = confirmMessage ? (
    <ConfirmDialog
      open
      onOpenChange={(open) => { if (!open) setConfirmToken(null) }}
      title={t('queued.resend.title')}
      confirmLabel={t('queued.resend')}
      onConfirm={() => resume(confirmMessage)}
    >
      <p>{t('queued.resend.detail')}</p>
      <p className="line-clamp-3 break-words whitespace-pre-wrap">{parseSessionMessage(confirmMessage.text)?.body ?? confirmMessage.text}</p>
    </ConfirmDialog>
  ) : null

  // Its line leaves with its keys: one goes on in the message.
  const andWrite = (act: () => void) => (event: MouseEvent<HTMLElement>) => {
    act()
    focusComposer(event.currentTarget)
  }
  if (!phone) return (
    <div className="thread-queue">
      {messages.map((message) => (
        <div key={message.queueId} data-queued-message="" className={cx('thread-queued', busy === message.queueId && 'opacity-50')}>
          <QueuedText text={message.text} />
          {isOutgoing(message) ? <OutgoingFooter id={message.queueId} /> : <div className="thread-wait">
            <span className={cx('min-w-0 flex-1', message.recovery && 'font-medium text-ink')}>
              {[message.recovery ? t(message.recovery === 'uncertain' ? 'queued.uncertain' : 'queued.held') : t(running ? 'queued.waiting.one' : 'queued.title'), attached(message)].filter(Boolean).join(', ')}
            </span>
            {canCancel && message.recovery && message.recoveryToken ? (
              <IconButton size="sm" label={t(message.recovery === 'uncertain' ? 'queued.resend' : 'queued.resume')} disabled={busy !== null}
                onClick={message.recovery === 'uncertain' ? () => setConfirmToken(message.recoveryToken ?? null) : andWrite(() => resume(message))} className="text-accent">
                {message.recovery === 'uncertain' ? <RotateCw size={14} /> : <Play size={14} />}
              </IconButton>
            ) : null}
            {canSteer && !message.recovery ? <IconButton size="sm" label={t('queued.steer')} disabled={busy !== null} onClick={andWrite(() => steer(message))}><FastForward size={14} /></IconButton> : null}
            {editable(message) ? <IconButton size="sm" label={t('queued.edit')} disabled={busy !== null} onClick={() => edit(message)}><Pencil size={14} /></IconButton> : null}
            {canCancel ? <IconButton size="sm" label={t('queued.remove')} disabled={busy !== null} onClick={andWrite(() => remove(message))}><X size={14} /></IconButton> : null}
          </div>}
        </div>
      ))}
      {confirmation}
      {error ? <p role="alert" className="text-xs text-critical">{error}</p> : null}
    </div>
  )

  return (
    <div className="flex flex-col items-end gap-1.5">
      <p className="flex items-center gap-1.5 text-[0.6875rem] text-ink-faint">
        <Clock size={11} />
        {messages.some((message) => message.recovery || (!running && isOutgoing(message))) ? t('queued.title') : messages.length === 1
          ? t('queued.waiting.one')
          : t('queued.waiting.many', { count: messages.length })}
      </p>

      {messages.map((message) => isOutgoing(message) ? (
        <div key={message.queueId} className="flex max-w-[85%] flex-col items-end gap-0.5">
          <div className="min-w-0 rounded-lg rounded-br-sm border border-dashed border-line-strong bg-surface/40 px-3 py-2"><QueuedText text={message.text} /></div>
          <OutgoingFooter id={message.queueId} />
        </div>
      ) : (
        <div
          key={message.queueId}
          className={cx(
            // Center rather than top-align: 28px buttons beside 20px text otherwise hang below the line.
            'group flex max-w-[85%] items-center gap-1 rounded-lg rounded-br-sm',
            'border border-dashed border-line-strong bg-surface/40 px-3 py-2',
            busy === message.queueId && 'opacity-50',
          )}
        >
          <div className="min-w-0">
            {message.recovery ? (
              <p className="text-xs font-medium text-ink">
                {t(message.recovery === 'uncertain' ? 'queued.uncertain' : 'queued.held')}
              </p>
            ) : null}
            <QueuedText text={message.text} />
            {message.attachmentCount > 0 ? (
              <p className="mt-1 flex items-center gap-1 text-[0.6875rem] text-ink-faint">
                <Paperclip size={11} />
                {attached(message)}
              </p>
            ) : null}
          </div>

          {/* Always visible unlike removal: this is the sought action, accented against the nearby cross. */}
          {canCancel && message.recovery && message.recoveryToken ? (
            <IconButton
              label={t(message.recovery === 'uncertain' ? 'queued.resend' : 'queued.resume')}
              size="sm"
              disabled={busy !== null}
              onClick={() => message.recovery === 'uncertain' ? setConfirmToken(message.recoveryToken ?? null) : resume(message)}
              className="text-accent hover:bg-accent-wash hover:text-accent"
            >
              {message.recovery === 'uncertain' ? <RotateCw size={15} /> : <Play size={15} />}
            </IconButton>
          ) : null}
          {canSteer && !message.recovery ? (
            <IconButton
              label={t('queued.steer')}
              size="sm"
              disabled={busy !== null}
              onClick={() => steer(message)}
              className="text-accent hover:bg-accent-wash hover:text-accent"
            >
              <FastForward size={15} />
            </IconButton>
          ) : null}

          {/* Back to the composer to rework it. */}
          {editable(message) ? (
            <IconButton
              label={t('queued.edit')}
              size="sm"
              disabled={busy !== null}
              onClick={() => edit(message)}
              className="opacity-0 focus-visible:opacity-100 group-hover:opacity-100 pointer-coarse:opacity-100"
            >
              <Pencil size={13} />
            </IconButton>
          ) : null}

          {canCancel ? (
            <IconButton
              label={t('queued.remove')}
              size="sm"
              disabled={busy !== null}
              onClick={() => remove(message)}
              className="opacity-0 focus-visible:opacity-100 group-hover:opacity-100 pointer-coarse:opacity-100"
            >
              <X size={14} />
            </IconButton>
          ) : null}
        </div>
      ))}

      {confirmation}

      {error ? (
        <p role="alert" className="max-w-[85%] text-[0.6875rem] sg-notice sg-notice-critical sg-notice-message">
          {error}
        </p>
      ) : null}
    </div>
  )
}

/**
 * Queued message text, or sender/body for other-session messages so raw envelope tags do not appear
 * as content.
 */
function QueuedText({ text }: { text: string }) {
  const t = useTranslate()
  const envelope = parseSessionMessage(text)
  if (!envelope) return <p className="text-sm whitespace-pre-wrap text-ink-soft roomy:text-base roomy:break-words">{text}</p>

  return (
    <>
      <p className="text-[0.6875rem] text-ink-faint">
        {t('sessionMessage.queued.from', { title: envelope.title || envelope.from })}
      </p>
      <p className="text-sm whitespace-pre-wrap text-ink-soft roomy:text-base roomy:break-words">{envelope.body}</p>
    </>
  )
}
