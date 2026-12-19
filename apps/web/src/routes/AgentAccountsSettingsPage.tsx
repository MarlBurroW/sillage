import { IdCard, LogOut, Pencil, Plus, Trash2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import { isHostLoginAgent } from '@sillage/protocol'
import { Badge, Banner, Button, ConfirmDialog, EmptyState, Field, IconButton } from '../components/ui'
import { FormDialog, SettingsGroup, SettingsHeader, SettingsRow } from '../components/settings/SettingsKit'
import { HostLoginGroup } from '../components/HostCliLogin'
import { ANTIGRAVITY_METHODS, LoginControls } from '../components/AccountLogin'
import { ApiRequestError } from '../lib/api'
import { formatDateTime } from '../lib/dates'
import { useTranslate, type MessageKey } from '../lib/i18n'
import {
  useAgentAccounts,
  useCreateAgentAccount,
  useDeleteAgentAccount,
  useRenameAgentAccount,
  useStopAccountLogin,
  type AgentAccount,
  type HomeAccountAgent,
} from '../lib/agent-accounts'

/**
 * Additional accounts of Codex, Grok, Copilot and Antigravity for the Sillage account.
 *
 * Accounts start empty with a name, then sign in within a home of their own: the CLI drives the
 * sign-in there (a device code, an API key, Google's page for Antigravity); the screen shows what
 * to do and waits for completion. No secrets return here, at most an email, a login and a plan.
 * Claude's page stays apart: its accounts are created from a token once signed in.
 */

const errorOf = (error: unknown): string | null =>
  error instanceof ApiRequestError ? error.message : null

type Translate = ReturnType<typeof useTranslate>

interface PageText<A extends HomeAccountAgent> {
  title: MessageKey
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
    title: 'codexAccounts.section.title',
    description: 'codexAccounts.section.description',
    banner: 'codexAccounts.banner',
    empty: 'codexAccounts.empty.description',
    deleteBody: 'codexAccounts.delete.body',
    identity: (account, t) => account.authMode === 'apiKey'
      ? t('codexAccounts.identity.apiKey')
      : t('codexAccounts.identity.chatgpt', { email: account.email ?? '?', plan: account.planType ?? '?' }),
  },
  grok: {
    title: 'grokAccounts.section.title',
    description: 'grokAccounts.section.description',
    banner: 'grokAccounts.banner',
    empty: 'grokAccounts.empty.description',
    deleteBody: 'grokAccounts.delete.body',
    identity: (account, t) => account.authMode === 'apiKey'
      ? t('grokAccounts.identity.apiKey')
      : t('grokAccounts.identity.grok', { email: account.email ?? '?', plan: account.plan ?? '?' }),
  },
  copilot: {
    title: 'copilotAccounts.section.title',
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
    title: 'antigravityAccounts.section.title',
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
 * One page per CLI, at the same settings addresses as before. Keyed by the CLI so moving from one
 * CLI's page to another's starts afresh, with no dialog left open.
 */
export function AgentAccountsSettingsPage({ agent }: { agent: HomeAccountAgent }) {
  return <AccountsPage key={agent} agent={agent} />
}

function AccountsPage<A extends HomeAccountAgent>({ agent }: { agent: A }) {
  const t = useTranslate()
  const page: PageText<A> = PAGES[agent]
  const { accounts = [] } = useAgentAccounts(agent)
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

  return (
    <div className="flex flex-col gap-4">
      <SettingsHeader
        title={t(page.title)}
        description={t(page.description)}
        hint={t(page.banner)}
        action={<Button size="sm" icon={<Plus size={15} />} onClick={openForm}>{t('accounts.create.open')}</Button>}
      />

      {isHostLoginAgent(agent) ? <HostLoginGroup agent={agent} /> : null}

      {accounts.length === 0 ? (
        <EmptyState icon={<IdCard size={22} />} title={t('accounts.empty.title')} description={t(page.empty)} />
      ) : (
        <SettingsGroup title={t('accounts.existing.title')} count={accounts.length}>
          {accounts.map((account) => <AccountRow key={account.id} agent={agent} account={account} onSignIn={() => setSigningIn(account.id)} />)}
        </SettingsGroup>
      )}

      <FormDialog
        open={adding}
        onOpenChange={setAdding}
        title={t('accounts.create.title')}
        submitLabel={create.isPending ? t('accounts.create.pending') : t('accounts.create.action')}
        busy={create.isPending}
        submitDisabled={!label.trim()}
        onSubmit={() => create.mutate({ agent, label: label.trim() }, { onSuccess: (account) => { setAdding(false); setSigningIn(account.id) } })}
      >
        <Field label={t('accounts.label.label')} hint={t('accounts.label.hint')} value={label}
          onChange={(event) => setLabel(event.target.value)} maxLength={60} autoFocus required />
        {errorOf(create.error) ? <Banner>{errorOf(create.error)}</Banner> : null}
      </FormDialog>

      {signingInAccount ? (
        <SignInDialog agent={agent} account={signingInAccount} onClose={() => setSigningIn(null)} />
      ) : null}
    </div>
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

      <FormDialog
        open={editing}
        onOpenChange={setEditing}
        title={t('accounts.edit.title', { label: account.label })}
        submitLabel={rename.isPending ? t('accounts.edit.pending') : t('accounts.edit.action')}
        busy={rename.isPending}
        submitDisabled={!label.trim() || label.trim() === account.label}
        onSubmit={() => rename.mutate({ id: account.id, label: label.trim() }, { onSuccess: () => setEditing(false) })}
      >
        <Field label={t('accounts.label.label')} value={label} onChange={(event) => setLabel(event.target.value)}
          maxLength={60} autoFocus required />
        {errorOf(rename.error) ? <Banner>{errorOf(rename.error)}</Banner> : null}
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
      </ConfirmDialog>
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
