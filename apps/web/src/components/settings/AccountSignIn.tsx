import { useEffect, useId, useState } from 'react'
import type { AntigravityAuthMethod, DeviceLoginStatusDto } from '@sillage/protocol'
import {
  ACCOUNT_SOURCES,
  useAccountLoginStatus,
  useAntigravityCallback,
  useStartAccountLogin,
  useStopAccountLogin,
  type HomeAccount,
  type HomeAccountAgent,
} from '../../lib/agent-accounts'
import { refusalOf } from '../../lib/api'
import { useTranslate } from '../../lib/i18n'
import { pushToast } from '../../lib/toasts'
import { ANTIGRAVITY_METHODS, DEVICE_CODE_TEXT, type DeviceCodeText } from '../AccountLogin'
import { Button, Field, PasswordField, Select } from '../ui'
import * as Sheet from '../ui/Sheet'
import { FormDialog } from './SettingsKit'
import { SignInBusy, SignInCode, SignInFailure, SignInPage, SignInWaiting } from './SignInKit'

/**
 * The window in which an account with a home of its own signs in, on larger screens. The CLI starts as
 * it opens and stops when it closes; it leaves by itself once the account is there. `LoginControls`
 * is the same on a phone and within the steps of the first run.
 */

type Account = Pick<HomeAccount, 'id' | 'label' | 'status'>
interface WindowProps { account: Account; onClose: () => void }

export function AccountSignIn({ agent, account, onClose }: WindowProps & { agent: HomeAccountAgent }) {
  const t = useTranslate()
  const signedIn = account.status === 'ready'
  useEffect(() => {
    if (!signedIn) return
    pushToast({ kind: 'said', about: 'sign-in', text: t('signIn.signedIn', { label: account.label }) }, { ttlMs: 5000 })
    onClose()
    // Once, as the account becomes ready: the callbacks are new on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signedIn])
  const text = ACCOUNT_SOURCES[agent].signIn.includes('deviceCode') ? DEVICE_CODE_TEXT[agent] : null
  return text ? <DeviceSignIn agent={agent} account={account} text={text} onClose={onClose} /> : <GoogleSignIn account={account} onClose={onClose} />
}

/** A device code to confirm in the user's own browser, asked for at once; or an API key, for a CLI that takes one. */
function DeviceSignIn({ agent, account, text, onClose }: WindowProps & { agent: HomeAccountAgent; text: DeviceCodeText }) {
  const t = useTranslate()
  const source = ACCOUNT_SOURCES[agent]
  const status = useAccountLoginStatus(agent, account.id, true).data as DeviceLoginStatusDto | undefined
  const start = useStartAccountLogin(agent, account.id)
  const stop = useStopAccountLogin(agent, account.id)
  const [keyed, setKeyed] = useState(false)
  const [apiKey, setApiKey] = useState('')
  const key = source.signIn.includes('apiKey') ? text.apiKey : undefined

  const ask = () => {
    setKeyed(false)
    start.mutate(source.deviceCodeBody ?? { type: 'deviceCode' })
  }
  // The window is opened to sign in: asking for the code is not a step of its own. After the mount
  // rather than in it: StrictMode mounts twice, and a request sent by the first never reports back.
  useEffect(() => {
    const asked = setTimeout(ask)
    return () => clearTimeout(asked)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const waiting = start.isSuccess && status?.state === 'pending'
  const failure = start.isPending ? null : refusalOf(start.error) ?? (!keyed && start.isSuccess && status?.state === 'failed' ? status.error ?? t('hostLogin.failedToStart') : null)
  const over = !keyed && failure !== null
  const cancelCode = () => {
    if (!keyed && (start.isPending || waiting)) stop.mutate()
  }
  const leave = () => {
    cancelCode()
    onClose()
  }
  const switchToKey = () => {
    cancelCode()
    start.reset()
    setKeyed(true)
  }

  return (
    <FormDialog open sticky={waiting && !keyed} dirty={keyed && apiKey !== ''} title={t('accounts.login.title', { label: account.label })} hint={t(text.hint)}
      onOpenChange={(next) => { if (!next) leave() }}
      onSubmit={keyed ? () => { if (apiKey.trim()) start.mutate({ type: 'apiKey', apiKey: apiKey.trim() }) } : undefined}
      footer={
        <Sheet.Footer>
          {!key ? null : <Button type="button" size="sm" variant="ghost" className="mr-auto -ml-3" disabled={keyed && start.isPending} onClick={keyed ? ask : switchToKey}>{t(keyed ? 'signIn.useDevice' : 'signIn.useKey')}</Button>}
          <Button type="button" size="sm" variant="ghost" onClick={leave}>{t(over ? 'common.close' : 'common.cancel')}</Button>
          {keyed ? <Button type="submit" size="sm" busy={start.isPending} disabled={!apiKey.trim()}>{t('accounts.apiKey.action')}</Button>
            : over ? <Button type="button" size="sm" onClick={ask}>{t('hostLogin.retry')}</Button> : null}
        </Sheet.Footer>
      }>
      {keyed && key ? (
        <>
          <PasswordField label={t(key.label)} explain={t(key.hint)} value={apiKey} onChange={(event) => setApiKey(event.target.value)} autoComplete="off" autoFocus required />
          {failure ? <SignInFailure>{failure}</SignInFailure> : null}
        </>
      ) : over ? <SignInFailure>{failure}</SignInFailure>
        : waiting && status?.userCode ? (
          <>
            <SignInCode text={t('signIn.device.text')} code={status.userCode} url={status.verificationUrl} open={t(text.open)} />
            <SignInWaiting>{t(text.waiting, { cli: source.cli })}</SignInWaiting>
          </>
        ) : <SignInBusy>{t('accounts.device.pending', { cli: source.cli })}</SignInBusy>}
    </FormDialog>
  )
}

const METHODS = Object.keys(ANTIGRAVITY_METHODS) as AntigravityAuthMethod[]
const BUSINESS: ReadonlySet<AntigravityAuthMethod> = new Set(['oauth-business', 'agent-platform'])

/** Google's page approves in place; a browser that cannot reach the server brings back the address it ended on. */
function GoogleSignIn({ account, onClose }: WindowProps) {
  const t = useTranslate()
  const id = useId()
  const status = useAccountLoginStatus('antigravity', account.id, true).data
  const start = useStartAccountLogin('antigravity', account.id)
  const stop = useStopAccountLogin('antigravity', account.id)
  const callback = useAntigravityCallback(account.id)
  const [method, setMethod] = useState<AntigravityAuthMethod>('oauth-personal')
  const [apiKey, setApiKey] = useState('')
  const [project, setProject] = useState('')
  const [location, setLocation] = useState('global')
  const [address, setAddress] = useState('')

  const waiting = status?.state === 'pending'
  const takesKey = method === 'gemini-api-key' || method === 'agent-platform'
  const takesProject = BUSINESS.has(method) && !(method === 'agent-platform' && apiKey)
  const failure = refusalOf(start.error) ?? refusalOf(callback.error) ?? (status?.state === 'failed' ? status.error : null)
  const missing = waiting ? address.trim() ? null : { text: t('signIn.pasteAddress'), field: `${id}-address` }
    : method === 'gemini-api-key' && !apiKey ? { text: t('signIn.pasteKey') }
      : takesProject && !project.trim() ? { text: t('signIn.pickProject'), field: `${id}-project` } : null

  const leave = () => {
    if (waiting) stop.mutate()
    onClose()
  }
  const submit = () => {
    if (missing) return
    if (waiting) callback.mutate(address.trim())
    else start.mutate({ method, ...(takesKey && apiKey ? { apiKey } : {}), ...(takesProject ? { project: project.trim(), location: location.trim() } : {}) })
  }
  const busy = start.isPending || callback.isPending

  return (
    <FormDialog open sticky={waiting} dirty={false} title={t('accounts.login.title', { label: account.label })} onOpenChange={(next) => { if (!next) leave() }} onSubmit={submit}
      footer={
        <Sheet.Footer missing={missing}>
          <Button type="button" size="sm" variant="ghost" onClick={leave}>{t('common.cancel')}</Button>
          <Button type="submit" size="sm" busy={busy} disabled={missing !== null}>{t(waiting ? 'antigravityAccounts.callback.action' : 'accounts.apiKey.action')}</Button>
        </Sheet.Footer>
      }>
      {waiting ? (
        <>
          {status.verificationUrl ? <span className="flex"><SignInPage first href={status.verificationUrl}>{t('antigravityAccounts.oauth.open')}</SignInPage></span> : null}
          <SignInWaiting>{t('antigravityAccounts.oauth.waiting')}</SignInWaiting>
          <Field name={`${id}-address`} label={t('antigravityAccounts.callback.label')} explain={t('antigravityAccounts.callback.hint')} kind="token" value={address} onChange={(event) => setAddress(event.target.value)} autoComplete="off" />
        </>
      ) : (
        <>
          <Select label={t('antigravityAccounts.method')} value={method} onChange={(next) => { setMethod(next); setApiKey('') }}
            options={METHODS.map((value) => ({ value, label: t(ANTIGRAVITY_METHODS[value]) }))} />
          {takesKey ? <PasswordField label={t('antigravityAccounts.apiKey.label')} explain={t(method === 'agent-platform' ? 'antigravityAccounts.adc.hint' : 'antigravityAccounts.apiKey.hint')} value={apiKey} onChange={(event) => setApiKey(event.target.value)} autoComplete="off" /> : null}
          {takesProject ? <>
            <Field name={`${id}-project`} label={t('antigravityAccounts.project')} kind="code" value={project} onChange={(event) => setProject(event.target.value)} />
            <Field label={t('antigravityAccounts.location')} kind="code" value={location} onChange={(event) => setLocation(event.target.value)} />
          </> : null}
        </>
      )}
      {failure ? <SignInFailure>{failure}</SignInFailure> : null}
    </FormDialog>
  )
}
