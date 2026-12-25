import { KeyRound, Plus, ShieldCheck, Trash2 } from 'lucide-react'
import { useId, useState } from 'react'
import { voiceSecrets, type Secret } from '@sillage/protocol'
import { Banner, Button, ConfirmDialog, EmptyState, Field, IconButton, ValueInput } from '../components/ui'
import { FormDialog, SettingsGroup, SettingsHeader, SettingsRow } from '../components/settings/SettingsKit'
import { ApiRequestError } from '../lib/api'
import { useAppSettings } from '../lib/app-settings'
import { formatDateTime } from '../lib/dates'
import { useTranslate } from '../lib/i18n'
import { useDeleteSecret, usePutSecret, useSecrets } from '../lib/secrets'
import { useCurrentUser } from '../lib/session'

/**
 * Secret store.
 *
 * The API returns no values, so none can be displayed. Show what remains meaningful: name,
 * last-write date and dependent MCP servers. Dependencies make deletion an informed decision
 * rather than a gamble.
 */

const errorOf = (error: unknown): string | null =>
  error instanceof ApiRequestError ? error.message : null

export function SecretsSettingsPage() {
  const t = useTranslate()
  const { data: me } = useCurrentUser()
  const isAdmin = me?.isAdmin === true
  const { data } = useSecrets(isAdmin)

  const putSecret = usePutSecret()
  const [adding, setAdding] = useState(false)
  const [name, setName] = useState('')
  const [value, setValue] = useState('')
  const valueId = useId()

  if (!isAdmin) {
    return (
      <EmptyState
        icon={<ShieldCheck size={22} />}
        title={t('secrets.adminOnly.title')}
        description={t('secrets.adminOnly.description')}
      />
    )
  }

  // Nothing of a secret stays in the page once it is sent, or given up.
  const close = () => {
    setAdding(false)
    setName('')
    setValue('')
    putSecret.reset()
  }

  const secrets = data?.secrets ?? []

  return (
    <div className="flex flex-col gap-4">
      <SettingsHeader
        title={t('secrets.section.title')}
        description={t('secrets.section.description')}
        hint={t('secrets.banner')}
        action={<Button size="sm" icon={<Plus size={15} />} onClick={() => setAdding(true)}>{t('secrets.create.open')}</Button>}
      />

      {secrets.length === 0 ? (
        <EmptyState icon={<KeyRound size={22} />} title={t('secrets.empty.title')} description={t('secrets.empty.description')} />
      ) : (
        <SettingsGroup title={t('secrets.existing.title')} count={secrets.length}>
          {secrets.map((secret) => <SecretRow key={secret.name} secret={secret} />)}
        </SettingsGroup>
      )}

      <FormDialog
        open={adding}
        onOpenChange={close}
        title={t('secrets.create.title')}
        // Said where the value is typed, not on the page: a secret is never read back.
        hint={t('secrets.writeOnly')}
        submitLabel={putSecret.isPending ? t('secrets.create.pending') : t('secrets.create.action')}
        busy={putSecret.isPending}
        submitDisabled={!name.trim() || !value}
        onSubmit={() => putSecret.mutate({ name: name.trim(), value }, { onSuccess: close })}
      >
        <Field
          label={t('secrets.name.label')}
          hint={t('secrets.name.hint')}
          value={name}
          onChange={(event) => setName(event.target.value)}
          pattern="[A-Za-z0-9_]+"
          autoCapitalize="none"
          autoCorrect="off"
          autoFocus
          required
        />
        <div className="flex flex-col gap-1.5">
          <label htmlFor={valueId} className="text-sm font-medium text-ink-soft">{t('secrets.value.label')}</label>
          <ValueInput id={valueId} hidden value={value} onValue={setValue} aria-describedby={`${valueId}-hint`} required />
          <p id={`${valueId}-hint`} className="text-xs text-ink-faint">{t('secrets.value.hint')}</p>
        </div>
        {errorOf(putSecret.error) ? <Banner>{errorOf(putSecret.error)}</Banner> : null}
      </FormDialog>
    </div>
  )
}

function SecretRow({ secret }: { secret: Secret }) {
  const t = useTranslate()
  const deleteSecret = useDeleteSecret()
  const [confirming, setConfirming] = useState(false)
  const { data: settings } = useAppSettings()
  // Voice is not an MCP server, but deleting its key silences it just as surely.
  const usedBy = [...secret.usedBy, ...(settings && voiceSecrets(settings.voice).includes(secret.name) ? [t('settings.section.voice')] : [])]

  return (
    <SettingsRow
      icon={<KeyRound size={16} />}
      title={<span className="truncate font-mono">{secret.name}</span>}
      // Usage sites make deletion decidable: without them, deleting is a bet that no MCP server
      // depends on the secret.
      detail={[
        usedBy.length > 0 ? t('secrets.usedBy', { servers: usedBy.join(', ') }) : t('secrets.usedBy.none'),
        t('secrets.updatedAt', { date: formatDateTime(secret.updatedAt) }),
      ].join(' · ')}
    >
      <IconButton label={t('secrets.action.delete')} onClick={() => setConfirming(true)} className="hover:text-critical">
        <Trash2 size={15} />
      </IconButton>

      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title={t('secrets.delete.title', { name: secret.name })}
        confirmLabel={t('secrets.delete.confirm')}
        tone="critical"
        busy={deleteSecret.isPending}
        onConfirm={() => deleteSecret.mutate(secret.name)}
      >
        {t('secrets.delete.body')}
      </ConfirmDialog>
    </SettingsRow>
  )
}
