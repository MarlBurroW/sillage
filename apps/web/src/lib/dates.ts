import { isTimeZone, zoneDay, zoneInstant, zoneOffset, type Clock } from '@sillage/protocol'
import { locale, textsChanged } from './i18n'

/**
 * Dates as this account reads them: in the interface's language, in the time zone and on the clock
 * chosen in General settings, else the browser's own. Every date on screen goes through here.
 * `useTranslate()` renders its component again when any of these change.
 */
let zone: string | null = null
let clock: Clock | null = null
/** Building one costs more than using it, and a thread shows hundreds of times. */
const formatters = new Map<string, Intl.DateTimeFormat>()

export function setDateFormat(timeZone: string | null, wanted: Clock | null): void {
  // One the server knows and this browser does not.
  const known = timeZone !== null && isTimeZone(timeZone) ? timeZone : null
  if (known === zone && wanted === clock) return
  zone = known
  clock = wanted
  formatters.clear()
  textsChanged()
}

let device = { zone: '', readAt: -Infinity }

/** Read again every minute: asking costs more than writing a date, and a device travels. */
export function deviceTimeZone(): string {
  const now = performance.now()
  if (now - device.readAt > 60_000) device = { zone: Intl.DateTimeFormat().resolvedOptions().timeZone, readAt: now }
  return device.zone
}

/** Where « 9:00 » is 9:00 for this account. */
export function homeTimeZone(): string {
  return zone ?? deviceTimeZone()
}

/** For libraries writing hours themselves. */
export function twelveHourClock(): boolean {
  return clock === '12h'
}

type Instant = number | string | Date
type DateOptions = Intl.DateTimeFormatOptions

function write(at: Instant, options: DateOptions): string {
  const language = locale()
  const key = `${language} ${JSON.stringify(options)}`
  let formatter = formatters.get(key)
  if (!formatter) {
    formatter = new Intl.DateTimeFormat(language, {
      ...(zone ? { timeZone: zone } : {}),
      ...(clock ? { hourCycle: clock === '24h' ? 'h23' : 'h12' } : {}),
      ...options,
    })
    formatters.set(key, formatter)
  }
  const date = new Date(at)
  // `format` throws where `toLocaleString` would not: one unreadable date must not take a page away.
  return Number.isNaN(date.getTime()) ? String(date) : formatter.format(date)
}

const DAY: DateOptions = { year: 'numeric', month: 'numeric', day: 'numeric' }

/** Day and time, to the second unless told otherwise: what a tooltip gives. */
export function formatDateTime(at: Instant, options: DateOptions = { ...DAY, hour: 'numeric', minute: 'numeric', second: 'numeric' }): string {
  return write(at, options)
}

export function formatDate(at: Instant, options: DateOptions = DAY): string {
  return write(at, options)
}

export function formatTime(at: Instant): string {
  return write(at, { hour: '2-digit', minute: '2-digit' })
}

/** Time of day, with the date when it is not today: it best locates what is recent, and only that. */
export function formatMoment(at: number): string {
  const today = zoneDay(Date.now(), homeTimeZone()) === zoneDay(at, homeTimeZone())
  return write(at, { hour: '2-digit', minute: '2-digit', ...(today ? {} : { day: 'numeric', month: 'short' }) })
}

/**
 * Weekday, day and time, as a schedule reads. `timeZone` for times that belong to a zone other than
 * the account's, such as a window cadence's.
 */
export function formatDayTime(at: Instant, timeZone?: string): string {
  return write(at, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', ...(timeZone ? { timeZone } : {}) })
}

/** Day and month, the year only when it is not this one. */
export function formatShortDate(at: number): string {
  const year = (ts: number) => new Date(ts + zoneOffset(ts, homeTimeZone())).getUTCFullYear()
  return write(at, { day: 'numeric', month: 'short', ...(year(at) === year(Date.now()) ? {} : { year: 'numeric' }) })
}

/**
 * When, at the end of a row: the time today, then « yesterday », the day of the week, the date. What
 * a mail or message list writes there, short enough to leave the row to its title.
 */
export function formatListDate(at: number): string {
  const days = zoneDay(Date.now(), homeTimeZone()) - zoneDay(at, homeTimeZone())
  if (days <= 0) return formatTime(at)
  if (days === 1) return new Intl.RelativeTimeFormat(locale(), { numeric: 'auto' }).format(-1, 'day')
  return days < 7 ? write(at, { weekday: 'short' }) : formatShortDate(at)
}

/** Value of a `datetime-local` field for an instant, and back: these fields know no zone. */
export function toLocalInput(at: number): string {
  return new Date(at + zoneOffset(at, homeTimeZone())).toISOString().slice(0, 16)
}

export function fromLocalInput(value: string): number {
  const wall = Date.parse(`${value}Z`)
  return Number.isNaN(wall) ? NaN : zoneInstant(0, wall / 60_000, homeTimeZone())
}

/**
 * Timestamp age in the UI language. Compute here rather than with Git: `%cr` uses server language
 * and freezes at query time, while commit lists can remain visible for a long time.
 */
const UNITS: [Intl.RelativeTimeFormatUnit, number][] = [
  ['second', 60],
  ['minute', 60],
  ['hour', 24],
  ['day', 30],
  ['month', 12],
  ['year', Infinity],
]

export function relativeDate(ts: number): string {
  const format = new Intl.RelativeTimeFormat(locale(), { numeric: 'auto' })

  let value = (ts - Date.now()) / 1000
  for (const [unit, size] of UNITS) {
    if (Math.abs(value) < size) return format.format(Math.round(value), unit)
    value /= size
  }
  return format.format(Math.round(value), 'year')
}

/** Narrow list label; full localized dates remain available in session details. */
export function compactRelativeDate(ts: number): string {
  const minutes = Math.max(1, Math.floor((Date.now() - ts) / 60_000))
  const [value, unit]: [number, string] = minutes < 60 ? [minutes, 'minute'] : minutes < 1440
    ? [Math.floor(minutes / 60), 'hour'] : [Math.floor(minutes / 1440), 'day']
  return new Intl.NumberFormat(locale(), { style: 'unit', unit, unitDisplay: 'narrow' }).format(value)
}
