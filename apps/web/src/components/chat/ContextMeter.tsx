import type { ContextState } from '../../lib/chat-fold'
import { readContext, type ContextReading } from '../../lib/context-usage'
import { useTranslate, type MessageKey, type MessageParams } from '../../lib/i18n'
import { cx } from '../ui'

/** Beyond this threshold compaction approaches and indicator tone changes. */
export const WARN_RATIO = 0.75
export const CRITICAL_RATIO = 0.9

const RADIUS = 7

function formatTokens(count: number): string {
  if (count < 1000) return String(count)
  if (count < 1_000_000) return `${Math.round(count / 1000)} k`
  return `${(count / 1_000_000).toFixed(1)} M`
}

/**
 * The three figures behind a context gauge: used, where auto-compaction starts, window. One text
 * for the composer's ring and the status line's piece, which show the same gauge.
 */
export function contextDetail(reading: ContextReading, t: (key: MessageKey, params?: MessageParams) => string, format: (count: number) => string = formatTokens): string {
  const used = format(reading.usedTokens)
  const max = format(reading.maxTokens)
  return reading.thresholdTokens === null
    ? t('statusBar.context.detail', { used, max })
    : t('statusBar.context.detail.compact', { used, max, threshold: format(reading.thresholdTokens) })
}

/**
 * Track, fill and threshold tick of a gauge ring centred on `center`. Shared by the composer's
 * ring, the status line's and the session preview's, so the threshold reads the same everywhere;
 * `stroke` scales the ring and its tick together for the preview's larger one.
 *
 * The track stops at the threshold: past it lies room the CLI never lets the conversation reach,
 * drawn fainter, and a tick across the stroke marks where compaction starts.
 */
export function GaugeRingArcs({ center, radius, fill, mark, stroke = 2 }: { center: number; radius: number; fill: number; mark: number | null; stroke?: number }) {
  const circumference = 2 * Math.PI * radius
  // Rotate to start at noon and proceed clockwise.
  const rotate = `rotate(-90 ${center} ${center})`
  const angle = mark === null ? 0 : mark * 2 * Math.PI - Math.PI / 2
  const tick = (offset: number) => center + (radius + offset) * Math.cos(angle)
  const tickY = (offset: number) => center + (radius + offset) * Math.sin(angle)
  return (
    <>
      {mark === null ? (
        <circle cx={center} cy={center} r={radius} fill="none" stroke="currentColor" strokeWidth={stroke} opacity="0.22" />
      ) : (
        <>
          <circle cx={center} cy={center} r={radius} fill="none" stroke="currentColor" strokeWidth={stroke} opacity="0.22"
            strokeDasharray={`${circumference * mark} ${circumference}`} transform={rotate} />
          <circle cx={center} cy={center} r={radius} fill="none" stroke="currentColor" strokeWidth={stroke} opacity="0.07"
            strokeDasharray={`${circumference * (1 - mark)} ${circumference}`} strokeDashoffset={-circumference * mark} transform={rotate} />
        </>
      )}
      <circle cx={center} cy={center} r={radius} fill="none" stroke="currentColor" strokeWidth={stroke} strokeLinecap="round"
        strokeDasharray={circumference} strokeDashoffset={circumference * (1 - fill)} transform={rotate} />
      {mark === null ? null : (
        <line x1={tick(-stroke * 1.1)} y1={tickY(-stroke * 1.1)} x2={tick(stroke * 1.1)} y2={tickY(stroke * 1.1)} stroke="currentColor" strokeWidth={stroke * 0.7} strokeLinecap="round" />
      )}
    </>
  )
}

/**
 * Context-window usage distinct from subscription quota in the header: reset per conversation and
 * determines compaction timing.
 *
 * Indicator only: compaction belongs to the conversation menu. Clickable gauges did not explain
 * their effect except by trying on active conversations.
 */
export function ContextMeter({ context, compact = false }: { context: ContextState; compact?: boolean }) {
  const t = useTranslate()
  const reading = readContext(context)
  if (!reading) return null
  const percent = Math.round(reading.ratio * 100)

  const tone =
    reading.ratio >= CRITICAL_RATIO ? 'text-critical' : reading.ratio >= WARN_RATIO ? 'text-caution' : 'text-accent'

  return (
    <span className={cx('flex shrink-0 items-center gap-1.5 text-xs tabular-nums', tone)} title={contextDetail(reading, t)}>
      <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden>
        <GaugeRingArcs center={9} radius={RADIUS} fill={reading.fill} mark={reading.mark} />
      </svg>
      {/*
       * Phone ring only: percentages remain available through screen readers/tooltips without
       * consuming button space.
       */}
      {compact ? <span className="sr-only">{percent} %</span> : `${percent} %`}
    </span>
  )
}
