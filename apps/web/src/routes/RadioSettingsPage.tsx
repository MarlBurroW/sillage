import { useEffect, useState } from 'react'
import { Link2, LoaderCircle, Play, Square } from 'lucide-react'
import { MAX_RADIO_URL_CHARS, youtubeVideoId } from '@sillage/protocol'
import { Banner, Button, Field, FieldRow, Input, ListCard } from '../components/ui'
import { SettingsForm, SettingsHeader, SettingsStack } from '../components/settings/SettingsKit'
import { FeatureSwitch, FeatureSwitchRow } from '../components/features/FeatureSwitch'
import { ApiRequestError } from '../lib/api'
import { useFeature } from '../lib/features'
import { useTranslate } from '../lib/i18n'
import { toggleRadio, useRadio, useRadioStation, useUpdateRadioUrl } from '../lib/radio'
import { useUserSettings } from '../lib/user-settings'
import { usePhoneLayout } from '../lib/viewport'

/** The station of the rail's radio: Claude FM by default, any YouTube video or live otherwise. */
export function RadioSettingsPage() {
  const t = useTranslate()
  const phone = usePhoneLayout()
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

  const header = <SettingsHeader title={t('radio.settings.title')} description={t('radio.settings.description')} hint={t('radio.settings.url.hint')} />
  const reset = stored ? <Button type="button" size="sm" variant="ghost" disabled={update.isPending} onClick={() => update.mutate(null)}>{t('radio.settings.reset')}</Button> : null
  if (!phone) return (
    <SettingsStack>
      {header}
      <NowPlaying name={stationName} custom={stored !== ''} />
      <SettingsForm rows title={t('radio.settings.group')} noValidate dirty={dirty} busy={update.isPending} invalid={!valid}
        onSubmit={() => update.mutate(next || null)} onReset={() => setUrl(stored)} extra={reset}>
        <FeatureSwitchRow id="radio" title={t('radio.settings.rail')} hint={t('radio.settings.rail.hint')} />
        <FieldRow icon={<Link2 size={16} />} label={t('radio.settings.url')} hint={t('radio.settings.url.hint')}
          error={valid ? update.error?.message : t('radio.settings.url.invalid')}>
          <Input type="url" placeholder="Claude FM" maxLength={MAX_RADIO_URL_CHARS} value={url} onChange={(event) => setUrl(event.target.value)} data-radio-url />
        </FieldRow>
      </SettingsForm>
    </SettingsStack>
  )

  return (
    <div className="flex flex-col gap-4">
      {header}
      <FeatureSwitch id="radio" />
      <SettingsForm
        title={t('radio.settings.current', { title: stationName })}
        dirty={dirty}
        busy={update.isPending}
        invalid={!valid}
        onSubmit={() => update.mutate(next || null)}
        onReset={() => setUrl(stored)}
        extra={<>
          {reset}
          {update.isSuccess && !dirty ? <span className="text-xs text-ink-faint">{t('radio.settings.saved')}</span> : null}
        </>}
      >
        <Field
          label={t('radio.settings.url')}
          error={valid ? undefined : t('radio.settings.url.invalid')}
          type="url"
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

/** What the radio plays, started and stopped from here as from the rail. */
function NowPlaying({ name, custom }: { name: string; custom: boolean }) {
  const t = useTranslate()
  const status = useRadio()
  const inRail = useFeature('radio')
  const on = status !== 'off'
  return (
    <ListCard content="bare" aria-label={t('radio.settings.title')}>
      <div className="desk-now">
        <span aria-hidden className="desk-cover" data-on={status === 'playing' ? '' : undefined}><i /><i /><i /><i /><i /></span>
        <div className="min-w-0 flex-1">
          <p className="desk-now-name truncate">{name}</p>
          <p className="desk-now-detail truncate">{t(custom ? 'radio.settings.custom' : 'radio.settings.live')}</p>
        </div>
        {/* Out of the rail, nothing would stop it any more: it does not play there either. */}
        <Button size="sm" variant="secondary" disabled={!inRail} aria-pressed={on} onClick={toggleRadio}
          icon={status === 'tuning' ? <LoaderCircle size={16} className="motion-safe:animate-spin" /> : on ? <Square size={16} /> : <Play size={16} />}>
          {t(on ? 'radio.settings.stop' : 'radio.settings.play')}
        </Button>
      </div>
    </ListCard>
  )
}
