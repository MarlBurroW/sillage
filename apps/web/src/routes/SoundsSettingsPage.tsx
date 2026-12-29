import { CheckCheck, FolderOpen, Hand, Play, TriangleAlert, Upload, Volume1, Volume2, X } from 'lucide-react'
import { useRef, useState, type ReactNode } from 'react'
import { Banner, IconButton, RowCause, Select, Switch, type SelectOption } from '../components/ui'
import { SettingsGroup, SettingsHeader, SettingsRow, SettingsStack } from '../components/settings/SettingsKit'
import { Slide } from '../components/settings/Slide'
import { useTranslate, type MessageKey } from '../lib/i18n'
import { usePhoneLayout } from '../lib/viewport'
import {
  SOUND_EVENTS,
  SOUND_PRESETS,
  playSound,
  removeCustomSound,
  saveCustomSound,
  setSoundPrefs,
  useCustomSound,
  useSoundPrefs,
  type SoundChoice,
  type SoundEvent,
} from '../lib/sounds'

/** Sounds of this device. Applied as they change: each choice is tried by ear right away. */
export function SoundsSettingsPage() {
  const t = useTranslate()
  const phone = usePhoneLayout()
  const prefs = useSoundPrefs()
  const percent = Math.round(prefs.volume * 100)
  const setVolume = (percent: number) => setSoundPrefs({ volume: percent / 100 })

  return (
    <SettingsStack>
      <SettingsHeader title={t('sounds.title')} description={t('sounds.nav.description')} hint={t('sounds.description')} />
      <SettingsGroup title={phone ? undefined : t('sounds.group.device')}>
        <SettingsRow icon={<Volume2 size={16} />} title={t('sounds.enabled')} hint={t('sounds.enabled.hint')}>
          <Switch checked={prefs.enabled} onCheckedChange={(enabled) => setSoundPrefs({ enabled })} label={t('sounds.enabled')} />
        </SettingsRow>
        <SettingsRow icon={phone ? undefined : <Volume1 size={16} />} title={t('sounds.volume')} status={phone ? `${percent} %` : undefined} off={!phone && !prefs.enabled}>
          {phone ? (
            <input
              type="range"
              min={0}
              max={100}
              step={5}
              value={percent}
              aria-label={t('sounds.volume')}
              aria-valuetext={`${percent} %`}
              onChange={(event) => setVolume(Number(event.target.value))}
              className="h-9 w-40 accent-[var(--sg-accent)]"
            />
          ) : <Slide label={t('sounds.volume')} min={0} max={100} step={5} value={percent} text={`${percent} %`} onChange={setVolume} />}
        </SettingsRow>
      </SettingsGroup>
      <SettingsGroup title={t('sounds.events')}>
        {SOUND_EVENTS.map((event) => <EventRow key={event} event={event} />)}
      </SettingsGroup>
    </SettingsStack>
  )
}

/** On larger screens, where the cards of the settings have one each: what the event is, at a glance. */
const EVENT_ICON: Record<SoundEvent, ReactNode> = { done: <CheckCheck size={16} />, attention: <Hand size={16} />, problem: <TriangleAlert size={16} /> }
const EVENT_LABEL: Record<SoundEvent, MessageKey> = { done: 'sounds.event.done', attention: 'sounds.event.attention', problem: 'sounds.event.problem' }
const EVENT_HINT: Record<SoundEvent, MessageKey> = { done: 'sounds.event.done.hint', attention: 'sounds.event.attention.hint', problem: 'sounds.event.problem.hint' }
const PRESET_LABEL: Record<(typeof SOUND_PRESETS)[number], MessageKey> = {
  chime: 'sounds.preset.chime',
  bell: 'sounds.preset.bell',
  pop: 'sounds.preset.pop',
  twoTone: 'sounds.preset.twoTone',
  descend: 'sounds.preset.descend',
}

function EventRow({ event }: { event: SoundEvent }) {
  const t = useTranslate()
  const phone = usePhoneLayout()
  const prefs = useSoundPrefs()
  const custom = useCustomSound(event)
  const file = useRef<HTMLInputElement>(null)
  const [error, setError] = useState<string | null>(null)
  const choice = prefs.choices[event]

  const options: SelectOption<SoundChoice>[] = [
    { value: 'off', label: t('sounds.choice.off') },
    ...SOUND_PRESETS.map((preset) => ({ value: preset, label: t(PRESET_LABEL[preset]) })),
    { value: 'custom', label: custom ? t('sounds.choice.customNamed', { name: custom.name }) : t('sounds.choice.custom') },
  ]

  const choose = (next: SoundChoice) => {
    setError(null)
    // Without a file yet, choosing one opens the picker; the choice lands once it is kept.
    if (next === 'custom' && !custom) {
      file.current?.click()
      return
    }
    setSoundPrefs({ choices: { ...prefs.choices, [event]: next } })
    playSound(event, next)
  }

  const upload = async (picked: File | undefined) => {
    if (!picked) return
    setError(null)
    try {
      await saveCustomSound(event, picked)
      playSound(event, 'custom')
    } catch (err) {
      const key = err instanceof Error ? err.message : ''
      setError(key.startsWith('sounds.custom.') ? t(key as MessageKey) : t('sounds.custom.readFailed'))
    }
  }

  const picker = (
    <input
      ref={file}
      type="file"
      accept="audio/*"
      className="hidden"
      onChange={(change) => {
        void upload(change.target.files?.[0])
        change.target.value = ''
      }}
    />
  )

  if (!phone) return (
    <SettingsRow icon={EVENT_ICON[event]} title={t(EVENT_LABEL[event])} hint={t(EVENT_HINT[event])} detail={custom?.name} off={!prefs.enabled}
      below={error ? <RowCause live tone="critical">{error}</RowCause> : undefined}>
      {picker}
      {custom ? <>
        <IconButton size="sm" label={t('sounds.custom.replace')} onClick={() => file.current?.click()}><FolderOpen size={16} /></IconButton>
        <IconButton size="sm" label={t('sounds.custom.remove', { name: custom.name })} className="mr-1" onClick={() => removeCustomSound(event)}><X size={16} /></IconButton>
      </> : null}
      <Select value={choice} onChange={choose} options={options} className="desk-set-field" placeholder={t(EVENT_LABEL[event])} />
      <IconButton size="sm" label={t('sounds.test')} disabled={choice === 'off'} onClick={() => playSound(event)}>
        <Play size={16} />
      </IconButton>
    </SettingsRow>
  )

  return (
    <>
      <SettingsRow title={t(EVENT_LABEL[event])} hint={t(EVENT_HINT[event])}>
        <Select value={choice} onChange={choose} options={options} label={undefined} className="w-44" placeholder={t(EVENT_LABEL[event])} />
        <IconButton label={t('sounds.test')} disabled={choice === 'off'} onClick={() => playSound(event)}>
          <Play size={15} />
        </IconButton>
        <IconButton label={custom ? t('sounds.custom.replace') : t('sounds.custom.pick')} onClick={() => file.current?.click()}>
          <Upload size={15} />
        </IconButton>
        {custom ? (
          <IconButton label={t('sounds.custom.remove', { name: custom.name })} onClick={() => removeCustomSound(event)}>
            <X size={15} />
          </IconButton>
        ) : null}
        {picker}
      </SettingsRow>
      {/* A refused file is reported under its own event, inside the same card. */}
      {error ? <li className="px-5 pb-3"><Banner tone="critical">{error}</Banner></li> : null}
    </>
  )
}
