import { KeyRound, Plus, Trash2 } from 'lucide-react'
import { useState } from 'react'
import type { GitCredential } from '@sillage/protocol'
import { Banner, Button, ConfirmDialog, EmptyState, Field, IconButton } from '../components/ui'
import { FormDialog, SettingsGroup, SettingsHeader, SettingsRow } from '../components/settings/SettingsKit'
import { FeatureSwitch } from '../components/features/FeatureSwitch'
import { ApiRequestError } from '../lib/api'
import { formatDateTime } from '../lib/dates'
import { useTranslate } from '../lib/i18n'
import {
  GITHUB_HOST,
  useDeleteGitCredential,
  useGitCredentials,
  usePutGitCredential,
} from '../lib/git-credentials'

/**
 * Account git-forge access.
 *
 * Like secrets, tokens cannot be displayed because the API returns none. What matters is the
 * host, presented username and last-write date, useful when a token expires.
 *
 * Per account, unlike instance secrets: everyone sees only their own credentials,
 * administrators included.
 */

const errorOf = (error: unknown): string | null =>
  error instanceof ApiRequestError ? error.message : null

export function GitCredentialsSettingsPage() {
  const t = useTranslate()
  const { data } = useGitCredentials()
  const [adding, setAdding] = useState(false)
  const credentials = data?.credentials ?? []

  return (
    <div className="flex flex-col gap-4">
      <SettingsHeader
        title={t('gitCredentials.section.title')}
        description={t('gitCredentials.section.description')}
        hint={t('gitCredentials.banner')}
        action={<Button size="sm" icon={<Plus size={15} />} onClick={() => setAdding(true)}>{t('gitCredentials.create.open')}</Button>}
      />
      <FeatureSwitch id="git" />

      {credentials.length === 0 ? (
        <EmptyState icon={<KeyRound size={22} />} title={t('gitCredentials.empty.title')} description={t('gitCredentials.empty.description')} />
      ) : (
        <SettingsGroup title={t('gitCredentials.existing.title')} count={credentials.length}>
          {credentials.map((credential) => <CredentialRow key={credential.host} credential={credential} />)}
        </SettingsGroup>
      )}

      <AddGitCredentialDialog open={adding} onOpenChange={setAdding} />
    </div>
  )
}

/** Adds or replaces the token of one host: from this page, and from the Git feature's setup window. */
export function AddGitCredentialDialog({ open, onOpenChange, onAdded }: { open: boolean; onOpenChange: (open: boolean) => void; onAdded?: (host: string) => void }) {
  const t = useTranslate()
  const putCredential = usePutGitCredential()
  const [host, setHost] = useState(GITHUB_HOST)
  const [username, setUsername] = useState('x-access-token')
  const [token, setToken] = useState('')

  // A fresh form at every opening.
  const [wasOpen, setWasOpen] = useState(open)
  if (open !== wasOpen) {
    setWasOpen(open)
    if (open) {
      setHost(GITHUB_HOST)
      setUsername('x-access-token')
      setToken('')
      putCredential.reset()
    }
  }

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t('gitCredentials.create.title')}
      submitLabel={putCredential.isPending ? t('gitCredentials.create.pending') : t('gitCredentials.create.action')}
      busy={putCredential.isPending}
      submitDisabled={!host.trim() || !username.trim() || !token}
      onSubmit={() => {
        const target = host.trim().toLowerCase()
        putCredential.mutate(
          { host: target, username: username.trim(), token },
          { onSuccess: () => { onOpenChange(false); onAdded?.(target) } },
        )
      }}
    >
      <Field
        label={t('gitCredentials.host.label')}
        hint={t('gitCredentials.host.hint')}
        value={host}
        onChange={(event) => setHost(event.target.value)}
        pattern="[A-Za-z0-9.\-]+"
        autoCapitalize="none"
        autoCorrect="off"
        autoFocus
        required
      />
      <Field
        label={t('gitCredentials.username.label')}
        hint={t('gitCredentials.username.hint')}
        value={username}
        onChange={(event) => setUsername(event.target.value)}
        autoCapitalize="none"
        autoCorrect="off"
        required
      />
      <Field
        label={t('gitCredentials.token.label')}
        hint={t('gitCredentials.token.hint')}
        type="password"
        value={token}
        onChange={(event) => setToken(event.target.value)}
        // The browser password manager has nothing to save here.
        autoComplete="off"
        required
      />
      {/* A warning, kept beside the token rather than behind an icon: this is where its scope is decided. */}
      <Banner tone="caution">{t('gitCredentials.trustModel')}</Banner>
      {errorOf(putCredential.error) ? <Banner>{errorOf(putCredential.error)}</Banner> : null}
    </FormDialog>
  )
}

function CredentialRow({ credential }: { credential: GitCredential }) {
  const t = useTranslate()
  const deleteCredential = useDeleteGitCredential()
  const [confirming, setConfirming] = useState(false)

  return (
    <SettingsRow
      icon={<KeyRound size={16} />}
      title={<span className="truncate font-mono">{credential.host}</span>}
      detail={[
        t('gitCredentials.username.value', { username: credential.username }),
        t('gitCredentials.updatedAt', { date: formatDateTime(credential.updatedAt) }),
      ].join(' · ')}
    >
      <IconButton label={t('gitCredentials.action.delete')} onClick={() => setConfirming(true)} className="hover:text-critical">
        <Trash2 size={15} />
      </IconButton>

      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title={t('gitCredentials.delete.title', { host: credential.host })}
        confirmLabel={t('gitCredentials.delete.confirm')}
        tone="critical"
        busy={deleteCredential.isPending}
        onConfirm={() => deleteCredential.mutate(credential.host)}
      >
        {t('gitCredentials.delete.body')}
      </ConfirmDialog>
    </SettingsRow>
  )
}
