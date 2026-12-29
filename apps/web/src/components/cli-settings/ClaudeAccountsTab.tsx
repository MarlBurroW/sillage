import { Ellipsis, Gauge, IdCard, KeyRound, LogIn, Pencil, Plus, RefreshCw, Trash2 } from 'lucide-react'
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
  ContextMenuItem,
  EmptyState,
  Field,
  IconButton,
  ListRow,
  Menu,
  MenuItem,
  PasswordField,
  RowCause,
  Tag,
} from '../ui'
import { SettingsList } from '../settings/SettingsList'
import { FormDialog, GroupAction, SettingsGroup, SettingsRow, SettingsStack } from '../settings/SettingsKit'
import { GuidedLogin, GuidedLoginDialog, HostSignInButton } from '../ClaudeGuidedLogin'
import { refusalOf } from '../../lib/api'
import { formatDate, formatDateTime } from '../../lib/dates'
import { useTranslate } from '../../lib/i18n'
import {
  useClaudeAccounts,
  useClaudeHostLogin,
  useCreateClaudeAccount,
  useDeleteClaudeAccount,
  useStartClaudeLogin,
  useUpdateClaudeAccount,
  useRefreshClaudeHostLogin,
} from '../../lib/claude-accounts'
import { busiestWindows, useAgentUsage } from '../../lib/usage'
import { useCurrentUser } from '../../lib/session'
import { usePhoneLayout } from '../../lib/viewport'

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

type AddMode = 'guided' | 'paste'

export function ClaudeAccountsTab() {
  const t = useTranslate()
  const phone = usePhoneLayout()
  const query = useClaudeAccounts()
  const [adding, setAdding] = useState(false)
  // The guided sign-in follows the add form in a window of its own: the account exists only once it
  // succeeds. The status is null while the CLI starts again.
  const [login, setLogin] = useState<{ label: string; status: ClaudeLoginStatusDto | null } | null>(null)
  const again = useStartClaudeLogin()
  const startAgain = (label: string) => {
    setLogin({ label, status: null })
    again.reset()
    again.mutate({ label }, { onSuccess: (status) => setLogin((now) => (now ? { label, status } : now)) })
  }

  const accounts = query.data?.accounts ?? []
  const hint = <>{t('claudeAccounts.section.description')}<br /><br />{t('claudeAccounts.banner')}</>
  const add = () => setAdding(true)

  return (
    <SettingsStack>
      <HostLoginGroup />

      {!phone ? (
        <SettingsList query={query} title={t('claudeAccounts.existing.title')} count={accounts.length} hint={hint} failed={t('accounts.loadError')}
          action={<Button size="low" variant="ghost" icon={<Plus size={14} />} onClick={add}>{t('claudeAccounts.create.open')}</Button>}
          empty={accounts.length === 0 && { icon: <IdCard />, title: t('claudeAccounts.empty.title'), text: t('claudeAccounts.empty.description'), action: <Button size="sm" icon={<Plus size={16} />} onClick={add}>{t('claudeAccounts.create.open')}</Button> }}>
          {() => accounts.map((account) => <AccountRow key={account.id} account={account} />)}
        </SettingsList>
      ) : (
      /* The heading stays when the list is empty: its hint and Add button are the way in. */
      <SettingsGroup
        title={t('claudeAccounts.existing.title')}
        count={accounts.length}
        hint={hint}
        action={<GroupAction icon={<Plus size={15} />} label={t('claudeAccounts.create.open')} onClick={add} />}
      >
        {accounts.length === 0 ? (
          <li><EmptyState icon={<IdCard size={22} />} title={t('claudeAccounts.empty.title')} description={t('claudeAccounts.empty.description')} /></li>
        ) : accounts.map((account) => <AccountRow key={account.id} account={account} />)}
      </SettingsGroup>
      )}

      {adding ? (
        <AddAccountDialog onClose={() => setAdding(false)} onGuided={(status, label) => { setAdding(false); setLogin({ label, status }) }} />
      ) : null}
      {login ? (
        <GuidedLoginDialog title={phone ? t('claudeAccounts.guided.title') : t('accounts.login.title', { label: login.label })} login={login.status}
          failure={again.isError ? refusalOf(again.error) ?? t('claudeAccounts.hostLogin.failedToStart') : null} onRetry={() => startAgain(login.label)}
          onClose={() => setLogin(null)} />
      ) : null}
    </SettingsStack>
  )
}

/** The shared host login stays distinct from secrets belonging to this account. */
function HostLoginGroup() {
  const t = useTranslate()
  const phone = usePhoneLayout()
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
  const checking = isPending || refresh.isPending
  const hint = <>{t('claudeAccounts.host.description')}<br /><br />{t('claudeAccounts.host.addHint')}</>
  // The renewal leads when the sign-in is gone or ending.
  const renew = <HostSignInButton variant={state === 'disconnected' || expiry ? 'primary' : 'secondary'} startNow={reconnect} onStarted={dropReconnect} />
  const renewHint = <>
    {t('claudeAccounts.host.renewHint')} <code>claude auth login</code>
    {/* Without a date the row says nothing of expiry; the reason stays one tap away. */}
    {state === 'connected' && !data?.loginExpiresAt ? <><br /><br />{t('claudeAccounts.host.noDate')}</> : null}
  </>
  if (!phone) return (
    <SettingsGroup title={t('claudeAccounts.host.group')} hint={hint}>
      <SettingsRow
        icon={<KeyRound size={16} />}
        title={t('claudeAccounts.host.title')}
        tag={(
          <Tag tone={expiry === 'expired' || state === 'disconnected' ? 'critical' : expiry ? 'caution' : state === 'connected' ? 'positive' : undefined}>
            {t(isPending ? 'hostLogin.checking' : expiry === 'expired' ? 'claudeAccounts.host.tag.expired' : expiry ? 'claudeAccounts.host.tag.renew' : `claudeAccounts.host.${state}`)}
          </Tag>
        )}
        hintLabel={t('claudeAccounts.host.renewInfo')}
        hint={renewHint}
        detail={identity.length > 0 ? identity.flatMap((part, index) => (index > 0 ? [' · ', part] : [part])) : t(isPending ? 'hostLogin.checking' : `hostLogin.none.${state}`)}
        below={expiry ? <RowCause tone={expiry === 'expired' ? 'critical' : 'caution'}>{t(`claudeAccounts.host.${expiry}`)} {t('claudeAccounts.host.estimate')}</RowCause> : undefined}
      >
        <IconButton label={t('claudeAccounts.host.refresh')} size="sm" disabled={checking} onClick={() => refresh.mutate()}>
          <RefreshCw size={16} className={checking ? 'motion-safe:animate-spin' : undefined} />
        </IconButton>
        {renew}
      </SettingsRow>
    </SettingsGroup>
  )
  return (
    <SettingsGroup title={t('claudeAccounts.host.group')} hint={hint}>
      <SettingsRow
        icon={<KeyRound size={16} />}
        title={<>
          <span className="truncate">{t('claudeAccounts.host.title')}</span>
          <Badge tone={state === 'connected' ? 'positive' : 'neutral'}>{t(isPending ? 'claudeAccounts.host.checking' : `claudeAccounts.host.${state}`)}</Badge>
        </>}
        hintLabel={t('claudeAccounts.host.renewInfo')}
        hint={renewHint}
        detail={identity.length > 0 ? identity.flatMap((part, index) => (index > 0 ? [' · ', part] : [part])) : undefined}
      >
        <IconButton label={t('claudeAccounts.host.refresh')} size="sm" disabled={checking} onClick={() => refresh.mutate()}>
          <RefreshCw size={15} />
        </IconButton>
        {renew}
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
function useAddAccountForm({ onCreated, onGuided }: { onCreated: () => void; onGuided: (login: ClaudeLoginStatusDto, label: string) => void }) {
  const t = useTranslate()
  const create = useCreateClaudeAccount()
  const start = useStartClaudeLogin()
  const [mode, setMode] = useState<AddMode>('guided')
  const [label, setLabel] = useState('')
  const [token, setToken] = useState('')

  const submit = () => {
    if (mode === 'paste') create.mutate({ label: label.trim(), token: token.trim() }, { onSuccess: onCreated })
    else start.mutate({ label: label.trim() }, { onSuccess: (login) => onGuided(login, label.trim()) })
  }

  const modes = [
    { value: 'guided' as const, label: t('claudeAccounts.mode.guided'), hint: t('claudeAccounts.mode.guided.hint') },
    { value: 'paste' as const, label: t('claudeAccounts.mode.paste'), hint: t('claudeAccounts.mode.paste.hint') },
  ]
  const pending = create.isPending || start.isPending
  const failure = refusalOf(create.error) ?? refusalOf(start.error)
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
            kind="token"
            hint={t('claudeAccounts.token.hint')}
            type="password"
            value={token}
            onChange={(event) => setToken(event.target.value)}
            // The browser password manager has nothing to save here.
            autoComplete="off"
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

  /** What a window of larger screens holds instead: the hints behind their icon, then what the chosen way asks for. */
  const windowed = (
    <>
      <Field label={t('claudeAccounts.label.label')} explain={t('claudeAccounts.label.hint')} value={label} onChange={(event) => setLabel(event.target.value)} maxLength={60} autoFocus required />
      <ChoiceList label={t('claudeAccounts.mode.label')} value={mode} onChange={setMode}
        options={[{ value: 'guided', label: t('claudeAccounts.mode.guided'), icon: <LogIn size={16} /> }, { value: 'paste', label: t('claudeAccounts.mode.paste'), icon: <KeyRound size={16} /> }]} />
      {mode === 'guided' ? <RowCause tone="info">{t('claudeAccounts.guided.explain')}</RowCause> : (
        <>
          <PasswordField label={t('claudeAccounts.token.label')} name="token" explain={t('claudeAccounts.token.hint')} value={token} onChange={(event) => setToken(event.target.value)} autoComplete="off" required />
          <RowCause tone="info" command={{ code: 'claude setup-token', label: t('claudeAccounts.token.command') }}>{t('claudeAccounts.token.howto')}</RowCause>
        </>
      )}
      {failure ? <RowCause live tone="critical">{failure}</RowCause> : null}
    </>
  )
  const missing = !label.trim() ? { text: t('signIn.nameAccount') } : mode === 'paste' && !token.trim() ? { text: t('claudeAccounts.token.missing'), field: 'token' } : null

  return { submit, pending, submitLabel, fields, windowed, missing, ready: Boolean(label.trim()) && (mode === 'guided' || Boolean(token.trim())) }
}

/** The add form in a window; a guided sign-in hands over to its own window. */
function AddAccountDialog({ onClose, onGuided }: { onClose: () => void; onGuided: (login: ClaudeLoginStatusDto, label: string) => void }) {
  const t = useTranslate()
  const phone = usePhoneLayout()
  const form = useAddAccountForm({ onCreated: onClose, onGuided })
  return (
    <FormDialog
      open
      onOpenChange={(open) => { if (!open) onClose() }}
      title={t('claudeAccounts.create.title')}
      hint={phone ? t('claudeAccounts.guided.explain') : undefined}
      submitLabel={form.submitLabel}
      busy={form.pending}
      submitDisabled={!form.ready}
      missing={form.missing}
      onSubmit={form.submit}
    >
      {phone ? form.fields(false) : form.windowed}
    </FormDialog>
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

/** What is known of a subscription's usage, in words, and whether it answered. */
function useUsageWords(accountId: string | null): { text: string; answers: boolean } {
  const t = useTranslate()
  const { data: usage, error, isPending } = useAgentUsage('claude', accountId !== null, accountId)
  const windows = usage ? busiestWindows(usage) : []
  return {
    answers: usage !== undefined && !error,
    text: error
      ? t('claudeAccounts.usage.unreadable')
      : isPending
        ? t('claudeAccounts.usage.reading')
        : windows.length > 0
          ? windows.map((window) => `${window.label} ${Math.round(window.utilization * 100)} %`).join(' · ')
          : t('claudeAccounts.usage.none'),
  }
}

/** Subscription usage beside the account's date: the reason to keep several accounts. */
function AccountUsage({ accountId }: { accountId: string }) {
  const { text } = useUsageWords(accountId)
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

  const subscription = account.kind === 'oauth'
  const phone = usePhoneLayout()
  const usage = useUsageWords(subscription && !phone ? account.id : null)
  const dialogs = (
    <>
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
          kind="token"
          hint={t('claudeAccounts.token.replaceHint')}
          type="password"
          value={token}
          onChange={(event) => setToken(event.target.value)}
          autoComplete="off"
        />
        {refusalOf(update.error) ? <Banner>{refusalOf(update.error)}</Banner> : null}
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
        {!phone && refusalOf(remove.error) ? <RowCause live tone="critical">{refusalOf(remove.error)}</RowCause> : null}
      </ConfirmDialog>
    </>
  )

  if (!phone) {
    const actions = (Item: typeof MenuItem | typeof ContextMenuItem) => <>
      <Item icon={<Pencil size={16} />} onSelect={openEdit}>{t('claudeAccounts.action.edit')}</Item>
      <Item icon={<Trash2 size={16} />} tone="critical" onSelect={() => setConfirming(true)}>{t('claudeAccounts.action.delete')}</Item>
    </>
    return <>
      <ListRow
        icon={subscription ? <IdCard size={16} /> : <KeyRound size={16} />}
        title={account.label}
        tag={<>
          <Tag>{t(`claudeAccounts.kind.${account.kind}`)}</Tag>
          {/* Said of what answered just now: nothing tries a key before a conversation does. */}
          {usage.answers ? <Tag tone="positive">{t('accounts.status.ready')}</Tag> : null}
        </>}
        detail={`${subscription ? usage.text : t('claudeAccounts.kind.apiKey.billed')} · ${t('claudeAccounts.updatedAt', { date: formatDate(account.updatedAt, { day: 'numeric', month: 'long', year: 'numeric' }) })}`}
        menu={actions(ContextMenuItem)}
        trailing={<Menu trigger={<IconButton size="sm" label={t('accounts.actions', { label: account.label })}><Ellipsis size={16} /></IconButton>}>{actions(MenuItem)}</Menu>}
      />
      {dialogs}
    </>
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
      {dialogs}
    </SettingsRow>
  )
}
