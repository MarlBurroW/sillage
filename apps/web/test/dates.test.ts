import assert from 'node:assert/strict'
import { afterEach, test } from 'node:test'
import './helpers/storage'
import { compactDuration, compactRelativeDate, deviceTimeZone, formatDate, formatDateTime, formatDayName, formatDayTime, formatFullMoment, formatMoment, formatShortDate, formatTime, fromLocalInput, formatWeekdayTime, homeTimeZone, relativeDate, setDateFormat, toLocalInput } from '../src/lib/dates'
import { cronToHuman } from '../src/lib/cron'
import { setLocale } from '../src/lib/i18n'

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

test('a day reads in the middle of a sentence, by its name when it is near', () => {
  setDateFormat('Pacific/Kiritimati', '24h')
  const now = Date.now()
  const day = 24 * 3_600_000
  assert.deepEqual(formatDayName(now), { text: 'today', near: true })
  assert.deepEqual(formatDayName(now - day), { text: 'yesterday', near: true })
  assert.deepEqual(formatDayName(Date.parse('2020-06-01T12:00:00Z')), { text: 'June 2, 2020', near: false })
  assert.ok(!/\d{4}/.test(formatDayName(now - 3 * day).text))
  assert.match(formatFullMoment(now), new RegExp(`today.*${formatTime(now)}`))
  assert.match(formatFullMoment(now - 3 * day), /^[A-Z][a-z]+day.*\d\d:\d\d$/)
  assert.match(formatWeekdayTime(now - 3 * day), /^[A-Z][a-z]{2} \d\d:\d\d$/)
})

test('an age is told in whole units gone by, long or short', async (context) => {
  const now = Date.parse('2026-12-10T15:00:00Z')
  context.mock.timers.enable({ apis: ['Date'], now })
  const [minute, hour, day] = [60_000, 3_600_000, 86_400_000]
  setDateFormat('Europe/Paris', null)
  // A change of language is also told to the page.
  Object.assign(globalThis, { document: { documentElement: {} } })
  await setLocale('fr')
  try {
    // Rounded in one place and not in the other, the same pull request was three days old here and two there.
    assert.equal(relativeDate(now - 2.9 * day), 'il y a 2 jours')
    assert.match(compactRelativeDate(now - 2.9 * day), /^2\sj$/)
    assert.equal(relativeDate(now - 59.9 * minute), 'il y a 59 minutes')
    assert.match(compactRelativeDate(now - 59.9 * minute), /^59\smin$/)
    assert.equal(relativeDate(now - 20_000), 'à l’instant')
    assert.match(compactRelativeDate(now - 20_000), /^1\smin$/)
    assert.equal(relativeDate(now + 90 * minute), 'dans 1 heure')
    // « hier » is the day before on the calendar, never a day and a half ago that was the one before.
    assert.equal(relativeDate(now - 1.2 * day), 'hier')
    assert.equal(relativeDate(now - 1.9 * day), 'il y a 1 jour')
    assert.equal(relativeDate(now - 5 * hour), 'il y a 5 heures')
  } finally {
    await setLocale('en')
  }
  assert.equal(compactDuration(3 * hour), '3h')
})
