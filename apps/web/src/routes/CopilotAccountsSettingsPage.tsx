import { ExternalLink, IdCard, LogOut, Pencil, Plus, Smartphone, Trash2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { CopilotAccount } from '@sillage/protocol'
import { Badge, Banner, Button, ConfirmDialog, EmptyState, Field, IconButton, cx } from '../components/ui'
import { FormDialog, SettingsGroup, SettingsHeader, SettingsRow } from '../components/settings/SettingsKit'
import { HostLoginGroup } from '../components/HostCliLogin'
import { ApiRequestError } from '../lib/api'
import { formatDateTime } from '../lib/dates'
import { useTranslate } from '../lib/i18n'
import {
  useCopilotAccounts,
  useCopilotLoginStatus,
  useCreateCopilotAccount,
  useDeleteCopilotAccount,
  useRenameCopilotAccount,
  useStartCopilotLogin,
  useStopCopilotLogin,
} from '../lib/copilot-accounts'

/**
 * Additional GitHub Copilot accounts for the Sillage account, following the Grok model.
 *
 * An account starts empty with a name, then signs in through a GitHub device code. Copilot keeps
 * the sign-in in the account's home; the screen shows the code and waits. Nothing secret comes
 * back here, only the GitHub login.
 */

const errorOf = (error: unknown): string | null =>
  error instanceof ApiRequestError ? error.message : null

export function CopilotAccountsSettingsPage() {
  const t = useTranslate()
  const { data } = useCopilotAccounts()
  const create = useCreateCopilotAccount()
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
        title={t('copilotAccounts.section.title')}
        description={t('copilotAccounts.section.description')}
        hint={t('copilotAccounts.banner')}
        action={<Button size="sm" icon={<Plus size={15} />} onClick={openForm}>{t('copilotAccounts.create.open')}</Button>}
      />

      <HostLoginGroup agent="copilot" />

      {accounts.length === 0 ? (
        <EmptyState icon={<IdCard size={22} />} title={t('copilotAccounts.empty.title')} description={t('copilotAccounts.empty.description')} />
      ) : (
        <SettingsGroup title={t('copilotAccounts.existing.title')} count={accounts.length}>
          {accounts.map((account) => <AccountRow key={account.id} account={account} onSignIn={() => setSigningIn(account.id)} />)}
        </SettingsGroup>
      )}

      <FormDialog
        open={adding}
        onOpenChange={setAdding}
        title={t('copilotAccounts.create.title')}
        submitLabel={create.isPending ? t('copilotAccounts.create.pending') : t('copilotAccounts.create.action')}
        busy={create.isPending}
        submitDisabled={!label.trim()}
        onSubmit={() => create.mutate({ label: label.trim() }, { onSuccess: (account) => { setAdding(false); setSigningIn(account.id) } })}
      >
        <Field label={t('copilotAccounts.label.label')} hint={t('copilotAccounts.label.hint')} value={label}
          onChange={(event) => setLabel(event.target.value)} maxLength={60} autoFocus required />
        {errorOf(create.error) ? <Banner>{errorOf(create.error)}</Banner> : null}
      </FormDialog>

      {signingInAccount ? (
        <SignInDialog account={signingInAccount} onClose={() => setSigningIn(null)} />
      ) : null}
    </div>
  )
}

function AccountRow({ account, onSignIn }: { account: CopilotAccount; onSignIn: () => void }) {
  const t = useTranslate()
  const rename = useRenameCopilotAccount()
  const remove = useDeleteCopilotAccount()
  const logout = useStopCopilotLogin(account.id)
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
        {ready ? <Badge tone="positive">{t('copilotAccounts.status.ready')}</Badge> : <Badge>{t('copilotAccounts.status.pending')}</Badge>}
      </>}
      detail={ready && account.login
        ? (account.host && account.host !== 'https://github.com'
          ? t('copilotAccounts.identity.host', { login: account.login, host: account.host.replace(/^https:\/\//, '') })
          : t('copilotAccounts.identity', { login: account.login }))
        : t('copilotAccounts.updatedAt', { date: formatDateTime(account.updatedAt) })}
    >
      {ready ? (
        <IconButton label={t('copilotAccounts.action.logout')} disabled={logout.isPending} onClick={() => logout.mutate()}>
          <LogOut size={15} />
        </IconButton>
      ) : (
        <Button size="sm" variant="secondary" onClick={onSignIn}>{t('copilotAccounts.login.open')}</Button>
      )}
      <IconButton label={t('copilotAccounts.action.edit')} onClick={openEdit}><Pencil size={15} /></IconButton>
      <IconButton label={t('copilotAccounts.action.delete')} onClick={() => setConfirming(true)} className="hover:text-critical">
        <Trash2 size={15} />
      </IconButton>

      <FormDialog
        open={editing}
        onOpenChange={setEditing}
        title={t('copilotAccounts.edit.title', { label: account.label })}
        submitLabel={rename.isPending ? t('copilotAccounts.edit.pending') : t('copilotAccounts.edit.action')}
        busy={rename.isPending}
        submitDisabled={!label.trim() || label.trim() === account.label}
        onSubmit={() => rename.mutate({ id: account.id, label: label.trim() }, { onSuccess: () => setEditing(false) })}
      >
        <Field label={t('copilotAccounts.label.label')} value={label} onChange={(event) => setLabel(event.target.value)}
          maxLength={60} autoFocus required />
        {errorOf(rename.error) ? <Banner>{errorOf(rename.error)}</Banner> : null}
      </FormDialog>

      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title={t('copilotAccounts.delete.title', { label: account.label })}
        confirmLabel={t('copilotAccounts.delete.confirm')}
        tone="critical"
        busy={remove.isPending}
        onConfirm={() => remove.mutate(account.id)}
      >
        {t('copilotAccounts.delete.body')}
      </ConfirmDialog>
    </SettingsRow>
  )
}

/** The device code in a window, closed by itself once Copilot reports the account ready. */
function SignInDialog({ account, onClose }: { account: CopilotAccount; onClose: () => void }) {
  const t = useTranslate()
  const ready = account.status === 'ready'
  useEffect(() => { if (ready) onClose() }, [ready, onClose])
  return (
    <FormDialog open onOpenChange={(open) => { if (!open) onClose() }} title={t('copilotAccounts.login.title', { label: account.label })} footer={null}>
      <LoginControls account={account} bare />
    </FormDialog>
  )
}

/**
 * Sign-in, in its dialog or in onboarding: the device code while signed out or waiting, sign-out
 * once ready.
 */
export function LoginControls({ account, bare = false }: { account: CopilotAccount; /** Inside a dialog: no rule above. */ bare?: boolean }) {
  const t = useTranslate()
  const { data: status } = useCopilotLoginStatus(account.id, account.status === 'pending')
  const start = useStartCopilotLogin(account.id)
  const stop = useStopCopilotLogin(account.id)

  const failure = errorOf(start.error) ?? errorOf(stop.error) ?? (status?.state === 'failed' ? status.error : null)

  if (status?.state === 'pending') {
    return (
      <div className={cx('flex flex-col gap-3', !bare && 'border-t border-line pt-3')}>
        <p className="text-sm text-ink-soft">{t('copilotAccounts.device.instructions')}</p>
        <div className="flex flex-wrap items-center gap-3">
          <code className="rounded-md bg-sunken px-3 py-2 font-mono text-lg tracking-widest text-ink">{status.userCode}</code>
          <a
            href={status.verificationUrl ?? '#'}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 text-sm text-accent underline-offset-2 hover:underline"
          >
            {t('copilotAccounts.device.open')}
            <ExternalLink size={14} />
          </a>
        </div>
        <p className="text-xs text-ink-faint">{t('copilotAccounts.device.waiting')}</p>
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
            {t('copilotAccounts.action.logout')}
          </Button>
        </div>
      </div>
    )
  }

  return (
    <div className={cx('flex flex-col gap-3', !bare && 'border-t border-line pt-3')}>
      {failure ? <Banner>{failure}</Banner> : null}
      <div>
        <Button size="sm" icon={<Smartphone size={15} />} disabled={start.isPending} onClick={() => start.mutate()}>
          {start.isPending ? t('copilotAccounts.device.pending') : t('copilotAccounts.device.action')}
        </Button>
      </div>
      <p className="text-xs text-ink-faint">{t('copilotAccounts.device.hint')}</p>
    </div>
  )
}
