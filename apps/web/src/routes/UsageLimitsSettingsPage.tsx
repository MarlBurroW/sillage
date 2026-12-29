import { Hourglass, MessageSquareText, RotateCcw } from 'lucide-react'
import { useLayoutEffect, useState } from 'react'
import { DEFAULT_USAGE_LIMIT_RESUME_MESSAGE, MAX_USAGE_LIMIT_RESUME_HOURS, MAX_USAGE_LIMIT_RESUME_MESSAGE_CHARS } from '@sillage/protocol'
import { Banner, Field, FieldRow, NumberField, PageState, RowBelow, RowCause, Switch, TextArea } from '../components/ui'
import { SettingsForm, SettingsHeader, SettingsRow } from '../components/settings/SettingsKit'
import { ApiRequestError } from '../lib/api'
import { useTranslate } from '../lib/i18n'
import { useUpdateUsageLimitResume, useUserSettings } from '../lib/user-settings'
import { usePhoneLayout } from '../lib/viewport'

/**
 * Resuming sessions a subscription limit stopped mid-turn.
 *
 * Account-level: the resumed work spends this account's quota. A saved form rather than live
 * switches because the three fields describe one behavior and are read together.
 */
export function UsageLimitsSettingsPage() {
  const t = useTranslate()
  const phone = usePhoneLayout()
  const query = useUserSettings()
  const { data: settings } = query
  const update = useUpdateUsageLimitResume()

  const [enabled, setEnabled] = useState(false)
  const [hours, setHours] = useState('')
  const [message, setMessage] = useState('')
  const stored = settings?.usageLimitResume
  const reset = () => {
    if (!stored) return
    setEnabled(stored.enabled)
    setHours(String(stored.maxHours))
    setMessage(stored.message)
  }
  // Follow the server until edited, like the session limit: otherwise the form is empty while the
  // settings load.
  useLayoutEffect(reset, [stored])

  const parsedHours = Number(hours.replace(',', '.'))
  const hoursValid = Number.isFinite(parsedHours) && parsedHours >= 0.25 && parsedHours <= MAX_USAGE_LIMIT_RESUME_HOURS
  const messageValid = message.length <= MAX_USAGE_LIMIT_RESUME_MESSAGE_CHARS
  const dirty = stored !== undefined && (enabled !== stored.enabled || parsedHours !== stored.maxHours || message !== stored.message)
  const save = () => update.mutate({ enabled, maxHours: parsedHours, message })

  if (!phone) return (
    <>
      <SettingsHeader title={t('usageLimits.section.title')} description={t('usageLimits.section.description')} hint={t('usageLimits.notify.hint')} />
      <PageState query={query} rows={3} titled failed={t('usageLimits.loadError')}>
        <SettingsForm rows title={t('usageLimits.resume.title')} dirty={dirty} busy={update.isPending} invalid={!hoursValid || !messageValid} onSubmit={save} onReset={reset}>
          <SettingsRow icon={<RotateCcw size={16} />} title={t('usageLimits.resume.short')} hint={t('usageLimits.resume.enabled.hint')}>
            <Switch label={t('usageLimits.resume.enabled')} checked={enabled} onCheckedChange={setEnabled} />
          </SettingsRow>
          <FieldRow fit icon={<Hourglass size={16} />} label={t('usageLimits.resume.giveUp')} hint={t('usageLimits.resume.maxHours.hint')}>
            <NumberField value={hours === '' ? null : parsedHours} onChange={(next) => setHours(String(next))} min={0.25} max={MAX_USAGE_LIMIT_RESUME_HOURS} step={0.25} unit={t('units.hours')} disabled={!enabled} />
          </FieldRow>
          <FieldRow wide icon={<MessageSquareText size={16} />} label={t('usageLimits.resume.message')} hint={t('usageLimits.resume.message.hint')}>
            <TextArea rows={3} value={message} disabled={!enabled} placeholder={DEFAULT_USAGE_LIMIT_RESUME_MESSAGE} maxLength={MAX_USAGE_LIMIT_RESUME_MESSAGE_CHARS} onChange={(event) => setMessage(event.target.value)} />
          </FieldRow>
          {update.error ? <RowBelow><RowCause live tone="critical">{update.error.message}</RowCause></RowBelow> : null}
        </SettingsForm>
      </PageState>
    </>
  )

  return (
    <div className="flex flex-col gap-4">
      <SettingsHeader title={t('usageLimits.section.title')} description={t('usageLimits.section.description')} hint={t('usageLimits.notify.hint')} />

      <SettingsForm
        title={t('usageLimits.resume.title')}
        hint={t('usageLimits.resume.enabled.hint')}
        dirty={dirty}
        busy={update.isPending}
        invalid={!hoursValid || !messageValid}
        onSubmit={save}
        onReset={reset}
        extra={update.isSuccess && !dirty ? <span className="text-xs text-ink-faint">{t('usageLimits.resume.saved')}</span> : null}
      >
        {/* A checkbox, not a switch: it is saved with the fields it governs. */}
        <label className="flex items-start gap-3">
          <input
            type="checkbox"
            className="mt-0.5 size-4 shrink-0 accent-accent"
            checked={enabled}
            onChange={(event) => setEnabled(event.target.checked)}
          />
          <span className="text-sm font-medium text-ink">{t('usageLimits.resume.enabled')}</span>
        </label>

        <Field
          label={t('usageLimits.resume.maxHours')}
          hint={t('usageLimits.resume.maxHours.hint')}
          error={hoursValid ? undefined : t('usageLimits.resume.maxHours.invalid', { max: MAX_USAGE_LIMIT_RESUME_HOURS })}
          type="number"
          inputMode="decimal"
          min={0.25}
          max={MAX_USAGE_LIMIT_RESUME_HOURS}
          step={0.25}
          value={hours}
          disabled={!enabled}
          onChange={(event) => setHours(event.target.value)}
        />

        <div className="flex flex-col gap-1.5">
          <label htmlFor="usage-limit-message" className="text-sm font-medium text-ink-soft">
            {t('usageLimits.resume.message')}
          </label>
          <textarea
            id="usage-limit-message"
            rows={4}
            value={message}
            disabled={!enabled}
            placeholder={DEFAULT_USAGE_LIMIT_RESUME_MESSAGE}
            maxLength={MAX_USAGE_LIMIT_RESUME_MESSAGE_CHARS}
            onChange={(event) => setMessage(event.target.value)}
            className="rounded-md border border-line bg-sunken px-3 py-2 text-sm text-ink outline-none transition-colors hover:border-line-strong focus:border-accent disabled:opacity-60"
          />
          <p className="text-xs text-ink-faint">{t('usageLimits.resume.message.hint')}</p>
        </div>

        {update.error instanceof ApiRequestError ? <Banner tone="critical">{update.error.message}</Banner> : null}
      </SettingsForm>
    </div>
  )
}
