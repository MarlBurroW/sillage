import { ExternalLink } from 'lucide-react'
import { useEffect, useState } from 'react'
import { resolveVoiceJob, VOICE_PROVIDER_IDS, VOICE_PROVIDERS, type VoiceJob, type VoiceProviderId, type VoiceSettings } from '@sillage/protocol'
import { ApiRequestError } from '../../lib/api'
import { useAppSettings } from '../../lib/app-settings'
import { useTranslate } from '../../lib/i18n'
import { useCurrentUser } from '../../lib/session'
import { jobNames, useUpdateVoice, type VoiceChange } from '../../lib/voice/api'
import { FormDialog } from '../settings/SettingsKit'
import { Banner, Button, ChoiceList, ConfirmDialog, Field, PasswordField, Segmented } from '../ui'

const CUSTOM = 'custom'
type Choice = VoiceProviderId | typeof CUSTOM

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
  provider?: Choice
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
  const { open, onOpenChange, needs } = props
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
  return open ? <Form {...props} /> : null
}

function Form({ onOpenChange, needs, jobs = needs, provider: imposed, action }: ConnectDialogProps) {
  const t = useTranslate()
  const { data: settings } = useAppSettings()
  const change = useUpdateVoice()
  const missing = (voice: VoiceSettings | undefined) => needs.filter((job) => {
    const target = voice && resolveVoiceJob(voice, job)
    return !target || (imposed !== undefined && target.provider !== imposed)
  })
  const [choice, setChoice] = useState<Choice>(imposed ?? VOICE_PROVIDER_IDS[0])
  const [job, setJob] = useState<VoiceJob>(() => missing(settings?.voice)[0] ?? jobs[0] ?? 'listening')
  const [apiKey, setApiKey] = useState('')
  const [server, setServer] = useState({ baseUrl: '', model: '', cleanupModel: '', voice: '' })
  const [step, setStep] = useState<'form' | 'done'>('form')
  const custom = choice === CUSTOM
  const current = settings?.voice[job]
  const stored = current?.provider === CUSTOM ? current : null

  // Changing a server starts from what it is.
  useEffect(() => {
    setServer({ baseUrl: stored?.baseUrl ?? '', model: stored?.model ?? '', cleanupModel: stored?.cleanupModel ?? '', voice: stored?.voice ?? '' })
  }, [job]) // eslint-disable-line react-hooks/exhaustive-deps

  const { reset } = change
  const select = (next: Choice) => {
    setChoice(next)
    // A refusal, like the key it was about, belongs to the other provider.
    setApiKey('')
    reset()
  }

  const urlValid = server.baseUrl === '' || /^https?:\/\//.test(server.baseUrl.trim())
  const rejected = change.error instanceof ApiRequestError && change.error.code === 'stt_key_rejected'
  const submit = () => {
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
      : { kind: 'connect', provider: choice, apiKey: key, takes: imposed ? needs : [] }
    change.mutate(request, {
      onSuccess: (voice) => {
        setApiKey('')
        const left = missing(voice)
        if (left[0]) setJob(left[0])
        else if (action) setStep('done')
        else onOpenChange(false)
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
        <Banner tone="positive">{t('voice.connect.done')}</Banner>
      </FormDialog>
    )
  }

  const left = change.isSuccess ? missing(change.data) : []
  return (
    <FormDialog
      open
      onOpenChange={onOpenChange}
      title={title}
      hint={t(custom ? 'voice.servers.hint' : 'voice.connect.hint')}
      submitLabel={t('voice.connect.submit')}
      busy={change.isPending}
      submitDisabled={custom ? !server.baseUrl.trim() || !urlValid || !server.model.trim() : !apiKey.trim()}
      onSubmit={submit}
    >
      {left.length > 0 ? (
        <Banner tone="caution">{t(custom ? 'voice.connect.left' : 'voice.connect.lacks', { jobs: jobNames(left) })}</Banner>
      ) : null}

      {imposed ? null : (
        <ChoiceList<Choice>
          label={t('voice.connect.provider')}
          wrapHints
          value={choice}
          onChange={select}
          options={[
            ...VOICE_PROVIDER_IDS.map((id) => ({ value: id, label: VOICE_PROVIDERS[id].name, hint: t(`voice.provider.${id}`) })),
            { value: CUSTOM, label: t('voice.provider.custom.title'), hint: t('voice.provider.custom') },
          ]}
        />
      )}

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

      <div className="flex flex-col gap-2">
        <PasswordField
          label={t('voice.connect.key')}
          hint={t(!custom ? 'voice.connect.key.hint' : stored?.secret ? 'voice.connect.key.kept' : 'voice.connect.key.optional')}
          error={rejected ? change.error?.message : undefined}
          value={apiKey}
          // The browser password manager has nothing to save here.
          autoComplete="off"
          onChange={(event) => setApiKey(event.target.value)}
        />
        {custom ? null : (
          <a href={VOICE_PROVIDERS[choice].keyUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 self-start text-sm text-accent hover:underline">
            {t('voice.connect.getKey', { provider: VOICE_PROVIDERS[choice].name })}
            <ExternalLink size={13} aria-hidden />
          </a>
        )}
      </div>

      {change.error && !rejected ? <Banner>{change.error.message}</Banner> : null}
    </FormDialog>
  )
}
