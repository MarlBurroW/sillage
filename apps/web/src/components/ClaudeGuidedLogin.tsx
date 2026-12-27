import { ExternalLink, IdCard, KeyRound, LogIn } from 'lucide-react'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import type { ClaudeLoginStatusDto } from '@sillage/protocol'
import { Banner, Button, Card, CardBody, CardHeader, Field } from './ui'
import * as Sheet from './ui/Sheet'
import { ApiRequestError } from '../lib/api'
import { useTranslate } from '../lib/i18n'
import { useCurrentUser } from '../lib/session'
import {
  useCancelClaudeLogin,
  useClaudeLoginStatus,
  useStartClaudeHostLogin,
  useSubmitClaudeLoginCode,
} from '../lib/claude-accounts'

/**
 * The guided Claude sign-in, shared by additional accounts (`claude setup-token`) and the host
 * CLI (`claude auth login`): the server drives the CLI, the screen shows its link and forwards the
 * code. Outside the settings page so a conversation can offer the host sign-in where it failed.
 */

const errorOf = (error: unknown): string | null =>
  error instanceof ApiRequestError ? error.message : null

/** The failure in the reader's language, then the CLI's own words when it gave some. */
function LoginFailure({ status }: { status: ClaudeLoginStatusDto }) {
  const t = useTranslate()
  if (status.state !== 'failed' || (!status.errorCode && !status.error)) return null
  // Servers before error codes sent a whole sentence: show it as it came.
  if (!status.errorCode) return <Banner>{status.error}</Banner>
  const detail = status.errorCode === 'refused' || status.errorCode === 'cliExited' || status.errorCode === 'checkTimeout' || status.errorCode === 'noUrl'
    ? status.error
    : null
  return (
    <Banner>
      <span className="font-medium">
        {/* A refused host code ends that CLI: the server opened a new link. */}
        {t(status.errorCode === 'refused' && status.kind === 'host' ? 'claudeAccounts.loginError.refusedNewLink' : `claudeAccounts.loginError.${status.errorCode}`)}
      </span>
      {detail ? <span className="mt-1 block whitespace-pre-wrap break-words text-xs">{detail}</span> : null}
    </Banner>
  )
}

/**
 * Visible CLI steps: URL to open, code to paste, then the result. Rejected codes can be re-entered
 * without starting over: setup-token keeps its CLI alive, and the server starts `auth login` again
 * with a fresh link.
 */
export function GuidedLogin({ initial, onClose }: { initial: ClaudeLoginStatusDto; onClose: () => void }) {
  const t = useTranslate()
  const host = initial.kind === 'host'
  return (
    <Card>
      <CardHeader
        title={t(host ? 'claudeAccounts.hostLogin.title' : 'claudeAccounts.guided.title')}
        icon={host ? <KeyRound size={16} /> : <IdCard size={16} />}
      />
      <CardBody className="flex flex-col gap-4">
        <LoginSteps initial={initial} onClose={onClose} />
      </CardBody>
    </Card>
  )
}

/**
 * The same in a window. Only its buttons close it: the code is fetched in another app or tab, and a
 * stray tap on the way back must not throw the sign-in away.
 */
export function GuidedLoginDialog({ title, login, failure = null, onClose }: {
  title: string
  /** Null while the server starts the CLI. */
  login: ClaudeLoginStatusDto | null
  /** Why it did not start. */
  failure?: string | null
  onClose: () => void
}) {
  const t = useTranslate()
  const { data: polled } = useClaudeLoginStatus(login?.loginId ?? null)
  const cancel = useCancelClaudeLogin()
  const close = () => {
    if (login && (polled ?? login).state !== 'done') cancel.mutate(login.loginId)
    onClose()
  }
  return (
    <Sheet.Root open onOpenChange={(next) => { if (!next) close() }}>
      <Sheet.Content width="34rem" sticky={login !== null} dirty={false}>
        <Sheet.Header title={title} />
        <Sheet.Body className="flex flex-col gap-4">
          {login ? <LoginSteps initial={login} onClose={onClose} />
            : failure ? <Banner>{failure}</Banner>
              : <p className="text-sm text-ink-faint">{t('claudeAccounts.guided.starting')}</p>}
        </Sheet.Body>
      </Sheet.Content>
    </Sheet.Root>
  )
}

function LoginSteps({ initial, onClose }: { initial: ClaudeLoginStatusDto; onClose: () => void }) {
  const t = useTranslate()
  const { data: polled } = useClaudeLoginStatus(initial.loginId)
  const submit = useSubmitClaudeLoginCode(initial.loginId)
  const cancel = useCancelClaudeLogin()
  const [code, setCode] = useState('')
  // Code submission places its response in the same query state, which remains authoritative.
  const status = polled ?? initial
  const host = status.kind === 'host'

  const send = (event: FormEvent) => {
    event.preventDefault()
    submit.mutate({ code: code.trim() })
  }

  const close = () => {
    if (status.state !== 'done') cancel.mutate(initial.loginId)
    onClose()
  }

  if (status.state === 'done') {
    return (
      <>
        <Banner tone="positive">
          {host ? t('claudeAccounts.hostLogin.done') : t('claudeAccounts.guided.done', { label: status.account?.label ?? '' })}
        </Banner>
        <div>
          <Button type="button" onClick={onClose}>
            {t('common.close')}
          </Button>
        </div>
      </>
    )
  }
  return (
    <form onSubmit={send} className="flex flex-col gap-4">
      <ol className="flex list-decimal flex-col gap-2 pl-5 text-sm text-ink-soft">
        <li>
          {t(host ? 'claudeAccounts.hostLogin.step.open' : 'claudeAccounts.guided.step.open')}{' '}
          {status.authUrl ? (
            <a
              href={status.authUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 text-accent underline-offset-2 hover:underline"
            >
              {t('claudeAccounts.guided.openLink')}
              <ExternalLink size={14} />
            </a>
          ) : (
            <span className="text-ink-faint">{t('claudeAccounts.guided.starting')}</span>
          )}
        </li>
        <li>{t('claudeAccounts.guided.step.authorize')}</li>
        <li>{t('claudeAccounts.guided.step.paste')}</li>
      </ol>
      <Field
        label={t('claudeAccounts.guided.code.label')}
        kind="token"
        hint={t('claudeAccounts.guided.code.hint')}
        value={code}
        onChange={(event) => setCode(event.target.value)}
        autoComplete="off"
        disabled={status.state === 'starting' || status.state === 'checking'}
        required
      />
      <LoginFailure status={status} />
      {errorOf(submit.error) ? <Banner>{errorOf(submit.error)}</Banner> : null}
      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" disabled={submit.isPending || status.state === 'checking' || status.state === 'starting'}>
          {submit.isPending || status.state === 'checking'
            ? t('claudeAccounts.guided.checking')
            : t('claudeAccounts.guided.submit')}
        </Button>
        <Button type="button" variant="ghost" onClick={close}>
          {t('common.cancel')}
        </Button>
      </div>
    </form>
  )
}

/**
 * "Sign in again" for the host CLI: starts `claude auth login` on the server and follows it in a
 * dialog. Administrators only; callers hide it from others, whom the server would refuse.
 */
export function HostSignInButton({ size = 'sm', variant = 'secondary', startNow = false, onStarted }: {
  size?: 'sm' | 'md'
  variant?: 'primary' | 'secondary'
  /** Press it on mount: the expiry notification's button lands here to sign in, not to look. */
  startNow?: boolean
  /** Called once a mount-time start happened, so the caller can drop what asked for it. */
  onStarted?: () => void
}) {
  const t = useTranslate()
  const start = useStartClaudeHostLogin()
  const [login, setLogin] = useState<ClaudeLoginStatusDto | null>(null)
  const [open, setOpen] = useState(false)

  const begin = () => {
    setLogin(null)
    start.reset()
    setOpen(true)
    start.mutate(undefined, { onSuccess: setLogin })
  }
  const startedRef = useRef(false)
  useEffect(() => {
    if (!startNow || startedRef.current) return
    startedRef.current = true
    begin()
    onStarted?.()
    // Once per mount: `begin` is a fresh closure on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [startNow])
  const close = () => {
    setOpen(false)
    setLogin(null)
  }

  return (
    <>
      <Button type="button" size={size} variant={variant} icon={<LogIn size={15} />} onClick={begin} disabled={start.isPending}>
        {t('claudeAccounts.hostLogin.open')}
      </Button>
      {open ? (
        <GuidedLoginDialog
          title={t('claudeAccounts.hostLogin.title')}
          login={login}
          failure={start.isError ? errorOf(start.error) ?? t('claudeAccounts.hostLogin.failedToStart') : null}
          onClose={close}
        />
      ) : null}
    </>
  )
}

/** Under a turn the host sign-in refused: the fix for administrators, who to ask for everyone else. */
export function HostSignInFix() {
  const t = useTranslate()
  const { data: user } = useCurrentUser()
  if (!user) return null
  return user.isAdmin
    ? <div className="mt-2"><HostSignInButton variant="primary" /></div>
    : <span className="mt-1 block text-xs">{t('claudeAccounts.hostLogin.askAdmin')}</span>
}
