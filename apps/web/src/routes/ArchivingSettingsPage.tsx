import { Archive, Clock, Hourglass, Play, ShieldCheck } from 'lucide-react'
import { useLayoutEffect, useMemo, useState } from 'react'
import { AdminOnly } from '../components/settings/AdminOnly'
import { SettingsForm, SettingsGroup, SettingsHeader, SettingsRow, SettingsStack } from '../components/settings/SettingsKit'
import { Banner, Button, EmptyState, Field, FieldRow, Input, NumberField, PageState, RowBelow, RowCause, Select, Switch, cx } from '../components/ui'
import { ApiRequestError } from '../lib/api'
import { useAppSettings, useRunArchivePass, useUpdateAppSettings } from '../lib/app-settings'
import { cronNextRuns, cronToHuman } from '../lib/cron'
import { deviceTimeZone, formatDayTime } from '../lib/dates'
import { locale, useTranslate, type MessageKey } from '../lib/i18n'
import { useCurrentUser } from '../lib/session'
import { usePhoneLayout } from '../lib/viewport'

/**
 * Automatic archival delay and run time.
 *
 * Instance-level, not account-level: it determines the fate of threads potentially owned by
 * several people in shared projects; competing delays would have no clear winner.
 */

const PRESETS: { labelKey: MessageKey; schedule: string }[] = [
  { labelKey: 'archiving.preset.hourly', schedule: '0 * * * *' },
  { labelKey: 'archiving.preset.earlyMorning', schedule: '45 4 * * *' },
  { labelKey: 'archiving.preset.midday', schedule: '0 12 * * *' },
  { labelKey: 'archiving.preset.weekly', schedule: '45 4 * * 1' },
]

/** What a pattern of one's own is called among the ones above. */
const OWN = 'own'
/** Offered when the archiving is turned on for the first time: two weeks is a project left alone, not a holiday. */
const FIRST_DAYS = 14

export function ArchivingSettingsPage() {
  const t = useTranslate()
  const phone = usePhoneLayout()
  const { data: me } = useCurrentUser()
  const isAdmin = me?.isAdmin === true
  const query = useAppSettings()
  const { data: settings } = query
  const update = useUpdateAppSettings()
  const run = useRunArchivePass()

  const [days, setDays] = useState('')
  const [schedule, setSchedule] = useState('')
  const [own, setOwn] = useState(false)
  const reset = () => {
    if (!settings) return
    setDays(String(settings.autoArchiveDays))
    setSchedule(settings.autoArchiveSchedule)
    setOwn(!PRESETS.some((preset) => preset.schedule === settings.autoArchiveSchedule))
  }
  // Fields follow server values until edited: otherwise they remain empty on first
  // render because the request has not returned yet.
  useLayoutEffect(reset, [settings])

  const human = useMemo(() => cronToHuman(schedule, locale()), [schedule])
  const nextRuns = useMemo(() => (human ? cronNextRuns(schedule, 3) : []), [human, schedule])

  if (!isAdmin && !phone) return <AdminOnly page={t('archiving.section.title')} text={t('archiving.adminOnly.description')} />
  if (!isAdmin) {
    return (
      <EmptyState
        icon={<ShieldCheck size={22} />}
        title={t('archiving.adminOnly.title')}
        description={t('archiving.adminOnly.description')}
      />
    )
  }

  const parsed = Number(days)
  const daysValid = Number.isInteger(parsed) && parsed >= 0 && parsed <= 3650
  const dirty =
    settings !== undefined &&
    (parsed !== settings.autoArchiveDays || schedule !== settings.autoArchiveSchedule)
  const archiveOff = settings === undefined || settings.autoArchiveDays === 0
  const save = () => update.mutate({ autoArchiveDays: parsed, autoArchiveSchedule: schedule })

  if (!phone) {
    const on = days !== '' && parsed > 0
    const next = nextRuns[0]
    return (
      <>
        <SettingsHeader title={t('archiving.section.title')} description={t('archiving.section.description')} hint={t('archiving.criteria')} />
        <PageState query={query} rows={3} titled failed={t('settings.loadError')}>
          <SettingsStack>
            <SettingsForm rows title={t('archiving.delay.title')} dirty={dirty} busy={update.isPending} invalid={!daysValid || !human} onSubmit={save} onReset={reset}>
              <SettingsRow icon={<Archive size={16} />} title={t('archiving.on')} hint={t('archiving.delay.disabled')}>
                <Switch label={t('archiving.on')} checked={on} onCheckedChange={(next) => setDays(next ? String(settings?.autoArchiveDays || FIRST_DAYS) : '0')} />
              </SettingsRow>
              <FieldRow fit icon={<Hourglass size={16} />} label={t('archiving.after')}>
                <NumberField aria-label={t('archiving.delay.label')} value={on ? parsed : null} onChange={(next) => setDays(String(next))} min={1} max={3650} unit={t('units.days')} disabled={!on} />
              </FieldRow>
              <FieldRow icon={<Clock size={16} />} label={t('archiving.schedule.label')} error={human ? undefined : t('archiving.schedule.invalid')}
                detail={!on ? undefined : [own ? human : null, next ? t('archiving.schedule.next', { date: formatDayTime(next, deviceTimeZone()) }) : null].filter(Boolean).join('. ') || undefined}>
                <div className="flex w-full gap-2">
                  {own ? <Input kind="code" aria-label={t('archiving.schedule.pattern')} value={schedule} disabled={!on} onChange={(event) => setSchedule(event.target.value)} className="min-w-0 flex-1" /> : null}
                  <Select className={own ? 'w-40 shrink-0' : 'w-full'} disabled={!on} value={own ? OWN : schedule} onChange={(value) => { setOwn(value === OWN); if (value !== OWN) setSchedule(value) }}
                    options={[...PRESETS.map((preset) => ({ value: preset.schedule, label: t(preset.labelKey) })), { value: OWN, label: t('archiving.schedule.own') }]} />
                </div>
              </FieldRow>
              {update.error ? <RowBelow><RowCause live tone="critical">{update.error.message}</RowCause></RowBelow> : null}
            </SettingsForm>
            {/* With the saved settings: a delay that is not kept yet would archive by a rule the server does not know. */}
            <SettingsGroup>
              <SettingsRow icon={<Play size={16} />} title={t('archiving.run.title')} detail={archiveOff ? t('archiving.run.off') : dirty ? t('archiving.run.unsaved') : t('archiving.run.detail')}
                status={<span role="status">{run.data && !run.isPending ? run.data.archived > 0 ? t(run.data.archived > 1 ? 'archiving.run.done' : 'archiving.run.done.one', { count: String(run.data.archived) }) : t('archiving.run.none') : null}</span>}
                below={run.error ? <RowCause live tone="critical">{run.error.message}</RowCause> : undefined}>
                <Button size="sm" variant="secondary" busy={run.isPending} disabled={archiveOff || dirty} onClick={() => run.mutate()}>{t('archiving.run.action')}</Button>
              </SettingsRow>
            </SettingsGroup>
          </SettingsStack>
        </PageState>
      </>
    )
  }

  return (
    <div className="flex flex-col gap-4">
      <SettingsHeader
        title={t('archiving.section.title')}
        description={t('archiving.section.description')}
        hint={t('archiving.criteria')}
      />

      <SettingsForm
        title={t('archiving.delay.title')}
        dirty={dirty}
        busy={update.isPending}
        invalid={!daysValid || !human}
        onSubmit={save}
        onReset={reset}
        extra={
          <>
            {/*
             * Use saved settings, not the form: running with an unsaved delay would archive
             * according to a rule unknown to the server.
             */}
            <Button
              type="button"
              size="sm"
              variant="ghost"
              icon={<Play size={14} />}
              disabled={archiveOff || dirty || run.isPending}
              onClick={() => run.mutate()}
            >
              {t('archiving.run.button')}
            </Button>
            {run.data ? (
              <span className="text-xs text-ink-faint">
                {run.data.archived > 0
                  ? t('archiving.run.done', { count: String(run.data.archived) })
                  : t('archiving.run.none')}
              </span>
            ) : update.isSuccess && !dirty ? (
              <span className="text-xs text-positive">{t('settings.saved')}</span>
            ) : null}
          </>
        }
      >
        <Field
          label={t('archiving.delay.label')}
          hint={parsed === 0 ? t('archiving.delay.disabled') : undefined}
          error={daysValid ? undefined : t('archiving.delay.invalid')}
          type="number"
          min={0}
          max={3650}
          value={days}
          onChange={(event) => setDays(event.target.value)}
        />

        <div className="flex flex-col gap-2">
          <Field
            label={t('archiving.schedule.label')}
            kind="code"
            error={human ? undefined : t('archiving.schedule.invalid')}
            value={schedule}
            onChange={(event) => setSchedule(event.target.value)}
          />

          <div className="flex flex-wrap gap-1.5 phone:gap-2">
            {PRESETS.map((preset) => (
              <button
                key={preset.schedule}
                type="button"
                onClick={() => setSchedule(preset.schedule)}
                className={cx(
                  'rounded-md border px-2 py-0.5 text-xs transition-colors phone:min-h-9 phone:px-3 phone:text-sm',
                  preset.schedule === schedule
                    ? 'border-accent bg-accent-wash text-ink'
                    : 'border-line text-ink-faint hover:border-line-strong hover:text-ink-soft',
                )}
              >
                {t(preset.labelKey)}
              </button>
            ))}
          </div>

          {/*
           * The preview is calculated in the browser: stating this prevents server
           * discrepancies from looking like archival bugs.
           */}
          {human ? (
            <p className="text-xs text-ink-faint">
              <span className="text-ink-soft">{human}</span>
              {nextRuns.length > 0
                ? ` ${t('archiving.schedule.nextRuns', {
                    runs: nextRuns
                      .map((date) =>
                        formatDayTime(date, deviceTimeZone()),
                      )
                      .join(', '),
                  })}`
                : null}
            </p>
          ) : null}
        </div>

        {update.error instanceof ApiRequestError ? (
          <Banner tone="critical">{update.error.message}</Banner>
        ) : null}
      </SettingsForm>
    </div>
  )
}
