import { KeyRound, KeySquare, Pencil, Plus, Server, Trash2 } from 'lucide-react'
import { useState } from 'react'
import type { GitCredential } from '@sillage/protocol'
import { GitHubMark } from '../components/board/GitHubMark'
import { Ago } from '../components/settings/Ago'
import { SettingsList } from '../components/settings/SettingsList'
import { Banner, Button, ConfirmDialog, EmptyState, Field, IconButton, RowCause } from '../components/ui'
import { FormDialog, HeaderAction, SettingsGroup, SettingsHeader, SettingsRow, SettingsStack } from '../components/settings/SettingsKit'
import { FeatureSwitch } from '../components/features/FeatureSwitch'
import { refusalOf } from '../lib/api'
import { useAwaitedCount } from '../lib/awaited-count'
import { useCarriedState } from '../lib/carried-state'
import { formatDateTime } from '../lib/dates'
import { useTranslate } from '../lib/i18n'
import { usePhoneLayout } from '../lib/viewport'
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

export function GitCredentialsSettingsPage() {
  const t = useTranslate()
  const phone = usePhoneLayout()
  const query = useGitCredentials()
  const { data } = query
  const [adding, setAdding] = useState(false)
  const credentials = data?.credentials ?? []
  const count = useAwaitedCount('git', data?.credentials.length)

  if (!phone) return (
    <SettingsStack>
      <SettingsHeader title={t('gitCredentials.section.title')} description={t('gitCredentials.section.description')} hint={t('gitCredentials.banner')} count={count}
        primary={credentials.length > 0 ? { icon: <Plus size={16} />, label: t('gitCredentials.create.open'), onSelect: () => setAdding(true) } : null} />
      <FeatureSwitch id="git" />
      <SettingsList query={query} title={t('gitCredentials.existing.title')} failed={t('gitCredentials.loadError')}
        empty={credentials.length === 0 && {
          icon: <KeySquare />, title: t('gitCredentials.empty.title'), text: t('gitCredentials.empty.description'),
          action: <Button size="sm" icon={<Plus size={16} />} onClick={() => setAdding(true)}>{t('gitCredentials.create.open')}</Button>,
        }}>
        {() => credentials.map((credential) => <CredentialRow key={credential.host} credential={credential} />)}
      </SettingsList>
      <AddGitCredentialDialog open={adding} onOpenChange={setAdding} />
    </SettingsStack>
  )

  return (
    <div className="flex flex-col gap-4">
      <SettingsHeader
        title={t('gitCredentials.section.title')}
        description={t('gitCredentials.section.description')}
        hint={t('gitCredentials.banner')}
        action={<HeaderAction icon={<Plus size={15} />} label={t('gitCredentials.create.open')} onClick={() => setAdding(true)} />}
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

/** Adds or replaces the token of one host: from this page, and from the Git feature's setup window. `replacing` is the access of a host that has one: its token alone is asked for. */
export function AddGitCredentialDialog({ open, onOpenChange, onAdded, replacing }: { open: boolean; onOpenChange: (open: boolean) => void; onAdded?: (host: string) => void; replacing?: GitCredential }) {
  const t = useTranslate()
  const phone = usePhoneLayout()
  const putCredential = usePutGitCredential()
  const first = { host: replacing?.host ?? GITHUB_HOST, username: replacing?.username ?? 'x-access-token' }
  const about = replacing?.host ?? 'new'
  const [host, setHost] = useCarriedState(`git.host:${about}`, first.host)
  const [username, setUsername] = useCarriedState(`git.username:${about}`, first.username)
  const [token, setToken] = useCarriedState(`git.token:${about}`, '')

  // A fresh form at every opening.
  const [wasOpen, setWasOpen] = useState(open)
  if (open !== wasOpen) {
    setWasOpen(open)
    if (open) {
      setHost(first.host)
      setUsername(first.username)
      setToken('')
      putCredential.reset()
    }
  }

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={replacing ? t('gitCredentials.replace.title', { host: replacing.host }) : t('gitCredentials.create.title')}
      submitLabel={putCredential.isPending && phone ? t('gitCredentials.create.pending') : t('gitCredentials.create.action')}
      busy={putCredential.isPending}
      submitDisabled={!host.trim() || !username.trim() || !token}
      missing={phone ? null : !host.trim() ? { text: t('gitCredentials.missing.host'), field: 'git-host' } : !username.trim() ? { text: t('gitCredentials.missing.username'), field: 'git-username' } : !token ? { text: t('gitCredentials.missing.token'), field: 'git-token' } : null}
      onSubmit={() => {
        const target = host.trim().toLowerCase()
        putCredential.mutate(
          { host: target, username: username.trim(), token },
          { onSuccess: () => { onOpenChange(false); onAdded?.(target) } },
        )
      }}
    >
      {replacing ? null : <Field
        name="git-host"
        label={t('gitCredentials.host.label')}
        kind="url"
        explain={t('gitCredentials.host.hint')}
        value={host}
        onChange={(event) => setHost(event.target.value)}
        pattern="[A-Za-z0-9.\-]+"
        autoFocus
        required
      />}
      <Field
        name="git-username"
        label={t('gitCredentials.username.label')}
        kind="code"
        explain={t('gitCredentials.username.hint')}
        value={username}
        onChange={(event) => setUsername(event.target.value)}
        required
      />
      <Field
        name="git-token"
        label={t('gitCredentials.token.label')}
        kind="token"
        explain={t('gitCredentials.token.hint')}
        type="password"
        autoFocus={Boolean(replacing)}
        value={token}
        onChange={(event) => setToken(event.target.value)}
        // The browser password manager has nothing to save here.
        autoComplete="off"
        required
      />
      {/* A warning, kept beside the token rather than behind an icon: this is where its scope is decided. */}
      {phone ? <Banner tone="caution">{t('gitCredentials.trustModel')}</Banner> : <RowCause>{t('gitCredentials.trustModel')}</RowCause>}
      {!refusalOf(putCredential.error) ? null : phone ? <Banner>{refusalOf(putCredential.error)}</Banner> : <RowCause live tone="critical">{refusalOf(putCredential.error)}</RowCause>}
    </FormDialog>
  )
}

function CredentialRow({ credential }: { credential: GitCredential }) {
  const t = useTranslate()
  const phone = usePhoneLayout()
  const deleteCredential = useDeleteGitCredential()
  const [confirming, setConfirming] = useState(false)
  const [replacing, setReplacing] = useCarriedState(`git.replacing:${credential.host}`, false)
  const presented = t('gitCredentials.username.value', { username: credential.username })

  return (
    <SettingsRow
      icon={phone ? <KeyRound size={16} /> : credential.host === GITHUB_HOST ? <GitHubMark size={16} /> : <Server size={16} />}
      title={phone ? <span className="truncate font-mono">{credential.host}</span> : credential.host}
      detail={phone ? [presented, t('gitCredentials.updatedAt', { date: formatDateTime(credential.updatedAt) })].join(' · ')
        : <>{presented}, <Ago at={credential.updatedAt}>{(when) => t('settings.changed', { when })}</Ago></>}
    >
      {phone ? null : <IconButton size="sm" label={t('gitCredentials.action.replace')} onClick={() => setReplacing(true)}><Pencil size={16} /></IconButton>}
      <IconButton size={phone ? undefined : 'sm'} label={t('gitCredentials.action.delete')} onClick={() => setConfirming(true)} className={phone ? 'hover:text-critical' : undefined}>
        <Trash2 size={phone ? 15 : 16} />
      </IconButton>
      <AddGitCredentialDialog open={replacing} onOpenChange={setReplacing} replacing={credential} />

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
