import { Dices, Plus, Trash2 } from 'lucide-react'
import type { ComponentPropsWithRef } from 'react'
import {
  ALL_WEEK_DAYS,
  MAX_WINDOW_RULES,
  MAX_WINDOW_RUNS,
  effectiveMinGapMinutes,
  newScheduleSeed,
  scheduleWindowRuleSchema,
  windowRuleProblem,
  type ScheduleWindowRule,
  type ScheduleWindowsCadence,
} from '@sillage/protocol'
import { Button, IconButton, InfoHint, Segmented, Select, cx } from '../ui'
import { useTranslate, type MessageKey } from '../../lib/i18n'
import { formatDateTime, weekdayName } from '../../lib/schedules'

/**
 * Editor for a time-window cadence: one block per rule, whose runs add up. Number fields stay as
 * typed text in the draft so a half-typed value does not snap back; the dialog validates the
 * assembled cadence with the protocol schema, as for the other kinds.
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

/** The browser's zone: “9:00” means the user's 9:00, whatever the server's clock. */
export function deviceTimeZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone
}

function newRule(): WindowRuleDraft {
  return { key: nextKey(), days: [...ALL_WEEK_DAYS], allDay: true, from: '09:00', to: '12:00', mode: 'random', count: '3', per: 'day', minGap: '', minutes: '60', jitter: '' }
}

export function windowsDraftFrom(cadence: ScheduleWindowsCadence | null): WindowsDraft {
  if (!cadence) return { rules: [newRule()], timeZone: deviceTimeZone(), seed: newScheduleSeed() }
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
export function ruleFromDraft(draft: WindowRuleDraft): unknown {
  const base = { days: draft.days, from: draft.allDay ? '00:00' : draft.from, to: draft.allDay ? '00:00' : draft.to }
  return draft.mode === 'random'
    ? { ...base, mode: 'random', count: Number(draft.count), per: draft.per, ...(draft.minGap.trim() ? { minGapMinutes: Number(draft.minGap) } : {}) }
    : { ...base, mode: 'every', minutes: Number(draft.minutes), ...(draft.jitter.trim() ? { jitterMinutes: Number(draft.jitter) } : {}) }
}

export function windowsCandidate(draft: WindowsDraft): unknown {
  return { kind: 'windows', rules: draft.rules.map(ruleFromDraft), timeZone: draft.timeZone, seed: draft.seed }
}

/** An input inside a sentence: the words around it say what it is, its label names it for assistive tech. */
function InlineInput({ label, className, ...props }: Omit<ComponentPropsWithRef<'input'>, 'aria-label'> & { label: string }) {
  return (
    <input
      {...props}
      aria-label={label}
      className={cx(
        'tap-target rounded-md border border-line bg-sunken px-2 text-sm text-ink outline-none transition-colors',
        'placeholder:text-ink-faint hover:border-line-strong focus:border-accent',
        className,
      )}
    />
  )
}

function ruleError(draft: WindowRuleDraft): MessageKey | null {
  const parsed = scheduleWindowRuleSchema.safeParse(ruleFromDraft(draft))
  if (!parsed.success) return draft.days.length === 0 ? 'schedule.windows.noDay' : 'schedule.windows.invalid'
  const problem = windowRuleProblem(parsed.data)
  return problem ? PROBLEM_LABELS[problem] : null
}

export function WindowsCadenceField({
  value,
  onChange,
  upcoming,
}: {
  value: WindowsDraft
  onChange: (value: WindowsDraft) => void
  /** Next runs of the valid cadence, empty while it is not. */
  upcoming: number[]
}) {
  const t = useTranslate()
  const setRule = (key: string, patch: Partial<WindowRuleDraft>) =>
    onChange({ ...value, rules: value.rules.map((rule) => (rule.key === key ? { ...rule, ...patch } : rule)) })
  const drawn = value.rules.some((rule) => rule.mode === 'random' || rule.jitter.trim())
  const device = deviceTimeZone()

  return (
    <div className="flex flex-col gap-3">
      {value.rules.map((rule, index) => {
        const error = ruleError(rule)
        const parsed = scheduleWindowRuleSchema.safeParse(ruleFromDraft(rule))
        const autoGap = parsed.success && parsed.data.mode === 'random' ? effectiveMinGapMinutes({ ...parsed.data, minGapMinutes: undefined }) : null
        return (
          <fieldset key={rule.key} className="flex flex-col gap-3 rounded-md border border-line p-3">
            <legend className="sr-only">{t('schedule.windows.rule', { index: index + 1 })}</legend>
            {value.rules.length > 1 ? (
              <div className="-my-1 flex items-center justify-between gap-2">
                <span aria-hidden className="text-xs font-medium text-ink-faint">{t('schedule.windows.rule', { index: index + 1 })}</span>
                <IconButton type="button" label={t('schedule.windows.remove')} size="sm" onClick={() => onChange({ ...value, rules: value.rules.filter((each) => each.key !== rule.key) })}>
                  <Trash2 size={15} />
                </IconButton>
              </div>
            ) : null}

            <div role="group" aria-label={t('schedule.windows.days')} className="flex gap-1">
              {ALL_WEEK_DAYS.map((day) => {
                const on = rule.days.includes(day)
                return (
                  <button
                    key={day}
                    type="button"
                    aria-pressed={on}
                    aria-label={weekdayName(day, 'long')}
                    title={weekdayName(day, 'long')}
                    onClick={() => setRule(rule.key, { days: on ? rule.days.filter((each) => each !== day) : [...rule.days, day].sort((a, b) => a - b) })}
                    className={cx(
                      'size-9 rounded-md border text-xs font-medium transition-colors pointer-coarse:size-10',
                      on ? 'border-accent bg-accent-wash text-ink' : 'border-line text-ink-faint hover:border-line-strong hover:text-ink-soft',
                    )}
                  >
                    {weekdayName(day, 'narrow')}
                  </button>
                )
              })}
            </div>

            <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm text-ink-soft">
              <label className="flex min-h-9 items-center gap-2">
                <input
                  type="checkbox"
                  className="size-4 shrink-0 accent-accent"
                  checked={rule.allDay}
                  onChange={(event) => setRule(rule.key, { allDay: event.target.checked })}
                />
                {t('schedule.windows.allDay')}
              </label>
              {rule.allDay ? null : (
                <span className="flex flex-wrap items-center gap-2">
                  <span className="flex items-center gap-2">
                    {t('schedule.windows.from')}
                    <InlineInput label={t('schedule.windows.fromLabel')} type="time" className="w-32" value={rule.from} onChange={(event) => setRule(rule.key, { from: event.target.value })} />
                  </span>
                  <span className="flex items-center gap-2">
                    {t('schedule.windows.to')}
                    <InlineInput label={t('schedule.windows.toLabel')} type="time" className="w-32" value={rule.to} onChange={(event) => setRule(rule.key, { to: event.target.value })} />
                    <InfoHint label={t('schedule.windows.hoursInfoLabel')}>{t('schedule.windows.hoursInfo')}</InfoHint>
                  </span>
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm text-ink-soft">
              <Segmented
                label={t('schedule.windows.mode')}
                value={rule.mode}
                onChange={(mode) => setRule(rule.key, { mode })}
                options={[
                  { value: 'random', label: t('schedule.windows.mode.random'), text: t('schedule.windows.mode.random') },
                  { value: 'every', label: t('schedule.windows.mode.every'), text: t('schedule.windows.mode.every') },
                ]}
              />
              {rule.mode === 'random' ? (
                <span className="flex flex-wrap items-center gap-2">
                  <InlineInput label={t('schedule.windows.count')} type="number" min={1} max={MAX_WINDOW_RUNS} className="w-16" value={rule.count} onChange={(event) => setRule(rule.key, { count: event.target.value })} />
                  {t('schedule.windows.per')}
                  <Select
                    className="w-32"
                    placeholder={t('schedule.windows.perLabel')}
                    value={rule.per}
                    onChange={(per) => setRule(rule.key, { per })}
                    options={[
                      { value: 'day', label: t('schedule.windows.per.day') },
                      { value: 'week', label: t('schedule.windows.per.week') },
                    ]}
                  />
                  <span className="flex items-center gap-2">
                    {t('schedule.windows.minGapBefore')}
                    <InlineInput
                      label={t('schedule.windows.minGap')}
                      type="number"
                      min={1}
                      className="w-20"
                      value={rule.minGap}
                      placeholder={autoGap ? String(autoGap) : undefined}
                      onChange={(event) => setRule(rule.key, { minGap: event.target.value })}
                    />
                    {t('schedule.windows.minGapAfter')}
                    <InfoHint label={t('schedule.windows.minGapInfoLabel')}>{t('schedule.windows.minGapInfo')}</InfoHint>
                  </span>
                </span>
              ) : (
                <span className="flex flex-wrap items-center gap-2">
                  {t('schedule.windows.everyBefore')}
                  <InlineInput label={t('schedule.windows.every')} type="number" min={1} className="w-20" value={rule.minutes} onChange={(event) => setRule(rule.key, { minutes: event.target.value })} />
                  {t('schedule.windows.minutes')}
                  <span className="flex items-center gap-2">
                    ±
                    <InlineInput label={t('schedule.windows.jitter')} type="number" min={0} className="w-20" value={rule.jitter} placeholder="0" onChange={(event) => setRule(rule.key, { jitter: event.target.value })} />
                    {t('schedule.windows.minutes')}
                    <InfoHint label={t('schedule.windows.jitterInfoLabel')}>{t('schedule.windows.jitterInfo')}</InfoHint>
                  </span>
                </span>
              )}
            </div>
            {error ? <p className="text-xs sg-notice sg-notice-critical sg-notice-message">{t(error, { max: MAX_WINDOW_RUNS })}</p> : null}
          </fieldset>
        )
      })}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <Button
          type="button"
          variant="ghost"
          disabled={value.rules.length >= MAX_WINDOW_RULES}
          onClick={() => onChange({ ...value, rules: [...value.rules, newRule()] })}
        >
          <Plus size={15} />
          {t('schedule.windows.add')}
        </Button>
        {value.timeZone !== device ? (
          <button type="button" className="text-xs text-accent underline underline-offset-2" onClick={() => onChange({ ...value, timeZone: device })}>
            {t('schedule.windows.useDeviceZone', { zone: device })}
          </button>
        ) : null}
      </div>

      {upcoming.length ? (
        <div className="flex items-start gap-2 text-xs text-ink-faint">
          <p className="min-w-0 flex-1">
            {t('schedule.windows.upcoming', { zone: value.timeZone })}{' '}
            <span className="text-ink-soft">{upcoming.map((run) => formatDateTime(run, value.timeZone)).join(' · ')}</span>
          </p>
          {drawn ? (
            <IconButton type="button" label={t('schedule.windows.redraw')} size="sm" onClick={() => onChange({ ...value, seed: newScheduleSeed() })}>
              <Dices size={15} />
            </IconButton>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}
