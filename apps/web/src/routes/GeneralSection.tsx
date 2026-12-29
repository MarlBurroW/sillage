import { zoneOffset } from '@sillage/protocol'
import { Clock, Earth, Languages, Loader } from 'lucide-react'
import { useMemo, useState } from 'react'
import { SettingsGroup, SettingsHeader, SettingsRow, SettingsStack, type SelfSave } from '../components/settings/SettingsKit'
import { PageState, PickerButton, PickerDialog, Segmented, type PickerChoice } from '../components/ui'
import { deviceTimeZone, formatDate, formatTime } from '../lib/dates'
import { LOCALES, LOCALE_LABELS, setLocale, useLocale, usePendingLocale, useTranslate } from '../lib/i18n'
import { useNow } from '../lib/now'
import { usePatchUserSettings, useUserSettings } from '../lib/user-settings'
import { usePhoneLayout } from '../lib/viewport'

/** The interface's language, which each device keeps for itself, and how the account reads dates. */
export function GeneralSection() {
  const t = useTranslate()
  const phone = usePhoneLayout()
  const account = useUserSettings()
  const { data: settings } = account
  const zone = usePatchUserSettings()
  const clock = usePatchUserSettings()
  const active = useLocale()
  // A language whose texts are still downloading: the interface only changes once they are there.
  const pending = usePendingLocale()
  const header = <SettingsHeader title={t('settings.section.general')} description={t('settings.section.general.description')} />
  if (!settings) return phone ? null : <SettingsStack>{header}<PageState query={account} rows={3} failed={t('settings.loadError')}>{null}</PageState></SettingsStack>

  return (
    <SettingsStack>
      {header}
      <SettingsGroup>
        <SettingsRow fit icon={<Languages size={16} />} title={t('settings.language.title')} hint={t('settings.language.description')}>
          <Segmented
            label={t('settings.language.title')}
            value={active}
            // A failed download leaves the interface in its current language: another click retries.
            onChange={(option) => { setLocale(option).catch((error: unknown) => console.warn(error)) }}
            options={LOCALES.map((option) => ({
              value: option,
              // Each one under its own name: people look for « Français » even in an English interface.
              label: LOCALE_LABELS[option],
              text: LOCALE_LABELS[option],
              icon: pending === option ? <Loader size={13} className="animate-spin roomy:size-3.5" aria-hidden /> : undefined,
            }))}
          />
        </SettingsRow>
        <TimeZoneRow value={settings.timeZone} save={zone} onChange={(timeZone) => zone.mutate({ timeZone })} />
        <SettingsRow icon={<Clock size={16} />} title={t('settings.clock.title')} status={<Now />} save={clock}>
          <Segmented
            label={t('settings.clock.title')}
            value={settings.clock ?? 'auto'}
            onChange={(chosen) => clock.mutate({ clock: chosen === 'auto' ? null : chosen })}
            options={(['auto', '24h', '12h'] as const).map((value) => ({ value, label: t(`settings.clock.${value}`), text: t(`settings.clock.${value}`) }))}
          />
        </SettingsRow>
      </SettingsGroup>
    </SettingsStack>
  )
}

/** The time it is, as every other date of the app will read. */
function Now() {
  const now = useNow(1_000)
  useTranslate()
  return <time className="@max-[40rem]/desk-body:hidden" dateTime={new Date(now).toISOString()}>{formatDate(now, { weekday: 'short', day: 'numeric', month: 'short' })}, {formatTime(now)}</time>
}

/** Follows the device unless told otherwise: someone travelling may want home's. */
function TimeZoneRow({ value, save, onChange }: { value: string | null; save: SelfSave; onChange: (timeZone: string | null) => void }) {
  const t = useTranslate()
  const [picking, setPicking] = useState(false)
  const automatic = t('settings.timeZone.auto', { zone: cityOf(deviceTimeZone()) })
  // Some four hundred: named and measured only once wanted.
  const zones = useMemo(() => (picking ? zoneChoices() : []), [picking])

  return (
    <SettingsRow icon={<Earth size={16} />} title={t('settings.timeZone.title')} hint={t('settings.timeZone.hint')} save={save}>
      <PickerButton label={t('settings.timeZone.title')} value={value ? cityOf(value) : automatic} className="w-60 max-w-[70vw]" onClick={() => setPicking(true)} />
      <PickerDialog
        open={picking}
        onOpenChange={setPicking}
        title={t('settings.timeZone.title')}
        search={t('settings.timeZone.search')}
        groups={[{ choices: [{ value: '', label: automatic, detail: t('settings.timeZone.auto.detail') }] }, { title: t('settings.timeZone.all'), choices: zones }]}
        value={value ?? ''}
        onPick={(picked) => onChange(picked || null)}
      />
    </SettingsRow>
  )
}

/** Places that browsers still list under a name they no longer have. */
const RENAMED: Record<string, string> = {
  Asmera: 'Asmara',
  Calcutta: 'Kolkata',
  Coral_Harbour: 'Atikokan',
  Enderbury: 'Kanton',
  Faeroe: 'Faroe',
  Godthab: 'Nuuk',
  Katmandu: 'Kathmandu',
  Kiev: 'Kyiv',
  Ponape: 'Pohnpei',
  Rangoon: 'Yangon',
  Saigon: 'Ho Chi Minh',
  Truk: 'Chuuk',
}

/** « America/Argentina/Buenos_Aires » as people say it: « Buenos Aires ». */
function cityOf(zone: string): string {
  const city = zone.slice(zone.lastIndexOf('/') + 1)
  return RENAMED[city] ?? city.replaceAll('_', ' ')
}

function zoneChoices(): PickerChoice[] {
  const now = Date.now()
  return Intl.supportedValuesOf('timeZone')
    .map((zone) => ({
      value: zone,
      label: cityOf(zone),
      detail: zone.slice(0, Math.max(0, zone.lastIndexOf('/'))).replaceAll('_', ' ') || undefined,
      aside: offsetLabel(zoneOffset(now, zone)),
      // Found under its former name too.
      keywords: zone,
    }))
    .sort((a, b) => a.label.localeCompare(b.label))
}

/** « UTC+5:30 » */
function offsetLabel(offset: number): string {
  const minutes = Math.abs(offset) / 60_000
  const hours = Math.floor(minutes / 60)
  const rest = Math.round(minutes % 60)
  return `UTC${offset < 0 ? '−' : '+'}${hours}${rest ? `:${String(rest).padStart(2, '0')}` : ''}`
}
