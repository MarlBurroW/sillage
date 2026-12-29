import { KeyRound, Pencil, Plus, ShieldCheck, Trash2 } from 'lucide-react'
import { useId, useState } from 'react'
import type { Secret } from '@sillage/protocol'
import { AdminOnly } from '../components/settings/AdminOnly'
import { Ago } from '../components/settings/Ago'
import { CopyKey, Banner, Button, ConfirmDialog, EmptyState, Field, FieldLabel, IconButton, ListCard, PageState, RowCause, ValueInput } from '../components/ui'
import { FormDialog, HeaderAction, SettingsGroup, SettingsHeader, SettingsRow } from '../components/settings/SettingsKit'
import { refusalOf } from '../lib/api'
import { useAwaitedCount } from '../lib/awaited-count'
import { useCarriedState } from '../lib/carried-state'
import { formatDateTime } from '../lib/dates'
import { useTranslate } from '../lib/i18n'
import { useDeleteSecret, usePutSecret, useSecretUsers, useSecrets } from '../lib/secrets'
import { useCurrentUser } from '../lib/session'
import { usePhoneLayout } from '../lib/viewport'

/**
 * Secret store.
 *
 * The API returns no values, so none can be displayed. Show what remains meaningful: name,
 * last-write date and dependent MCP servers. Dependencies make deletion an informed decision
 * rather than a gamble.
 */

export function SecretsSettingsPage() {
  const t = useTranslate()
  const { data: me } = useCurrentUser()
  const isAdmin = me?.isAdmin === true
  const phone = usePhoneLayout()
  const query = useSecrets(isAdmin)
  const { data } = query
  const count = useAwaitedCount('secrets', data?.secrets.length)

  const putSecret = usePutSecret()
  const [adding, setAdding] = useState(false)
  const [name, setName] = useState('')
  const [value, setValue] = useState('')
  const valueId = useId()

  if (!isAdmin) {
    return phone ? <EmptyState icon={<ShieldCheck size={22} />} title={t('secrets.adminOnly.title')} description={t('secrets.adminOnly.description')} />
      : <AdminOnly page={t('secrets.section.title')} text={t('secrets.adminOnly.description')} />
  }

  // Nothing of a secret stays in the page once it is sent, or given up.
  const close = () => {
    setAdding(false)
    setName('')
    setValue('')
    putSecret.reset()
  }

  const secrets = data?.secrets ?? []
  // « Replace » is on its line: under the same name, this window would do it without a word.
  const exists = !phone && !putSecret.isPending && secrets.some((secret) => secret.name === name.trim())
  const dialog = (
    <FormDialog
      open={adding}
      onOpenChange={close}
      title={t('secrets.create.title')}
      // Said where the value is typed, not on the page: a secret is never read back.
      hint={t('secrets.writeOnly')}
      submitLabel={putSecret.isPending && phone ? t('secrets.create.pending') : t('secrets.create.action')}
      busy={putSecret.isPending}
      submitDisabled={!name.trim() || !value || exists}
      missing={phone || exists ? null : !name.trim() ? { text: t('secrets.missing.name'), field: 'secret-name' } : !value ? { text: t('secrets.missing.value'), field: valueId } : null}
      onSubmit={() => putSecret.mutate({ name: name.trim(), value }, { onSuccess: close })}
    >
      <Field
        name="secret-name"
        label={t('secrets.name.label')}
        kind="code"
        explain={t('secrets.name.hint')}
        error={exists ? t('secrets.name.taken') : undefined}
        value={name}
        onChange={(event) => setName(event.target.value)}
        pattern="[A-Za-z0-9_]+"
        autoFocus
        required
      />
      {phone ? (
        <div className="flex flex-col gap-1.5">
          <label htmlFor={valueId} className="text-sm font-medium text-ink-soft">{t('secrets.value.label')}</label>
          <ValueInput id={valueId} hidden value={value} onValue={setValue} aria-describedby={`${valueId}-hint`} enterKeyHint="done" required />
          <p id={`${valueId}-hint`} className="text-xs text-ink-faint">{t('secrets.value.hint')}</p>
        </div>
      ) : (
        <div>
          <FieldLabel htmlFor={valueId} hint={t('secrets.value.hint')}>{t('secrets.value.label')}</FieldLabel>
          <ValueInput id={valueId} hidden value={value} onValue={setValue} className="w-full" required />
        </div>
      )}
      {!refusalOf(putSecret.error) ? null : phone ? <Banner>{refusalOf(putSecret.error)}</Banner> : <RowCause live tone="critical">{refusalOf(putSecret.error)}</RowCause>}
    </FormDialog>
  )

  if (!phone) return (
    <>
      <SettingsHeader title={t('secrets.section.title')} description={t('secrets.section.description')} hint={t('secrets.banner')} count={count}
        primary={secrets.length > 0 ? { icon: <Plus size={16} />, label: t('secrets.create.open'), onSelect: () => setAdding(true) } : null} />
      <PageState query={query} tall failed={t('secrets.loadError')} icon={<KeyRound size={22} />}
        empty={secrets.length === 0 && {
          title: t('secrets.empty.title'), text: t('secrets.empty.description'),
          action: <Button size="sm" icon={<Plus size={16} />} onClick={() => setAdding(true)}>{t('secrets.create.open')}</Button>,
        }}>
        <ListCard aria-label={t('secrets.existing.title')}>{secrets.map((secret) => <SecretRow key={secret.name} secret={secret} />)}</ListCard>
      </PageState>
      {dialog}
    </>
  )

  return (
    <div className="flex flex-col gap-4">
      <SettingsHeader
        title={t('secrets.section.title')}
        description={t('secrets.section.description')}
        hint={t('secrets.banner')}
        action={<HeaderAction icon={<Plus size={15} />} label={t('secrets.create.open')} onClick={() => setAdding(true)} />}
      />

      {secrets.length === 0 ? (
        <EmptyState icon={<KeyRound size={22} />} title={t('secrets.empty.title')} description={t('secrets.empty.description')} />
      ) : (
        <SettingsGroup title={t('secrets.existing.title')} count={secrets.length}>
          {secrets.map((secret) => <SecretRow key={secret.name} secret={secret} />)}
        </SettingsGroup>
      )}

      {dialog}
    </div>
  )
}

function SecretRow({ secret }: { secret: Secret }) {
  const t = useTranslate()
  const phone = usePhoneLayout()
  const deleteSecret = useDeleteSecret()
  const [confirming, setConfirming] = useState(false)
  const [replacing, setReplacing] = useCarriedState(`secret.replacing:${secret.name}`, false)
  const usedBy = useSecretUsers()(secret)
  // Usage sites make deletion decidable: without them, deleting is a bet that no MCP server
  // depends on the secret.
  const users = usedBy.length > 0 ? t('secrets.usedBy', { servers: usedBy.join(', ') }) : t('secrets.usedBy.none')

  return (
    <SettingsRow
      icon={<KeyRound size={16} />}
      title={<span className="truncate font-mono">{secret.name}</span>}
      detail={phone ? [users, t('secrets.updatedAt', { date: formatDateTime(secret.updatedAt) })].join(' · ')
        : <>{users}, <Ago at={secret.updatedAt}>{(when) => t('settings.changed', { when })}</Ago></>}
    >
      {phone ? null : <>
        <CopyKey text={`{{secret.${secret.name}}}`} label={t('secrets.action.copy')} failed={t('code.copy.failed')} />
        <IconButton size="sm" label={t('secrets.action.replace')} onClick={() => setReplacing(true)}><Pencil size={16} /></IconButton>
      </>}
      <IconButton size={phone ? undefined : 'sm'} label={t('secrets.action.delete')} onClick={() => setConfirming(true)} className={phone ? 'hover:text-critical' : undefined}>
        <Trash2 size={phone ? 15 : 16} />
      </IconButton>

      {replacing ? <ReplaceDialog name={secret.name} onClose={() => setReplacing(false)} /> : null}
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

/** Its value alone, typed whole again. Mounted per opening: nothing of it stays once it is closed. */
function ReplaceDialog({ name, onClose }: { name: string; onClose: () => void }) {
  const t = useTranslate()
  const put = usePutSecret()
  const id = useId()
  const [value, setValue] = useCarriedState(`secret.value:${name}`, '')
  return (
    <FormDialog open width="question" onOpenChange={onClose} title={t('secrets.replace.title', { name })} hint={t('secrets.writeOnly')} submitLabel={t('secrets.action.replace')} busy={put.isPending}
      missing={value ? null : { text: t('secrets.missing.value') }} onSubmit={() => put.mutate({ name, value }, { onSuccess: onClose })}>
      <div>
        <FieldLabel htmlFor={id} hint={t('secrets.value.hint')}>{t('secrets.replace.value')}</FieldLabel>
        <ValueInput id={id} hidden value={value} onValue={setValue} className="w-full" autoFocus required />
      </div>
      {refusalOf(put.error) ? <RowCause live tone="critical">{refusalOf(put.error)}</RowCause> : null}
    </FormDialog>
  )
}
