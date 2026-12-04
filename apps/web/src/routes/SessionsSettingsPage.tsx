import { ShieldCheck } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Banner, EmptyState, Field } from '../components/ui'
import { SettingsForm, SettingsHeader } from '../components/settings/SettingsKit'
import { ApiRequestError } from '../lib/api'
import { useAppSettings, useUpdateAppSettings } from '../lib/app-settings'
import { useTranslate } from '../lib/i18n'
import { useCurrentUser } from '../lib/session'

/**
 * Maximum simultaneous CLI sessions.
 *
 * Instance setting protecting machine memory shared by all accounts. `config.toml` is only the
 * initial value; this screen writes to the database.
 */
export function SessionsSettingsPage() {
  const t = useTranslate()
  const { data: me } = useCurrentUser()
  const isAdmin = me?.isAdmin === true
  const { data: settings } = useAppSettings()
  const update = useUpdateAppSettings()

  const [limit, setLimit] = useState('')
  const reset = () => { if (settings) setLimit(String(settings.maxConcurrentSessions)) }
  // The field follows the server until edited; otherwise it stays empty on first
  // render before the request returns.
  useEffect(reset, [settings])

  if (!isAdmin) {
    return (
      <EmptyState
        icon={<ShieldCheck size={22} />}
        title={t('sessions.adminOnly.title')}
        description={t('sessions.adminOnly.description')}
      />
    )
  }

  const parsed = Number(limit)
  const valid = Number.isInteger(parsed) && parsed >= 1 && parsed <= 100
  const dirty = settings !== undefined && parsed !== settings.maxConcurrentSessions

  return (
    <div className="flex flex-col gap-4">
      <SettingsHeader
        title={t('sessions.section.title')}
        description={t('sessions.section.description')}
        hint={t('sessions.limit.eviction')}
      />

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

        {update.error instanceof ApiRequestError ? (
          <Banner tone="critical">{update.error.message}</Banner>
        ) : null}
      </SettingsForm>
    </div>
  )
}
