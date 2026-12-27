import { MoreHorizontal, TriangleAlert } from 'lucide-react'
import { memo, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import type { ProjectDto } from '@sillage/protocol'
import { useConversationTools, type ConversationToolsProps } from '../../routes/conversation/use-conversation-tools'
import { readContext } from '../../lib/context-usage'
import { formatClock } from '../../lib/format'
import { useTranslate } from '../../lib/i18n'
import { useNow } from '../../lib/now'
import { lineState, toolsThatFit } from '../../lib/session-line'
import type { Signal } from '../../lib/signals'
import type { StatusStream } from '../../lib/status-data'
import { splitToolbar, useConversationToolbar } from '../../lib/toolbars'
import { CRITICAL_RATIO, GaugeRingArcs, WARN_RATIO } from '../chat/ContextMeter'
import { SIGNAL_DOT, SIGNAL_ICONS, SIGNAL_TEXT } from '../chat/Signals'
import { useSessionWatch } from '../pull-requests/WatchButton'
import { WatchIcon } from '../pull-requests/WatchDialog'
import { TooltipButton } from '../ui/Tooltip'
import { cx } from '../ui'
import { useSessionPlace } from './session-place'

/**
 * The state of a session on one line, above the message field of a phone: what the agent does, where
 * it works, how full its context is, then the tools the account keeps at hand. All of it opens the
 * « Session » sheet, which has the rest. Its targets grow upwards, into the fade over the thread:
 * below, they would take the top of the field.
 *
 * Memoized, as the composer is: the page renders at each beat of a streamed reply.
 */
export const SessionLine = memo(function SessionLine({ project, signals, stream, ...props }: ConversationToolsProps & {
  project: ProjectDto | undefined
  signals: Signal[]
  /** `useStatusStream`: the same object while a reply only streams rows. */
  stream: StatusStream
}) {
  const t = useTranslate()
  const { conversation, dialogs } = props
  const line = useRef<HTMLDivElement>(null)
  const capacity = useToolCapacity(line)
  const tools = useConversationTools(props)
  const { items } = useConversationToolbar()
  const { shown, more } = splitToolbar(items, (key) => tools.has(key), capacity)
  const place = useSessionPlace(conversation, project)
  const watch = useSessionWatch(conversation, place?.tree?.pullRequest)?.watch
  const { lead, figures } = lineState(signals)
  const { turnStartedAt } = stream.state
  const clock = lead?.kind === 'running' && turnStartedAt != null ? turnStartedAt : null
  const context = readContext(stream.state.context)
  const percent = context ? Math.round(context.ratio * 100) : null
  const rest = lead || place || stream.warm === null ? null : t(stream.warm ? 'composer.status.warm.label' : 'composer.status.cold.label')
  // What a tool put away has to say shows on the button that holds it.
  const held = more.flatMap((key) => tools.get(key)?.indicatorLabel ?? [])
  const open = () => dialogs.setSessionOpen(true)

  return (
    <div ref={line} data-session-line className="session-line">
      <button type="button" onClick={open} aria-haspopup="dialog" className="session-line-state"
        aria-label={[
          t('session.sheet.title'), lead?.label, ...figures.map((signal) => signal.label), rest,
          place?.branch, place?.state, place?.warning, watch ? `#${watch.number}` : null,
          percent === null ? null : `${t('statusBar.item.context.name')} ${percent} %`,
        ].filter(Boolean).join(', ')}>
        {lead ? (
          <span className={cx('session-line-lead', clock === null && SIGNAL_TEXT[lead.family])} data-signals={lead.kind}>
            <i className={cx('session-line-dot', SIGNAL_DOT[lead.family])} data-working={lead.family === 'working' ? '' : undefined} />
            {clock === null ? <span className="truncate">{lead.label}</span> : <Clock since={clock} />}
          </span>
        ) : rest ? <span className="truncate text-ink-faint">{rest}</span> : null}
        {figures.map((signal) => {
          const Icon = SIGNAL_ICONS[signal.kind]
          return <span key={signal.kind} data-signals={signal.kind} className={cx('session-line-figure', SIGNAL_TEXT[signal.family])}><Icon size={13} aria-hidden />{signal.count}</span>
        })}
        {place ? (
          <span className="session-line-place">
            {place.icon(14)}
            <span className="session-line-branch">{place.branch}</span>
            {place.warning ? <TriangleAlert size={13} aria-hidden className="shrink-0 text-caution" /> : null}
            {place.dirty ? <i className="size-1.5 shrink-0 rounded-full bg-caution" /> : null}
            {watch ? <WatchIcon watch={watch} size={13} /> : null}
          </span>
        ) : <span className="flex-1" />}
        {context ? (
          <span data-context className={cx('session-line-context', context.ratio >= CRITICAL_RATIO ? 'text-critical' : context.ratio >= WARN_RATIO ? 'text-caution' : undefined)}>
            <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden className={cx(context.ratio < WARN_RATIO && 'text-accent')}>
              <GaugeRingArcs center={7} radius={5.5} fill={context.fill} mark={context.mark} />
            </svg>
            {percent} %
          </span>
        ) : null}
      </button>
      {shown.map((key) => {
        const tool = tools.get(key)!
        return (
          <TooltipButton key={key} type="button" data-tool={key} aria-label={tool.name ?? tool.label} disabled={tool.disabled} onClick={tool.run}
            aria-pressed={key === 'side-question' || key === 'card' ? tool.pressed : undefined}
            className={cx('session-line-tool', tool.pressed && 'text-accent')}>
            {tool.icon}
            {tool.indicator ? <span aria-hidden className="session-line-mark">{tool.indicator}</span> : null}
          </TooltipButton>
        )
      })}
      <TooltipButton type="button" data-toolbar-more data-more-holds={more.join(' ')} aria-haspopup="dialog" onClick={open} className="session-line-tool"
        aria-label={held.length > 0 ? `${t('session.sheet.open')} — ${t('toolbar.more.signals', { items: held.join(', ') })}` : t('session.sheet.open')}>
        <MoreHorizontal strokeWidth={2.4} />
        {held.length > 0 ? <span aria-hidden className="session-line-mark"><i className="size-2 rounded-full bg-caution" /></span> : null}
      </TooltipButton>
    </div>
  )
})

/** Ticks by itself, so that the line around it is drawn once per change and not once per second. */
function Clock({ since }: { since: number }) {
  const now = useNow(1000)
  return <span className="tabular-nums">{formatClock(now - since)}</span>
}

function useToolCapacity(line: RefObject<HTMLDivElement | null>): number {
  const [capacity, setCapacity] = useState(1)
  useLayoutEffect(() => {
    const node = line.current
    if (!node) return
    const measure = () => { if (node.clientWidth > 0) setCapacity(toolsThatFit(node.clientWidth, parseFloat(getComputedStyle(node).fontSize))) }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(node)
    return () => observer.disconnect()
  }, [line])
  return capacity
}
