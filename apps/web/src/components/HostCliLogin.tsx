import { ExternalLink, KeyRound, LogIn, RefreshCw } from 'lucide-react'
import { useState } from 'react'
import type { HostLoginAgent, HostLoginDto } from '@sillage/protocol'
import { Badge, Banner, Button, IconButton } from './ui'
import { AGENT_LABELS } from './AgentIcon'
import { FormDialog, SettingsGroup, SettingsRow } from './settings/SettingsKit'
import { ApiRequestError } from '../lib/api'
import { useTranslate } from '../lib/i18n'
import { useCurrentUser } from '../lib/session'
import { useCancelHostLogin, useHostLogin, useRefreshHostLogin, useStartHostLogin } from '../lib/host-logins'

/**
 * The host sign-in of Codex, Grok and Copilot: the CLI's own login, which every conversation
 * without an additional account uses. The server runs the CLI's device-code login in its usual
 * home; the screen shows the code and waits for the user to confirm it in their own browser.
 * Claude's equivalent is `ClaudeGuidedLogin`, whose flow takes a pasted code instead.
 */

/** What an administrator would type on the machine instead, behind the info icon. */
const TERMINAL_LOGIN: Record<HostLoginAgent, string> = {
  codex: 'codex login --device-auth',
  grok: 'grok login --device-auth',
  copilot: 'copilot login',
}

const errorOf = (error: unknown): string | null =>
  error instanceof ApiRequestError ? error.message : null

/** "Host CLI" group of an account page, for administrators: state, identity, sign in again. */
export function HostLoginGroup({ agent }: { agent: HostLoginAgent }) {
  const t = useTranslate()
  const { data: user } = useCurrentUser()
  const admin = Boolean(user?.isAdmin)
  const { data, isPending } = useHostLogin(agent, admin)
  const refresh = useRefreshHostLogin(agent)
  if (!admin) return null
  const state = data?.state ?? 'unavailable'
  return (
    <SettingsGroup title={t('hostLogin.group')} hint={t('hostLogin.description')}>
      <SettingsRow
        icon={<KeyRound size={16} />}
        title={<>
          <span className="truncate">{t('hostLogin.title')}</span>
          <Badge tone={state === 'connected' || state === 'env' ? 'positive' : 'neutral'}>
            {t(isPending ? 'hostLogin.checking' : `hostLogin.state.${state}`)}
          </Badge>
        </>}
        hintLabel={t('hostLogin.renewInfo')}
        hint={<>
          {t('hostLogin.renewHint')} <code>{TERMINAL_LOGIN[agent]}</code>
          {state === 'env' ? <><br /><br />{t('hostLogin.envHint')}</> : null}
          {/* Codex refuses device codes until the ChatGPT account allows them. */}
          {agent === 'codex' ? <><br /><br />{t('codexAccounts.device.hint')}</> : null}
        </>}
        detail={data?.identity ?? undefined}
      >
        <IconButton label={t('hostLogin.refresh')} size="sm" disabled={isPending || refresh.isPending} onClick={() => refresh.mutate()}>
          <RefreshCw size={15} />
        </IconButton>
        <HostLoginButton agent={agent} variant={state === 'disconnected' ? 'primary' : 'secondary'} />
      </SettingsRow>
    </SettingsGroup>
  )
}

/**
 * "Sign in again": starts the CLI's device-code login and follows it in a window. Closing the
 * window before the code is confirmed stops the CLI, which leaves the current sign-in untouched.
 */
export function HostLoginButton({ agent, variant = 'secondary' }: { agent: HostLoginAgent; variant?: 'primary' | 'secondary' }) {
  const t = useTranslate()
  const [open, setOpen] = useState(false)
  const start = useStartHostLogin(agent)
  const cancel = useCancelHostLogin(agent)
  const { data } = useHostLogin(agent, open)
  // The start's answer leads until polling takes over: it carries the code at once.
  const status = data ?? start.data
  const login = status?.login

  const begin = () => {
    start.reset()
    setOpen(true)
    start.mutate()
  }
  const close = () => {
    if (login?.state === 'pending') cancel.mutate()
    setOpen(false)
  }

  return (
    <>
      <Button type="button" size="sm" variant={variant} icon={<LogIn size={15} />} onClick={begin} disabled={start.isPending}>
        {t('hostLogin.open')}
      </Button>
      <FormDialog
        open={open}
        onOpenChange={(next) => { if (!next) close() }}
        title={t('hostLogin.dialogTitle', { cli: AGENT_LABELS[agent] })}
        footer={null}
      >
        <HostLoginSteps
          login={start.isPending ? undefined : login}
          startError={start.isError ? (errorOf(start.error) ?? t('hostLogin.failedToStart')) : null}
          onRetry={begin}
          onClose={close}
        />
      </FormDialog>
    </>
  )
}

function HostLoginSteps({ login, startError, onRetry, onClose }: {
  login: HostLoginDto['login'] | undefined
  startError: string | null
  onRetry: () => void
  onClose: () => void
}) {
  const t = useTranslate()
  if (startError) {
    return (
      <div className="flex flex-col gap-3">
        <Banner>{startError}</Banner>
        <div className="flex gap-2"><Button size="sm" onClick={onRetry}>{t('hostLogin.retry')}</Button></div>
      </div>
    )
  }
  if (login?.state === 'done') {
    return (
      <div className="flex flex-col gap-3">
        <Banner tone="positive">{t('hostLogin.done')}</Banner>
        <div><Button size="sm" onClick={onClose}>{t('common.close')}</Button></div>
      </div>
    )
  }
  if (login?.state === 'failed') {
    return (
      <div className="flex flex-col gap-3">
        <Banner>{login.error ?? t('hostLogin.failedToStart')}</Banner>
        <div className="flex gap-2">
          <Button size="sm" onClick={onRetry}>{t('hostLogin.retry')}</Button>
          <Button size="sm" variant="ghost" onClick={onClose}>{t('common.close')}</Button>
        </div>
      </div>
    )
  }
  if (login?.state !== 'pending' || !login.userCode) {
    return <p className="text-sm text-ink-faint">{t('hostLogin.starting')}</p>
  }
  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm text-ink-soft">{t('hostLogin.instructions')}</p>
      <div className="flex flex-wrap items-center gap-3">
        <code className="rounded-md bg-sunken px-3 py-2 font-mono text-lg tracking-widest text-ink">{login.userCode}</code>
        <a
          href={login.verificationUrl ?? '#'}
          target="_blank"
          rel="noreferrer"
          className="inline-flex items-center gap-1 text-sm text-accent underline-offset-2 hover:underline"
        >
          {t('hostLogin.openPage')}
          <ExternalLink size={14} />
        </a>
      </div>
      <p className="text-xs text-ink-faint">{t('hostLogin.waiting')}</p>
      <div><Button size="sm" variant="ghost" onClick={onClose}>{t('common.cancel')}</Button></div>
    </div>
  )
}

/** Under a turn the host sign-in refused: the fix for administrators, who to ask for everyone else. */
export function HostLoginFix({ agent }: { agent: HostLoginAgent }) {
  const t = useTranslate()
  const { data: user } = useCurrentUser()
  if (!user) return null
  return user.isAdmin
    ? <div className="mt-2"><HostLoginButton agent={agent} variant="primary" /></div>
    : <span className="mt-1 block text-xs">{t('hostLogin.askAdmin', { cli: AGENT_LABELS[agent] })}</span>
}
