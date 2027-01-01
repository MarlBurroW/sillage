import { locale } from './i18n'

/**
 * Counts, tokens, sizes, durations and costs as the interface language writes them: “1 500” and
 * “1,5 s” in French, “1,500” and “1.5 s” in English. One place, so a figure reads the same on
 * every screen that shows it. The language follows the value and defaults to the interface's,
 * read at render like every translated text; tests pass one to check both languages. Dates live
 * in `lib/dates`.
 */

/** Building one costs more than using it, and session rows and the status line format each beat. */
const formatters = new Map<string, Intl.NumberFormat>()

function numbers(lang: string, options: Intl.NumberFormatOptions = {}): Intl.NumberFormat {
  const key = `${lang} ${JSON.stringify(options)}`
  let formatter = formatters.get(key)
  if (!formatter) {
    formatter = new Intl.NumberFormat(lang, options)
    formatters.set(key, formatter)
  }
  return formatter
}

/** Exactly `digits` decimals, zeros included: “1.0 k” keeps the width of the “1.1 k” after it. */
function fixed(value: number, digits: number, lang: string): string {
  return numbers(lang, { minimumFractionDigits: digits, maximumFractionDigits: digits }).format(value)
}

/** A count in full, grouped the language's way: “1 500” in French, “1,500” in English. */
export function formatCount(count: number, lang: string = locale()): string {
  return numbers(lang).format(count)
}

/** A small charge must not look like a free request. Copilot reports billionths of a credit. */
export function formatCredits(count: number, lang: string = locale()): string {
  if (count > 0 && count < 0.001) return '<' + numbers(lang, { maximumFractionDigits: 3 }).format(0.001)
  return numbers(lang, { maximumFractionDigits: 3 }).format(count)
}

/**
 * Billions of cached tokens are routine in totals across sessions: compact notation names them in
 * the reader's language (“1.2B”, “1,2 Md”), where `formatTokens` would write “1,200.0 M”.
 */
export function formatCompactCount(count: number, lang: string = locale()): string {
  return numbers(lang, { notation: 'compact', maximumFractionDigits: count < 1000 ? 0 : 1 }).format(count)
}

/**
 * Token count for a conversation's meters and rows: “980”, “12.3 k”, “1.5 M”. `whole` rounds the
 * thousands where the figure is a size rather than a counter: the composer ring's tooltip, which
 * reads like a window (“150 k / 200 k”), and compaction notices.
 */
export function formatTokens(count: number, lang: string = locale(), { whole = false }: { whole?: boolean } = {}): string {
  if (!(Math.abs(count) >= 1000)) return formatCount(count, lang)
  // Just under a million, rounding to the shown precision would write “1000.0 k”.
  if (Math.abs(count) < (whole ? 999_500 : 999_950)) return `${fixed(count / 1000, whole ? 0 : 1, lang)} k`
  return `${fixed(count / 1_000_000, 1, lang)} M`
}

/**
 * A context window as model lists write it (“200k”, “1M”, “1.05M”), in every language: a round
 * size to compare with a provider's page at a glance, not a count.
 */
export function formatContextWindow(tokens: number): string {
  if (tokens >= 1_000_000) return `${Number((tokens / 1_000_000).toFixed(2))}M`
  return `${Math.round(tokens / 1000)}k`
}

/**
 * Binary sizes in the language's units (“12 MB”, “12 Mo”): whole kilobytes, then a tenth of a
 * megabyte or gigabyte. Gigabytes serve disks and explorer uploads rather than attachments capped
 * at 20 MB: a 4300.5 MB label is unreadable. Bytes are spelt out (“12 bytes”, “12 octets”): the
 * short English unit is the singular “byte”.
 */
export function formatBytes(bytes: number, lang: string = locale()): string {
  if (!(Math.abs(bytes) >= 1024)) return numbers(lang, { style: 'unit', unit: 'byte', unitDisplay: 'long' }).format(bytes)
  // Same promotion as `formatTokens`: 1,048,000 bytes are “1.0 MB”, not “1024 kB”.
  if (Math.abs(bytes) < 1024 * 1023.5) return numbers(lang, { style: 'unit', unit: 'kilobyte', maximumFractionDigits: 0 }).format(bytes / 1024)
  const unit = Math.abs(bytes) < 1024 ** 2 * 1023.95 ? 'megabyte' : 'gigabyte'
  const value = bytes / 1024 ** (unit === 'megabyte' ? 2 : 3)
  return numbers(lang, { style: 'unit', unit, minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(value)
}

/**
 * Duration at suitable precision: milliseconds, seconds to a tenth, then minutes. Name minutes
 * instead of accumulating seconds: multi-minute subagents are common and 185.0 s requires repeated
 * mental conversion.
 */
export function formatDuration(ms: number, lang: string = locale()): string {
  // A benchmark median of 999.5 ms would round to “1000 ms”: that is already a second.
  if (Math.round(ms) < 1000) return `${Math.round(ms)} ms`
  // 59.96 s rounds to “60 s”: that is already a minute.
  if (ms < 59_950) return `${numbers(lang, { maximumFractionDigits: 1 }).format(ms / 1000)} s`
  // Round before splitting, or 119.6 s would read “1 min 60 s”.
  const seconds = Math.round(ms / 1000)
  return `${Math.floor(seconds / 60)} min ${String(seconds % 60).padStart(2, '0')} s`
}

/** A clock face, `2:14` or `1:02:14`: `formatDuration`'s `12.3 s` would flicker at each tick. */
export function formatClock(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000))
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  const seconds = String(total % 60).padStart(2, '0')
  return hours > 0 ? `${hours}:${String(minutes).padStart(2, '0')}:${seconds}` : `${minutes}:${seconds}`
}

/**
 * A limit set in minutes, as people say it: “45 min”, “2 h”, “1 h 30 min”. A benchmark run may last
 * four hours, and “240 min” has to be divided in one's head. Units are the same in French and English.
 */
export function formatMinutes(minutes: number): string {
  const whole = Math.round(minutes)
  if (whole < 60) return `${whole} min`
  const rest = whole % 60
  return rest ? `${Math.floor(whole / 60)} h ${rest} min` : `${whole / 60} h`
}

/**
 * An age or a time left at a glance: minutes, then whole hours. Units are identical in French and
 * English; callers translate only the surrounding phrase (“{ago} ago”).
 */
export function formatAgo(ms: number): string {
  const minutes = Math.floor(ms / 60_000)
  if (minutes < 1) return '< 1 min'
  if (minutes < 60) return `${minutes} min`
  return `${Math.floor(minutes / 60)} h`
}

/**
 * Whole dollars once the cents stop mattering, a third decimal below one dollar. Columns keep their
 * trailing zeros (“$0.420”) so the digits line up; `trim` drops them (“$0.42”, “$0.05”) for
 * benchmark axes and medians, whose ticks are round values.
 */
export function formatUsd(value: number, lang: string = locale(), { trim = false }: { trim?: boolean } = {}): string {
  const digits = value >= 1000 ? 0 : value >= 1 || value === 0 ? 2 : 3
  return numbers(lang, { style: 'currency', currency: 'USD', minimumFractionDigits: trim ? Math.min(digits, 2) : digits, maximumFractionDigits: digits }).format(value)
}

/** A phrase that goes on after another one, behind a comma, or that opens a line of its own. */
export const lowerFirst = (text: string) => text.charAt(0).toLocaleLowerCase(locale()) + text.slice(1)
export const upperFirst = (text: string) => text.charAt(0).toLocaleUpperCase(locale()) + text.slice(1)
