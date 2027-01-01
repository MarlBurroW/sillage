import { cx } from '../ui'
import { useTranslate } from '../../lib/i18n'
import type { ThreadWindow } from '../../lib/thread-window'
import type { ChatStream } from '../../lib/use-chat-stream'

/** The thread's column. The wall lays a card's rows out in it too, to know where each one is going. */
export const THREAD_COLUMN = 'sg-conversation-content mx-auto flex sg-conversation-width flex-col gap-3 p-3 phone:px-4 md:p-6 @min-[40rem]:px-12'

export function ThreadHistory({ view, stream, showEarlier }: {
  view: ThreadWindow
  stream: Pick<ChatStream, 'hasMore' | 'loadingOlder'>
  showEarlier: () => void
}) {
  const t = useTranslate()
  return view.hidden > 0 || stream.hasMore ? (
    <button
      type="button"
      data-thread-head
      onClick={showEarlier}
      disabled={stream.loadingOlder}
      className={cx(
        'surface mx-auto rounded-full border border-line px-3 py-1.5',
        'text-xs text-ink-soft transition-colors hover:text-ink',
      )}
    >
      {stream.loadingOlder ? t('journal.history.loading') : stream.hasMore ? t('journal.history.earlier') : t(
        view.hidden > 1
          ? 'conversation.thread.earlier.other'
          : 'conversation.thread.earlier.one',
        { count: view.hidden },
      )}
    </button>
  ) : null
}
