/**
 * Shortest readable token count. The context gauge keeps its own integer version: its
 * fourteen-pixel circle cannot fit decimal counts.
 */
export function formatTokens(count: number): string {
  if (count < 1000) return String(count)
  if (count < 1_000_000) return `${(count / 1000).toFixed(1)} k`
  return `${(count / 1_000_000).toFixed(1)} M`
}

/**
 * A context window as model lists write it ("200k", "1M", "1.05M"): a round size to compare at a
 * glance, not a count.
 */
export function formatContextWindow(tokens: number): string {
  if (tokens >= 1_000_000) return `${Number((tokens / 1_000_000).toFixed(2))}M`
  return `${Math.round(tokens / 1000)}k`
}
