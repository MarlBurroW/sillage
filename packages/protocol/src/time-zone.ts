/** Wall clocks in a given time zone, the same in the browser and on the server whatever their own say. */

const MINUTE = 60_000
const DAY = 86_400_000

/** Zones differ between browsers and servers: only one this JavaScript engine knows is usable here. */
export function isTimeZone(value: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: value })
    return true
  } catch {
    return false
  }
}

const formatters = new Map<string, Intl.DateTimeFormat>()

/** Offset of `timeZone` from UTC at `ts`, in milliseconds. */
export function zoneOffset(ts: number, timeZone: string): number {
  let format = formatters.get(timeZone)
  if (!format) {
    format = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      second: 'numeric',
    })
    formatters.set(timeZone, format)
  }
  const parts: Record<string, number> = {}
  for (const part of format.formatToParts(ts)) parts[part.type] = Number(part.value)
  const wall = Date.UTC(parts.year!, parts.month! - 1, parts.day!, parts.hour! % 24, parts.minute!, parts.second!)
  return wall - Math.floor(ts / 1000) * 1000
}

/** Days since 1970-01-01 of the calendar date `ts` falls on in `timeZone`. */
export function zoneDay(ts: number, timeZone: string): number {
  return Math.floor((ts + zoneOffset(ts, timeZone)) / DAY)
}

/**
 * Instant of a wall-clock time, `minutes` past midnight of `day` (beyond 1440 for the next day).
 * A time skipped by a daylight-saving jump lands just after it; a repeated one takes the first.
 */
export function zoneInstant(day: number, minutes: number, timeZone: string): number {
  const wall = day * DAY + minutes * MINUTE
  const guess = zoneOffset(wall, timeZone)
  const corrected = zoneOffset(wall - guess, timeZone)
  return wall - (corrected === guess ? guess : corrected)
}
