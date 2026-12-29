import { ExternalLink, KeyRound, LogOut, Smartphone } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import type { AntigravityAuthMethod, DeviceLoginStatusDto } from '@sillage/protocol'
import { Banner, Button, Field, cx } from './ui'
import { refusalOf } from '../lib/api'
import {
  ACCOUNT_SOURCES,
  useAccountLoginStatus,
  useAntigravityCallback,
  useStartAccountLogin,
  useStopAccountLogin,
  type HomeAccount,
  type HomeAccountAgent,
} from '../lib/agent-accounts'
import { useTranslate, type MessageKey } from '../lib/i18n'

/**
 * Sign-in of an additional CLI account, in its settings dialog or in onboarding. The account
 * already exists, with a home of its own; the CLI signs in there and the server reports progress.
 * Which methods a CLI offers comes from `ACCOUNT_SOURCES`; the texts here are what differs on
 * screen.
 */

export interface DeviceCodeText {
  instructions: MessageKey
  /** Link to the page where the code is typed. */
  open: MessageKey
  /** Takes `{cli}`. */
  waiting: MessageKey
  hint: MessageKey
  /** For CLIs that also take an API key. */
  apiKey?: { label: MessageKey; hint: MessageKey }
}

/**
 * Device-code texts of each CLI offering one. Copilot's code is confirmed by GitHub, at a fixed
 * address. Every CLI has an entry, null when it signs in otherwise, so a new CLI cannot fall through
 * to Antigravity's form unnoticed: that form calls Antigravity's routes.
 */
export const DEVICE_CODE_TEXT: Record<HomeAccountAgent, DeviceCodeText | null> = {
  codex: {
    instructions: 'codexAccounts.device.instructions',
    open: 'accounts.device.open',
    waiting: 'accounts.device.waiting',
    hint: 'codexAccounts.device.hint',
    apiKey: { label: 'codexAccounts.apiKey.label', hint: 'codexAccounts.apiKey.hint' },
  },
  grok: {
    instructions: 'grokAccounts.device.instructions',
    open: 'accounts.device.open',
    waiting: 'accounts.device.waiting',
    hint: 'grokAccounts.device.hint',
    apiKey: { label: 'grokAccounts.apiKey.label', hint: 'grokAccounts.apiKey.hint' },
  },
  copilot: {
    instructions: 'copilotAccounts.device.instructions',
    open: 'copilotAccounts.device.open',
    waiting: 'copilotAccounts.device.waiting',
    hint: 'copilotAccounts.device.hint',
  },
  // Google's page approves in place: no code to show.
  antigravity: null,
}

/** Antigravity's sign-in methods, as its form offers them and as an account row names its own. */
export const ANTIGRAVITY_METHODS: Record<AntigravityAuthMethod, MessageKey> = {
  'oauth-personal': 'antigravityAccounts.method.personal',
  'oauth-business': 'antigravityAccounts.method.business',
  'gemini-api-key': 'antigravityAccounts.method.key',
  'agent-platform': 'antigravityAccounts.method.platform',
}

type SignInProps = {
  agent: HomeAccountAgent
  account: Pick<HomeAccount, 'id' | 'status'>
  /** Inside a dialog: no rule above. */
  bare?: boolean
}

/** Sign-in controls: the methods while signed out, progress while waiting, sign-out once ready. */
export function LoginControls({ agent, account, bare = false }: SignInProps) {
  const text = ACCOUNT_SOURCES[agent].signIn.includes('deviceCode') ? DEVICE_CODE_TEXT[agent] : null
  return text
    ? <DeviceCodeSignIn agent={agent} account={account} bare={bare} text={text} />
    : <GoogleSignIn account={account} bare={bare} />
}

/** A device code to confirm in the user's own browser, or an API key when the CLI takes one. */
function DeviceCodeSignIn({ agent, account, bare, text }: Required<SignInProps> & { text: DeviceCodeText }) {
  const t = useTranslate()
  const source = ACCOUNT_SOURCES[agent]
  // A CLI offering a device code reports the code with its progress.
  const status = useAccountLoginStatus(agent, account.id, account.status === 'pending').data as DeviceLoginStatusDto | undefined
  const start = useStartAccountLogin(agent, account.id)
  const stop = useStopAccountLogin(agent, account.id)
  const [keyForm, setKeyForm] = useState(false)
  const [apiKey, setApiKey] = useState('')
  const keyText = source.signIn.includes('apiKey') ? text.apiKey : undefined

  const submitKey = (event: FormEvent) => {
    event.preventDefault()
    start.mutate({ type: 'apiKey', apiKey: apiKey.trim() }, { onSuccess: () => { setKeyForm(false); setApiKey('') } })
  }

  const failure = refusalOf(start.error) ?? refusalOf(stop.error) ?? (status?.state === 'failed' ? status.error : null)

  if (status?.state === 'pending') {
    return (
      <div className={cx('flex flex-col gap-3', !bare && 'border-t border-line pt-3')}>
        <p className="text-sm text-ink-soft">{t(text.instructions)}</p>
        <div className="flex flex-wrap items-center gap-3">
          <code className="rounded-md bg-sunken px-3 py-2 font-mono text-lg tracking-widest text-ink">{status.userCode}</code>
          <a
            href={status.verificationUrl ?? '#'}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 text-sm text-accent underline-offset-2 hover:underline"
          >
            {t(text.open)}
            <ExternalLink size={14} />
          </a>
        </div>
        <p className="text-xs text-ink-faint">{t(text.waiting, { cli: source.cli })}</p>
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
          <Button size="sm" variant="ghost" icon={<LogOut size={15} className="roomy:size-4" />} disabled={stop.isPending} onClick={() => stop.mutate()}>
            {t('accounts.action.logout')}
          </Button>
        </div>
      </div>
    )
  }

  const deviceCode = (
    <Button size="sm" icon={<Smartphone size={15} className="roomy:size-4" />} disabled={start.isPending} onClick={() => start.mutate(source.deviceCodeBody ?? { type: 'deviceCode' })}>
      {start.isPending ? t('accounts.device.pending', { cli: source.cli }) : t('accounts.device.action')}
    </Button>
  )

  return (
    <div className={cx('flex flex-col gap-3', !bare && 'border-t border-line pt-3')}>
      {failure ? <Banner>{failure}</Banner> : null}
      {!keyText ? (
        <div>{deviceCode}</div>
      ) : keyForm ? (
        <form onSubmit={submitKey} className="flex flex-col gap-3">
          <Field
            label={t(keyText.label)}
            kind="token"
            hint={t(keyText.hint)}
            type="password"
            value={apiKey}
            onChange={(event) => setApiKey(event.target.value)}
            autoComplete="off"
            autoFocus
            required
          />
          <div className="flex flex-wrap items-center gap-2">
            <Button type="submit" size="sm" disabled={start.isPending}>
              {start.isPending ? t('accounts.apiKey.pending') : t('accounts.apiKey.action')}
            </Button>
            <Button type="button" size="sm" variant="ghost" onClick={() => setKeyForm(false)}>
              {t('common.cancel')}
            </Button>
          </div>
        </form>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          {deviceCode}
          <Button size="sm" variant="secondary" icon={<KeyRound size={15} className="roomy:size-4" />} onClick={() => setKeyForm(true)}>
            {t('accounts.apiKey.open')}
          </Button>
        </div>
      )}
      <p className="text-xs text-ink-faint">{t(text.hint)}</p>
    </div>
  )
}

/**
 * Antigravity's native Google authorization, or a Gemini key. A remote browser relays the loopback
 * address Google sends it to through the owning Sillage account, without exposing tokens.
 */
function GoogleSignIn({ account, bare }: Omit<Required<SignInProps>, 'agent'>) {
  const t = useTranslate()
  const { data: status } = useAccountLoginStatus('antigravity', account.id, account.status === 'pending')
  const start = useStartAccountLogin('antigravity', account.id)
  const stop = useStopAccountLogin('antigravity', account.id)
  const callback = useAntigravityCallback(account.id)
  const [method, setMethod] = useState<AntigravityAuthMethod>('oauth-personal')
  const [apiKey, setApiKey] = useState('')
  const [project, setProject] = useState('')
  const [location, setLocation] = useState('global')
  const [callbackUrl, setCallbackUrl] = useState('')
  const failure = refusalOf(start.error) ?? refusalOf(stop.error) ?? refusalOf(callback.error) ?? (status?.state === 'failed' ? status.error : null)
  const submit = (event: FormEvent) => {
    event.preventDefault()
    start.mutate({ method, ...(apiKey ? { apiKey } : {}), ...(project ? { project, location } : {}) }, { onSuccess: () => setApiKey('') })
  }
  const pending = status?.state === 'pending'
  return <div className={cx('flex flex-col gap-3', !bare && 'border-t border-line pt-3')}>
    {failure ? <Banner>{failure}</Banner> : null}
    {pending ? <>
      <p className="text-sm text-ink-soft">{t('antigravityAccounts.oauth.waiting')}</p>
      {status.verificationUrl ? <>
        <a href={status.verificationUrl} target="_blank" rel="noreferrer" className="inline-flex min-h-11 items-center gap-2 text-sm text-accent underline">
          {t('antigravityAccounts.oauth.open')} <ExternalLink size={14} />
        </a>
        <form className="flex flex-col gap-3" onSubmit={(event) => { event.preventDefault(); callback.mutate(callbackUrl, { onSuccess: () => setCallbackUrl('') }) }}>
          <Field label={t('antigravityAccounts.callback.label')} kind="token" hint={t('antigravityAccounts.callback.hint')} value={callbackUrl} onChange={(event) => setCallbackUrl(event.target.value)} type="password" autoComplete="off" required />
          <Button type="submit" size="sm" disabled={callback.isPending || !callbackUrl}>{t('antigravityAccounts.callback.action')}</Button>
        </form>
      </> : null}
      <Button size="sm" variant="ghost" disabled={stop.isPending} onClick={() => stop.mutate()}>{t('common.cancel')}</Button>
    </> : account.status === 'ready' ? <Button size="sm" variant="ghost" icon={<LogOut size={15} className="roomy:size-4" />} disabled={stop.isPending} onClick={() => stop.mutate()}>{t('accounts.action.logout')}</Button> : <form onSubmit={submit} className="flex flex-col gap-3">
      <label className="flex flex-col gap-1 text-sm">{t('antigravityAccounts.method')}
        <select className="min-h-11 rounded-md border border-line bg-surface px-3" value={method} onChange={(event) => { setMethod(event.target.value as AntigravityAuthMethod); setApiKey('') }}>
          {Object.entries(ANTIGRAVITY_METHODS).map(([value, label]) => <option key={value} value={value}>{t(label)}</option>)}
        </select>
      </label>
      {method === 'gemini-api-key' || method === 'agent-platform' ? <Field label={t('antigravityAccounts.apiKey.label')} kind="token" hint={t(method === 'agent-platform' ? 'antigravityAccounts.adc.hint' : 'antigravityAccounts.apiKey.hint')} type="password" value={apiKey} onChange={(event) => setApiKey(event.target.value)} autoComplete="off" required={method === 'gemini-api-key'} /> : null}
      {method === 'oauth-business' || (method === 'agent-platform' && !apiKey) ? <>
        <Field label={t('antigravityAccounts.project')} kind="code" value={project} onChange={(event) => setProject(event.target.value)} required />
        <Field label={t('antigravityAccounts.location')} kind="code" value={location} onChange={(event) => setLocation(event.target.value)} required />
      </> : null}
      <Button type="submit" size="sm" icon={<KeyRound size={15} className="roomy:size-4" />} disabled={start.isPending}>{t(start.isPending ? 'accounts.apiKey.pending' : 'accounts.apiKey.action')}</Button>
    </form>}
  </div>
}
