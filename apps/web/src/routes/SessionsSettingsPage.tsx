import type { AppSettingsDto } from '@sillage/protocol'
import { ShieldCheck } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Banner, EmptyState, Field } from '../components/ui'
import { SettingsForm, SettingsHeader } from '../components/settings/SettingsKit'
import { ApiRequestError } from '../lib/api'
import { useAppSettings, useUpdateAppSettings } from '../lib/app-settings'
import { useTranslate } from '../lib/i18n'
import { useCurrentUser } from '../lib/session'

/**
 * How many CLI sessions run at once, and the memory they may use.
 *
 * Instance settings protecting machine memory shared by all accounts. `config.toml` is only the
 * initial value of the first; this screen writes to the database.
 */
export function SessionsSettingsPage() {
  const t = useTranslate()
  const { data: me } = useCurrentUser()
  const isAdmin = me?.isAdmin === true
  const { data: settings } = useAppSettings()

  if (!isAdmin) {
    return (
      <EmptyState
        icon={<ShieldCheck size={22} />}
        title={t('sessions.adminOnly.title')}
        description={t('sessions.adminOnly.description')}
      />
    )
  }

  return (
    <div className="flex flex-col gap-4">
      <SettingsHeader
        title={t('sessions.section.title')}
        description={t('sessions.section.description')}
        hint={t('sessions.limit.eviction')}
      />
      <ConcurrencyForm settings={settings} />
      {settings?.sessionMemoryDefaults ? <MemoryForm settings={settings} defaults={settings.sessionMemoryDefaults} /> : null}
    </div>
  )
}

function ConcurrencyForm({ settings }: { settings: AppSettingsDto | undefined }) {
  const t = useTranslate()
  const update = useUpdateAppSettings()
  const [limit, setLimit] = useState('')
  const reset = () => { if (settings) setLimit(String(settings.maxConcurrentSessions)) }
  // The field follows the server until edited; otherwise it stays empty on first
  // render before the request returns.
  useEffect(reset, [settings])

  const parsed = Number(limit)
  const valid = Number.isInteger(parsed) && parsed >= 1 && parsed <= 100
  const dirty = settings !== undefined && parsed !== settings.maxConcurrentSessions

  return (
    <SettingsForm
      title={t('sessions.limit.title')}
      dirty={dirty}
      busy={update.isPending}
      invalid={!valid}
      onSubmit={() => update.mutate({ maxConcurrentSessions: parsed })}
      onReset={reset}
      // A disabled button does not prove success: it also disables when restoring the original value.
      extra={update.isSuccess && !dirty ? <span className="text-xs text-positive">{t('settings.saved')}</span> : null}
    >
      <Field
        label={t('sessions.limit.label')}
        hint={t('sessions.limit.hint')}
        error={valid ? undefined : t('sessions.limit.invalid')}
        type="number"
        min={1}
        max={100}
        value={limit}
        onChange={(event) => setLimit(event.target.value)}
      />
      {update.error instanceof ApiRequestError ? <Banner tone="critical">{update.error.message}</Banner> : null}
    </SettingsForm>
  )
}

/** Empty follows the machine. `NaN` for anything that is not a whole number of GB. */
function parseGb(value: string): number | null {
  if (value.trim() === '') return null
  const parsed = Number(value)
  return Number.isInteger(parsed) && parsed >= 1 && parsed <= 4096 ? parsed : NaN
}

/** Shown only where each session can have a limit of its own. */
function MemoryForm({ settings, defaults }: { settings: AppSettingsDto; defaults: { sessionGb: number; totalGb: number } }) {
  const t = useTranslate()
  const update = useUpdateAppSettings()
  const [session, setSession] = useState('')
  const [total, setTotal] = useState('')
  const reset = () => {
    setSession(settings.sessionMemoryGb === null ? '' : String(settings.sessionMemoryGb))
    setTotal(settings.totalMemoryGb === null ? '' : String(settings.totalMemoryGb))
  }
  useEffect(reset, [settings.sessionMemoryGb, settings.totalMemoryGb])

  const sessionGb = parseGb(session)
  const totalGb = parseGb(total)
  const invalid = Number.isNaN(sessionGb) || Number.isNaN(totalGb)
  // The server would lower the first to the second without a word.
  const crossed = !invalid && (totalGb ?? defaults.totalGb) < (sessionGb ?? defaults.sessionGb)
  const dirty = sessionGb !== settings.sessionMemoryGb || totalGb !== settings.totalMemoryGb

  return (
    <SettingsForm
      title={t('sessions.memory.title')}
      hint={t('sessions.memory.hint')}
      dirty={dirty}
      busy={update.isPending}
      invalid={invalid || crossed}
      onSubmit={() => update.mutate({ sessionMemoryGb: sessionGb, totalMemoryGb: totalGb })}
      onReset={reset}
      extra={update.isSuccess && !dirty ? <span className="text-xs text-positive">{t('settings.saved')}</span> : null}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field
          label={t('sessions.memory.each')}
          hint={t('sessions.memory.auto', { limit: defaults.sessionGb })}
          error={Number.isNaN(sessionGb) ? t('sessions.memory.invalid') : undefined}
          type="number"
          min={1}
          max={4096}
          placeholder={String(defaults.sessionGb)}
          value={session}
          onChange={(event) => setSession(event.target.value)}
        />
        <Field
          label={t('sessions.memory.total')}
          hint={t('sessions.memory.auto', { limit: defaults.totalGb })}
          error={Number.isNaN(totalGb) ? t('sessions.memory.invalid') : crossed ? t('sessions.memory.order') : undefined}
          type="number"
          min={1}
          max={4096}
          placeholder={String(defaults.totalGb)}
          value={total}
          onChange={(event) => setTotal(event.target.value)}
        />
      </div>
      {update.error instanceof ApiRequestError ? <Banner tone="critical">{update.error.message}</Banner> : null}
    </SettingsForm>
  )
}
