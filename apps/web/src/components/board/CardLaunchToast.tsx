import { conversationPath } from '@sillage/protocol'
import { Play, X } from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import { useTranslate } from '../../lib/i18n'
import { dismissToast, type CardLaunchNotice } from '../../lib/toasts'
import { IconButton, cx } from '../ui'

/** Cards beyond this are summed up: the toast confirms, the board shows the rest. */
const LISTED = 3

/**
 * Confirms sessions started from the board. The launch keeps the user on the board on purpose, so
 * each session stays one click away instead of opening by itself.
 */
export function CardLaunchToast({ id, notice }: { id: string; notice: CardLaunchNotice }) {
  const t = useTranslate()
  const navigate = useNavigate()
  const shown = notice.sessions.slice(0, LISTED)
  const rest = notice.sessions.length - shown.length

  return (
    <div role="status" className="surface pointer-events-auto flex gap-3 rounded-xl border border-positive/40 p-3.5 shadow-pop">
      <span className="mt-0.5 shrink-0 text-positive"><Play size={18} /></span>
      <div className="min-w-0 flex-1">
        <p className="text-xs font-medium text-positive">
          {notice.sessions.length === 1 ? t('board.launch.toast.one') : t('board.launch.toast.many', { count: notice.sessions.length })}
        </p>
        <ul className="mt-1 flex flex-col">
          {shown.map((session) => (
            <li key={session.conversationId}>
              <button
                type="button"
                onClick={() => {
                  dismissToast(id)
                  navigate(conversationPath({ projectId: notice.projectId, id: session.conversationId }))
                }}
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
      </div>
      <IconButton size="sm" label={t('common.close')} onClick={() => dismissToast(id)}>
        <X size={14} />
      </IconButton>
    </div>
  )
}
