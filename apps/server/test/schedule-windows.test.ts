import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  nextScheduleRun,
  scheduleCadenceSchema,
  upcomingScheduleRuns,
  type ScheduleWindowRule,
  type ScheduleWindowsCadence,
} from '@sillage/protocol'

const MINUTE = 60_000
const ZONE = 'Europe/Paris'
const ALL = [1, 2, 3, 4, 5, 6, 7]
// Monday 7 December 2026, 00:00 in Paris.
const MONDAY = Date.UTC(2026, 11, 6, 23)

function cadence(rules: ScheduleWindowRule[], seed = 'seed1234'): ScheduleWindowsCadence {
  return scheduleCadenceSchema.parse({ kind: 'windows', rules, timeZone: ZONE, seed }) as ScheduleWindowsCadence
}

/** Paris wall clock of a run: date, ISO weekday and minutes past midnight. */
function wall(ts: number): { date: string; weekday: number; minutes: number } {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-GB', { timeZone: ZONE, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', weekday: 'short' })
      .formatToParts(ts)
      .map((part) => [part.type, part.value]),
  )
  return {
    date: `${parts.year}-${parts.month}-${parts.day}`,
    weekday: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].indexOf(parts.weekday!) + 1,
    minutes: Number(parts.hour) * 60 + Number(parts.minute),
  }
}

function byDate(runs: number[]): Map<string, number[]> {
  const days = new Map<string, number[]>()
  for (const run of runs) {
    const { date } = wall(run)
    days.set(date, [...(days.get(date) ?? []), run])
  }
  return days
}

function runsBetween(schedule: ScheduleWindowsCadence, from: number, to: number): number[] {
  return upcomingScheduleRuns(schedule, from - 1, 2000).filter((run) => run < to)
}

test('three times a day, any time: three runs every day, spaced, never on a fixed grid', () => {
  const schedule = cadence([{ days: ALL, from: '00:00', to: '00:00', mode: 'random', count: 3, per: 'day' }])
  const days = byDate(runsBetween(schedule, MONDAY, MONDAY + 14 * 1440 * MINUTE))
  assert.equal(days.size, 14)
  const firsts = new Set<number>()
  for (const runs of days.values()) {
    assert.equal(runs.length, 3)
    // Automatic spacing: half the average gap, 1440 / 3 / 2.
    for (let i = 1; i < runs.length; i++) assert.ok(runs[i]! - runs[i - 1]! >= 240 * MINUTE)
    firsts.add(wall(runs[0]!).minutes)
  }
  assert.ok(firsts.size > 10, 'times change from one day to the next')
})

test('five times between 9:00 and 12:00: every run inside the window', () => {
  const schedule = cadence([{ days: ALL, from: '09:00', to: '12:00', mode: 'random', count: 5, per: 'day' }])
  const days = byDate(runsBetween(schedule, MONDAY, MONDAY + 7 * 1440 * MINUTE))
  assert.equal(days.size, 7)
  for (const runs of days.values()) {
    assert.equal(runs.length, 5)
    for (const run of runs) assert.ok(wall(run).minutes >= 9 * 60 && wall(run).minutes < 12 * 60, String(wall(run).minutes))
    for (let i = 1; i < runs.length; i++) assert.ok(runs[i]! - runs[i - 1]! >= 18 * MINUTE)
  }
})

test('the seed fixes the draw: same cadence, same times; another seed, other times', () => {
  const rules: ScheduleWindowRule[] = [{ days: ALL, from: '09:00', to: '12:00', mode: 'random', count: 5, per: 'day' }]
  const first = upcomingScheduleRuns(cadence(rules), MONDAY, 20)
  assert.deepEqual(upcomingScheduleRuns(cadence(rules), MONDAY, 20), first)
  assert.notDeepEqual(upcomingScheduleRuns(cadence(rules, 'other999'), MONDAY, 20), first)
  // A run already passed does not shift the rest: the daemon arms from any instant and finds the same plan.
  assert.equal(nextScheduleRun(cadence(rules), first[2]!), first[3])
})

test('per week: the count spreads over the chosen days of each week', () => {
  const schedule = cadence([{ days: [1, 2, 3, 4, 5], from: '09:00', to: '18:00', mode: 'random', count: 3, per: 'week' }])
  const runs = runsBetween(schedule, MONDAY, MONDAY + 28 * 1440 * MINUTE)
  assert.equal(runs.length, 12)
  for (const run of runs) {
    const { weekday, minutes } = wall(run)
    assert.ok(weekday <= 5 && minutes >= 9 * 60 && minutes < 18 * 60)
  }
  for (let week = 0; week < 4; week++) {
    const start = MONDAY + week * 7 * 1440 * MINUTE
    assert.equal(runs.filter((run) => run >= start && run < start + 7 * 1440 * MINUTE).length, 3)
  }
})

test('a window ending before it starts crosses midnight and belongs to the day it opens', () => {
  // Friday nights only: runs land Friday evening or early Saturday.
  const schedule = cadence([{ days: [5], from: '22:00', to: '06:00', mode: 'random', count: 2, per: 'day' }])
  const runs = runsBetween(schedule, MONDAY, MONDAY + 7 * 1440 * MINUTE)
  assert.equal(runs.length, 2)
  for (const run of runs) {
    const { weekday, minutes } = wall(run)
    assert.ok((weekday === 5 && minutes >= 22 * 60) || (weekday === 6 && minutes < 6 * 60), `${weekday} ${minutes}`)
  }
})

test('regular runs repeat from the window start, moved within the variation', () => {
  const plain = cadence([{ days: [1, 2, 3, 4, 5], from: '09:00', to: '18:00', mode: 'every', minutes: 60 }])
  const monday = runsBetween(plain, MONDAY, MONDAY + 1440 * MINUTE).map((run) => wall(run).minutes / 60)
  assert.deepEqual(monday, [9, 10, 11, 12, 13, 14, 15, 16, 17])

  const varied = cadence([{ days: ALL, from: '09:00', to: '18:00', mode: 'every', minutes: 60, jitterMinutes: 10 }])
  const runs = runsBetween(varied, MONDAY, MONDAY + 1440 * MINUTE)
  assert.equal(runs.length, 9)
  runs.forEach((run, index) => {
    const offset = wall(run).minutes - (9 + index) * 60
    assert.ok(Math.abs(offset) <= 10 && wall(run).minutes >= 9 * 60, String(offset))
  })
  assert.ok(runs.some((run) => wall(run).minutes % 60 !== 0), 'the variation moves runs off the hour')
})

test('rules add up: a frequency that changes with the hour', () => {
  const schedule = cadence([
    { days: ALL, from: '09:00', to: '18:00', mode: 'every', minutes: 30 },
    { days: ALL, from: '18:00', to: '09:00', mode: 'every', minutes: 180 },
  ])
  const runs = runsBetween(schedule, MONDAY, MONDAY + 1440 * MINUTE)
  // Overnight from Sunday 18:00 (00:00, 03:00, 06:00), 18 by day, then 18:00 and 21:00.
  assert.equal(runs.length, 3 + 18 + 2)
})

test('daylight-saving days keep their count and their wall-clock hours', () => {
  // Paris springs forward on Sunday 28 March 2027 and falls back on Sunday 31 October 2027.
  for (const [day, hours] of [[Date.UTC(2027, 2, 27, 23), 23], [Date.UTC(2027, 9, 30, 22), 25]] as const) {
    const hourly = cadence([{ days: ALL, from: '00:00', to: '00:00', mode: 'every', minutes: 60 }])
    const runs = runsBetween(hourly, day, day + hours * 60 * MINUTE)
    assert.equal(runs.length, hours)
    assert.ok(runs.every((run) => wall(run).date === wall(day).date))

    const random = cadence([{ days: ALL, from: '09:00', to: '12:00', mode: 'random', count: 4, per: 'day' }])
    const drawn = runsBetween(random, day, day + hours * 60 * MINUTE)
    assert.equal(drawn.length, 4)
    for (const run of drawn) assert.ok(wall(run).minutes >= 9 * 60 && wall(run).minutes < 12 * 60)
  }
})

test('the schema refuses rules that cannot hold', () => {
  const parse = (rule: object, timeZone = ZONE) => scheduleCadenceSchema.safeParse({ kind: 'windows', rules: [rule], timeZone, seed: 'seed1234' })
  const base = { days: ALL, from: '09:00', to: '10:00' }
  assert.equal(parse({ ...base, mode: 'random', count: 10, per: 'day', minGapMinutes: 10 }).success, false)
  assert.equal(parse({ ...base, mode: 'random', count: 6, per: 'day', minGapMinutes: 10 }).success, true)
  assert.equal(parse({ ...base, mode: 'every', minutes: 20, jitterMinutes: 11 }).success, false)
  assert.equal(parse({ ...base, days: [1, 1], mode: 'every', minutes: 20 }).success, false)
  assert.equal(parse({ ...base, days: [], mode: 'every', minutes: 20 }).success, false)
  assert.equal(parse({ ...base, from: '24:00', mode: 'every', minutes: 20 }).success, false)
  assert.equal(parse({ ...base, mode: 'every', minutes: 20 }, 'Mars/Olympus').success, false)
})
