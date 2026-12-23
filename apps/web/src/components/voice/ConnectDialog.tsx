import { ExternalLink } from 'lucide-react'
import { useEffect, useState } from 'react'
import { liveModel, offersVoiceJob, resolveVoiceJob, VOICE_PROVIDER_IDS, VOICE_PROVIDERS, type ParakeetStatusDto, type VoiceJob, type VoiceProviderId, type VoiceSettings } from '@sillage/protocol'
import { ApiRequestError } from '../../lib/api'
import { useAppSettings } from '../../lib/app-settings'
import { formatBytes } from '../../lib/format'
import { translateError, useTranslate } from '../../lib/i18n'
import { useCapability } from '../../lib/instance'
import { useCurrentUser } from '../../lib/session'
import { jobNames, useUpdateVoice, type VoiceChange } from '../../lib/voice/api'
import { chooseBrowserDictation, dictationBrowser } from '../../lib/voice/dictation-choice'
import { UNSUPPORTED, useParakeet, useParakeetInstall } from '../../lib/voice/parakeet'
import { FormDialog } from '../settings/SettingsKit'
import { Banner, Button, ConfirmDialog, Field, PasswordField, Segmented, Select } from '../ui'
import { ParakeetProgress } from './ParakeetProgress'
import { SpokenLanguageSelect } from './VoiceControls'

const CUSTOM = 'custom'
/** Not a provider of the instance: this device alone. */
const BROWSER = 'browser'
type Choice = VoiceProviderId | typeof CUSTOM | typeof BROWSER

// Free and without an account; the same next step whether setup continues here or resumes from Settings.
const suggested = (job: VoiceJob, parakeet: boolean): VoiceProviderId => job === 'speaking' ? 'edge' : parakeet ? 'parakeet' : 'groq'

/** Examples of servers for each job, as placeholders: the smallest set-up known to work. */
const EXAMPLES: Record<VoiceJob, { baseUrl: string; model: string }> = {
  listening: { baseUrl: 'https://api.groq.com/openai/v1', model: 'whisper-large-v3-turbo' },
  speaking: { baseUrl: 'http://127.0.0.1:8880/v1', model: 'kokoro' },
}

export interface ConnectDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Why it opened: what must work before it closes, done by `provider` when one is named. */
  needs: readonly VoiceJob[]
  /** What another server may be given to do; by default, what is needed. */
  jobs?: readonly VoiceJob[]
  /** The provider to connect, or whose key to change; left to choose otherwise. */
  provider?: VoiceProviderId | typeof CUSTOM
  /** For dictation alone: this browser may listen by itself, for this device only. */
  device?: boolean
  /** Offered once it works: what the person wanted in the first place. Without it, the window closes by itself. */
  action?: { label: string; run: () => void }
}

/**
 * Gives Sillage ears and a voice: pick a provider, paste its key. Opens from the microphone or the
 * talk button themselves, so nobody has to find the settings first. The key is tried before it is
 * kept. Providers serve the whole instance: other accounts are told whom to ask.
 */
export default function ConnectDialog(props: ConnectDialogProps) {
  const t = useTranslate()
  const { data: me } = useCurrentUser()
  const { open, onOpenChange, needs, action } = props
  const browser = props.device ? dictationBrowser : null
  if (me?.isAdmin !== true && browser) {
    // Nothing of the instance's: no administrator needed.
    return (
      <ConfirmDialog
        open={open}
        onOpenChange={onOpenChange}
        title={t('voice.connect.title.dictation')}
        confirmLabel={t('voice.browser.use')}
        onConfirm={() => { chooseBrowserDictation(true); onOpenChange(false); action?.run() }}
      >
        <div className="flex flex-col gap-4">
          <p>{t('voice.browser.offer', { company: browser })}</p>
          <SpokenLanguageSelect label={t('voice.option.language')} />
        </div>
      </ConfirmDialog>
    )
  }
  if (me?.isAdmin !== true) {
    return (
      <ConfirmDialog
        open={open}
        onOpenChange={onOpenChange}
        title={t(needs.includes('speaking') ? 'voice.unconfigured.title' : 'composer.dictate.unconfigured.title')}
        confirmLabel={t('common.close')}
        onConfirm={() => onOpenChange(false)}
        showCancel={false}
      >
        <p>{t('voice.unconfigured.body')}</p>
      </ConfirmDialog>
    )
  }
  // Mounted with the window: a pasted key must not outlive it.
  return open ? <AskMachine {...props} /> : null
}

/** What to suggest depends on what this machine can run. */
function AskMachine(props: ConnectDialogProps) {
  const { data, isPending } = useParakeet()
  return isPending ? null : <Form {...props} parakeet={data} />
}

function Form({ onOpenChange, needs, jobs: offered, provider: imposed, device, action, parakeet }: ConnectDialogProps & { parakeet: ParakeetStatusDto | undefined }) {
  const t = useTranslate()
  const shared = useCapability('passwordAuth')
  const { data: settings } = useAppSettings()
  const change = useUpdateVoice()
  const install = useParakeetInstall()
  const runs = parakeet !== undefined && !parakeet.unsupported
  const browser = device ? dictationBrowser : null
  const installing = parakeet?.state === 'installing'
  const missing = (voice: VoiceSettings | undefined) => needs.filter((job) => {
    const target = voice && resolveVoiceJob(voice, job)
    return !target || (imposed !== undefined && target.provider !== imposed)
  })
  const remaining = missing(settings?.voice)
  const jobs = offered ?? (remaining.length ? remaining : needs)
  const role = jobs.length === 1 ? jobs[0] : undefined
  const [choice, setChoice] = useState<Choice>(imposed ?? (browser && !runs ? BROWSER : suggested(jobs[0] ?? 'listening', runs)))
  const [job, setJob] = useState<VoiceJob>(jobs[0] ?? 'listening')
  const [apiKey, setApiKey] = useState('')
  const [server, setServer] = useState({ baseUrl: '', model: '', cleanupModel: '', voice: '' })
  const [step, setStep] = useState<'form' | 'done'>('form')
  const custom = choice === CUSTOM
  const here = choice === BROWSER
  const info = custom || here ? undefined : VOICE_PROVIDERS[choice]
  const [address, setAddress] = useState<string>()
  const localUrl = address ?? (custom || here ? '' : settings?.voice.providers[choice]?.baseUrl ?? info!.baseUrl)
  const choices = VOICE_PROVIDER_IDS.filter((id) => !role || offersVoiceJob(id, role))
    // The only one that asks for nothing comes first.
    .sort((a, b) => Number(b === 'parakeet') - Number(a === 'parakeet'))
  const builtIn = choice === 'parakeet'
  /** Installing it leaves no one to read the replies: the other free one does. */
  const alsoSpeaks = builtIn && !imposed && remaining.includes('speaking')
  const current = settings?.voice[job]
  const stored = current?.provider === CUSTOM ? current : null

  // Changing a server starts from what it is.
  useEffect(() => {
    setServer({ baseUrl: stored?.baseUrl ?? '', model: stored?.model ?? '', cleanupModel: stored?.cleanupModel ?? '', voice: stored?.voice ?? '' })
  }, [job]) // eslint-disable-line react-hooks/exhaustive-deps

  const { reset } = change
  const select = (next: Choice) => {
    setChoice(next)
    setAddress(undefined)
    // A refusal, like the key it was about, belongs to the other provider.
    setApiKey('')
    reset()
  }

  const url = info?.local ? localUrl : server.baseUrl
  const urlValid = url === '' || /^https?:\/\//.test(url.trim())
  const rejected = change.error instanceof ApiRequestError && change.error.code === 'stt_key_rejected'
  /** Once something works: what is still missing, or the end. */
  const advance = (voice: VoiceSettings) => {
    const left = missing(voice)
    if (left[0]) {
      setJob(left[0])
      if (!imposed && !custom && !here && !offersVoiceJob(choice, left[0])) {
        setChoice(suggested(left[0], runs))
        setAddress(undefined)
      }
    } else if (action) setStep('done')
    else onOpenChange(false)
  }

  // The installation outlives this window, and may have begun in another: wait for what it brings.
  const [awaited, setAwaited] = useState(installing)
  if (installing && !awaited) setAwaited(true)
  const arrived = awaited && parakeet?.state === 'ready' && settings?.voice.providers.parakeet ? settings.voice : null
  useEffect(() => {
    if (!arrived) return
    setAwaited(false)
    if (builtIn) advance(arrived)
  }, [arrived]) // eslint-disable-line react-hooks/exhaustive-deps

  const submit = () => {
    if (here) {
      chooseBrowserDictation(true)
      onOpenChange(false)
      action?.run()
      return
    }
    if (builtIn) {
      install.mutate({ takes: imposed ? needs.filter((each) => offersVoiceJob(choice, each)) : [] })
      if (alsoSpeaks) change.mutate({ kind: 'connect', provider: 'edge', apiKey: '', takes: [] })
      return
    }
    const key = apiKey.trim()
    const request: VoiceChange = custom
      ? { kind: 'server', job, server: {
          baseUrl: server.baseUrl.trim(),
          model: server.model.trim(),
          cleanupModel: job === 'listening' ? server.cleanupModel.trim() : '',
          voice: job === 'speaking' ? server.voice.trim() : '',
          // Left empty, the stored one stays.
          ...(key || !stored?.secret ? { apiKey: key } : {}),
        } }
      : { kind: 'connect', provider: choice, apiKey: key, takes: imposed ? needs : [], ...(info?.local ? { baseUrl: localUrl.trim() } : {}) }
    change.mutate(request, {
      onSuccess: (voice) => {
        setApiKey('')
        advance(voice)
      },
    })
  }

  const title = imposed === CUSTOM ? t('voice.provider.custom.title') : imposed ? VOICE_PROVIDERS[imposed].name : t(needs.includes('speaking') ? 'voice.connect.title.mode' : needs.length > 0 ? 'voice.connect.title.dictation' : 'voice.connect.title')

  if (step === 'done') {
    return (
      <FormDialog
        open
        onOpenChange={onOpenChange}
        title={title}
        footer={
          <div className="flex justify-end gap-2 border-t border-line px-5 py-3">
            <Button size="sm" variant="ghost" onClick={() => onOpenChange(false)}>{t('common.close')}</Button>
            {action ? <Button size="sm" autoFocus onClick={() => { onOpenChange(false); action.run() }}>{action.label}</Button> : null}
          </div>
        }
      >
        <Banner tone="positive">{t(needs.includes('speaking') ? 'voice.connect.done' : 'voice.missing.speaking')}</Banner>
      </FormDialog>
    )
  }

  const left = change.isSuccess ? missing(change.data) : []
  const denied = change.isSuccess && change.variables.kind === 'connect' && change.data.providers[change.variables.provider]?.lacks.some((job) => left.includes(job))
  // From the microphone, compare how the text arrives, even for providers that can also speak.
  const providerHint = (id: VoiceProviderId) => {
    const info = VOICE_PROVIDERS[id]
    if (role === 'listening') {
      const live = liveModel(id)
      const method = live ? t('voice.provider.live') : t(needs.includes('speaking') ? 'voice.provider.recorded' : 'voice.provider.afterDictation')
      const detail = info.builtIn ? t('voice.provider.free') : id === 'groq' ? t('voice.provider.freeQuota') : info.local ? t('voice.provider.local') : live?.name
      return [method, detail].filter(Boolean).join(' · ')
    }
    if (role === 'speaking' && info.listening) return info.speaking[0]?.name
    return t(`voice.provider.${id}`)
  }
  const selectedHint = here ? t('voice.browser.offer', { company: browser! }) : builtIn ? t('voice.parakeet.what', { size: formatBytes(parakeet?.total ?? 0) })
    : custom || imposed || !info?.keyUrl ? null
    : choice === 'groq' && !role ? t('voice.connect.groq.mode') : providerHint(choice)
  return (
    <FormDialog
      open
      onOpenChange={onOpenChange}
      title={title}
      hint={t(custom ? 'voice.servers.hint' : here ? 'voice.browser.hint' : builtIn ? 'voice.parakeet.hint' : info?.local ? 'voice.connect.local' : role ? `voice.connect.hint.${role}` : 'voice.connect.hint')}
      submitLabel={t(here ? 'voice.browser.use' : builtIn ? 'voice.parakeet.install' : 'voice.connect.submit')}
      busy={change.isPending || install.isPending}
      footer={installing && builtIn ? (
        <div className="flex justify-end gap-2 border-t border-line px-5 py-3">
          <Button type="button" size="sm" variant="ghost" busy={install.isPending} onClick={() => { setAwaited(false); install.mutate('cancel') }}>{t('voice.parakeet.stop')}</Button>
          <Button type="button" size="sm" onClick={() => onOpenChange(false)}>{t('voice.parakeet.background')}</Button>
        </div>
      ) : undefined}
      submitDisabled={here ? false : builtIn ? !runs : custom ? !url.trim() || !urlValid || !server.model.trim()
        : info?.local ? !url.trim() || !urlValid : Boolean(info?.keyUrl && !apiKey.trim())}
      onSubmit={submit}
    >
      {denied ? <Banner tone="caution">{t('voice.connect.lacks', { jobs: jobNames(left) })}</Banner>
        : needs.length > 1 && role ? <Banner tone="positive">{t(role === 'speaking' ? 'voice.connect.transcriptionReady' : 'voice.missing.listening')}</Banner> : null}

      {installing && builtIn ? <ParakeetProgress status={parakeet} /> : imposed ? (selectedHint && builtIn ? <p className="text-sm text-ink-soft">{selectedHint}</p> : null) : (
        <div className="flex flex-col gap-1.5">
          <Select<Choice>
            label={t(role ? `voice.connect.provider.${role}` : 'voice.connect.provider')}
            disabled={change.isPending}
            value={choice}
            onChange={select}
            options={[
              ...choices.map((id) => ({
                value: id,
                // Alone it would only listen: the other free one comes along.
                label: id === 'parakeet' && remaining.includes('speaking') ? `${VOICE_PROVIDERS.parakeet.name} + ${VOICE_PROVIDERS.edge.name}` : VOICE_PROVIDERS[id].name,
                ...(id === 'parakeet' && parakeet?.unsupported
                  ? { disabled: true, hint: t(UNSUPPORTED[parakeet.unsupported]) }
                  : { hint: providerHint(id) }),
              })),
              ...(browser ? [{ value: BROWSER as Choice, label: t('voice.browser.title'), hint: t('voice.browser.summary') }] : []),
              { value: CUSTOM, label: t('voice.provider.custom.title'), hint: t(role ? `voice.provider.custom.${role}` : 'voice.provider.custom') },
            ]}
          />
          {selectedHint ? <span className="text-xs text-ink-soft">{selectedHint}</span> : null}
        </div>
      )}

      {/* A browser is told one language, and writes nonsense in it when another is spoken. */}
      {here ? <SpokenLanguageSelect label={t('voice.option.language')} /> : null}
      {imposed && builtIn && parakeet?.unsupported ? <Banner tone="caution">{t(UNSUPPORTED[parakeet.unsupported])}</Banner> : null}
      {alsoSpeaks ? <Banner tone="caution">{t('voice.parakeet.edge')}</Banner> : null}
      {builtIn && !installing && parakeet?.error ? <Banner>{translateError(parakeet.error.code, parakeet.error.message, parakeet.error.params)}</Banner> : null}
      {install.error instanceof Error ? <Banner>{install.error.message}</Banner> : null}
      {choice === 'edge' ? <Banner tone="caution">{t('voice.connect.edge')}</Banner> : null}
      {info?.local ? (
        <Field
          label={t('voice.server.baseUrl')}
          hint={t('voice.connect.local')}
          error={urlValid ? undefined : t('voice.server.baseUrl.invalid')}
          value={localUrl}
          spellCheck={false}
          autoCapitalize="none"
          onChange={(event) => setAddress(event.target.value)}
        />
      ) : null}
      {custom ? <>
        {jobs.length > 1 ? (
          <Segmented fill label={t('voice.connect.job')} value={job} onChange={(next) => { setJob(next); reset() }} options={jobs.map((each) => ({ value: each, label: t(`voice.job.${each}`), text: t(`voice.job.${each}`) }))} />
        ) : null}
        <Field
          label={t('voice.server.baseUrl')}
          hint={t('voice.server.baseUrl.hint')}
          error={urlValid ? undefined : t('voice.server.baseUrl.invalid')}
          value={server.baseUrl}
          spellCheck={false}
          autoCapitalize="none"
          placeholder={EXAMPLES[job].baseUrl}
          onChange={(event) => setServer({ ...server, baseUrl: event.target.value })}
        />
        <Field
          label={t(`voice.option.model.${job}`)}
          value={server.model}
          spellCheck={false}
          autoCapitalize="none"
          placeholder={EXAMPLES[job].model}
          onChange={(event) => setServer({ ...server, model: event.target.value })}
        />
        {job === 'speaking' ? (
          <Field
            label={t('voice.server.voice')}
            value={server.voice}
            spellCheck={false}
            autoCapitalize="none"
            placeholder="ff_siwis"
            onChange={(event) => setServer({ ...server, voice: event.target.value })}
          />
        ) : null}
        {job === 'listening' ? (
          <Field
            label={t('voice.server.cleanup')}
            hint={t('voice.server.cleanup.hint')}
            value={server.cleanupModel}
            spellCheck={false}
            autoCapitalize="none"
            onChange={(event) => setServer({ ...server, cleanupModel: event.target.value })}
          />
        ) : null}
      </> : null}

      {custom || info?.keyUrl ? <div className="flex flex-col gap-2">
        <PasswordField
          label={t('voice.connect.key')}
          hint={t(!custom ? (shared ? 'voice.connect.key.shared' : 'voice.connect.key.hint') : stored?.secret ? 'voice.connect.key.kept' : 'voice.connect.key.optional')}
          error={rejected ? change.error?.message : undefined}
          value={apiKey}
          // The browser password manager has nothing to save here.
          autoComplete="off"
          onChange={(event) => setApiKey(event.target.value)}
        />
        {!info?.keyUrl ? null : (
          <a href={info.keyUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 self-start text-sm text-accent hover:underline">
            {t('voice.connect.getKey', { provider: info.name })}
            <ExternalLink size={13} aria-hidden />
          </a>
        )}
      </div> : null}

      {change.error && (!rejected || !info?.keyUrl && !custom) ? <Banner>{change.error.message}</Banner> : null}
    </FormDialog>
  )
}
