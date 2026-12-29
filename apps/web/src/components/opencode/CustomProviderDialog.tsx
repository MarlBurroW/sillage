import { Radar } from 'lucide-react'
import { useId, useState } from 'react'
import { OPENCODE_CUSTOM_KINDS, OPENCODE_RUNTIME_KINDS, type OpencodeCustomKind, type OpencodeCustomProviderDto } from '@sillage/protocol'
import { refusalOf } from '../../lib/api'
import { useTranslate } from '../../lib/i18n'
import { providerIdFrom, useProbeOpencodeEndpoint, useSaveOpencodeCustomProvider } from '../../lib/opencode-providers'
import { fieldAttributes } from '../../lib/field-kind'
import { usePhoneLayout } from '../../lib/viewport'
import { FormDialog } from '../settings/SettingsKit'
import { Banner, Button, Field, FieldLabel, PasswordField, RowCause, Select, TextArea, inputClass, cx } from '../ui'

/** Where each kind usually listens, as a model for the address to type. */
const ADDRESS_EXAMPLES: Record<OpencodeCustomKind, string> = {
  openai: 'https://llm.example.com/v1',
  anthropic: 'https://llm.example.com/v1',
  ollama: 'http://192.168.1.20:11434/v1',
  lmstudio: 'http://192.168.1.20:1234/v1',
  vllm: 'http://192.168.1.20:8000/v1',
}

/** Product names, the same in every language. */
export const CUSTOM_KIND_NAMES: Record<OpencodeCustomKind, string> = {
  openai: 'OpenAI',
  anthropic: 'Anthropic',
  ollama: 'Ollama',
  lmstudio: 'LM Studio',
  vllm: 'vLLM',
}

const isRuntime = (kind: OpencodeCustomKind) => OPENCODE_RUNTIME_KINDS.includes(kind)
const linesOf = (text: string) => [...new Set(text.split('\n').map((line) => line.trim()).filter(Boolean))]

/**
 * Declares an endpoint of the user's own for OpenCode, or edits one. A server speaking OpenAI's
 * or Anthropic's API gets a name and its models, which the endpoint can list itself; a runtime
 * (Ollama, LM Studio, vLLM) on another machine only needs its address, OpenCode finds the models.
 */
export function CustomProviderDialog({ open, onClose, editing, taken }: {
  open: boolean
  onClose: () => void
  /** The entry to edit; null to add one. Its kind and ID stay: models are named after the ID. */
  editing: OpencodeCustomProviderDto | null
  /** IDs already declared: a runtime has one entry, a name must give a new ID. */
  taken: string[]
}) {
  const t = useTranslate()
  const save = useSaveOpencodeCustomProvider()
  const probe = useProbeOpencodeEndpoint()
  const phone = usePhoneLayout()
  const modelsId = useId()
  const kinds = OPENCODE_CUSTOM_KINDS.filter((kind) => !isRuntime(kind) || !taken.includes(kind))
  const [kind, setKind] = useState<OpencodeCustomKind>(editing?.kind ?? 'openai')
  const [name, setName] = useState(editing?.name ?? '')
  const [baseUrl, setBaseUrl] = useState(editing?.baseUrl ?? '')
  const [key, setKey] = useState('')
  const [models, setModels] = useState(editing?.models.join('\n') ?? '')

  const runtime = isRuntime(kind)
  const id = editing?.id ?? (runtime ? kind : providerIdFrom(name))
  const address = baseUrl.trim()
  const addressValid = /^https?:\/\/\S+$/.test(address)
  const duplicate = !editing && !runtime && id !== '' && (taken.includes(id) || (OPENCODE_RUNTIME_KINDS as readonly string[]).includes(id))
  const ready = addressValid && (runtime || (id !== '' && !duplicate && linesOf(models).length > 0))

  const detect = () => probe.mutate({ kind, baseUrl: address, ...(key.trim() ? { key: key.trim() } : {}) }, {
    // Found models join those already typed: a list pruned by hand is not thrown away.
    onSuccess: (found) => { if (!runtime) setModels(linesOf(`${models}\n${found.models.join('\n')}`).join('\n')) },
  })
  const submit = () => save.mutate({
    provider: { id, name: runtime ? CUSTOM_KIND_NAMES[kind] : name.trim(), kind, baseUrl: address, models: runtime ? [] : linesOf(models) },
    ...(key.trim() ? { key: key.trim() } : {}),
  }, { onSuccess: onClose })

  const failure = refusalOf(probe.error) ?? refusalOf(save.error)
  const found = probe.data
    ? t(probe.data.models.length === 1 ? 'opencodeProviders.custom.models.found.one' : 'opencodeProviders.custom.models.found.other', { count: probe.data.models.length })
    : t(runtime ? 'opencodeProviders.custom.models.runtime' : 'opencodeProviders.custom.models.hint')

  return (
    <FormDialog
      open={open}
      onOpenChange={(next) => { if (!next) onClose() }}
      title={editing ? t('opencodeProviders.custom.edit.title', { name: editing.name }) : t('opencodeProviders.custom.add.title')}
      hint={t('opencodeProviders.custom.dialog.hint')}
      submitLabel={t(editing ? 'common.save' : 'opencodeProviders.custom.add.action')}
      busy={save.isPending}
      submitDisabled={!ready}
      missing={phone || ready ? null : !runtime && !id ? { text: t('opencodeProviders.custom.missing.name') }
        : !addressValid ? { text: t('opencodeProviders.custom.missing.address') }
          : !runtime && !duplicate ? { text: t('opencodeProviders.custom.missing.models') } : null}
      onSubmit={submit}
    >
      {editing ? null : (
        <Select
          label={t('opencodeProviders.custom.kind.label')}
          value={kind}
          onChange={(next) => { setKind(next); probe.reset() }}
          options={kinds.map((entry) => ({
            value: entry,
            label: isRuntime(entry) ? CUSTOM_KIND_NAMES[entry] : t('opencodeProviders.custom.kind.compatible', { api: CUSTOM_KIND_NAMES[entry] }),
            hint: t(isRuntime(entry) ? 'opencodeProviders.custom.kind.runtime.hint' : 'opencodeProviders.custom.kind.compatible.hint'),
          }))}
        />
      )}
      {runtime ? null : (
        <Field
          label={t('opencodeProviders.custom.name.label')}
          // The ID prefixes every model of the provider: shown once a name gives one.
          hint={id ? t('opencodeProviders.custom.name.hint', { id }) : undefined}
          error={duplicate ? t('opencodeProviders.custom.name.taken') : undefined}
          value={name}
          onChange={(event) => setName(event.target.value)}
          maxLength={60}
          autoFocus={!editing}
          required
        />
      )}
      <Field
        label={t('opencodeProviders.custom.address.label')}
        kind="url"
        error={address !== '' && !addressValid ? t('opencodeProviders.custom.address.invalid') : undefined}
        value={baseUrl}
        onChange={(event) => { setBaseUrl(event.target.value); probe.reset() }}
        placeholder={ADDRESS_EXAMPLES[kind]}
        required
      />
      <PasswordField
        label={t('opencodeProviders.custom.key.label')}
        explain={t(editing ? 'opencodeProviders.custom.key.hint.edit' : 'opencodeProviders.custom.key.hint')}
        value={key}
        onChange={(event) => setKey(event.target.value)}
        autoComplete="off"
      />
      {phone ? <div className="flex flex-col gap-1.5">
        <div className="flex items-center gap-2">
          {runtime
            ? <span className="text-sm font-medium text-ink-soft">{t('opencodeProviders.custom.models.label')}</span>
            : <label htmlFor={modelsId} className="text-sm font-medium text-ink-soft">{t('opencodeProviders.custom.models.label')}</label>}
          <Button type="button" size="sm" variant="secondary" className="ml-auto" icon={<Radar size={14} />}
            busy={probe.isPending} disabled={!addressValid} onClick={detect}>
            {t('opencodeProviders.custom.models.detect')}
          </Button>
        </div>
        {runtime ? null : (
          <textarea
            {...fieldAttributes('code')}
            id={modelsId}
            rows={4}
            value={models}
            onChange={(event) => setModels(event.target.value)}
            placeholder={t('opencodeProviders.custom.models.placeholder')}
            className={cx(inputClass, 'resize-y py-2 font-mono text-xs')}
          />
        )}
        <p role="status" className="text-xs text-ink-faint">{found}</p>
      </div> : (
        <div>
          <FieldLabel htmlFor={runtime ? undefined : modelsId} action={(
            <Button type="button" size="low" variant="secondary" icon={<Radar size={14} />} busy={probe.isPending} disabled={!addressValid} onClick={detect}>
              {t('opencodeProviders.custom.models.detect')}
            </Button>
          )}>{t('opencodeProviders.custom.models.label')}</FieldLabel>
          {runtime ? null : <TextArea code id={modelsId} rows={4} value={models} onChange={(event) => setModels(event.target.value)} placeholder={t('opencodeProviders.custom.models.placeholder')} aria-describedby={`${modelsId}-found`} />}
          <p role="status" id={`${modelsId}-found`} className={runtime ? 'text-xs text-ink-faint' : 'mt-1.5 text-xs text-ink-faint'}>{found}</p>
        </div>
      )}
      {!failure ? null : phone ? <Banner>{failure}</Banner> : <RowCause live tone="critical">{failure}</RowCause>}
    </FormDialog>
  )
}
