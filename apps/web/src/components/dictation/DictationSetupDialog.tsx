import { ExternalLink } from 'lucide-react'
import { useEffect, useState } from 'react'
import { ApiRequestError } from '../../lib/api'
import { DICTATION_PROVIDERS } from '../../lib/dictation-providers'
import { useTranslate } from '../../lib/i18n'
import { useCurrentUser } from '../../lib/session'
import { useSetupDictation } from '../../lib/stt'
import { FormDialog } from '../settings/SettingsKit'
import { Banner, Button, ConfirmDialog, Field, PasswordField, Segmented } from '../ui'

const OTHER = 'other'

/**
 * Dictation in three steps: pick a provider, paste its key, turn on. Opens from the microphone
 * itself, so nobody has to find the settings or the secret store first. The provider is an
 * instance setting: other accounts are told whom to ask.
 */
export function DictationSetupDialog({ open, onOpenChange, onDictate }: {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Offered once it works, where there is a message to dictate. */
  onDictate?: () => void
}) {
  const t = useTranslate()
  const { data: me } = useCurrentUser()
  const setup = useSetupDictation()
  const [choice, setChoice] = useState(DICTATION_PROVIDERS[0]!.id)
  const [custom, setCustom] = useState({ baseUrl: '', model: '', cleanupModel: '' })
  const [apiKey, setApiKey] = useState('')

  // A pasted key must not outlive the window that asked for it.
  const { reset } = setup
  useEffect(() => {
    if (open) return
    setApiKey('')
    reset()
  }, [open, reset])

  if (me?.isAdmin !== true) {
    return (
      <ConfirmDialog
        open={open}
        onOpenChange={onOpenChange}
        title={t('composer.dictate.unconfigured.title')}
        confirmLabel={t('common.close')}
        onConfirm={() => onOpenChange(false)}
        showCancel={false}
      >
        <p>{t('composer.dictate.unconfigured.body')}</p>
      </ConfirmDialog>
    )
  }

  const provider = DICTATION_PROVIDERS.find((entry) => entry.id === choice)
  const target = provider ?? custom
  const urlValid = target.baseUrl === '' || /^https?:\/\//.test(target.baseUrl.trim())
  const rejected = setup.error instanceof ApiRequestError && setup.error.code === 'stt_key_rejected'

  if (setup.data) {
    return (
      <FormDialog
        open={open}
        onOpenChange={onOpenChange}
        title={t('stt.setup.title')}
        footer={
          <div className="flex justify-end gap-2 border-t border-line px-5 py-3">
            <Button size="sm" variant={onDictate ? 'ghost' : 'primary'} onClick={() => onOpenChange(false)}>{t('common.close')}</Button>
            {onDictate ? (
              <Button size="sm" autoFocus onClick={() => { onOpenChange(false); onDictate() }}>{t('stt.setup.dictate')}</Button>
            ) : null}
          </div>
        }
      >
        <Banner tone="positive">{t(setup.data.cleanup === 'failed' ? 'stt.setup.doneNoCleanup' : 'stt.setup.done')}</Banner>
      </FormDialog>
    )
  }

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t('stt.setup.title')}
      hint={t('stt.how')}
      submitLabel={t('stt.setup.submit')}
      busy={setup.isPending}
      submitDisabled={!apiKey.trim() || !target.baseUrl.trim() || !urlValid || !target.model.trim()}
      onSubmit={() => setup.mutate({
        baseUrl: target.baseUrl.trim(),
        model: target.model.trim(),
        cleanupModel: target.cleanupModel.trim(),
        apiKey: apiKey.trim(),
      })}
    >
      <Segmented
        fill
        label={t('stt.provider.title')}
        value={choice}
        onChange={(next) => {
          setChoice(next)
          // A refusal was about the other provider.
          reset()
        }}
        options={[...DICTATION_PROVIDERS.map(({ id, name }) => ({ value: id, label: name, text: name })), { value: OTHER, label: t('stt.setup.other'), text: t('stt.setup.other') }]}
      />

      {provider ? null : <>
        <Field
          label={t('stt.baseUrl.label')}
          error={urlValid ? undefined : t('stt.baseUrl.invalid')}
          value={custom.baseUrl}
          spellCheck={false}
          autoCapitalize="none"
          placeholder="https://api.example.com/v1"
          onChange={(event) => setCustom({ ...custom, baseUrl: event.target.value })}
        />
        <Field
          label={t('stt.model.label')}
          value={custom.model}
          spellCheck={false}
          autoCapitalize="none"
          placeholder="whisper-1"
          onChange={(event) => setCustom({ ...custom, model: event.target.value })}
        />
      </>}

      <div className="flex flex-col gap-2">
        <PasswordField
          label={t('stt.secret.label')}
          hint={t('stt.setup.keyHint')}
          error={rejected ? setup.error?.message : undefined}
          value={apiKey}
          // The browser password manager has nothing to save here.
          autoComplete="off"
          onChange={(event) => setApiKey(event.target.value)}
        />
        {provider ? (
          <a href={provider.keyUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 self-start text-sm text-accent hover:underline">
            {t('stt.setup.getKey', { provider: provider.name })}
            <ExternalLink size={13} aria-hidden />
          </a>
        ) : null}
      </div>

      {setup.error && !rejected ? <Banner>{setup.error.message}</Banner> : null}
    </FormDialog>
  )
}
