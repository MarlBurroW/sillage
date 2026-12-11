import * as Dialog from '@radix-ui/react-dialog'
import { Gauge, IdCard, KeyRound, Pencil, Plus, RefreshCw, Trash2 } from 'lucide-react'
import { useState, type FormEvent, type ReactNode } from 'react'
import { useSearchParams } from 'react-router-dom'
import { claudeLoginExpiry, type ClaudeAccount, type ClaudeLoginStatusDto } from '@sillage/protocol'
import {
  Badge,
  Banner,
  Button,
  Card,
  CardBody,
  CardHeader,
  ChoiceList,
  ConfirmDialog,
  EmptyState,
  Field,
  IconButton,
} from '../components/ui'
import { FormDialog, SettingsGroup, SettingsHeader, SettingsRow } from '../components/settings/SettingsKit'
import { GuidedLogin, HostSignInButton } from '../components/ClaudeGuidedLogin'
import { ApiRequestError } from '../lib/api'
import { formatDateTime } from '../lib/dates'
import { useTranslate } from '../lib/i18n'
import {
  useClaudeAccounts,
  useClaudeHostLogin,
  useCreateClaudeAccount,
  useDeleteClaudeAccount,
  useStartClaudeLogin,
  useUpdateClaudeAccount,
  useRefreshClaudeHostLogin,
} from '../lib/claude-accounts'
import { busiestWindows, useAgentUsage } from '../lib/usage'
import { useCurrentUser } from '../lib/session'

/**
 * Additional Claude accounts for the Sillage account.
 *
 * The CLI keeps one login through `/login`. Additional subscriptions use `claude setup-token`,
 * which Sillage can run itself: show the authorization URL, collect the page's code and create
 * the account with the token, which also reads the usage gauge: one page, one code. Users may
 * also paste an externally obtained token or a usage-billed Console API key.
 *
 * As with git credentials, the screen never displays a secret because the API returns none.
 * What remains meaningful is the label, secret kind and last-secret date, since tokens expire
 * after a year.
 */

const errorOf = (error: unknown): string | null =>
  error instanceof ApiRequestError ? error.message : null

type AddMode = 'guided' | 'paste'

export function ClaudeAccountsSettingsPage() {
  const t = useTranslate()
  const { data } = useClaudeAccounts()
  const [adding, setAdding] = useState(false)
  // The guided sign-in follows the add form in a window of its own: the account exists only once it succeeds.
  const [login, setLogin] = useState<ClaudeLoginStatusDto | null>(null)

  const accounts = data?.accounts ?? []

  return (
    <div className="flex flex-col gap-4">
      <SettingsHeader
        title={t('claudeAccounts.section.title')}
        description={t('claudeAccounts.section.description')}
        hint={t('claudeAccounts.banner')}
        action={<Button size="sm" icon={<Plus size={15} />} onClick={() => setAdding(true)}>{t('claudeAccounts.create.open')}</Button>}
      />

      <HostLoginGroup />

      {accounts.length === 0 ? (
        <EmptyState icon={<IdCard size={22} />} title={t('claudeAccounts.empty.title')} description={t('claudeAccounts.empty.description')} />
      ) : (
        <SettingsGroup title={t('claudeAccounts.existing.title')} count={accounts.length}>
          {accounts.map((account) => <AccountRow key={account.id} account={account} />)}
        </SettingsGroup>
      )}

      {adding ? (
        <AddAccountDialog onClose={() => setAdding(false)} onGuided={(started) => { setAdding(false); setLogin(started) }} />
      ) : null}
      {login ? <GuidedLoginDialog initial={login} onClose={() => setLogin(null)} /> : null}
    </div>
  )
}

/** The shared host login stays distinct from secrets belonging to this account. */
function HostLoginGroup() {
  const t = useTranslate()
  const { data: user } = useCurrentUser()
  const { data, isPending } = useClaudeHostLogin()
  const refresh = useRefreshClaudeHostLogin()
  // `?reconnect=1`: the expiry notification's button, which starts the sign-in on arrival. Dropped
  // once started, so a reload does not start another.
  const [params, setParams] = useSearchParams()
  const reconnect = params.get('reconnect') === '1'
  const dropReconnect = () => {
    const next = new URLSearchParams(params)
    next.delete('reconnect')
    setParams(next, { replace: true })
  }
  if (!user?.isAdmin) return null
  const expiry = claudeLoginExpiry(data?.loginExpiresAt)
  const state = data?.state ?? 'unavailable'
  // Separate spans: the address stays a piece of text of its own beside the date.
  const identity = [
    data?.state === 'connected' && data.email ? <span key="email">{data.email}</span> : null,
    data?.loginExpiresAt ? <span key="expires">{t('claudeAccounts.host.expires', { date: formatDateTime(data.loginExpiresAt) })}</span> : null,
  ].filter((part) => part !== null)
  return (
    <SettingsGroup
      title={t('claudeAccounts.host.group')}
      hint={<>{t('claudeAccounts.host.description')}<br /><br />{t('claudeAccounts.host.addHint')}</>}
    >
      <SettingsRow
        icon={<KeyRound size={16} />}
        title={<>
          <span className="truncate">{t('claudeAccounts.host.title')}</span>
          <Badge tone={state === 'connected' ? 'positive' : 'neutral'}>{t(isPending ? 'claudeAccounts.host.checking' : `claudeAccounts.host.${state}`)}</Badge>
        </>}
        hintLabel={t('claudeAccounts.host.renewInfo')}
        hint={<>
          {t('claudeAccounts.host.renewHint')} <code>claude auth login</code>
          {/* Without a date the row says nothing of expiry; the reason stays one tap away. */}
          {state === 'connected' && !data?.loginExpiresAt ? <><br /><br />{t('claudeAccounts.host.noDate')}</> : null}
        </>}
        detail={identity.length > 0 ? identity.flatMap((part, index) => (index > 0 ? [' · ', part] : [part])) : undefined}
      >
        <IconButton label={t('claudeAccounts.host.refresh')} size="sm" disabled={isPending || refresh.isPending} onClick={() => refresh.mutate()}>
          <RefreshCw size={15} />
        </IconButton>
        {/* The renewal leads when the sign-in is gone or ending. */}
        <HostSignInButton variant={state === 'disconnected' || expiry ? 'primary' : 'secondary'} startNow={reconnect} onStarted={dropReconnect} />
      </SettingsRow>
      {expiry ? (
        <li className="px-5 py-3">
          <Banner tone={expiry === 'soon' ? 'caution' : 'critical'}>{t(`claudeAccounts.host.${expiry}`)} {t('claudeAccounts.host.estimate')}</Banner>
        </li>
      ) : null}
    </SettingsGroup>
  )
}

/**
 * The add form's state, shared by the settings dialog and the onboarding card: name, then method.
 * Guided login is driven by the server with visible steps; pasted secrets are submitted as-is.
 */
function useAddAccountForm({ onCreated, onGuided }: { onCreated: () => void; onGuided: (login: ClaudeLoginStatusDto) => void }) {
  const t = useTranslate()
  const create = useCreateClaudeAccount()
  const start = useStartClaudeLogin()
  const [mode, setMode] = useState<AddMode>('guided')
  const [label, setLabel] = useState('')
  const [token, setToken] = useState('')

  const submit = () => {
    if (mode === 'paste') create.mutate({ label: label.trim(), token: token.trim() }, { onSuccess: onCreated })
    else start.mutate({ label: label.trim() }, { onSuccess: onGuided })
  }

  const modes = [
    { value: 'guided' as const, label: t('claudeAccounts.mode.guided'), hint: t('claudeAccounts.mode.guided.hint') },
    { value: 'paste' as const, label: t('claudeAccounts.mode.paste'), hint: t('claudeAccounts.mode.paste.hint') },
  ]
  const pending = create.isPending || start.isPending
  const failure = errorOf(create.error) ?? errorOf(start.error)
  const submitLabel = pending
    ? t('claudeAccounts.create.pending')
    : mode === 'paste'
      ? t('claudeAccounts.create.action')
      : t('claudeAccounts.guided.start')

  /** The fields, with the guided explanation inline or left to the caller. */
  const fields = (explain: boolean): ReactNode => (
    <>
      <Field
        label={t('claudeAccounts.label.label')}
        hint={t('claudeAccounts.label.hint')}
        value={label}
        onChange={(event) => setLabel(event.target.value)}
        maxLength={60}
        autoFocus
        required
      />
      <ChoiceList label={t('claudeAccounts.mode.label')} value={mode} options={modes} onChange={setMode} />
      {mode === 'paste' ? (
        <div className="flex flex-col gap-2">
          <Field
            label={t('claudeAccounts.token.label')}
            hint={t('claudeAccounts.token.hint')}
            type="password"
            value={token}
            onChange={(event) => setToken(event.target.value)}
            // The browser password manager has nothing to save here.
            autoComplete="off"
            autoCapitalize="none"
            autoCorrect="off"
            required
          />
          <p className="text-xs text-ink-faint">
            {t('claudeAccounts.token.howto')}{' '}
            <code className="rounded bg-sunken px-1 py-0.5 font-mono text-[0.8125rem] text-ink">claude setup-token</code>
          </p>
        </div>
      ) : explain ? (
        <p className="text-xs text-ink-faint">{t('claudeAccounts.guided.explain')}</p>
      ) : null}
      {failure ? <Banner>{failure}</Banner> : null}
    </>
  )

  return { submit, pending, submitLabel, fields, ready: Boolean(label.trim()) && (mode === 'guided' || Boolean(token.trim())) }
}

/** The add form in a window; a guided sign-in hands over to its own window. */
function AddAccountDialog({ onClose, onGuided }: { onClose: () => void; onGuided: (login: ClaudeLoginStatusDto) => void }) {
  const t = useTranslate()
  const form = useAddAccountForm({ onCreated: onClose, onGuided })
  return (
    <FormDialog
      open
      onOpenChange={(open) => { if (!open) onClose() }}
      title={t('claudeAccounts.create.title')}
      hint={t('claudeAccounts.guided.explain')}
      submitLabel={form.submitLabel}
      busy={form.pending}
      submitDisabled={!form.ready}
      onSubmit={form.submit}
    >
      {form.fields(false)}
    </FormDialog>
  )
}

/**
 * The guided sign-in of a new account. Only its own Cancel or Close ends it: Cancel also stops
 * the CLI, which a stray click outside would not.
 */
function GuidedLoginDialog({ initial, onClose }: { initial: ClaudeLoginStatusDto; onClose: () => void }) {
  const t = useTranslate()
  return (
    <Dialog.Root open onOpenChange={() => undefined}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-black/60 backdrop-blur-[2px]" />
        <Dialog.Content aria-describedby={undefined} className="fixed top-1/2 left-1/2 z-50 max-h-[90dvh] w-[min(34rem,94vw)] -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-lg shadow-pop">
          <Dialog.Title className="sr-only">{t('claudeAccounts.guided.title')}</Dialog.Title>
          <GuidedLogin initial={initial} onClose={onClose} />
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

/** The add form as a card, for onboarding: the guided sign-in follows in place. */
export function AddAccountCard({ onClose }: { onClose: () => void }) {
  const t = useTranslate()
  /** Current guided login, once started. */
  const [login, setLogin] = useState<ClaudeLoginStatusDto | null>(null)
  const form = useAddAccountForm({ onCreated: onClose, onGuided: setLogin })

  if (login) return <GuidedLogin initial={login} onClose={onClose} />

  const submit = (event: FormEvent) => {
    event.preventDefault()
    form.submit()
  }

  return (
    <Card>
      <CardHeader title={t('claudeAccounts.create.title')} icon={<IdCard size={16} />} />
      <CardBody>
        <form onSubmit={submit} className="flex flex-col gap-4">
          {form.fields(true)}
          <div className="flex flex-wrap items-center gap-2">
            <Button type="submit" disabled={form.pending}>{form.submitLabel}</Button>
            <Button type="button" variant="ghost" onClick={onClose}>
              {t('common.cancel')}
            </Button>
          </div>
        </form>
      </CardBody>
    </Card>
  )
}

/** Subscription usage beside the account's date: the reason to keep several accounts. */
function AccountUsage({ accountId }: { accountId: string }) {
  const t = useTranslate()
  const { data: usage, error, isPending } = useAgentUsage('claude', true, accountId)
  const windows = usage ? busiestWindows(usage) : []
  const text = error
    ? t('claudeAccounts.usage.unreadable')
    : isPending
      ? t('claudeAccounts.usage.reading')
      : windows.length > 0
        ? windows.map((window) => `${window.label} ${Math.round(window.utilization * 100)} %`).join(' · ')
        : t('claudeAccounts.usage.none')
  return (
    <span className="text-ink-soft">
      <Gauge size={12} className="mr-1 inline align-[-2px]" />
      {text}
    </span>
  )
}

function AccountRow({ account }: { account: ClaudeAccount }) {
  const t = useTranslate()
  const update = useUpdateClaudeAccount()
  const remove = useDeleteClaudeAccount()
  const [editing, setEditing] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const [label, setLabel] = useState(account.label)
  const [token, setToken] = useState('')

  const openEdit = () => {
    setLabel(account.label)
    setToken('')
    update.reset()
    setEditing(true)
  }

  const submit = () => {
    const trimmedLabel = label.trim()
    const trimmedToken = token.trim()
    update.mutate(
      {
        id: account.id,
        ...(trimmedLabel !== account.label ? { label: trimmedLabel } : {}),
        ...(trimmedToken ? { token: trimmedToken } : {}),
      },
      { onSuccess: () => setEditing(false) },
    )
  }

  return (
    <SettingsRow
      icon={<IdCard size={16} />}
      title={<>
        <span className="truncate">{account.label}</span>
        <Badge icon={<KeyRound size={11} />}>
          {account.kind === 'apiKey' ? t('claudeAccounts.kind.apiKey') : t('claudeAccounts.kind.oauth')}
        </Badge>
      </>}
      detail={<>
        <span>{t('claudeAccounts.updatedAt', { date: formatDateTime(account.updatedAt) })}</span>
        {account.kind === 'oauth' ? <> · <AccountUsage accountId={account.id} /></> : null}
      </>}
    >
      <IconButton label={t('claudeAccounts.action.edit')} onClick={openEdit}><Pencil size={15} /></IconButton>
      <IconButton label={t('claudeAccounts.action.delete')} onClick={() => setConfirming(true)} className="hover:text-critical">
        <Trash2 size={15} />
      </IconButton>

      <FormDialog
        open={editing}
        onOpenChange={setEditing}
        title={t('claudeAccounts.edit.title', { label: account.label })}
        submitLabel={update.isPending ? t('claudeAccounts.edit.pending') : t('claudeAccounts.edit.action')}
        busy={update.isPending}
        submitDisabled={!label.trim() || (label.trim() === account.label && !token.trim())}
        onSubmit={submit}
      >
        <Field
          label={t('claudeAccounts.label.label')}
          value={label}
          onChange={(event) => setLabel(event.target.value)}
          maxLength={60}
          autoFocus
          required
        />
        <Field
          label={t('claudeAccounts.token.label')}
          hint={t('claudeAccounts.token.replaceHint')}
          type="password"
          value={token}
          onChange={(event) => setToken(event.target.value)}
          autoComplete="off"
          autoCapitalize="none"
          autoCorrect="off"
        />
        {errorOf(update.error) ? <Banner>{errorOf(update.error)}</Banner> : null}
      </FormDialog>

      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title={t('claudeAccounts.delete.title', { label: account.label })}
        confirmLabel={t('claudeAccounts.delete.confirm')}
        tone="critical"
        busy={remove.isPending}
        onConfirm={() => remove.mutate(account.id)}
      >
        {t('claudeAccounts.delete.body')}
      </ConfirmDialog>
    </SettingsRow>
  )
}
