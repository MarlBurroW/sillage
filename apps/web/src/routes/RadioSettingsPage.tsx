import { useEffect, useState } from 'react'
import { MAX_RADIO_URL_CHARS, youtubeVideoId } from '@sillage/protocol'
import { Banner, Button, Field } from '../components/ui'
import { SettingsForm, SettingsHeader } from '../components/settings/SettingsKit'
import { FeatureSwitch } from '../components/features/FeatureSwitch'
import { ApiRequestError } from '../lib/api'
import { useTranslate } from '../lib/i18n'
import { useRadioStation, useUpdateRadioUrl } from '../lib/radio'
import { useUserSettings } from '../lib/user-settings'

/** The station of the rail's radio: Claude FM by default, any YouTube video or live otherwise. */
export function RadioSettingsPage() {
  const t = useTranslate()
  const { data: settings } = useUserSettings()
  const { data: station } = useRadioStation()
  const update = useUpdateRadioUrl()
  const stored = settings?.radioUrl ?? ''
  const [url, setUrl] = useState('')
  // Follow the server until edited: otherwise the field is empty while settings load.
  useEffect(() => { setUrl(stored) }, [stored])

  // Named after the saved link only once the station follows it, not from the previous answer.
  const stationName = !stored ? 'Claude FM' : station?.custom && station.link === stored ? (station.title ?? t('radio.settings.untitled')) : '…'
  const next = url.trim()
  const valid = next === '' || youtubeVideoId(next) !== null
  const dirty = settings !== undefined && next !== stored

  return (
    <div className="flex flex-col gap-4">
      <SettingsHeader title={t('radio.settings.title')} description={t('radio.settings.description')} hint={t('radio.settings.url.hint')} />
      <FeatureSwitch id="radio" />
      <SettingsForm
        title={t('radio.settings.current', { title: stationName })}
        dirty={dirty}
        busy={update.isPending}
        invalid={!valid}
        onSubmit={() => update.mutate(next || null)}
        onReset={() => setUrl(stored)}
        extra={<>
          {stored ? (
            <Button type="button" size="sm" variant="ghost" disabled={update.isPending} onClick={() => update.mutate(null)}>{t('radio.settings.reset')}</Button>
          ) : null}
          {update.isSuccess && !dirty ? <span className="text-xs text-ink-faint">{t('radio.settings.saved')}</span> : null}
        </>}
      >
        <Field
          label={t('radio.settings.url')}
          error={valid ? undefined : t('radio.settings.url.invalid')}
          type="url"
          inputMode="url"
          placeholder="https://www.youtube.com/watch?v=…"
          maxLength={MAX_RADIO_URL_CHARS}
          value={url}
          onChange={(event) => setUrl(event.target.value)}
          data-radio-url
        />
        {update.error instanceof ApiRequestError ? <Banner tone="critical">{update.error.message}</Banner> : null}
      </SettingsForm>
    </div>
  )
}
