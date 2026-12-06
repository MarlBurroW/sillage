import { z } from 'zod'

/**
 * Time-window cadence: runs placed inside daily windows rather than at fixed times. “3 times a
 * day, any time”, “5 times between 9:00 and 12:00”, “every 15 minutes during office hours, every
 * 2 hours at night”: neither an interval nor a cron pattern can say these.
 *
 * A cadence is a list of rules whose runs add up. Each rule picks days of the week and a window,
 * then either draws a number of runs at random inside it (per day or per week) or repeats at an
 * interval with an optional variation.
 *
 * Draws are pseudo-random from the cadence's `seed`, the rule and the day: the same cadence always
 * gives the same times. The daemon then needs no stored plan to know how many runs a day already
 * had, and the form previews exactly the times the daemon will use. Times are wall-clock in
 * `timeZone`, so the browser and the server agree whatever their own clocks say.
 */

export const MAX_WINDOW_RULES = 8
/** Per day or per week: beyond this, a regular interval says it better. */
export const MAX_WINDOW_RUNS = 100
export const MAX_WINDOW_STEP_MINUTES = 24 * 60

/** ISO weekdays, Monday first. */
export const ALL_WEEK_DAYS = [1, 2, 3, 4, 5, 6, 7] as const

const MINUTE = 60_000
const DAY = 86_400_000

const timeOfDaySchema = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/, 'Use HH:MM, from 00:00 to 23:59.')

export function isTimeZone(value: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: value })
    return true
  } catch {
    return false
  }
}

const ruleBase = {
  /** ISO weekdays (1 = Monday) on which the window opens. */
  days: z.array(z.number().int().min(1).max(7)).min(1).max(7),
  /** Window start. A window ending at or before its start crosses midnight; equal bounds mean 24 hours. */
  from: timeOfDaySchema,
  to: timeOfDaySchema,
}

export const scheduleWindowRuleSchema = z.discriminatedUnion('mode', [
  z.object({
    ...ruleBase,
    mode: z.literal('random'),
    count: z.number().int().min(1).max(MAX_WINDOW_RUNS),
    /** `week`: `count` runs spread over the week's windows rather than in each one. */
    per: z.enum(['day', 'week']),
    /** Absent: half the average spacing, so random runs never bunch up. */
    minGapMinutes: z.number().int().min(1).max(MAX_WINDOW_STEP_MINUTES).optional(),
  }),
  z.object({
    ...ruleBase,
    mode: z.literal('every'),
    minutes: z.number().int().min(1).max(MAX_WINDOW_STEP_MINUTES),
    /** Each run moves by up to this much either way. */
    jitterMinutes: z.number().int().min(0).max(MAX_WINDOW_STEP_MINUTES / 2).optional(),
  }),
])
export type ScheduleWindowRule = z.infer<typeof scheduleWindowRuleSchema>

export type WindowRuleProblem = 'duplicate_days' | 'too_many_runs' | 'jitter_too_wide'

function minutesOf(time: string): number {
  const [hours, minutes] = time.split(':').map(Number)
  return hours! * 60 + minutes!
}

export function windowLengthMinutes(rule: Pick<ScheduleWindowRule, 'from' | 'to'>): number {
  const from = minutesOf(rule.from)
  const to = minutesOf(rule.to)
  return to > from ? to - from : to + 1440 - from
}

/** Minutes a random rule draws from in one period. */
function eligibleMinutes(rule: Extract<ScheduleWindowRule, { mode: 'random' }>): number {
  return windowLengthMinutes(rule) * (rule.per === 'week' ? rule.days.length : 1)
}

/** Spacing a random rule keeps between its runs, given or derived. */
export function effectiveMinGapMinutes(rule: Extract<ScheduleWindowRule, { mode: 'random' }>): number {
  return rule.minGapMinutes ?? Math.max(1, Math.floor(eligibleMinutes(rule) / (2 * rule.count)))
}

/** What makes a rule unusable; shared by the schema and the form, which words it. */
export function windowRuleProblem(rule: ScheduleWindowRule): WindowRuleProblem | null {
  if (new Set(rule.days).size !== rule.days.length) return 'duplicate_days'
  if (rule.mode === 'random') {
    if ((rule.count - 1) * effectiveMinGapMinutes(rule) > eligibleMinutes(rule) - 1) return 'too_many_runs'
  } else if ((rule.jitterMinutes ?? 0) * 2 > rule.minutes) {
    return 'jitter_too_wide'
  }
  return null
}

const PROBLEM_MESSAGES: Record<WindowRuleProblem, string> = {
  duplicate_days: 'A day is listed twice.',
  too_many_runs: 'Too many runs for this window with this spacing.',
  jitter_too_wide: 'The variation must be at most half the interval.',
}

export const scheduleWindowsCadenceSchema = z.object({
  kind: z.literal('windows'),
  rules: z
    .array(scheduleWindowRuleSchema)
    .min(1)
    .max(MAX_WINDOW_RULES)
    .superRefine((rules, ctx) => {
      rules.forEach((rule, index) => {
        const problem = windowRuleProblem(rule)
        if (problem) ctx.addIssue({ code: z.ZodIssueCode.custom, path: [index], message: PROBLEM_MESSAGES[problem] })
      })
    }),
  /** IANA zone the windows are read in. */
  timeZone: z.string().min(1).max(64).refine(isTimeZone, { message: 'Unknown time zone.' }),
  /** Fixes the random draws; a new seed draws other times. */
  seed: z.string().regex(/^[a-z0-9]{4,32}$/),
})
export type ScheduleWindowsCadence = z.infer<typeof scheduleWindowsCadenceSchema>

export function newScheduleSeed(): string {
  return Math.random().toString(36).slice(2, 10).padEnd(8, '0')
}

// --- Wall clock in a time zone -------------------------------------------------------

const formatters = new Map<string, Intl.DateTimeFormat>()

/** Offset of `timeZone` from UTC at `ts`, in milliseconds. */
function offsetAt(ts: number, timeZone: string): number {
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
function dayOf(ts: number, timeZone: string): number {
  return Math.floor((ts + offsetAt(ts, timeZone)) / DAY)
}

/**
 * Instant of a wall-clock time, `minutes` past midnight of `day` (beyond 1440 for the next day).
 * A time skipped by a daylight-saving jump lands just after it; a repeated one takes the first.
 */
function instantOf(day: number, minutes: number, timeZone: string): number {
  const wall = day * DAY + minutes * MINUTE
  const guess = offsetAt(wall, timeZone)
  const corrected = offsetAt(wall - guess, timeZone)
  return wall - (corrected === guess ? guess : corrected)
}

function isoWeekday(day: number): number {
  return ((((day + 3) % 7) + 7) % 7) + 1
}

// --- Draws ----------------------------------------------------------------------------

/** FNV-1a then mulberry32: tiny, identical in the browser and in Node. */
function randomFor(key: string): () => number {
  let hash = 0x811c9dc5
  for (let i = 0; i < key.length; i++) {
    hash ^= key.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193)
  }
  let state = hash >>> 0
  return () => {
    state = (state + 0x6d2b79f5) | 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

interface Segment {
  start: number
  end: number
}

function segmentOf(rule: ScheduleWindowRule, day: number, timeZone: string): Segment {
  const from = minutesOf(rule.from)
  return { start: instantOf(day, from, timeZone), end: instantOf(day, from + windowLengthMinutes(rule), timeZone) }
}

/**
 * `count` minutes drawn uniformly among placements at least `gap` apart: draw in the window
 * shortened by the gaps, sort, then add the gaps back. Segments are laid end to end, so a weekly
 * rule draws over all its windows at once.
 */
function randomRuns(segments: Segment[], count: number, gap: number, random: () => number): number[] {
  const lengths = segments.map((segment) => Math.max(0, Math.floor((segment.end - segment.start) / MINUTE)))
  const total = lengths.reduce((sum, length) => sum + length, 0)
  if (total === 0) return []
  const runs = Math.min(count, total)
  // A daylight-saving day can be an hour short of what validation measured.
  const step = runs > 1 ? Math.min(gap, Math.floor((total - 1) / (runs - 1))) : 0
  const span = total - (runs - 1) * step
  const draws = Array.from({ length: runs }, () => Math.floor(random() * span)).sort((a, b) => a - b)
  return draws.map((draw, index) => {
    let offset = draw + index * step
    for (let i = 0; i < segments.length; i++) {
      if (offset < lengths[i]!) return segments[i]!.start + offset * MINUTE
      offset -= lengths[i]!
    }
    return segments[segments.length - 1]!.end - MINUTE
  })
}

function regularRuns(segment: Segment, minutes: number, jitter: number, random: () => number): number[] {
  const runs: number[] = []
  for (let slot = segment.start; slot < segment.end; slot += minutes * MINUTE) {
    if (!jitter) {
      runs.push(slot)
      continue
    }
    const moved = slot + Math.round((random() * 2 - 1) * jitter) * MINUTE
    runs.push(Math.min(Math.max(moved, segment.start), segment.end - MINUTE))
  }
  return runs
}

/** Runs of one rule for the window opening on `day`, or the week starting on Monday `day`. */
function runsOf(cadence: ScheduleWindowsCadence, index: number, day: number): number[] {
  const rule = cadence.rules[index]!
  const random = randomFor(`${cadence.seed}|${index}|${day}`)
  if (rule.mode === 'every') {
    return regularRuns(segmentOf(rule, day, cadence.timeZone), rule.minutes, rule.jitterMinutes ?? 0, random)
  }
  const days = rule.per === 'week' ? Array.from({ length: 7 }, (_, offset) => day + offset) : [day]
  const segments = days.filter((each) => rule.days.includes(isoWeekday(each))).map((each) => segmentOf(rule, each, cadence.timeZone))
  return randomRuns(segments, rule.count, effectiveMinGapMinutes(rule), random)
}

/**
 * First run strictly after `after`. Looks from the day before (a window crossing midnight may
 * still be open) to a week ahead, the longest any rule can stay silent.
 */
export function nextWindowsRun(cadence: ScheduleWindowsCadence, after: number): number | null {
  const today = dayOf(after, cadence.timeZone)
  let best: number | null = null
  const consider = (runs: number[]) => {
    for (const run of runs) if (run > after && (best === null || run < best)) best = run
  }
  cadence.rules.forEach((rule, index) => {
    if (rule.mode === 'random' && rule.per === 'week') {
      const monday = today - (isoWeekday(today) - 1)
      for (const week of [monday - 7, monday, monday + 7]) consider(runsOf(cadence, index, week))
      return
    }
    for (let day = today - 1; day <= today + 7; day++) {
      if (rule.days.includes(isoWeekday(day))) consider(runsOf(cadence, index, day))
    }
  })
  return best
}
