import assert from 'node:assert/strict'
import { afterEach, test } from 'node:test'
import { deviceTimeZone, formatDate, formatDateTime, formatDayTime, formatMoment, formatShortDate, formatTime, fromLocalInput, homeTimeZone, setDateFormat, toLocalInput } from '../src/lib/dates'
import { cronToHuman } from '../src/lib/cron'

/** 10 Dec 2026, 23:30 in Paris: already the 11th in Tokyo. */
const LATE = Date.parse('2026-12-10T22:30:00Z')

afterEach(() => setDateFormat(null, null))

test('dates follow the account\'s time zone and clock, whatever the device\'s', () => {
  setDateFormat('Asia/Tokyo', '24h')
  assert.equal(homeTimeZone(), 'Asia/Tokyo')
  assert.equal(formatTime(LATE), '07:30')
  assert.equal(formatDate(LATE), '12/11/2026')
  setDateFormat('Europe/Paris', '12h')
  assert.match(formatTime(LATE), /^11:30\sPM$/)
  assert.match(formatDateTime(LATE), /^12\/10\/2026, 11:30:00\sPM$/)
  setDateFormat('Europe/Paris', '24h')
  // Never « 24:00 ».
  assert.equal(formatTime('2026-12-10T23:00:00Z'), '00:00')
  // A time that belongs elsewhere keeps its own zone, on the account's clock.
  assert.match(formatDayTime(LATE, 'America/New_York'), /Dec 10.* 17:30$/)
})

test('without a choice, or with a zone this browser does not know, dates follow the device', () => {
  const device = formatDateTime(LATE)
  setDateFormat('Mars/Olympus', null)
  assert.equal(homeTimeZone(), deviceTimeZone())
  assert.equal(formatDateTime(LATE), device)
})

test('« today » and « this year » are the account\'s', () => {
  const zone = 'Pacific/Kiritimati'
  setDateFormat(zone, '24h')
  const day = (at: number) => new Intl.DateTimeFormat('en', { timeZone: zone, dateStyle: 'short' }).format(at)
  const now = Date.now()
  assert.match(formatMoment(now), /^\d\d:\d\d$/)
  const yesterday = now - 24 * 3_600_000
  assert.notEqual(day(yesterday), day(now))
  assert.match(formatMoment(yesterday), /[A-Z][a-z]{2} \d+/)
  assert.ok(!/\d{4}/.test(formatShortDate(now)))
  assert.match(formatShortDate(Date.parse('2020-06-01T12:00:00Z')), /2020/)
})

test('date fields are read in the account\'s zone, through clock changes', () => {
  setDateFormat('Europe/Paris', null)
  assert.equal(toLocalInput(LATE), '2026-12-10T23:30')
  for (const value of ['2026-12-10T23:30', '2026-07-01T09:00', '2026-03-29T03:30', '2026-10-25T01:59', '2026-10-25T03:00']) {
    assert.equal(toLocalInput(fromLocalInput(value)), value)
  }
  assert.equal(fromLocalInput('2026-07-01T09:00'), Date.parse('2026-07-01T07:00:00Z'))
  // Half past two does not exist that night: the clock went from two to three.
  assert.equal(new Date(fromLocalInput('2026-03-29T02:30')).toISOString().slice(0, 13), '2026-03-29T01')
  assert.ok(Number.isNaN(fromLocalInput('')))
})

test('an unreadable date does not take the page down', () => {
  assert.equal(formatDate('not a date'), 'Invalid Date')
})

test('cron patterns are told on the account\'s clock', () => {
  assert.match(cronToHuman('30 21 * * *', 'en') ?? '', /21:30/)
  setDateFormat(null, '12h')
  assert.match(cronToHuman('30 21 * * *', 'en') ?? '', /09:30 PM/)
})
