/** What a context report says, read once for every gauge (composer, status line, session rows). */
export interface ContextReading {
  usedTokens: number
  maxTokens: number
  /** Where the CLI compacts on its own; null when it does not say or auto-compaction is off. */
  thresholdTokens: number | null
  /** Share of the window in use, 0–1: what the gauge fills. */
  fill: number
  /** The threshold's place on the gauge, 0–1; null without one. */
  mark: number | null
  /**
   * The ratio shown as a percentage and toned, 0–1. Against the threshold when known, so 100 %
   * means compaction, like Claude's status line and `/context` since 2.1.336; against the window
   * otherwise. A window ratio would leave room that never gets used: with a 200K window the CLI
   * compacts at 167K, 84 %, before the gauge ever turned critical.
   */
  ratio: number
}

const clamp = (value: number) => Math.min(Math.max(value, 0), 1)

/**
 * `ratio` is the CLI's own window ratio when the report has one (live events); stored metrics
 * carry only the counts. Null when there is no window to read against.
 */
export function readContext(context: { usedTokens: number; maxTokens: number; ratio?: number; autoCompactTokens?: number } | null | undefined): ContextReading | null {
  if (!context || context.maxTokens <= 0) return null
  const { usedTokens, maxTokens } = context
  const fill = clamp(context.ratio ?? usedTokens / maxTokens)
  // A threshold past the window cannot be reached: read against the window instead.
  const threshold = context.autoCompactTokens
  const thresholdTokens = threshold && threshold > 0 && threshold <= maxTokens ? threshold : null
  return {
    usedTokens,
    maxTokens,
    thresholdTokens,
    fill,
    mark: thresholdTokens === null ? null : thresholdTokens / maxTokens,
    ratio: thresholdTokens === null ? fill : clamp(usedTokens / thresholdTokens),
  }
}
