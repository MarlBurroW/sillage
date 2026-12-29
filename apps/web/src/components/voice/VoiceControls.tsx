import { AudioLines, Check, Drama, Ear, Fingerprint, Flame, Gauge, Globe, Hand, Hourglass, Languages, Loader, Mic, Music2, Play, RotateCcw, ScanFace, SlidersHorizontal, Sparkles, Square, Volume2, type LucideIcon } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import {
  liveModel,
  MAX_VOICE_TONE,
  offersVoiceJob,
  recommendedModel,
  resolveVoiceJob,
  speechModel,
  SPOKEN_LANGUAGES,
  VOICE_PAUSES,
  VOICE_PROVIDER_IDS,
  VOICE_PROVIDERS,
  VOICE_TUNINGS,
  type SpokenLanguage,
  type VoiceDto,
  type VoiceJob,
  type VoiceModel,
  type VoicePause,
  type VoiceProviderId,
  type VoiceSettings,
  type VoiceTarget,
  type VoiceTuning,
} from '@sillage/protocol'
import { useAppSettings } from '../../lib/app-settings'
import { locale, useLocale, useTranslate, type MessageKey } from '../../lib/i18n'
import { useCurrentUser } from '../../lib/session'
import { useVoicePrefs } from '../../lib/user-settings'
import { usePhoneLayout } from '../../lib/viewport'
import { useUpdateVoice, useVoices, useVoiceSetup } from '../../lib/voice/api'
import { chooseBrowserDictation, dictationBrowser, useBrowserDictates } from '../../lib/voice/dictation-choice'
import { PHRASES } from '../../lib/voice/phrases'
import { CURRENT, playSetup, playVoice, stopSample, useSample } from '../../lib/voice/sample'
import { SettingsRow } from '../settings/SettingsKit'
import { Slide } from '../settings/Slide'
import { Banner, cx, IconButton, inputClass, PickerButton, PickerDialog, RowCause, Segmented, Select, Switch, type PickerChoice, type PickerGroup } from '../ui'

/**
 * Voice settings, one row each, for the settings page and for the panel over a conversation. Each
 * applies at once: what is being said next already follows it.
 */

/** Radix refuses an empty option value. */
const AUTOMATIC = 'auto'
const SPEEDS = [0.9, 1, 1.15, 1.3, 1.5]

/** The language one speaks to Sillage, apart from the one it is read in. */
export function SpokenLanguageRow() {
  const t = useTranslate()
  const phone = usePhoneLayout()
  return (
    <SettingsRow fit icon={<Languages size={16} />} title={t('voice.option.language')} hint={t('voice.option.language.hint')}>
      <SpokenLanguageSelect className={phone ? 'w-40' : 'desk-set-field'} placeholder={t('voice.option.language')} />
    </SettingsRow>
  )
}

export function SpokenLanguageSelect(props: { className?: string; label?: string; placeholder?: string }) {
  const t = useTranslate()
  const [prefs, update] = useVoicePrefs()
  const interfaceLanguage = useLocale()
  return (
    <Select<SpokenLanguage | typeof AUTOMATIC>
      {...props}
      value={prefs.language ?? AUTOMATIC}
      onChange={(value) => update({ language: value === AUTOMATIC ? null : value })}
      options={[
        { value: AUTOMATIC, label: t('voice.option.auto', { value: PHRASES[interfaceLanguage].name }), hint: t('voice.option.language.auto') },
        ...SPOKEN_LANGUAGES.map((value) => ({ value, label: PHRASES[value].name })),
      ]}
    />
  )
}

/** Who reads the replies, and how: the voice, its speed, and the parameters its model takes. */
export function VoiceRows() {
  const t = useTranslate()
  const phone = usePhoneLayout()
  const [prefs, update] = useVoicePrefs()
  const setup = useVoiceSetup()
  const { data, error } = useVoices()
  const sample = useSample()
  const [picking, setPicking] = useState(false)
  // Whatever is playing belongs to these rows.
  useEffect(() => stopSample, [])

  const { speaking, language } = setup
  const automatic = data?.voices.find((voice) => voice.id === data.defaultId)
  const automaticLabel = automatic ? t('voice.option.auto', { value: automatic.name }) : t('voice.option.voice.auto')
  // Google has two thousand: sorted and named only once wanted.
  const groups = useMemo(() => (picking && data ? voiceGroups(data.voices, language, automaticLabel, t) : []), [picking, data, language, automaticLabel, t])
  if (!speaking) return null
  const voices = data?.voices ?? []
  const voice = voices.find((entry) => entry.id === setup.voice) ?? automatic

  const choose = (id: string) => {
    const { [speaking.provider]: _, ...voicesElsewhere } = prefs.voices
    update({ voices: id ? { ...voicesElsewhere, [speaking.provider]: id } : voicesElsewhere })
  }

  // A fitting list for each model: only a trained clone has a clone to be faithful to.
  const failure = sample.error ?? (error instanceof Error ? error.message : null)
  const model = speechModel(speaking)
  const tunings = (model?.tuning ?? []).filter((name) => name !== 'cloneStrength' || voice?.fineTuned.includes(speaking.model))

  return (
    <>
      <SettingsRow fit icon={<Volume2 size={16} />} title={t('voice.option.voice')} detail={phone ? undefined : ownerOf(speaking)}
        below={!phone && failure ? <RowCause live tone="critical">{failure}</RowCause> : undefined}>
        {voices.length > 0 ? (
          <PickerButton label={t('voice.option.voice')} value={setup.voice && voice ? voice.name : automaticLabel} className={phone ? 'w-48' : 'desk-set-field'} onClick={() => setPicking(true)} />
        ) : (
          <span className="max-w-48 truncate text-sm text-ink-soft">{speaking.voice || t('voice.option.voice.auto')}</span>
        )}
        <ListenButton id={CURRENT} label={t('voice.option.listen')} onPlay={() => playSetup(setup)} />
        <PickerDialog
          open={picking}
          onOpenChange={(open) => { setPicking(open); if (!open) stopSample() }}
          title={t('voice.option.voice')}
          width="parts"
          search={t('voice.picker.search')}
          groups={groups}
          action={({ value: id, label }) => {
            // Without a recording of its own, a voice says a sentence.
            const play = voices.find((entry) => entry.id === id)?.sample ? () => playVoice(id, language) : () => playSetup(setup, id)
            return id ? <ListenButton id={id} label={t('voice.picker.listen', { name: label })} onPlay={play} /> : null
          }}
          value={setup.voice ?? ''}
          onPick={choose}
        />
      </SettingsRow>
      {phone && failure ? <li className="px-5 py-2.5"><Banner>{failure}</Banner></li> : null}
      <SpeedRow speed={prefs.speed} onChange={(speed) => update({ speed })} />
      {tunings.map((name) => (
        <TuningRow
          // The same parameter of another model is another setting.
          key={`${speaking.model} ${name}`}
          name={name}
          value={prefs.tuning[speaking.model]?.[name]}
          onChange={(value) => {
            const { [name]: _, ...others } = prefs.tuning[speaking.model] ?? {}
            update({ tuning: { ...prefs.tuning, [speaking.model]: value === undefined ? others : { ...others, [name]: value } } })
          }}
        />
      ))}
      {model?.tone ? <ToneRow key={speaking.provider} tone={prefs.tones[speaking.provider] ?? ''} onChange={(tone) => update({ tones: { ...prefs.tones, [speaking.provider]: tone } })} /> : null}
    </>
  )
}

const languageNames = new Map<string, Intl.DisplayNames>()

/** A language as the interface calls it: « French », « français ». */
function languageName(code: string): string {
  const reader = locale()
  // Kept: a list of two thousand voices asks four thousand times.
  const names = languageNames.get(reader) ?? new Intl.DisplayNames([reader], { type: 'language' })
  languageNames.set(reader, names)
  return names.of(code) ?? code
}

/** The automatic one, then one's own, those made for the language spoken, and the rest, which speak it with an accent. */
function voiceGroups(voices: VoiceDto[], language: SpokenLanguage, automatic: string, t: ReturnType<typeof useTranslate>): PickerGroup[] {
  const speaks = (voice: VoiceDto) => voice.language === language || voice.languages.includes(language)
  const choice = (voice: VoiceDto): PickerChoice => ({
    value: voice.id,
    label: voice.name,
    // Not every name tells who speaks: « Digital Assistant 5 ».
    detail: [voice.gender && t(`voice.picker.${voice.gender}`), voice.description].filter(Boolean).join(' · ') || undefined,
    aside: [voice.accent, voice.language && voice.language !== language ? languageName(voice.language) : null].filter(Boolean).join(' · ') || undefined,
    keywords: voice.languages.map(languageName).join(' '),
  })
  const first = { choices: [{ value: '', label: automatic, detail: t('voice.picker.auto.detail', { language: languageName(language) }) }] }
  // A server that lists only names: one list, untitled.
  if (voices.every((voice) => !voice.own && !voice.language && voice.languages.length === 0)) return [{ choices: [...first.choices, ...voices.map(choice)] }]
  const others = voices.filter((voice) => !voice.own)
  return [
    first,
    { title: t('voice.picker.own'), choices: voices.filter((voice) => voice.own).map(choice) },
    // Made from it before merely able to speak it.
    { title: t('voice.picker.language', { language: languageName(language) }), choices: [...others.filter((voice) => voice.language === language), ...others.filter((voice) => voice.language !== language && speaks(voice))].map(choice) },
    { title: t('voice.picker.others'), choices: others.filter((voice) => !speaks(voice)).map(choice) },
  ]
}

/** Plays one sample, or stops it. */
function ListenButton({ id, label, onPlay }: { id: string; label: string; onPlay: () => void }) {
  const t = useTranslate()
  const phone = usePhoneLayout()
  const sample = useSample()
  const on = sample.id === id
  return (
    <IconButton type="button" size={phone ? 'md' : 'sm'} label={on ? t('voice.option.listen.stop') : label} aria-pressed={on} onClick={() => (on ? stopSample() : onPlay())} className={on ? 'text-accent' : undefined}>
      {!on ? <Play size={15} className="roomy:size-4" /> : sample.started ? <Square size={13} className="roomy:size-3.5" fill="currentColor" /> : <Loader size={15} className="animate-spin roomy:size-4" />}
    </IconButton>
  )
}

function SpeedRow({ speed, onChange }: { speed: number; onChange: (speed: number) => void }) {
  const t = useTranslate()
  // The nearest step: a speed set elsewhere may fall between two.
  const value = SPEEDS.reduce((best, step) => Math.abs(step - speed) < Math.abs(best - speed) ? step : best)
  return (
    <SettingsRow fit icon={<Gauge size={16} />} title={t('voice.option.speed')}>
      <Segmented
        label={t('voice.option.speed')}
        value={String(value)}
        onChange={(step) => onChange(Number(step))}
        options={SPEEDS.map((step) => ({ value: String(step), label: `${step.toLocaleString(locale())} ×`, text: step.toLocaleString(locale()) }))}
      />
    </SettingsRow>
  )
}

const TUNING_ICONS: Record<VoiceTuning, LucideIcon> = {
  stability: SlidersHorizontal,
  similarity: ScanFace,
  style: Sparkles,
  cloneStrength: Fingerprint,
  expressiveness: Flame,
}

/** One parameter of the voice. Untouched, it follows the voice's own setting rather than a number of ours. */
function TuningRow({ name, value, onChange }: { name: VoiceTuning; value: number | undefined; onChange: (value: number | undefined) => void }) {
  const t = useTranslate()
  const phone = usePhoneLayout()
  const { min, max, step, default: initial } = VOICE_TUNINGS[name]
  const title = t(`voice.tuning.${name}`)
  const Icon = TUNING_ICONS[name]
  // Saved once it rests: a slider passes through dozens of values on its way.
  const [draft, setDraft] = useState<number | null>(null)
  const save = useRef(onChange)
  save.current = onChange
  useEffect(() => {
    if (draft === null) return
    const timer = setTimeout(() => { save.current(draft); setDraft(null) }, 250)
    return () => clearTimeout(timer)
  }, [draft])

  const current = draft ?? value
  const display = current === undefined ? t('voice.tuning.auto') : max > 1 ? current.toLocaleString(locale()) : `${Math.round(current * 100)} %`
  const reset = () => { setDraft(null); onChange(undefined) }
  if (!phone) return (
    <SettingsRow icon={<Icon size={16} />} title={title} hint={t(`voice.tuning.${name}.hint`)}>
      <Slide label={title} text={display} min={min} max={max} step={step} value={current ?? initial} onChange={setDraft} />
      <IconButton type="button" size="sm" label={t('voice.tuning.reset')} disabled={current === undefined} onClick={reset}><RotateCcw size={16} /></IconButton>
    </SettingsRow>
  )
  return (
    <SettingsRow fit icon={<Icon size={16} />} title={title} hint={t(`voice.tuning.${name}.hint`)} detail={display}>
      <input
        type="range"
        aria-label={title}
        aria-valuetext={display}
        min={min}
        max={max}
        step={step}
        value={current ?? initial}
        onChange={(event) => setDraft(Number(event.target.value))}
        className="h-9 w-24 accent-[var(--sg-accent)] sm:w-36"
      />
      <IconButton type="button" label={t('voice.tuning.reset')} disabled={current === undefined} onClick={reset}><RotateCcw size={14} /></IconButton>
    </SettingsRow>
  )
}

/** How the voice should speak, in one's own words. */
function ToneRow({ tone, onChange }: { tone: string; onChange: (tone: string) => void }) {
  const t = useTranslate()
  const phone = usePhoneLayout()
  // The field keeps what is typed, spaces included; what is saved follows, once it rests or leaves the screen.
  const [draft, setDraft] = useState<string | null>(null)
  const save = useRef(() => {})
  save.current = () => { if (draft !== null && draft.trim() !== tone) onChange(draft.trim()) }
  useEffect(() => {
    const timer = setTimeout(() => save.current(), 500)
    return () => clearTimeout(timer)
  }, [draft])
  useEffect(() => () => save.current(), [])
  return (
    <SettingsRow fit icon={<Drama size={16} />} title={t('voice.option.tone')} hint={t('voice.option.tone.hint')}>
      <input
        aria-label={t('voice.option.tone')}
        value={draft ?? tone}
        maxLength={MAX_VOICE_TONE}
        placeholder={t('voice.option.tone.placeholder')}
        onChange={(event) => setDraft(event.target.value)}
        className={cx(inputClass, phone ? 'w-48 pointer-coarse:text-base' : 'desk-set-field')}
      />
    </SettingsRow>
  )
}

/** When Sillage takes its turn. */
export function TurnRows() {
  const t = useTranslate()
  const [prefs, update] = useVoicePrefs()
  return (
    <>
      <SettingsRow fit icon={<Hourglass size={16} />} title={t('voice.option.pause')} hint={t('voice.option.pause.hint')}>
        <Segmented<VoicePause>
          label={t('voice.option.pause')}
          value={prefs.pause}
          onChange={(pause) => update({ pause })}
          options={(Object.keys(VOICE_PAUSES) as VoicePause[]).map((value) => ({ value, label: t(`voice.option.pause.${value}`), text: t(`voice.option.pause.${value}`) }))}
        />
      </SettingsRow>
      <SettingsRow fit icon={<Hand size={16} />} title={t('voice.option.interrupt')} hint={t('voice.option.interrupt.hint')}>
        <Switch label={t('voice.option.interrupt')} checked={prefs.interrupt} onCheckedChange={(interrupt) => update({ interrupt })} />
      </SettingsRow>
    </>
  )
}

export function CuesRow() {
  const t = useTranslate()
  const [prefs, update] = useVoicePrefs()
  return (
    <SettingsRow fit icon={<Music2 size={16} />} title={t('voice.option.cues')} hint={t('voice.option.cues.hint')}>
      <Switch label={t('voice.option.cues')} checked={prefs.cues} onCheckedChange={(cues) => update({ cues })} />
    </SettingsRow>
  )
}

const JOB_ICONS: Record<VoiceJob, LucideIcon> = { listening: Ear, speaking: AudioLines }

const CUSTOM = 'custom'
const NOBODY = 'nobody'

/**
 * Who does a job, for administrators. Picking a provider without a key, or another server, first
 * asks for what it needs through `onConnect`; the job changes hands once that works.
 */
export function JobRow({ job, voice, onConnect }: { job: VoiceJob; voice: VoiceSettings; onConnect: (provider: VoiceProviderId | typeof CUSTOM) => void }) {
  const t = useTranslate()
  const phone = usePhoneLayout()
  const change = useUpdateVoice()
  const { mutate: update, error } = change
  const target = resolveVoiceJob(voice, job)
  const Icon = JOB_ICONS[job]
  const title = t(`voice.job.${job}`)
  return (
    <>
      <SettingsRow
        fit
        icon={<Icon size={16} />}
        title={title}
        hint={phone ? t(`voice.job.${job}.hint`) : `${t(`voice.job.${job}.for`)}. ${t(`voice.job.${job}.hint`)}`}
        // On two lines on a phone rather than cut: it tells the jobs apart.
        detail={phone ? <span className="block whitespace-normal">{t(`voice.job.${job}.for`)}</span> : undefined}
        save={change}
      >
        <Select<VoiceProviderId | typeof CUSTOM | typeof NOBODY>
          className={phone ? 'w-40' : 'desk-set-field'}
          placeholder={title}
          value={target?.provider ?? NOBODY}
          onChange={(picked) => {
            if (picked === NOBODY) return
            if (picked === CUSTOM || !voice.providers[picked]) onConnect(picked)
            else update({ kind: 'settings', settings: { [job]: { provider: picked, model: null } } })
          }}
          options={[
            ...(target ? [] : [{ value: NOBODY, label: t('voice.job.nobody'), disabled: true } as const]),
            ...VOICE_PROVIDER_IDS.filter((id) => offersVoiceJob(id, job)).map((id) => {
              const denied = voice.providers[id]?.lacks.includes(job) === true
              const method = job === 'listening' && t(liveModel(id) ? 'voice.provider.live' : 'voice.provider.recorded')
              const access = VOICE_PROVIDERS[id].keyUrl ? !voice.providers[id] && t('voice.provider.toConnect')
                : t(VOICE_PROVIDERS[id].local ? 'voice.provider.local' : 'voice.provider.keyless')
              const hints = [method, access]
              return { value: id, label: VOICE_PROVIDERS[id].name, disabled: denied, hint: denied ? t('voice.provider.denied') : hints.filter(Boolean).join(' · ') || undefined }
            }),
            { value: CUSTOM, label: t('voice.provider.custom.title'), hint: t(`voice.provider.custom.${job}`) },
          ]}
        />
      </SettingsRow>
      {phone && error instanceof Error ? <li className="px-5 py-2.5"><Banner>{error.message}</Banner></li> : null}
    </>
  )
}

/** Whose model it is: a provider, or a server of one's own by its address. */
export function ownerOf({ provider, baseUrl }: VoiceTarget): string {
  return provider === CUSTOM ? baseUrl.replace(/^https?:\/\//, '') : VOICE_PROVIDERS[provider].name
}

/** A single key can enable spoken replies too. Keep the microphone visible above their settings. */
export function DictationStatusRow({ listening }: { listening: VoiceTarget }) {
  const t = useTranslate()
  return (
    <SettingsRow
      icon={<Mic size={16} />}
      title={t('voice.dictation.title')}
      hint={t('voice.dictation.hint')}
      detail={[ownerOf(listening), t(liveModel(listening.provider) ? 'voice.provider.live' : 'voice.provider.afterDictation')].join(' · ')}
      status={<span className="flex items-center gap-1 text-positive"><Check size={14} aria-hidden />{t('voice.dictation.ready')}</span>}
    />
  )
}

/** This device's own choice, whoever listens for the instance: any account may make it. */
export function BrowserDictationRow() {
  const t = useTranslate()
  const phone = usePhoneLayout()
  const chosen = useBrowserDictates()
  if (!dictationBrowser) return null
  return (
    <SettingsRow
      icon={<Globe size={16} />}
      title={t('voice.browser.row')}
      hint={phone ? t('voice.browser.hint') : `${t('voice.browser.detail', { company: dictationBrowser })} ${t('voice.browser.hint')}`}
      detail={phone ? <span className="block whitespace-normal">{t('voice.browser.detail', { company: dictationBrowser })}</span> : undefined}
    >
      <Switch label={t('voice.browser.row')} checked={chosen} onCheckedChange={chooseBrowserDictation} />
    </SettingsRow>
  )
}

function ModelName({ children }: { children: string }) {
  return <span className="max-w-56 truncate text-sm text-ink-soft">{children}</span>
}

/** What sets a model apart from its siblings. */
const MODEL_HINTS: Record<string, MessageKey> = {
  eleven_v4_turbo: 'voice.model.eleven_v4_turbo',
  eleven_v4: 'voice.model.eleven_v4',
  eleven_flash_v2_5: 'voice.model.eleven_flash_v2_5',
  eleven_multilingual_v2: 'voice.model.eleven_multilingual_v2',
  'gemini-3.8-flash-lite-tts': 'voice.model.gemini-3.8-flash-lite-tts',
  'gemini-3.8-flash-tts': 'voice.model.gemini-3.8-flash-tts',
}

/**
 * Which model of its provider reads the replies; the provider itself is chosen in `JobRow`. It
 * decides for the whole instance, and what it costs: administrators choose, the others read it.
 */
export function SpeechModelRow() {
  const t = useTranslate()
  const { data: me } = useCurrentUser()
  const { data: settings } = useAppSettings()
  const phone = usePhoneLayout()
  const change = useUpdateVoice()
  const { mutate: update, error } = change
  const target = settings ? resolveVoiceJob(settings.voice, 'speaking') : null
  if (!target) return null

  const { provider, model } = target
  const offered: VoiceModel[] = provider === CUSTOM ? [] : VOICE_PROVIDERS[provider].speaking
  // A server's own, or one Sillage does not know.
  const models = offered.some(({ id }) => id === model) ? offered : [{ id: model, name: model }, ...offered]
  const title = t('voice.option.model.speaking')
  return (
    <>
      <SettingsRow fit icon={<AudioLines size={16} />} title={title} detail={phone ? ownerOf(target) : undefined} save={change}>
        {me?.isAdmin !== true || provider === CUSTOM || models.length === 1 ? <ModelName>{models.find(({ id }) => id === model)!.name}</ModelName> : (
          <Select
            className={phone ? 'w-48 sm:w-56' : 'desk-set-field'}
            placeholder={title}
            value={model}
            onChange={(picked) => update({ kind: 'settings', settings: { speaking: { provider, model: picked === recommendedModel(provider, 'speaking') ? null : picked } } })}
            options={models.map(({ id, name }) => {
              const hint = MODEL_HINTS[id]
              return { value: id, label: name, hint: [id === offered[0]!.id && t('voice.model.recommended'), hint && t(hint)].filter(Boolean).join(' · ') || undefined }
            })}
          />
        )}
      </SettingsRow>
      {phone && error instanceof Error ? <li className="px-5 py-2.5"><Banner>{error.message}</Banner></li> : null}
    </>
  )
}

/** The model that writes what one says. Each provider has one for it: there is nothing to choose. */
export function ListeningModelRow() {
  const t = useTranslate()
  const { listening } = useVoiceSetup()
  if (!listening) return null
  return (
    <SettingsRow fit icon={<Ear size={16} />} title={t('voice.option.model.listening')} detail={ownerOf(listening)}>
      <ModelName>{liveModel(listening.provider)?.name ?? (listening.provider !== CUSTOM && VOICE_PROVIDERS[listening.provider].listening?.recorded.name || listening.model)}</ModelName>
    </SettingsRow>
  )
}
