import { Hand, MessagesSquare, Send, X } from 'lucide-react'
import { useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { conversationPath, parseSessionMessage } from '@sillage/protocol'
import type { HeldSessionMessage } from '../../lib/chat-fold'
import { discardSessionMessage, releaseSessionMessage } from '../../lib/conversations'
import { useTranslate } from '../../lib/i18n'
import { usePhoneLayout } from '../../lib/viewport'
import { Button, cx } from '../ui'
import { Markdown } from './Markdown'

/**
 * Other-session messages held instead of restarting this one. Below activity like queued messages
 * because the agent has not read them. Looping exchanges or too many unattended restarts require
 * human judgment, and this block is where users learn that.
 */
export function HeldSessionMessages({
  conversationId,
  messages,
  canDecide,
}: {
  conversationId: string
  messages: HeldSessionMessage[]
  canDecide: boolean
}) {
  const t = useTranslate()
  const { projectId } = useParams()
  const phone = usePhoneLayout()
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  if (messages.length === 0) return null

  // session_message.released removes entries; do not predict it here.
  const run = async (messageId: string, action: () => Promise<unknown>, fallback: string) => {
    setBusy(messageId)
    setError(null)
    try {
      await action()
    } catch (err) {
      setError(err instanceof Error ? err.message : fallback)
    } finally {
      setBusy(null)
    }
  }

  return (
    <div className="flex flex-col items-start gap-1.5 roomy:gap-2">
      {messages.map((message) => {
        const envelope = parseSessionMessage(message.text)
        const sender = envelope ? envelope.title || envelope.from : '?'
        if (!phone) return (
          <div key={message.messageId} data-held-message="" className={cx('thread-held', busy === message.messageId && 'opacity-50')}>
            <p className="flex min-w-0 items-center gap-1.5 text-xs">
              <MessagesSquare size={14} aria-hidden="true" className="shrink-0 text-ink-faint" />
              <span className="shrink-0">{t('sessionMessage.held.from')}</span>
              {envelope && projectId
                ? <Link to={conversationPath({ projectId, id: envelope.from })} className="min-w-0 truncate font-medium text-ink hover:text-accent hover:underline">{sender}</Link>
                : <span className="min-w-0 truncate font-medium text-ink">{sender}</span>}
            </p>
            <Markdown text={envelope?.body ?? message.text} />
            <div className="thread-hold">
              <Hand size={14} aria-hidden="true" className="shrink-0 self-start text-caution" />
              <span className="min-w-0 flex-1">{t(message.reason === 'loop' ? 'sessionMessage.held.loop' : 'sessionMessage.held.rate')}</span>
              {canDecide ? <span className="flex shrink-0 gap-1">
                <Button variant="secondary" size="low" disabled={busy !== null}
                  onClick={() => void run(message.messageId, () => releaseSessionMessage(conversationId, message.messageId), t('sessionMessage.release.failed'))}>{t('sessionMessage.release')}</Button>
                <Button variant="ghost" size="low" disabled={busy !== null}
                  onClick={() => void run(message.messageId, () => discardSessionMessage(conversationId, message.messageId), t('sessionMessage.discard.failed'))}>{t('sessionMessage.discard')}</Button>
              </span> : null}
            </div>
          </div>
        )
        return (
          <div
            key={message.messageId}
            className={cx(
              'flex max-w-[85%] min-w-0 flex-col gap-1.5 rounded-lg rounded-bl-sm',
              'border border-dashed border-line-strong bg-surface/40 px-3.5 py-2.5',
              busy === message.messageId && 'opacity-50',
            )}
          >
            <p className="flex min-w-0 items-center gap-1.5 text-xs text-ink-soft">
              <Hand size={13} className="shrink-0 text-ink-faint" />
              <span className="shrink-0">{t('sessionMessage.held.from')}</span>
              {envelope && projectId ? (
                <Link
                  to={conversationPath({ projectId, id: envelope.from })}
                  className="min-w-0 truncate font-medium text-ink hover:text-accent hover:underline"
                >
                  {sender}
                </Link>
              ) : (
                <span className="min-w-0 truncate font-medium text-ink">{sender}</span>
              )}
            </p>
            <p className="text-[0.6875rem] text-ink-faint">
              {t(message.reason === 'loop' ? 'sessionMessage.held.loop' : 'sessionMessage.held.rate')}
            </p>
            <div className="text-ink-soft">
              <Markdown text={envelope?.body ?? message.text} />
            </div>

            {canDecide ? (
              <div className="flex items-center gap-1">
                <Button
                  variant="secondary"
                  size="sm"
                  icon={<Send size={14} />}
                  disabled={busy !== null}
                  onClick={() =>
                    void run(
                      message.messageId,
                      () => releaseSessionMessage(conversationId, message.messageId),
                      t('sessionMessage.release.failed'),
                    )
                  }
                >
                  {t('sessionMessage.release')}
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  icon={<X size={14} />}
                  disabled={busy !== null}
                  onClick={() =>
                    void run(
                      message.messageId,
                      () => discardSessionMessage(conversationId, message.messageId),
                      t('sessionMessage.discard.failed'),
                    )
                  }
                >
                  {t('sessionMessage.discard')}
                </Button>
              </div>
            ) : null}
          </div>
        )
      })}

      {error ? (
        <p role="alert" className="max-w-[85%] text-[0.6875rem] sg-notice sg-notice-critical sg-notice-message">
          {error}
        </p>
      ) : null}
    </div>
  )
}
