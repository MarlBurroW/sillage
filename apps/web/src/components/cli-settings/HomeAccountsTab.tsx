import { Ellipsis, IdCard, KeyRound, LogOut, Pencil, Plus, Trash2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import { isHostLoginAgent } from '@sillage/protocol'
import { AccountSignIn } from '../settings/AccountSignIn'
import { Badge, Banner, Button, ConfirmDialog, ContextMenuItem, EmptyState, Field, IconButton, ListRow, Menu, MenuItem, RowCause, Tag } from '../ui'
import { SettingsList } from '../settings/SettingsList'
import { FormDialog, GroupAction, SettingsGroup, SettingsRow, SettingsStack } from '../settings/SettingsKit'
import { HostLoginGroup } from '../HostCliLogin'
import { ANTIGRAVITY_METHODS, LoginControls } from '../AccountLogin'
import { refusalOf } from '../../lib/api'
import { formatDateTime } from '../../lib/dates'
import { usePhoneLayout } from '../../lib/viewport'
import { useTranslate, type MessageKey } from '../../lib/i18n'
import {
  ACCOUNT_SOURCES,
  useAgentAccounts,
  useCreateAgentAccount,
  useDeleteAgentAccount,
  useRenameAgentAccount,
  useStopAccountLogin,
  type AgentAccount,
  type HomeAccountAgent,
} from '../../lib/agent-accounts'

/**
 * Additional accounts of Codex, Grok, Copilot and Antigravity for the Sillage account.
 *
 * Accounts start empty with a name, then sign in within a home of their own: the CLI drives the
 * sign-in there (a device code, an API key, Google's page for Antigravity); the screen shows what
 * to do and waits for completion. No secrets return here, at most an email, a login and a plan.
 * Claude's page stays apart: its accounts are created from a token once signed in.
 */

type Translate = ReturnType<typeof useTranslate>

interface PageText<A extends HomeAccountAgent> {
  description: MessageKey
  banner: MessageKey
  empty: MessageKey
  deleteBody: MessageKey
  /** Whose account a signed-in row holds; null shows when it last changed instead. */
  identity: (account: AgentAccount<A>, t: Translate) => string | null
  /** Badge of a signed-in account, when it says more than “Signed in”. */
  ready?: (account: AgentAccount<A>) => MessageKey
}

const PAGES: { [A in HomeAccountAgent]: PageText<A> } = {
  codex: {
    description: 'codexAccounts.section.description',
    banner: 'codexAccounts.banner',
    empty: 'codexAccounts.empty.description',
    deleteBody: 'codexAccounts.delete.body',
    identity: (account, t) => account.authMode === 'apiKey'
      ? t('codexAccounts.identity.apiKey')
      : t('codexAccounts.identity.chatgpt', { email: account.email ?? '?', plan: account.planType ?? '?' }),
  },
  grok: {
    description: 'grokAccounts.section.description',
    banner: 'grokAccounts.banner',
    empty: 'grokAccounts.empty.description',
    deleteBody: 'grokAccounts.delete.body',
    identity: (account, t) => account.authMode === 'apiKey'
      ? t('grokAccounts.identity.apiKey')
      : t('grokAccounts.identity.grok', { email: account.email ?? '?', plan: account.plan ?? '?' }),
  },
  copilot: {
    description: 'copilotAccounts.section.description',
    banner: 'copilotAccounts.banner',
    empty: 'copilotAccounts.empty.description',
    deleteBody: 'copilotAccounts.delete.body',
    identity: (account, t) => !account.login
      ? null
      : account.host && account.host !== 'https://github.com'
        ? t('copilotAccounts.identity.host', { login: account.login, host: account.host.replace(/^https:\/\//, '') })
        : t('copilotAccounts.identity', { login: account.login }),
  },
  antigravity: {
    description: 'antigravityAccounts.section.description',
    banner: 'antigravityAccounts.banner',
    empty: 'antigravityAccounts.empty.description',
    deleteBody: 'antigravityAccounts.delete.body',
    identity: (account, t) => [account.email, account.plan, t(ANTIGRAVITY_METHODS[account.authMode ?? 'oauth-personal'])].filter(Boolean).join(' · '),
    // A key or the Agent Platform is configured rather than signed in: Google checks it on use.
    ready: (account) => account.authMode === 'gemini-api-key' || account.authMode === 'agent-platform' ? 'antigravityAccounts.status.configured' : 'accounts.status.ready',
  },
}

/**
 * The Accounts tab of one CLI's settings. The CLI page is keyed by the CLI, so moving from one
 * CLI's tab to another's starts afresh, with no dialog left open.
 */
export function HomeAccountsTab<A extends HomeAccountAgent>({ agent }: { agent: A }) {
  const t = useTranslate()
  const page: PageText<A> = PAGES[agent]
  const phone = usePhoneLayout()
  const { accounts = [], query } = useAgentAccounts(agent)
  const create = useCreateAgentAccount()
  const [adding, setAdding] = useState(false)
  const [label, setLabel] = useState('')
  // A new account goes straight to its sign-in: an account without one is of no use yet.
  const [signingIn, setSigningIn] = useState<string | null>(null)

  const signingInAccount = accounts.find((account) => account.id === signingIn) ?? null

  const openForm = () => {
    setLabel('')
    create.reset()
    setAdding(true)
  }

  const hint = <>{t(page.description)}<br /><br />{t(page.banner)}</>
  return (
    <SettingsStack>
      {isHostLoginAgent(agent) ? <HostLoginGroup agent={agent} /> : null}

      {!phone ? (
        <SettingsList query={query} title={t('accounts.existing.title')} count={accounts.length} hint={hint} failed={t('accounts.loadError')}
          action={<Button size="low" variant="ghost" icon={<Plus size={14} />} onClick={openForm}>{t('accounts.create.open')}</Button>}
          empty={accounts.length === 0 && { icon: <IdCard />, title: t('accounts.empty.title'), text: t(page.empty), action: <Button size="sm" icon={<Plus size={16} />} onClick={openForm}>{t('accounts.create.open')}</Button> }}>
          {() => accounts.map((account) => <AccountRow key={account.id} agent={agent} account={account} onSignIn={() => setSigningIn(account.id)} />)}
        </SettingsList>
      ) : (
      /* The heading stays when the list is empty: its hint and Add button are the way in. */
      <SettingsGroup
        title={t('accounts.existing.title')}
        count={accounts.length}
        hint={hint}
        action={<GroupAction icon={<Plus size={15} />} label={t('accounts.create.open')} onClick={openForm} />}
      >
        {accounts.length === 0 ? (
          <li><EmptyState icon={<IdCard size={22} />} title={t('accounts.empty.title')} description={t(page.empty)} /></li>
        ) : accounts.map((account) => <AccountRow key={account.id} agent={agent} account={account} onSignIn={() => setSigningIn(account.id)} />)}
      </SettingsGroup>
      )}

      <FormDialog
        open={adding}
        onOpenChange={setAdding}
        title={t('accounts.create.title')}
        submitLabel={create.isPending ? t('accounts.create.pending') : t(phone ? 'accounts.create.action' : 'signIn.createAndSignIn')}
        busy={create.isPending}
        submitDisabled={!label.trim()}
        missing={!label.trim() && { text: t('signIn.nameAccount') }}
        initialFocus="field"
        onSubmit={() => create.mutate({ agent, label: label.trim() }, { onSuccess: (account) => { setAdding(false); setSigningIn(account.id) } })}
      >
        <Field label={t('accounts.label.label')} explain={t('accounts.label.hint')} value={label}
          onChange={(event) => setLabel(event.target.value)} maxLength={60} autoFocus required />
        {refusalOf(create.error) ? <Banner>{refusalOf(create.error)}</Banner> : null}
      </FormDialog>

      {!signingInAccount ? null : phone ? <SignInDialog agent={agent} account={signingInAccount} onClose={() => setSigningIn(null)} />
        : <AccountSignIn agent={agent} account={signingInAccount} onClose={() => setSigningIn(null)} />}
    </SettingsStack>
  )
}

function AccountRow<A extends HomeAccountAgent>({ agent, account, onSignIn }: { agent: A; account: AgentAccount<A>; onSignIn: () => void }) {
  const t = useTranslate()
  const page: PageText<A> = PAGES[agent]
  const rename = useRenameAgentAccount(agent)
  const remove = useDeleteAgentAccount(agent)
  const logout = useStopAccountLogin(agent, account.id)
  const [editing, setEditing] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const [label, setLabel] = useState(account.label)
  const ready = account.status === 'ready'
  const phone = usePhoneLayout()

  const openEdit = () => {
    setLabel(account.label)
    rename.reset()
    setEditing(true)
  }
  const dialogs = (
    <>
      <FormDialog
        open={editing}
        onOpenChange={setEditing}
        title={t('accounts.edit.title', { label: account.label })}
        submitLabel={rename.isPending ? t('accounts.edit.pending') : t('accounts.edit.action')}
        busy={rename.isPending}
        submitDisabled={!label.trim() || label.trim() === account.label}
        initialFocus="field"
        onSubmit={() => rename.mutate({ id: account.id, label: label.trim() }, { onSuccess: () => setEditing(false) })}
      >
        <Field label={t('accounts.label.label')} value={label} onChange={(event) => setLabel(event.target.value)}
          maxLength={60} autoFocus required />
        {refusalOf(rename.error) ? <Banner>{refusalOf(rename.error)}</Banner> : null}
      </FormDialog>

      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title={t('accounts.delete.title', { label: account.label })}
        confirmLabel={t('accounts.delete.confirm')}
        tone="critical"
        busy={remove.isPending}
        onConfirm={() => remove.mutate(account.id)}
      >
        {t(page.deleteBody)}
        {!phone && refusalOf(remove.error) ? <RowCause live tone="critical">{refusalOf(remove.error)}</RowCause> : null}
      </ConfirmDialog>
    </>
  )

  if (!phone) {
    const actions = (Item: typeof MenuItem | typeof ContextMenuItem) => <>
      <Item icon={<Pencil size={16} />} onSelect={openEdit}>{t('accounts.action.edit')}</Item>
      {ready ? <Item icon={<LogOut size={16} />} onSelect={() => logout.mutate()}>{t('accounts.action.logout')}</Item> : null}
      <Item icon={<Trash2 size={16} />} tone="critical" onSelect={() => setConfirming(true)}>{t('accounts.action.delete')}</Item>
    </>
    return <>
      <ListRow
        icon={ready && ACCOUNT_SOURCES[agent].toSummary(account).kind === 'apiKey' ? <KeyRound size={16} /> : <IdCard size={16} />}
        title={account.label}
        tag={<Tag tone={ready ? 'positive' : undefined}>{t(ready ? page.ready?.(account) ?? 'accounts.status.ready' : 'accounts.status.pending')}</Tag>}
        detail={(ready ? page.identity(account, t) : null) ?? t('accounts.updatedAt', { date: formatDateTime(account.updatedAt) })}
        menu={actions(ContextMenuItem)}
        below={refusalOf(logout.error) ? <RowCause live tone="critical">{refusalOf(logout.error)}</RowCause> : undefined}
        trailing={<>
          {ready ? null : <Button size="sm" variant="secondary" onClick={onSignIn}>{t('accounts.login.open')}</Button>}
          <Menu trigger={<IconButton size="sm" label={t('accounts.actions', { label: account.label })}><Ellipsis size={16} /></IconButton>}>{actions(MenuItem)}</Menu>
        </>}
      />
      {dialogs}
    </>
  }

  return (
    <SettingsRow
      icon={<IdCard size={16} />}
      title={<>
        <span className="truncate">{account.label}</span>
        {ready ? <Badge tone="positive">{t(page.ready?.(account) ?? 'accounts.status.ready')}</Badge> : <Badge>{t('accounts.status.pending')}</Badge>}
      </>}
      detail={(ready ? page.identity(account, t) : null) ?? t('accounts.updatedAt', { date: formatDateTime(account.updatedAt) })}
    >
      {ready ? (
        <IconButton label={t('accounts.action.logout')} disabled={logout.isPending} onClick={() => logout.mutate()}>
          <LogOut size={15} />
        </IconButton>
      ) : (
        <Button size="sm" variant="secondary" onClick={onSignIn}>{t('accounts.login.open')}</Button>
      )}
      <IconButton label={t('accounts.action.edit')} onClick={openEdit}><Pencil size={15} /></IconButton>
      <IconButton label={t('accounts.action.delete')} onClick={() => setConfirming(true)} className="hover:text-critical">
        <Trash2 size={15} />
      </IconButton>
      {dialogs}
    </SettingsRow>
  )
}

/** The sign-in methods in a window, closed by itself once the CLI reports the account ready. */
function SignInDialog<A extends HomeAccountAgent>({ agent, account, onClose }: { agent: A; account: AgentAccount<A>; onClose: () => void }) {
  const t = useTranslate()
  const ready = account.status === 'ready'
  useEffect(() => { if (ready) onClose() }, [ready, onClose])
  return (
    <FormDialog open onOpenChange={(open) => { if (!open) onClose() }} title={t('accounts.login.title', { label: account.label })} footer={null}>
      <LoginControls agent={agent} account={account} bare />
    </FormDialog>
  )
}
