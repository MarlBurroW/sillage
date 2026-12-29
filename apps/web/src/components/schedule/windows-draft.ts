import {
  ALL_WEEK_DAYS,
  effectiveMinGapMinutes,
  newScheduleSeed,
  scheduleWindowRuleSchema,
  windowRuleProblem,
  type ScheduleWindowRule,
  type ScheduleWindowsCadence,
} from '@sillage/protocol'
import { homeTimeZone } from '../../lib/dates'
import type { MessageKey } from '../../lib/i18n'

/*
 * A time-window cadence as it is being written: one block per rule, whose runs add up. Number fields
 * stay as typed text so a half-typed value does not snap back; the form validates the assembled
 * cadence with the protocol schema, as for the other kinds.
 */

export interface WindowRuleDraft {
  /** React key only. */
  key: string
  days: number[]
  allDay: boolean
  from: string
  to: string
  mode: ScheduleWindowRule['mode']
  count: string
  per: 'day' | 'week'
  /** Empty: automatic spacing. */
  minGap: string
  minutes: string
  /** Empty: no variation. */
  jitter: string
}

export interface WindowsDraft {
  rules: WindowRuleDraft[]
  timeZone: string
  seed: string
}

const PROBLEM_LABELS: Record<NonNullable<ReturnType<typeof windowRuleProblem>>, MessageKey> = {
  duplicate_days: 'schedule.windows.invalid',
  too_many_runs: 'schedule.windows.tooManyRuns',
  jitter_too_wide: 'schedule.windows.jitterTooWide',
}

let keys = 0
const nextKey = () => `rule-${++keys}`

export function newRule(): WindowRuleDraft {
  return { key: nextKey(), days: [...ALL_WEEK_DAYS], allDay: true, from: '09:00', to: '12:00', mode: 'random', count: '3', per: 'day', minGap: '', minutes: '60', jitter: '' }
}

export function windowsDraftFrom(cadence: ScheduleWindowsCadence | null): WindowsDraft {
  if (!cadence) return { rules: [newRule()], timeZone: homeTimeZone(), seed: newScheduleSeed() }
  return {
    timeZone: cadence.timeZone,
    seed: cadence.seed,
    rules: cadence.rules.map((rule) => ({
      ...newRule(),
      days: rule.days,
      allDay: rule.from === rule.to,
      from: rule.from,
      to: rule.to,
      mode: rule.mode,
      ...(rule.mode === 'random'
        ? { count: String(rule.count), per: rule.per, minGap: rule.minGapMinutes ? String(rule.minGapMinutes) : '' }
        : { minutes: String(rule.minutes), jitter: rule.jitterMinutes ? String(rule.jitterMinutes) : '' }),
    })),
  }
}

/** Unvalidated candidate: the schema decides, so a rule never passes here and fails on the server. */
function ruleFromDraft(draft: WindowRuleDraft): unknown {
  const base = { days: draft.days, from: draft.allDay ? '00:00' : draft.from, to: draft.allDay ? '00:00' : draft.to }
  return draft.mode === 'random'
    ? { ...base, mode: 'random', count: Number(draft.count), per: draft.per, ...(draft.minGap.trim() ? { minGapMinutes: Number(draft.minGap) } : {}) }
    : { ...base, mode: 'every', minutes: Number(draft.minutes), ...(draft.jitter.trim() ? { jitterMinutes: Number(draft.jitter) } : {}) }
}

export function windowsCandidate(draft: WindowsDraft): unknown {
  return { kind: 'windows', rules: draft.rules.map(ruleFromDraft), timeZone: draft.timeZone, seed: draft.seed }
}

/** What is wrong in one rule, in words. */
export function ruleError(draft: WindowRuleDraft): MessageKey | null {
  const parsed = scheduleWindowRuleSchema.safeParse(ruleFromDraft(draft))
  if (!parsed.success) return draft.days.length === 0 ? 'schedule.windows.noDay' : 'schedule.windows.invalid'
  const problem = windowRuleProblem(parsed.data)
  return problem ? PROBLEM_LABELS[problem] : null
}

/** The smallest gap a rule drawn at random keeps when none is given. */
export function automaticGap(draft: WindowRuleDraft): number | null {
  const parsed = scheduleWindowRuleSchema.safeParse(ruleFromDraft(draft))
  return parsed.success && parsed.data.mode === 'random' ? effectiveMinGapMinutes({ ...parsed.data, minGapMinutes: undefined }) : null
}
