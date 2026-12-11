import { ExternalLink, IdCard, KeyRound, LogOut, Pencil, Plus, Trash2 } from 'lucide-react'
import { useEffect, useState, type FormEvent } from 'react'
import type { AntigravityAccount, AntigravityAuthMethod } from '@sillage/protocol'
import { Badge, Banner, Button, ConfirmDialog, EmptyState, Field, IconButton, cx } from '../components/ui'
import { FormDialog, SettingsGroup, SettingsHeader, SettingsRow } from '../components/settings/SettingsKit'
import { ApiRequestError } from '../lib/api'
import { formatDateTime } from '../lib/dates'
import { useTranslate } from '../lib/i18n'
import {
  useAntigravityCallback,
  useAntigravityAccounts,
  useAntigravityLoginStatus,
  useCreateAntigravityAccount,
  useDeleteAntigravityAccount,
  useRenameAntigravityAccount,
  useStartAntigravityLogin,
  useStopAntigravityLogin,
} from '../lib/antigravity-accounts'

/**
 * Native Google authentication in separate homes. A remote browser can relay its
 * loopback callback through the owning Sillage account without exposing tokens.
 */

const errorOf = (error: unknown): string | null =>
  error instanceof ApiRequestError ? error.message : null

/** Sign-in, in its dialog or in onboarding: the method form while signed out, the callback while waiting, sign-out once ready. */
export function LoginControls({ account, bare = false }: { account: AntigravityAccount; /** Inside a dialog: no rule above. */ bare?: boolean }) {
  const t = useTranslate()
  const { data: status } = useAntigravityLoginStatus(account.id, account.status === 'pending')
  const start = useStartAntigravityLogin(account.id)
  const stop = useStopAntigravityLogin(account.id)
  const callback = useAntigravityCallback(account.id)
  const [method, setMethod] = useState<AntigravityAuthMethod>('oauth-personal')
  const [apiKey, setApiKey] = useState('')
  const [project, setProject] = useState('')
  const [location, setLocation] = useState('global')
  const [callbackUrl, setCallbackUrl] = useState('')
  const failure = errorOf(start.error) ?? errorOf(stop.error) ?? errorOf(callback.error) ?? (status?.state === 'failed' ? status.error : null)
  const submit = (event: FormEvent) => {
    event.preventDefault()
    start.mutate({ method, ...(apiKey ? { apiKey } : {}), ...(project ? { project, location } : {}) }, { onSuccess: () => setApiKey('') })
  }
  const pending = status?.state === 'pending'
  return <div className={cx('flex flex-col gap-3', !bare && 'border-t border-line pt-3')}>
    {failure ? <Banner>{failure}</Banner> : null}
    {pending ? <>
      <p className="text-sm text-ink-soft">{t('antigravityAccounts.oauth.waiting')}</p>
      {status.verificationUrl ? <>
        <a href={status.verificationUrl} target="_blank" rel="noreferrer" className="inline-flex min-h-11 items-center gap-2 text-sm text-accent underline">
          {t('antigravityAccounts.oauth.open')} <ExternalLink size={14} />
        </a>
        <form className="flex flex-col gap-3" onSubmit={(event) => { event.preventDefault(); callback.mutate(callbackUrl, { onSuccess: () => setCallbackUrl('') }) }}>
          <Field label={t('antigravityAccounts.callback.label')} hint={t('antigravityAccounts.callback.hint')} value={callbackUrl} onChange={(event) => setCallbackUrl(event.target.value)} type="password" autoComplete="off" required />
          <Button type="submit" size="sm" disabled={callback.isPending || !callbackUrl}>{t('antigravityAccounts.callback.action')}</Button>
        </form>
      </> : null}
      <Button size="sm" variant="ghost" disabled={stop.isPending} onClick={() => stop.mutate()}>{t('common.cancel')}</Button>
    </> : account.status === 'ready' ? <Button size="sm" variant="ghost" icon={<LogOut size={15} />} disabled={stop.isPending} onClick={() => stop.mutate()}>{t('antigravityAccounts.action.logout')}</Button> : <form onSubmit={submit} className="flex flex-col gap-3">
      <label className="flex flex-col gap-1 text-sm">{t('antigravityAccounts.method')}
        <select className="min-h-11 rounded-md border border-line bg-surface px-3" value={method} onChange={(event) => { setMethod(event.target.value as AntigravityAuthMethod); setApiKey('') }}>
          <option value="oauth-personal">{t('antigravityAccounts.method.personal')}</option>
          <option value="oauth-business">{t('antigravityAccounts.method.business')}</option>
          <option value="gemini-api-key">{t('antigravityAccounts.method.key')}</option>
          <option value="agent-platform">{t('antigravityAccounts.method.platform')}</option>
        </select>
      </label>
      {method === 'gemini-api-key' || method === 'agent-platform' ? <Field label={t('antigravityAccounts.apiKey.label')} hint={t(method === 'agent-platform' ? 'antigravityAccounts.adc.hint' : 'antigravityAccounts.apiKey.hint')} type="password" value={apiKey} onChange={(event) => setApiKey(event.target.value)} autoComplete="off" required={method === 'gemini-api-key'} /> : null}
      {method === 'oauth-business' || (method === 'agent-platform' && !apiKey) ? <>
        <Field label={t('antigravityAccounts.project')} value={project} onChange={(event) => setProject(event.target.value)} required />
        <Field label={t('antigravityAccounts.location')} value={location} onChange={(event) => setLocation(event.target.value)} required />
      </> : null}
      <Button type="submit" size="sm" icon={<KeyRound size={15} />} disabled={start.isPending}>{t(start.isPending ? 'antigravityAccounts.apiKey.pending' : 'antigravityAccounts.apiKey.action')}</Button>
    </form>}
  </div>
}

export function AntigravityAccountsSettingsPage() {
  const t = useTranslate()
  const { data } = useAntigravityAccounts()
  const create = useCreateAntigravityAccount()
  const [adding, setAdding] = useState(false)
  const [label, setLabel] = useState('')
  // A new account goes straight to its sign-in: an account without one is of no use yet.
  const [signingIn, setSigningIn] = useState<string | null>(null)

  const accounts = data?.accounts ?? []
  const signingInAccount = accounts.find((account) => account.id === signingIn) ?? null

  const openForm = () => {
    setLabel('')
    create.reset()
    setAdding(true)
  }

  return (
    <div className="flex flex-col gap-4">
      <SettingsHeader
        title={t('antigravityAccounts.section.title')}
        description={t('antigravityAccounts.section.description')}
        hint={t('antigravityAccounts.banner')}
        action={<Button size="sm" icon={<Plus size={15} />} onClick={openForm}>{t('antigravityAccounts.create.open')}</Button>}
      />

      {accounts.length === 0 ? (
        <EmptyState icon={<IdCard size={22} />} title={t('antigravityAccounts.empty.title')} description={t('antigravityAccounts.empty.description')} />
      ) : (
        <SettingsGroup title={t('antigravityAccounts.existing.title')} count={accounts.length}>
          {accounts.map((account) => <AccountRow key={account.id} account={account} onSignIn={() => setSigningIn(account.id)} />)}
        </SettingsGroup>
      )}

      <FormDialog
        open={adding}
        onOpenChange={setAdding}
        title={t('antigravityAccounts.create.title')}
        submitLabel={create.isPending ? t('antigravityAccounts.create.pending') : t('antigravityAccounts.create.action')}
        busy={create.isPending}
        submitDisabled={!label.trim()}
        onSubmit={() => create.mutate({ label: label.trim() }, { onSuccess: (account) => { setAdding(false); setSigningIn(account.id) } })}
      >
        <Field label={t('antigravityAccounts.label.label')} hint={t('antigravityAccounts.label.hint')} value={label}
          onChange={(event) => setLabel(event.target.value)} maxLength={60} autoFocus required />
        {errorOf(create.error) ? <Banner>{errorOf(create.error)}</Banner> : null}
      </FormDialog>

      {signingInAccount ? (
        <SignInDialog account={signingInAccount} onClose={() => setSigningIn(null)} />
      ) : null}
    </div>
  )
}

function AccountRow({ account, onSignIn }: { account: AntigravityAccount; onSignIn: () => void }) {
  const t = useTranslate()
  const rename = useRenameAntigravityAccount()
  const remove = useDeleteAntigravityAccount()
  const logout = useStopAntigravityLogin(account.id)
  const [editing, setEditing] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const [label, setLabel] = useState(account.label)
  const ready = account.status === 'ready'

  const openEdit = () => {
    setLabel(account.label)
    rename.reset()
    setEditing(true)
  }

  return (
    <SettingsRow
      icon={<IdCard size={16} />}
      title={<>
        <span className="truncate">{account.label}</span>
        {ready ? <Badge tone="positive">{t(account.authMode === 'gemini-api-key' || account.authMode === 'agent-platform' ? 'antigravityAccounts.status.configured' : 'antigravityAccounts.status.ready')}</Badge> : <Badge>{t('antigravityAccounts.status.pending')}</Badge>}
      </>}
      detail={ready
        ? [account.email, account.plan, t(account.authMode === 'oauth-business' ? 'antigravityAccounts.method.business' : account.authMode === 'agent-platform' ? 'antigravityAccounts.method.platform' : account.authMode === 'gemini-api-key' ? 'antigravityAccounts.method.key' : 'antigravityAccounts.method.personal')].filter(Boolean).join(' · ')
        : t('antigravityAccounts.updatedAt', { date: formatDateTime(account.updatedAt) })}
    >
      {ready ? (
        <IconButton label={t('antigravityAccounts.action.logout')} disabled={logout.isPending} onClick={() => logout.mutate()}>
          <LogOut size={15} />
        </IconButton>
      ) : (
        <Button size="sm" variant="secondary" onClick={onSignIn}>{t('antigravityAccounts.login.open')}</Button>
      )}
      <IconButton label={t('antigravityAccounts.action.edit')} onClick={openEdit}><Pencil size={15} /></IconButton>
      <IconButton label={t('antigravityAccounts.action.delete')} onClick={() => setConfirming(true)} className="hover:text-critical">
        <Trash2 size={15} />
      </IconButton>

      <FormDialog
        open={editing}
        onOpenChange={setEditing}
        title={t('antigravityAccounts.edit.title', { label: account.label })}
        submitLabel={rename.isPending ? t('antigravityAccounts.edit.pending') : t('antigravityAccounts.edit.action')}
        busy={rename.isPending}
        submitDisabled={!label.trim() || label.trim() === account.label}
        onSubmit={() => rename.mutate({ id: account.id, label: label.trim() }, { onSuccess: () => setEditing(false) })}
      >
        <Field label={t('antigravityAccounts.label.label')} value={label} onChange={(event) => setLabel(event.target.value)}
          maxLength={60} autoFocus required />
        {errorOf(rename.error) ? <Banner>{errorOf(rename.error)}</Banner> : null}
      </FormDialog>

      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title={t('antigravityAccounts.delete.title', { label: account.label })}
        confirmLabel={t('antigravityAccounts.delete.confirm')}
        tone="critical"
        busy={remove.isPending}
        onConfirm={() => remove.mutate(account.id)}
      >
        {t('antigravityAccounts.delete.body')}
      </ConfirmDialog>
    </SettingsRow>
  )
}

/** The sign-in methods in a window, closed by itself once the account is ready. */
function SignInDialog({ account, onClose }: { account: AntigravityAccount; onClose: () => void }) {
  const t = useTranslate()
  const ready = account.status === 'ready'
  useEffect(() => { if (ready) onClose() }, [ready, onClose])
  return (
    <FormDialog open onOpenChange={(open) => { if (!open) onClose() }} title={t('antigravityAccounts.login.title', { label: account.label })} footer={null}>
      <LoginControls account={account} bare />
    </FormDialog>
  )
}
