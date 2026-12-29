import { FlaskConical, Plus, Trash2 } from 'lucide-react'
import {
  CHECK_NOTIFY_EXIT_CODE,
  CHECK_SKIP_EXIT_CODE,
  MAX_CHECK_TIMEOUT_SECONDS,
  MIN_CHECK_TIMEOUT_SECONDS,
} from '@sillage/protocol'
import { ScriptEditor } from '../automation/ScriptEditor'
import { Banner, Button, Field, FieldLabel, NumberField } from '../ui'
import { useTranslate } from '../../lib/i18n'
import { useTestScheduleCheck } from '../../lib/schedules'
import { usePhoneLayout } from '../../lib/viewport'
import { CheckResult } from './CheckReview'
import { FormLine } from './FormLine'

/**
 * Pre-turn check in task forms: script, timeout, and server trial without launching work. Test
 * current form text rather than saved text because users need verification before saving.
 */
export function CheckSection(props: CheckSectionProps) {
  return usePhoneLayout() ? <CheckFieldset {...props} /> : <CheckLines {...props} />
}

interface CheckSectionProps {
  /** Null for a personal task. */
  projectId: string | null
  /** Edited task for trial-state copies; absent during creation. */
  taskId?: string
  /** Null means no check. */
  script: string | null
  timeout: string
  onScriptChange: (script: string | null) => void
  onTimeoutChange: (timeout: string) => void
}

/** One line until there is a script, then the script with its delay and its trial under it. */
function CheckLines({ projectId, taskId, script, timeout, onScriptChange, onTimeoutChange }: CheckSectionProps) {
  const t = useTranslate()
  const test = useTestScheduleCheck(projectId)
  const codes = { skip: CHECK_SKIP_EXIT_CODE, notify: CHECK_NOTIFY_EXIT_CODE }
  if (script === null) return (
    <FormLine label={t('automations.form.check')} hint={t('automations.form.check.hint', codes)} data-check-section="">
      <Button type="button" size="low" variant="ghost" icon={<Plus size={14} />} onClick={() => onScriptChange(t('schedule.check.starter'))}>{t('schedule.check.add')}</Button>
    </FormLine>
  )
  return (
    <div data-check-section="">
      <FieldLabel hint={t('automations.form.check.contract', codes)} action={
        <Button type="button" size="low" variant="ghost" onClick={() => { onScriptChange(null); test.reset() }}>{t('schedule.check.remove')}</Button>
      }>{t('automations.form.check')}</FieldLabel>
      <ScriptEditor value={script} onChange={onScriptChange} label={t('automations.form.check')} language="check.sh" maxHeight="18rem" className="task-script" />
      <div className="task-check-foot">
        <span>{t('automations.form.check.delay')}</span>
        <NumberField label={t('automations.form.check.delayName')} className="task-amount" unit={t('automations.form.unit.seconds')} value={Number(timeout)} min={MIN_CHECK_TIMEOUT_SECONDS} max={MAX_CHECK_TIMEOUT_SECONDS}
          onChange={(seconds) => onTimeoutChange(String(Math.trunc(seconds ?? MIN_CHECK_TIMEOUT_SECONDS)))} />
        <Button type="button" variant="secondary" size="low" className="ml-auto" icon={<FlaskConical size={14} />} busy={test.isPending} disabled={!script.trim()}
          onClick={() => test.mutate({ script, timeoutSeconds: Number(timeout), taskId })}>{t(test.isPending ? 'schedule.check.testing' : 'schedule.check.test')}</Button>
      </div>
      {test.isError ? <Banner>{test.error.message}</Banner> : null}
      {test.data && !test.isPending ? <CheckResult result={test.data} /> : null}
    </div>
  )
}

function CheckFieldset({ projectId, taskId, script, timeout, onScriptChange, onTimeoutChange }: CheckSectionProps) {
  const t = useTranslate()
  const test = useTestScheduleCheck(projectId)
  const seconds = Number(timeout)
  const timeoutValid =
    Number.isInteger(seconds) && seconds >= MIN_CHECK_TIMEOUT_SECONDS && seconds <= MAX_CHECK_TIMEOUT_SECONDS

  return (
    <fieldset className="flex flex-col gap-2" data-check-section>
      <legend className="mb-1.5 flex w-full items-center justify-between gap-2 text-sm font-medium text-ink-soft">
        <span>{t('schedule.check.title')}</span>
        {script === null ? (
          <Button type="button" size="sm" variant="ghost" icon={<Plus size={14} />} onClick={() => onScriptChange(t('schedule.check.starter'))}>
            {t('schedule.check.add')}
          </Button>
        ) : (
          <Button type="button" size="sm" variant="ghost" icon={<Trash2 size={14} />} onClick={() => { onScriptChange(null); test.reset() }}>
            {t('schedule.check.remove')}
          </Button>
        )}
      </legend>
      <p className="text-xs text-ink-faint">{t('schedule.check.description', { skip: CHECK_SKIP_EXIT_CODE, notify: CHECK_NOTIFY_EXIT_CODE })}</p>

      {script === null ? null : (
        <>
          <ScriptEditor value={script} onChange={onScriptChange} label={t('schedule.check.title')} language="check.sh" maxHeight="18rem" />
          <p className="text-xs text-ink-faint">{t('schedule.check.contract', { skip: CHECK_SKIP_EXIT_CODE, notify: CHECK_NOTIFY_EXIT_CODE })}</p>
          <div className="flex flex-wrap items-end gap-3">
            <div className="w-40">
              <Field
                label={t('schedule.check.timeout')}
                type="number"
                min={MIN_CHECK_TIMEOUT_SECONDS}
                max={MAX_CHECK_TIMEOUT_SECONDS}
                value={timeout}
                error={timeoutValid ? undefined : t('schedule.check.timeoutInvalid', { min: MIN_CHECK_TIMEOUT_SECONDS, max: MAX_CHECK_TIMEOUT_SECONDS })}
                onChange={(event) => onTimeoutChange(event.target.value)}
              />
            </div>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              icon={<FlaskConical size={14} />}
              disabled={!script.trim() || !timeoutValid || test.isPending}
              onClick={() => test.mutate({ script, timeoutSeconds: seconds, taskId })}
            >
              {t(test.isPending ? 'schedule.check.testing' : 'schedule.check.test')}
            </Button>
          </div>
          <p className="text-xs text-ink-faint">{t('schedule.check.testHint')}</p>
          {test.isError ? <Banner>{test.error.message}</Banner> : null}
          {test.data ? <CheckResult result={test.data} /> : null}
        </>
      )}
    </fieldset>
  )
}
