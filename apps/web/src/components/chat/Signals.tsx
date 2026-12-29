import {
  AlertTriangle,
  Bot,
  Hand,
  Hourglass,
  Layers,
  Pause,
  Repeat,
  Waves,
  WifiOff,
  type LucideIcon,
} from 'lucide-react'
import type { Signal, SignalFamily, SignalKind } from '../../lib/signals'
import { cx, Tooltip } from '../ui'

/**
 * Shared conversation-signal rendering. One icon/color table makes consistency structural across
 * surfaces. Add signals here and in buildSignals to expose them everywhere.
 */

export const SIGNAL_ICONS: Record<SignalKind, LucideIcon> = {
  running: Bot,
  subagents: Bot,
  background: Waves,
  loop: Repeat,
  queued: Layers,
  awaiting: Hand,
  interrupted: Pause,
  pending: Hourglass,
  offline: WifiOff,
  error: AlertTriangle,
}

/** Colors belong to families, never individual signals: the palette rule. */
export const SIGNAL_TEXT: Record<SignalFamily, string> = {
  working: 'text-accent',
  scheduled: 'text-loop',
  awaiting: 'text-caution',
  broken: 'text-critical',
}

export const SIGNAL_DOT: Record<SignalFamily, string> = {
  working: 'bg-accent',
  scheduled: 'bg-loop',
  awaiting: 'bg-caution',
  broken: 'bg-critical',
}

/**
 * Animate only actual activity. Armed loops wait, errors are stationary, and awaiting answers needs
 * no movement. On every screen: a still dot does not tell a session at work from one that stopped.
 * Only its opacity moves, which the graphics card does on its own, and it rests out of sight.
 */
function pulses(signal: Signal): boolean {
  return signal.family === 'working'
}

export function SignalChip({ signal, onClick, withTooltip }: {
  signal: Signal
  onClick?: () => void
  withTooltip?: boolean
}) {
  const Icon = SIGNAL_ICONS[signal.kind]
  const content = (
    <>
      <Icon size={11} className={cx('roomy:size-3', 'shrink-0', pulses(signal) && 'animate-pulse')} />
      <span className="truncate">{signal.label}</span>
    </>
  )
  const className = cx(
    'flex min-w-0 shrink items-center gap-1.5 text-[0.6875rem] font-medium',
    SIGNAL_TEXT[signal.family],
  )
  const detail = withTooltip && signal.detail
  const title = detail ? undefined : signal.detail || signal.label
  const chip = onClick ? (
    <button type="button" onClick={onClick} title={title} className={cx(className, 'hover:underline')}>
      {content}
    </button>
  ) : (
    <span className={className} title={title} tabIndex={detail ? 0 : undefined}>
      {content}
    </span>
  )
  return detail ? (
    <Tooltip label={detail} className="max-h-[min(16rem,var(--radix-tooltip-content-available-height))] overflow-y-auto whitespace-pre-line">
      {chip}
    </Tooltip>
  ) : chip
}

/**
 * Signals with detail destinations: Agents panel already lists subagent threads and background
 * work. Other signals have nothing beyond tooltips.
 */
export const OPENS_PANEL = new Set<SignalKind>(['subagents', 'background'])

/** The composer offers details directly. A session preview is itself a tooltip. */
export function SignalRow({
  signals,
  onSelect,
  className,
}: {
  signals: Signal[]
  /** Called for navigable signals; others stay inert. */
  onSelect?: (kind: SignalKind) => void
  className?: string
}) {
  if (signals.length === 0) return null

  return (
    <div data-signals className={cx('flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1', className)}>
      {signals.map((signal) => (
        <SignalChip
          key={signal.kind}
          signal={signal}
          withTooltip={onSelect !== undefined}
          onClick={onSelect && OPENS_PANEL.has(signal.kind) ? () => onSelect(signal.kind) : undefined}
        />
      ))}
    </div>
  )
}

/** Same vocabulary reduced to one dot where space is limited. */
export function SignalDot({ signal }: { signal: Signal }) {
  return (
    <span
      data-signal={signal.family}
      aria-label={signal.label}
      title={signal.detail || signal.label}
      className={cx('size-1.5 rounded-full', SIGNAL_DOT[signal.family], pulses(signal) && 'animate-pulse')}
    />
  )
}
