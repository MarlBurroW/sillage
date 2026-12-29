import { Plus, Trash2 } from 'lucide-react'
import { ALL_WEEK_DAYS, MAX_WINDOW_RULES, MAX_WINDOW_RUNS } from '@sillage/protocol'
import { homeTimeZone } from '../../lib/dates'
import { useTranslate } from '../../lib/i18n'
import { weekdayName } from '../../lib/schedules'
import { Button, CheckBox, IconButton, InfoHint, Input, NumberField, Segmented, Select } from '../ui'
import { automaticGap, newRule, ruleError, type WindowRuleDraft, type WindowsDraft } from './windows-draft'

const DAY_MINUTES = 24 * 60

const number = (text: string) => (text.trim() === '' || Number.isNaN(Number(text)) ? null : Number(text))
const written = (value: number | null) => (value === null ? '' : String(Math.trunc(value)))

/** The time windows on larger screens: a card each, read as one sentence, and what is wrong in it under it. */
export function WindowsField({ id, value, onChange }: {
  /** Of the first day of each window: `${id}-${index}`, where the foot of the form leads. */
  id: string
  value: WindowsDraft
  onChange: (value: WindowsDraft) => void
}) {
  const t = useTranslate()
  const setRule = (key: string, patch: Partial<WindowRuleDraft>) =>
    onChange({ ...value, rules: value.rules.map((rule) => (rule.key === key ? { ...rule, ...patch } : rule)) })
  const home = homeTimeZone()
  const several = value.rules.length > 1

  return (
    <>
      {value.rules.map((rule, index) => {
        const error = ruleError(rule)
        const name = several ? t('schedule.windows.rule', { index: index + 1 }) : t('automations.form.window')
        return (
          <section key={rule.key} aria-label={name} className="task-window-rule" data-window-rule={index}>
            <header>
              <span>{name}</span>
              {several ? (
                <IconButton type="button" size="sm" label={t('schedule.windows.remove')} className="ml-auto"
                  onClick={() => onChange({ ...value, rules: value.rules.filter((each) => each.key !== rule.key) })}><Trash2 size={16} /></IconButton>
              ) : null}
            </header>
            <div role="group" aria-label={t('schedule.windows.days')} className="task-days">
              {ALL_WEEK_DAYS.map((day, place) => {
                const on = rule.days.includes(day)
                return (
                  <button key={day} type="button" id={place === 0 ? `${id}-${index}` : undefined} aria-pressed={on} aria-label={weekdayName(day, 'long')}
                    onClick={() => setRule(rule.key, { days: on ? rule.days.filter((each) => each !== day) : [...rule.days, day].sort((a, b) => a - b) })}>
                    {weekdayName(day, 'short')}
                  </button>
                )
              })}
            </div>
            <div className="task-sentence">
              <CheckBox checked={rule.allDay} onChange={(allDay) => setRule(rule.key, { allDay })}>{t('schedule.windows.allDay')}</CheckBox>
              {rule.allDay ? null : (
                <span className="task-words">
                  {t('schedule.windows.from')}
                  <span className="task-hour"><Input type="time" aria-label={t('schedule.windows.fromLabel')} value={rule.from} onChange={(event) => setRule(rule.key, { from: event.target.value })} /></span>
                  {t('schedule.windows.to')}
                  <span className="task-hour"><Input type="time" aria-label={t('schedule.windows.toLabel')} value={rule.to} onChange={(event) => setRule(rule.key, { to: event.target.value })} /></span>
                  <InfoHint label={t('schedule.windows.hoursInfoLabel')}>{t('schedule.windows.hoursInfo')}</InfoHint>
                  {rule.to < rule.from ? <span className="text-xs text-ink-faint">{t('automations.form.window.night')}</span> : null}
                </span>
              )}
            </div>
            <div className="task-sentence">
              <Segmented label={t('schedule.windows.mode')} value={rule.mode} onChange={(mode) => setRule(rule.key, { mode })} options={[
                { value: 'random', label: t('schedule.windows.mode.random') },
                { value: 'every', label: t('schedule.windows.mode.every') },
              ]} />
              {rule.mode === 'random' ? <>
                <span className="task-words">
                  <NumberField label={t('schedule.windows.count')} className="task-number" value={number(rule.count)} min={1} max={MAX_WINDOW_RUNS} onChange={(count) => setRule(rule.key, { count: written(count) })} />
                  {t('schedule.windows.per')}
                  <Select className="task-unit" placeholder={t('schedule.windows.perLabel')} value={rule.per} onChange={(per) => setRule(rule.key, { per })} options={[
                    { value: 'day', label: t('schedule.windows.per.day') },
                    { value: 'week', label: t('schedule.windows.per.week') },
                  ]} />
                </span>
                <span className="task-words">
                  {t('schedule.windows.minGapBefore')}
                  <NumberField label={t('schedule.windows.minGap')} className="task-number" optional value={number(rule.minGap)} min={1} max={DAY_MINUTES} placeholder={String(automaticGap(rule) ?? '')}
                    onChange={(gap) => setRule(rule.key, { minGap: written(gap) })} />
                  {t('schedule.windows.minGapAfter')}
                  <InfoHint label={t('schedule.windows.minGapInfoLabel')}>{t('schedule.windows.minGapInfo')}</InfoHint>
                </span>
              </> : (
                <span className="task-words">
                  {t('schedule.windows.everyBefore')}
                  <NumberField label={t('schedule.windows.every')} className="task-number" value={number(rule.minutes)} min={1} max={DAY_MINUTES} onChange={(minutes) => setRule(rule.key, { minutes: written(minutes) })} />
                  {t('automations.form.window.jitterBefore')}
                  <NumberField label={t('schedule.windows.jitter')} className="task-number" optional value={number(rule.jitter)} min={0} max={DAY_MINUTES} placeholder="0" onChange={(jitter) => setRule(rule.key, { jitter: written(jitter) })} />
                  {t('automations.form.window.jitterAfter')}
                  <InfoHint label={t('schedule.windows.jitterInfoLabel')}>{t('schedule.windows.jitterInfo')}</InfoHint>
                </span>
              )}
            </div>
            {error ? <p role="alert" className="task-say" data-tone="critical">{t(error, { max: MAX_WINDOW_RUNS })}</p> : null}
          </section>
        )
      })}
      <div className="task-under">
        {value.rules.length < MAX_WINDOW_RULES ? (
          <Button type="button" variant="ghost" size="low" icon={<Plus size={14} />} onClick={() => onChange({ ...value, rules: [...value.rules, newRule()] })}>{t('schedule.windows.add')}</Button>
        ) : null}
        {value.timeZone !== home ? <>
          <span className="ml-auto text-xs text-ink-faint">{t('automations.form.window.zone', { zone: value.timeZone })}</span>
          <Button type="button" variant="ghost" size="low" onClick={() => onChange({ ...value, timeZone: home })}>{t('schedule.windows.useHomeZone', { zone: home })}</Button>
        </> : null}
      </div>
    </>
  )
}
