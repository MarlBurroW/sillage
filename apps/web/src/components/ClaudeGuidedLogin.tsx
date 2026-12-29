import { ExternalLink, IdCard, KeyRound, LogIn } from 'lucide-react'
import { useEffect, useId, useRef, useState, type FormEvent } from 'react'
import type { ClaudeLoginStatusDto } from '@sillage/protocol'
import { SignInBusy, SignInFailure, SignInPage, SignInStep, SignInSteps } from './settings/SignInKit'
import { FormDialog } from './settings/SettingsKit'
import { Banner, Button, Card, CardBody, CardHeader, Field, InfoHint, Input } from './ui'
import * as Sheet from './ui/Sheet'
import { refusalOf } from '../lib/api'
import { useTranslate, type MessageKey } from '../lib/i18n'
import { useCurrentUser } from '../lib/session'
import { pushToast } from '../lib/toasts'
import { usePhoneLayout } from '../lib/viewport'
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

/** Why it failed, in the reader's language when the server names it, and the CLI's own words when it gave some. */
function failureOf(status: ClaudeLoginStatusDto): { key: MessageKey | null; words: string | null } | null {
  const { state, kind, errorCode, error } = status
  if (state !== 'failed' || (!errorCode && !error)) return null
  // Servers before error codes sent a whole sentence: show it as it came.
  if (!errorCode) return { key: null, words: error }
  return {
    // A refused host code ends that CLI: the server opened a new link.
    key: errorCode === 'refused' && kind === 'host' ? 'claudeAccounts.loginError.refusedNewLink' : `claudeAccounts.loginError.${errorCode}`,
    words: errorCode === 'refused' || errorCode === 'cliExited' || errorCode === 'checkTimeout' || errorCode === 'noUrl' ? error : null,
  }
}

function LoginFailure({ status }: { status: ClaudeLoginStatusDto }) {
  const t = useTranslate()
  const failure = failureOf(status)
  if (!failure) return null
  if (!failure.key) return <Banner>{failure.words}</Banner>
  return (
    <Banner>
      <span className="font-medium">{t(failure.key)}</span>
      {failure.words ? <span className="mt-1 block whitespace-pre-wrap break-words text-xs">{failure.words}</span> : null}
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
  const guided = useGuidedLogin(initial)
  const host = initial.kind === 'host'
  return (
    <Card>
      <CardHeader
        title={t(host ? 'claudeAccounts.hostLogin.title' : 'claudeAccounts.guided.title')}
        icon={host ? <KeyRound size={16} /> : <IdCard size={16} />}
      />
      <CardBody className="flex flex-col gap-4">
        <LoginSteps guided={guided} onClose={onClose} />
      </CardBody>
    </Card>
  )
}

/**
 * The same in a window. Only its buttons close it: the code is fetched in another app or tab, and a
 * stray tap on the way back must not throw the sign-in away.
 */
export function GuidedLoginDialog({ title, login, failure = null, onRetry, onClose }: {
  title: string
  /** Null while the server starts the CLI. */
  login: ClaudeLoginStatusDto | null
  /** Why it did not start. */
  failure?: string | null
  /** Starts it again, from a new page. */
  onRetry: () => void
  onClose: () => void
}) {
  const t = useTranslate()
  const guided = useGuidedLogin(login)
  const phone = usePhoneLayout()
  const close = () => {
    guided.drop()
    onClose()
  }
  if (!phone) return <DeskGuidedLogin title={title} guided={guided} failure={failure} onRetry={onRetry} onClose={onClose} onDrop={close} />
  return (
    <Sheet.Root open onOpenChange={(next) => { if (!next) close() }}>
      <Sheet.Content width="34rem" sticky={login !== null} dirty={false}>
        <Sheet.Header title={title} />
        <Sheet.Body className="flex flex-col gap-4">
          {login ? <LoginSteps guided={guided} onClose={onClose} />
            : failure ? <Banner>{failure}</Banner>
              : <p className="text-sm text-ink-faint">{t('claudeAccounts.guided.starting')}</p>}
        </Sheet.Body>
      </Sheet.Content>
    </Sheet.Root>
  )
}

/** One sign-in under way, or null while the server starts it: how it stands, the code typed so far, and what ends it. */
function useGuidedLogin(login: ClaudeLoginStatusDto | null) {
  const loginId = login?.loginId ?? null
  const { data: polled } = useClaudeLoginStatus(loginId)
  const submit = useSubmitClaudeLoginCode(loginId)
  const cancel = useCancelClaudeLogin()
  // With the page it was read on: a refused host code opens another one, which gives another code.
  const [typed, setTyped] = useState<{ page: string | null; code: string }>({ page: null, code: '' })
  // Code submission places its response in the same query state, which remains authoritative.
  const status = polled ?? login
  return {
    status,
    typed,
    type: (code: string) => setTyped({ page: status?.authUrl ?? null, code }),
    submit,
    send: (code: string) => submit.mutate({ code: code.trim() }),
    drop: () => { if (login && status?.state !== 'done') cancel.mutate(login.loginId) },
  }
}
type GuidedLoginState = ReturnType<typeof useGuidedLogin>

const doneText = (t: ReturnType<typeof useTranslate>, status: ClaudeLoginStatusDto) =>
  status.kind === 'host' ? t('claudeAccounts.hostLogin.done') : t('claudeAccounts.guided.done', { label: status.account?.label ?? '' })

/** What a CLI still alive gives another try at: the page is still there, and the code can be pasted again. */
const PASTES_AGAIN: ReadonlySet<string | null> = new Set(['refused', 'otherFlow', 'checkTimeout'])

/** On larger screens: one step after the other in a window that closes by itself, and starts again when the CLI gave up. */
function DeskGuidedLogin({ title, guided, failure, onRetry, onClose, onDrop }: {
  title: string
  guided: GuidedLoginState
  failure: string | null
  onRetry: () => void
  onClose: () => void
  onDrop: () => void
}) {
  const t = useTranslate()
  const field = useId()
  const { status, typed, submit } = guided
  const host = status?.kind === 'host'
  const refusal = status ? failureOf(status) : null
  const over = Boolean(failure) || (status?.state === 'failed' && !PASTES_AGAIN.has(status.errorCode))
  const page = over ? null : status?.authUrl
  const code = typed.page === page ? typed.code : ''
  const checking = submit.isPending || status?.state === 'checking'
  const done = status?.state === 'done' ? status : null
  const refused = refusal && !over ? <SignInFailure output={refusal.words}>{refusal.key ? t(refusal.key) : null}</SignInFailure> : null

  useEffect(() => {
    if (!done) return
    pushToast({ kind: 'said', about: 'sign-in', text: doneText(t, done) }, { ttlMs: 6000 })
    onClose()
    // Once, as it ends: the callbacks are new on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [done])

  return (
    <FormDialog open sticky={status !== null} dirty={false} title={title} onOpenChange={(next) => { if (!next) onDrop() }}
      onSubmit={page ? () => { if (!checking && code.trim()) guided.send(code) } : undefined}
      footer={
        <Sheet.Footer missing={page && !code.trim() ? { text: t('signIn.pasteCode'), field } : null}>
          <Button type="button" size="sm" variant="ghost" onClick={onDrop}>{t(over ? 'common.close' : 'common.cancel')}</Button>
          {over ? <Button type="button" size="sm" onClick={onRetry}>{t('hostLogin.retry')}</Button>
            : page ? <Button type="submit" size="sm" busy={checking} disabled={!code.trim()}>{t(checking ? 'claudeAccounts.guided.checking' : 'claudeAccounts.guided.submit')}</Button> : null}
        </Sheet.Footer>
      }>
      {over ? <SignInFailure output={refusal?.key ? refusal.words : null}>{failure ?? (refusal?.key ? t(refusal.key) : refusal?.words)}</SignInFailure>
        : !page ? <>{refused}<SignInBusy>{t('claudeAccounts.guided.starting')}</SignInBusy></> : (
          <>
            <SignInSteps>
              <SignInStep n={1}>
                {t(host ? 'signIn.claude.open.host' : 'signIn.claude.open')}
                <SignInPage first href={page}>{t('claudeAccounts.guided.openLink')}</SignInPage>
              </SignInStep>
              <SignInStep n={2}>{t('claudeAccounts.guided.step.authorize')}</SignInStep>
              <SignInStep n={3}>
                <span className="desk-label"><label htmlFor={field}>{t('signIn.claude.paste')}</label><InfoHint label={t('claudeAccounts.guided.code.label')}>{t('claudeAccounts.guided.code.hint')}</InfoHint></span>
                {/* Read-only rather than off while it is checked: the focus stays, and the code can be corrected. */}
                <Input id={field} kind="token" className="w-full font-mono" value={code} onChange={(event) => guided.type(event.target.value)} readOnly={checking} autoComplete="off" invalid={Boolean(refused)} />
              </SignInStep>
            </SignInSteps>
            {checking ? null : refused}
            {refusalOf(submit.error) ? <SignInFailure>{refusalOf(submit.error)}</SignInFailure> : null}
          </>
        )}
    </FormDialog>
  )
}

function LoginSteps({ guided, onClose }: { guided: GuidedLoginState; onClose: () => void }) {
  const t = useTranslate()
  const { submit, typed: { code } } = guided
  const status = guided.status!
  const host = status.kind === 'host'

  const send = (event: FormEvent) => {
    event.preventDefault()
    guided.send(code)
  }

  const close = () => {
    guided.drop()
    onClose()
  }

  if (status.state === 'done') {
    return (
      <>
        <Banner tone="positive">
          {doneText(t, status)}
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
        onChange={(event) => guided.type(event.target.value)}
        autoComplete="off"
        disabled={status.state === 'starting' || status.state === 'checking'}
        required
      />
      <LoginFailure status={status} />
      {refusalOf(submit.error) ? <Banner>{refusalOf(submit.error)}</Banner> : null}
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
      <Button type="button" size={size} variant={variant} icon={<LogIn size={15} className="roomy:size-4" />} onClick={begin} disabled={start.isPending}>
        {t('claudeAccounts.hostLogin.open')}
      </Button>
      {open ? (
        <GuidedLoginDialog
          title={t('claudeAccounts.hostLogin.title')}
          login={login}
          failure={start.isError ? refusalOf(start.error) ?? t('claudeAccounts.hostLogin.failedToStart') : null}
          onRetry={begin}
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
