import { useNavigate } from 'react-router-dom'
import type { NotificationAction, NotificationActionResult } from '@sillage/protocol'
import { useTranslate } from '../../lib/i18n'
import { useNotificationAction } from '../../lib/notifications'
import { Button, cx } from '../ui'
import { actionIcon, actionLabel, actionResultText } from './describe'

/**
 * A notification's buttons, or what one of them did. The toast, the history and the confirmation a
 * system notification leads to all go through here; each decides where the row sits. A settled
 * source keeps no buttons: there is nothing left to act on.
 */
export function NotificationActionButtons({ notificationId, actions, result, resolved, maxReplies, emphasis = false, onActed, onOpen, className }: {
  notificationId: string
  actions: NotificationAction[]
  result: NotificationActionResult | null
  resolved: boolean
  /** Beyond this many options, a decision answers from its dialog rather than a row of buttons. */
  maxReplies?: number
  /** A message's page: the first button outlined and the others quiet, each with its icon, as on a task card. */
  emphasis?: boolean
  /** After a button acted on the server. */
  onActed?: () => void
  /** Before a page opens. */
  onOpen?: () => void
  className?: string
}) {
  const t = useTranslate()
  const navigate = useNavigate()
  const act = useNotificationAction()

  if (result) return <p className={cx('text-xs text-ink-soft', className)} data-notification-result>{actionResultText(result, actions, t)}</p>
  if (resolved) return null
  const replies = actions.filter((action) => action.kind === 'reply')
  const shown = maxReplies !== undefined && replies.length > maxReplies ? actions.filter((action) => action.kind !== 'reply') : actions
  if (shown.length === 0) return null

  const press = (action: NotificationAction) => {
    if (action.kind === 'open') {
      onOpen?.()
      // An agent's link may leave Sillage: a new tab, with no way back into this one.
      if (/^https?:\/\//i.test(action.to)) window.open(action.to, '_blank', 'noopener,noreferrer')
      else navigate(action.to)
    } else act.mutate({ id: notificationId, actionId: action.id }, { onSuccess: () => onActed?.() })
  }

  const buttons = shown.map((action, index) => {
    const Icon = emphasis ? actionIcon(action) : null
    return (
      <Button key={action.id} size="sm" variant={emphasis && index > 0 ? 'ghost' : 'secondary'} icon={Icon ? <Icon size={14} /> : undefined} disabled={act.isPending} onClick={() => press(action)}>
        {actionLabel(action, t)}
      </Button>
    )
  })
  const error = act.error ? <p role="alert" className={cx('text-xs text-critical', emphasis && 'order-last basis-full')}>{act.error.message}</p> : null
  // On a page the buttons join the row they sit in, and a refusal takes its own line below it.
  if (emphasis) return <><div className="contents" data-notification-actions>{buttons}</div>{error}</>
  return (
    <div className={cx('flex flex-col gap-1.5', className)}>
      <div className="flex flex-wrap gap-2" data-notification-actions>{buttons}</div>
      {error}
    </div>
  )
}
