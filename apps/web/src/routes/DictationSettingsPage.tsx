import { useMutation } from '@tanstack/react-query'
import { ChevronRight, KeyRound, Mic, RadioTower, ShieldCheck, Sparkles } from 'lucide-react'
import { useEffect, useState } from 'react'
import { DictationSetupDialog } from '../components/dictation/DictationSetupDialog'
import { Banner, Button, EmptyState, Field, Select } from '../components/ui'
import { SettingsForm, SettingsGroup, SettingsHeader, SettingsRow } from '../components/settings/SettingsKit'
import { ApiRequestError } from '../lib/api'
import { useAppSettings, useUpdateAppSettings } from '../lib/app-settings'
import { dictationProviderOf } from '../lib/dictation-providers'
import { useTranslate } from '../lib/i18n'
import { useSecrets } from '../lib/secrets'
import { useCurrentUser } from '../lib/session'
import { testDictation } from '../lib/stt'

/**
 * Voice dictation through any OpenAI-compatible API.
 *
 * One row and one button: the setup window does the rest, key included. The raw settings (address,
 * models, an existing secret) stay reachable, folded.
 */
export function DictationSettingsPage() {
  const t = useTranslate()
  const { data: me } = useCurrentUser()
  const isAdmin = me?.isAdmin === true
  const { data: settings } = useAppSettings()
  const { data: secretList } = useSecrets(isAdmin)
  const test = useMutation({ mutationFn: testDictation })
  const [settingUp, setSettingUp] = useState(false)

  if (!isAdmin) {
    return (
      <EmptyState
        icon={<ShieldCheck size={22} />}
        title={t('stt.adminOnly.title')}
        description={t('stt.adminOnly.description')}
      />
    )
  }

  const configured = Boolean(settings?.sttBaseUrl && settings.sttModel && settings.sttSecret)
  const secrets = secretList?.secrets ?? []

  return (
    <div className="flex flex-col gap-4">
      <SettingsHeader title={t('stt.section.title')} description={t('stt.section.description')} hint={t('stt.how')} />

      {settings ? (
        <SettingsGroup>
          <SettingsRow
            icon={<Mic size={16} />}
            title={configured ? dictationProviderOf(settings.sttBaseUrl)?.name ?? settings.sttBaseUrl : t('stt.state.off')}
            detail={configured ? settings.sttModel : undefined}
          >
            {configured ? (
              <Button size="sm" variant="ghost" icon={<RadioTower size={14} />} busy={test.isPending} onClick={() => test.mutate()}>
                {t('stt.test.button')}
              </Button>
            ) : null}
            <Button
              size="sm"
              variant={configured ? 'ghost' : 'primary'}
              onClick={() => {
                // A displayed test verdict applies only to the settings it tested.
                test.reset()
                setSettingUp(true)
              }}
            >
              {t(configured ? 'stt.setup.change' : 'stt.setup.open')}
            </Button>
          </SettingsRow>
        </SettingsGroup>
      ) : null}

      {test.error instanceof Error ? <Banner tone="critical">{test.error.message}</Banner> : null}
      {test.data ? (
        <Banner tone="positive">{t(test.data.cleanupTested ? 'stt.test.okCleanup' : 'stt.test.ok')}</Banner>
      ) : null}

      {/* Without any key stored there is nothing to assemble by hand: the setup window is the way in. */}
      {configured || secrets.length > 0 ? (
        <details className="group">
          <summary className="flex cursor-pointer list-none items-center gap-1 px-1 py-1 text-sm text-ink-soft hover:text-ink [&::-webkit-details-marker]:hidden">
            <ChevronRight size={14} className="transition-transform group-open:rotate-90" aria-hidden />
            {t('stt.advanced')}
          </summary>
          <div className="mt-2">
            <AdvancedForm secrets={secrets.map(({ name }) => name)} onSaved={() => test.reset()} />
          </div>
        </details>
      ) : null}

      <DictationSetupDialog open={settingUp} onOpenChange={setSettingUp} />
    </div>
  )
}

function AdvancedForm({ secrets, onSaved }: { secrets: string[]; onSaved: () => void }) {
  const t = useTranslate()
  const { data: settings } = useAppSettings()
  const update = useUpdateAppSettings()
  const [baseUrl, setBaseUrl] = useState('')
  const [model, setModel] = useState('')
  const [secret, setSecret] = useState('')
  const [cleanupModel, setCleanupModel] = useState('')

  const reset = () => {
    if (!settings) return
    setBaseUrl(settings.sttBaseUrl)
    setModel(settings.sttModel)
    setSecret(settings.sttSecret)
    setCleanupModel(settings.sttCleanupModel)
  }
  // Fields follow server values until edited, including those the setup window just wrote.
  useEffect(reset, [settings])

  const urlValid = baseUrl === '' || /^https?:\/\//.test(baseUrl)
  const dirty =
    settings !== undefined &&
    (baseUrl !== settings.sttBaseUrl ||
      model !== settings.sttModel ||
      secret !== settings.sttSecret ||
      cleanupModel !== settings.sttCleanupModel)

  return (
    <SettingsForm
      dirty={dirty}
      busy={update.isPending}
      invalid={!urlValid}
      onSubmit={() =>
        update.mutate(
          { sttBaseUrl: baseUrl, sttModel: model, sttSecret: secret, sttCleanupModel: cleanupModel },
          { onSuccess: onSaved },
        )
      }
      onReset={reset}
      extra={update.isSuccess && !dirty ? <span className="text-xs text-positive">{t('settings.saved')}</span> : null}
    >
      <Field
        label={t('stt.baseUrl.label')}
        hint={t('stt.baseUrl.hint')}
        error={urlValid ? undefined : t('stt.baseUrl.invalid')}
        value={baseUrl}
        spellCheck={false}
        onChange={(event) => setBaseUrl(event.target.value)}
      />
      <Field
        label={t('stt.model.label')}
        value={model}
        spellCheck={false}
        onChange={(event) => setModel(event.target.value)}
      />
      <Select
        label={t('stt.secret.label')}
        value={secret}
        placeholder={t('stt.secret.placeholder')}
        options={secrets.map((name) => ({ value: name, label: name, icon: <KeyRound size={14} /> }))}
        onChange={setSecret}
      />
      <Field
        label={t('stt.cleanupModel.label')}
        hint={t('stt.cleanupModel.hint')}
        icon={<Sparkles size={14} />}
        value={cleanupModel}
        spellCheck={false}
        onChange={(event) => setCleanupModel(event.target.value)}
      />
      {update.error instanceof ApiRequestError ? <Banner tone="critical">{update.error.message}</Banner> : null}
    </SettingsForm>
  )
}
