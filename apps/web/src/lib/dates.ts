import { isTimeZone, zoneDay, zoneInstant, zoneOffset, type Clock } from '@sillage/protocol'
import { locale, textsChanged, translate } from './i18n'
import { PHONE_LAYOUT } from './phone-layout'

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

/** Day of the week and time, for what is less than a week old: « jeu. 02:36 ». */
export function formatWeekdayTime(at: number): string {
  return write(at, { weekday: 'short', hour: '2-digit', minute: '2-digit' })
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

/** Day in full and time, for a message read on its own: « hier à 17:01 », « jeudi 24 décembre à 02:36 ». Reads in the middle of a sentence. */
export function formatFullMoment(at: number): string {
  const days = zoneDay(Date.now(), homeTimeZone()) - zoneDay(at, homeTimeZone())
  if (days !== 0 && days !== 1) return write(at, { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit', ...(days > 300 ? { year: 'numeric' } : {}) })
  return translate('date.dayAt', { day: new Intl.RelativeTimeFormat(locale(), { numeric: 'auto' }).format(-days, 'day'), time: formatTime(at) })
}

/** The day in the middle of a sentence: « aujourd’hui », « hier », or a date to put after « le » (`near` false). */
export function formatDayName(at: number): { text: string; near: boolean } {
  const days = zoneDay(Date.now(), homeTimeZone()) - zoneDay(at, homeTimeZone())
  if (days === 0 || days === 1) return { text: new Intl.RelativeTimeFormat(locale(), { numeric: 'auto' }).format(-days, 'day'), near: true }
  return { text: write(at, { day: 'numeric', month: 'long', ...(days > 300 ? { year: 'numeric' } : {}) }), near: false }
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

/** A phone keeps the rounding and the writing it was drawn with. */
const onPhone = typeof matchMedia === 'function' ? matchMedia(PHONE_LAYOUT) : { matches: false }

/** Built once each: a list of three hundred lines writes its ages twice, for the eye and for the tooltip. */
const relative = new Map<string, Intl.RelativeTimeFormat>()
function ago(count: number, unit: Intl.RelativeTimeFormatUnit, numeric: 'auto' | 'always'): string {
  const key = `${locale()} ${numeric}`
  let format = relative.get(key)
  if (!format) relative.set(key, format = new Intl.RelativeTimeFormat(locale(), { numeric }))
  return format.format(count, unit)
}
const units = new Map<string, Intl.NumberFormat>()
function narrow(lang: string, unit: string): Intl.NumberFormat {
  const key = `${lang} ${unit}`
  let format = units.get(key)
  if (!format) units.set(key, format = new Intl.NumberFormat(lang, { style: 'unit', unit, unitDisplay: 'narrow' }))
  return format
}

/**
 * Counted in whole units gone by, like `compactRelativeDate`: rounded, the same pull request was « 2 j »
 * in one list and « il y a 3 jours » in another. « hier » and « demain » are those of the calendar.
 */
export function relativeDate(ts: number): string {
  let value = (ts - Date.now()) / 1000
  if (!onPhone.matches && value < 1 && value > -60) return translate('date.now')
  let unit: Intl.RelativeTimeFormatUnit = 'second'
  for (const [name, size] of UNITS) {
    unit = name
    if (Math.abs(value) < size) break
    value /= size
  }
  if (onPhone.matches) return ago(Math.round(value), unit, 'auto')
  const count = Math.trunc(value)
  const next = unit === 'day' && Math.abs(count) === 1 && zoneDay(ts, homeTimeZone()) - zoneDay(Date.now(), homeTimeZone()) === count
  return ago(count, unit, next ? 'auto' : 'always')
}

/** In one unit, whole ones only: « 46 min », « 2 h », « 3 j ». A column of them reads at a glance. */
export function compactDuration(ms: number, lang: string = locale()): string {
  const minutes = Math.max(0, Math.floor(ms / 60_000))
  const [value, unit]: [number, string] = minutes < 60 ? [minutes, 'minute'] : minutes < 1440
    ? [Math.floor(minutes / 60), 'hour'] : [Math.floor(minutes / 1440), 'day']
  const format = narrow(lang, unit)
  // French leaves a space before a unit, which its narrow writing drops.
  if (!lang.startsWith('fr') || onPhone.matches) return format.format(value)
  return format.formatToParts(value).map((part) => part.type === 'unit' ? `\u202f${part.value}` : part.value).join('')
}

/** Narrow list label; full localized dates remain available in session details. */
export const compactRelativeDate = (ts: number): string => compactDuration(Math.max(60_000, Date.now() - ts))
