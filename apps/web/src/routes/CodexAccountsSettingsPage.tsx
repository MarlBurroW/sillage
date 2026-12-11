import { ExternalLink, IdCard, KeyRound, LogOut, Pencil, Plus, Smartphone, Trash2 } from 'lucide-react'
import { useEffect, useState, type FormEvent } from 'react'
import type { CodexAccount } from '@sillage/protocol'
import { Badge, Banner, Button, ConfirmDialog, EmptyState, Field, IconButton, cx } from '../components/ui'
import { FormDialog, SettingsGroup, SettingsHeader, SettingsRow } from '../components/settings/SettingsKit'
import { HostLoginGroup } from '../components/HostCliLogin'
import { ApiRequestError } from '../lib/api'
import { formatDateTime } from '../lib/dates'
import { useTranslate } from '../lib/i18n'
import {
  useCodexAccounts,
  useCodexLoginStatus,
  useCreateCodexAccount,
  useDeleteCodexAccount,
  useRenameCodexAccount,
  useStartCodexLogin,
  useStopCodexLogin,
} from '../lib/codex-accounts'

/**
 * Additional Codex accounts for the Sillage account.
 *
 * Accounts start empty with a name, then authenticate through a device code for ChatGPT
 * subscriptions or an API key. Codex drives login in the account home; the screen shows the
 * code and waits for completion. No secrets return here, at most an email and plan.
 */

const errorOf = (error: unknown): string | null =>
  error instanceof ApiRequestError ? error.message : null

export function CodexAccountsSettingsPage() {
  const t = useTranslate()
  const { data } = useCodexAccounts()
  const create = useCreateCodexAccount()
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
        title={t('codexAccounts.section.title')}
        description={t('codexAccounts.section.description')}
        hint={t('codexAccounts.banner')}
        action={<Button size="sm" icon={<Plus size={15} />} onClick={openForm}>{t('codexAccounts.create.open')}</Button>}
      />

      <HostLoginGroup agent="codex" />

      {accounts.length === 0 ? (
        <EmptyState icon={<IdCard size={22} />} title={t('codexAccounts.empty.title')} description={t('codexAccounts.empty.description')} />
      ) : (
        <SettingsGroup title={t('codexAccounts.existing.title')} count={accounts.length}>
          {accounts.map((account) => <AccountRow key={account.id} account={account} onSignIn={() => setSigningIn(account.id)} />)}
        </SettingsGroup>
      )}

      <FormDialog
        open={adding}
        onOpenChange={setAdding}
        title={t('codexAccounts.create.title')}
        submitLabel={create.isPending ? t('codexAccounts.create.pending') : t('codexAccounts.create.action')}
        busy={create.isPending}
        submitDisabled={!label.trim()}
        onSubmit={() => create.mutate({ label: label.trim() }, { onSuccess: (account) => { setAdding(false); setSigningIn(account.id) } })}
      >
        <Field label={t('codexAccounts.label.label')} hint={t('codexAccounts.label.hint')} value={label}
          onChange={(event) => setLabel(event.target.value)} maxLength={60} autoFocus required />
        {errorOf(create.error) ? <Banner>{errorOf(create.error)}</Banner> : null}
      </FormDialog>

      {signingInAccount ? (
        <SignInDialog account={signingInAccount} onClose={() => setSigningIn(null)} />
      ) : null}
    </div>
  )
}

function AccountRow({ account, onSignIn }: { account: CodexAccount; onSignIn: () => void }) {
  const t = useTranslate()
  const rename = useRenameCodexAccount()
  const remove = useDeleteCodexAccount()
  const logout = useStopCodexLogin(account.id)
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
        {ready ? <Badge tone="positive">{t('codexAccounts.status.ready')}</Badge> : <Badge>{t('codexAccounts.status.pending')}</Badge>}
      </>}
      detail={ready
        ? (account.authMode === 'apiKey'
          ? t('codexAccounts.identity.apiKey')
          : t('codexAccounts.identity.chatgpt', { email: account.email ?? '?', plan: account.planType ?? '?' }))
        : t('codexAccounts.updatedAt', { date: formatDateTime(account.updatedAt) })}
    >
      {ready ? (
        <IconButton label={t('codexAccounts.action.logout')} disabled={logout.isPending} onClick={() => logout.mutate()}>
          <LogOut size={15} />
        </IconButton>
      ) : (
        <Button size="sm" variant="secondary" onClick={onSignIn}>{t('codexAccounts.login.open')}</Button>
      )}
      <IconButton label={t('codexAccounts.action.edit')} onClick={openEdit}><Pencil size={15} /></IconButton>
      <IconButton label={t('codexAccounts.action.delete')} onClick={() => setConfirming(true)} className="hover:text-critical">
        <Trash2 size={15} />
      </IconButton>

      <FormDialog
        open={editing}
        onOpenChange={setEditing}
        title={t('codexAccounts.edit.title', { label: account.label })}
        submitLabel={rename.isPending ? t('codexAccounts.edit.pending') : t('codexAccounts.edit.action')}
        busy={rename.isPending}
        submitDisabled={!label.trim() || label.trim() === account.label}
        onSubmit={() => rename.mutate({ id: account.id, label: label.trim() }, { onSuccess: () => setEditing(false) })}
      >
        <Field label={t('codexAccounts.label.label')} value={label} onChange={(event) => setLabel(event.target.value)}
          maxLength={60} autoFocus required />
        {errorOf(rename.error) ? <Banner>{errorOf(rename.error)}</Banner> : null}
      </FormDialog>

      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title={t('codexAccounts.delete.title', { label: account.label })}
        confirmLabel={t('codexAccounts.delete.confirm')}
        tone="critical"
        busy={remove.isPending}
        onConfirm={() => remove.mutate(account.id)}
      >
        {t('codexAccounts.delete.body')}
      </ConfirmDialog>
    </SettingsRow>
  )
}

/** The sign-in methods in a window, closed by itself once Codex reports the account ready. */
function SignInDialog({ account, onClose }: { account: CodexAccount; onClose: () => void }) {
  const t = useTranslate()
  const ready = account.status === 'ready'
  useEffect(() => { if (ready) onClose() }, [ready, onClose])
  return (
    <FormDialog open onOpenChange={(open) => { if (!open) onClose() }} title={t('codexAccounts.login.title', { label: account.label })} footer={null}>
      <LoginControls account={account} bare />
    </FormDialog>
  )
}

/**
 * Account sign-in, in its dialog or in onboarding: two methods while signed out, code while waiting, logout once
 * ready.
 */
export function LoginControls({ account, bare = false }: { account: CodexAccount; /** Inside a dialog: no rule above. */ bare?: boolean }) {
  const t = useTranslate()
  const { data: status } = useCodexLoginStatus(account.id, account.status === 'pending')
  const start = useStartCodexLogin(account.id)
  const stop = useStopCodexLogin(account.id)
  const [keyForm, setKeyForm] = useState(false)
  const [apiKey, setApiKey] = useState('')

  const submitKey = (event: FormEvent) => {
    event.preventDefault()
    start.mutate({ type: 'apiKey', apiKey: apiKey.trim() }, { onSuccess: () => { setKeyForm(false); setApiKey('') } })
  }

  const failure = errorOf(start.error) ?? errorOf(stop.error) ?? (status?.state === 'failed' ? status.error : null)

  if (status?.state === 'pending') {
    return (
      <div className={cx('flex flex-col gap-3', !bare && 'border-t border-line pt-3')}>
        <p className="text-sm text-ink-soft">{t('codexAccounts.device.instructions')}</p>
        <div className="flex flex-wrap items-center gap-3">
          <code className="rounded-md bg-sunken px-3 py-2 font-mono text-lg tracking-widest text-ink">{status.userCode}</code>
          <a
            href={status.verificationUrl ?? '#'}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 text-sm text-accent underline-offset-2 hover:underline"
          >
            {t('codexAccounts.device.open')}
            <ExternalLink size={14} />
          </a>
        </div>
        <p className="text-xs text-ink-faint">{t('codexAccounts.device.waiting')}</p>
        <div>
          <Button size="sm" variant="ghost" disabled={stop.isPending} onClick={() => stop.mutate()}>
            {t('common.cancel')}
          </Button>
        </div>
      </div>
    )
  }

  if (account.status === 'ready') {
    return (
      <div className={cx('flex flex-col gap-2', !bare && 'border-t border-line pt-3')}>
        {failure ? <Banner>{failure}</Banner> : null}
        <div>
          <Button size="sm" variant="ghost" icon={<LogOut size={15} />} disabled={stop.isPending} onClick={() => stop.mutate()}>
            {t('codexAccounts.action.logout')}
          </Button>
        </div>
      </div>
    )
  }

  return (
    <div className={cx('flex flex-col gap-3', !bare && 'border-t border-line pt-3')}>
      {failure ? <Banner>{failure}</Banner> : null}
      {keyForm ? (
        <form onSubmit={submitKey} className="flex flex-col gap-3">
          <Field
            label={t('codexAccounts.apiKey.label')}
            hint={t('codexAccounts.apiKey.hint')}
            type="password"
            value={apiKey}
            onChange={(event) => setApiKey(event.target.value)}
            autoComplete="off"
            autoCapitalize="none"
            autoCorrect="off"
            autoFocus
            required
          />
          <div className="flex flex-wrap items-center gap-2">
            <Button type="submit" size="sm" disabled={start.isPending}>
              {start.isPending ? t('codexAccounts.apiKey.pending') : t('codexAccounts.apiKey.action')}
            </Button>
            <Button type="button" size="sm" variant="ghost" onClick={() => setKeyForm(false)}>
              {t('common.cancel')}
            </Button>
          </div>
        </form>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" icon={<Smartphone size={15} />} disabled={start.isPending} onClick={() => start.mutate({ type: 'deviceCode' })}>
            {start.isPending ? t('codexAccounts.device.pending') : t('codexAccounts.device.action')}
          </Button>
          <Button size="sm" variant="secondary" icon={<KeyRound size={15} />} onClick={() => setKeyForm(true)}>
            {t('codexAccounts.apiKey.open')}
          </Button>
        </div>
      )}
      <p className="text-xs text-ink-faint">{t('codexAccounts.device.hint')}</p>
    </div>
  )
}
