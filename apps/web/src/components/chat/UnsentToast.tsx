import { conversationPath } from '@sillage/protocol'
import { CircleAlert } from 'lucide-react'
import { useConversation } from '../../lib/conversations'
import { useTranslate } from '../../lib/i18n'
import { useJump } from '../../lib/phone-nav'
import type { UnsentNotice } from '../../lib/toasts'
import { leaveWith, ToastFrame } from '../ToastFrame'
import { Button } from '../ui'

/** Only leads to the conversation: under the message itself are the reason and the ways to send, rework or drop it. */
export function UnsentToast({ id, notice }: { id: string; notice: UnsentNotice }) {
  const t = useTranslate()
  const navigate = useJump()
  const { data: conversation } = useConversation(notice.conversationId)
  const open = conversation && { label: t('toast.cli.open'), run: () => leaveWith(id, () => navigate(conversationPath(conversation))) }
  return (
    <ToastFrame
      id={id}
      tone="critical"
      icon={<CircleAlert size={18} />}
      title={t('outbox.failed.toast')}
      headline={notice.text || conversation?.title}
      detail={notice.text ? conversation?.title : null}
      open={open}
    >
      {open ? <div className="mt-2.5 flex gap-2"><Button size="sm" onClick={open.run}>{open.label}</Button></div> : null}
    </ToastFrame>
  )
}
