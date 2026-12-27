import { conversationPath } from '@sillage/protocol'
import { Play } from 'lucide-react'
import { useContext } from 'react'
import { useTranslate } from '../../lib/i18n'
import { useJump } from '../../lib/phone-nav'
import type { CardLaunchNotice } from '../../lib/toasts'
import { leaveWith, ToastFrame, ToastPlaceContext } from '../ToastFrame'
import { cx } from '../ui'

/** Cards beyond this are summed up: the toast confirms, the board shows the rest. */
const LISTED = 3

/**
 * Confirms sessions started from the board. The launch keeps the user on the board on purpose, so
 * each session stays one click away instead of opening by itself.
 */
export function CardLaunchToast({ id, notice }: { id: string; notice: CardLaunchNotice }) {
  const t = useTranslate()
  const navigate = useJump()
  const { phone } = useContext(ToastPlaceContext)
  const shown = notice.sessions.slice(0, LISTED)
  const rest = notice.sessions.length - shown.length

  const open = (session: CardLaunchNotice['sessions'][number]) => leaveWith(id, () => navigate(conversationPath({ projectId: notice.projectId, id: session.conversationId })))
  const [only] = notice.sessions.length === 1 ? shown : []
  const list = (
    <>
      <ul className="mt-1 flex flex-col">
        {shown.map((session) => (
          <li key={session.conversationId}>
            <button
              type="button"
              onClick={() => open(session)}
              className={cx(
                'flex w-full min-w-0 items-baseline gap-1.5 rounded py-0.5 text-left text-sm pointer-coarse:min-h-11 pointer-coarse:items-center',
                'hover:text-accent focus-visible:outline-2 focus-visible:outline-accent',
              )}
            >
              <span className="shrink-0 text-xs text-ink-faint">#{session.number}</span>
              <span className="min-w-0 truncate font-medium underline decoration-line underline-offset-2">{session.title}</span>
            </button>
          </li>
        ))}
      </ul>
      {rest > 0 ? <p className="mt-0.5 text-xs text-ink-faint">{t('board.launch.toast.more', { count: rest })}</p> : null}
    </>
  )

  return (
    <ToastFrame
      id={id}
      tone="positive"
      icon={<Play size={18} />}
      title={only ? t('board.launch.toast.one') : t('board.launch.toast.many', { count: notice.sessions.length })}
      headline={phone && only ? `#${only.number} ${only.title}` : null}
      open={only ? { label: t('toast.cli.open'), run: () => open(only) } : undefined}
      answers={only ? null : list}
    >
      {list}
    </ToastFrame>
  )
}
