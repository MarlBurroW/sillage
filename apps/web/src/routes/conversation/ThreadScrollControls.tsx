import { useRef } from 'react'
import { ArrowDown } from 'lucide-react'
import { TurnNav } from '../../components/chat/TurnNav'
import { TooltipButton } from '../../components/ui/Tooltip'
import { cx, KeyTip } from '../../components/ui'
import { useTranslate } from '../../lib/i18n'
import { MOD } from '../../lib/keys'
import { useThreadView, type ThreadScroll } from '../../lib/use-thread-scroll'
import { usePhoneLayout } from '../../lib/viewport'

/**
 * Back to the bottom, and the previous and next turns: in the thread's right margin, beside the text.
 * Too narrow for the turns, that margin keeps the way back alone, and they are in the header's menu.
 * On a phone the way back shows for someone on their way down, or when something new arrived.
 */
export function ThreadScrollControls({
  thread,
  lastSeq,
  turnCount,
  earlier,
  onStep,
  searching,
  concentration,
}: {
  thread: ThreadScroll
  /** The thread's progress: tells what arrived since the reader left its end. */
  lastSeq: number
  turnCount: number
  /** There are turns before the first one mounted. */
  earlier: boolean
  onStep: (direction: -1 | 1) => void
  searching: boolean
  concentration: boolean
}) {
  const t = useTranslate()
  const phone = usePhoneLayout()
  const following = useThreadView(thread, (view) => view.following)
  const away = useThreadView(thread, (view) => view.away)
  const descending = useThreadView(thread, (view) => view.descending)
  const atTop = useThreadView(thread, (view) => view.atTop)
  const seen = useRef(lastSeq)
  if (following) seen.current = lastSeq
  const fresh = away && lastSeq > seen.current
  const wanted = away && !searching && (descending || fresh)
  const label = t(fresh ? 'conversation.scroll.new' : 'conversation.scroll.bottom')

  if (phone) {
    // Kept in the page while out of view: what appears under a scrolling thread fades in, and out.
    const seenWhen = (shown: boolean) => cx('transition-[opacity,scale] duration-200 motion-reduce:transition-none', !shown && 'scale-90 opacity-0')
    return (
      <div className="pointer-events-none absolute inset-x-0 bottom-full z-10 mx-auto mb-2 sg-conversation-width">
        <div inert={!away} className={cx('absolute right-1.5 bottom-0 hidden flex-col items-center gap-2 @min-[40rem]:flex pointer-coarse:right-0.5', away && 'pointer-events-auto', seenWhen(away))}>
          {concentration ? null : <TurnNav count={turnCount} earlier={earlier} atStart={atTop && !earlier} onStep={onStep} />}
          <TooltipButton
            type="button"
            onClick={() => thread.toEnd()}
            className="surface relative flex size-9 items-center justify-center rounded-full border border-line text-ink-soft shadow-float transition-colors hover:text-ink pointer-coarse:size-11"
            aria-label={label}
          >
            <ArrowDown size={16} />
            {fresh ? <NewDot /> : null}
          </TooltipButton>
        </div>
        <div inert={!wanted} className={cx('absolute bottom-0 @min-[40rem]:hidden phone:right-3.5 kb:hidden', wanted && 'pointer-events-auto', seenWhen(wanted))}>
          <TooltipButton
            type="button"
            onClick={() => thread.toEnd()}
            className="thread-end glass relative flex items-center justify-center rounded-full text-ink-soft"
            aria-label={label}
          >
            <ArrowDown size={19} />
            {fresh ? <NewDot /> : null}
          </TooltipButton>
        </div>
      </div>
    )
  }

  return (
    <>
      {concentration || (atTop && following) ? null : <TurnNav count={turnCount} earlier={earlier} atStart={atTop && !earlier} onStep={onStep} />}
      <TooltipButton type="button" inert={!away} data-shown={away || undefined} onClick={() => thread.toEnd()} aria-label={label} title={<KeyTip label={label} shortcut={`${MOD} ${t('shortcuts.key.end')}`} />} className="thread-down">
        <ArrowDown size={16} />
        {fresh ? <NewDot /> : null}
      </TooltipButton>
    </>
  )
}

const NewDot = () => <span aria-hidden className="absolute top-0 right-0 size-2.5 rounded-full bg-accent ring-2 ring-canvas" />
