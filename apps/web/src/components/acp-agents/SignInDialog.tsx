import { Copy, ExternalLink, KeyRound, LoaderCircle, LogIn, SquareTerminal } from 'lucide-react'
import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { isSensitiveVariable, type AcpAgentDto, type AcpAgentKey, type AcpAuthMethod, type AcpSignInDto } from '@sillage/protocol'
import { isSignInOpen, signInMethod, signInStanding, useAcpSignInCallback, useEndAcpSignIn, useStartAcpSignIn } from '../../lib/acp-sign-in'
import { ApiRequestError } from '../../lib/api'
import { useCopy } from '../../lib/clipboard'
import { formatTime } from '../../lib/dates'
import { fieldAttributes } from '../../lib/field-kind'
import { useTranslate } from '../../lib/i18n'
import { pushToast } from '../../lib/toasts'
import { usePhoneLayout } from '../../lib/viewport'
import { RowList, fromValues, toEditedValues } from '../mcp/McpServerForm'
import { FormDialog } from '../settings/SettingsKit'
import { SignInBusy, SignInCode, SignInFailure, SignInPage, SignInWaiting } from '../settings/SignInKit'
import { Banner, Button, ChoiceList, Field, FieldLabel, InfoHint, RowCause, ValueInput, buttonClass, cx, inputClass } from '../ui'
import * as Sheet from '../ui/Sheet'
import { ScreenView, SignInScreen, columnsIn, columnsToCome } from './SignInScreen'

/**
 * Signs an added agent in, or follows the attempt already there, which goes on without this window:
 * a phone leaves for its browser, reloads, or gives way to another device.
 */
export function SignInDialog({ agent, attempt, onClose }: { agent: AcpAgentDto; attempt: AcpSignInDto | null; onClose: () => void }) {
  const phone = usePhoneLayout()
  // For as long as it is open: a window narrowed meanwhile would lose the answer being typed.
  const [Attempt] = useState(() => (phone ? AttemptDialog : DeskAttempt))
  const { launch, handshake } = agent
  const [methodId, setMethodId] = useState(() => attempt?.methodId ?? (launch.signInArgs ? '' : handshake?.authMethods[0]?.id ?? ''))
  // The address that holds it open changes later than the attempt is forgotten: the methods would show for a blink.
  const [closed, setClosed] = useState(false)
  if (closed) return null
  const close = () => {
    setClosed(true)
    onClose()
  }
  return attempt
    ? <Attempt agent={agent} attempt={attempt} onClose={close} />
    : <MethodDialog agent={agent} methodId={methodId} onMethod={setMethodId} onClose={close} />
}

const ICONS: Record<AcpAuthMethod['kind'], ReactNode> = {
  agent: <LogIn size={16} />,
  terminal: <SquareTerminal size={16} />,
  env: <KeyRound size={16} />,
}

/** The ways to sign in, and what the chosen one asks first. */
function MethodDialog({ agent, methodId, onMethod, onClose }: { agent: AcpAgentDto; methodId: string; onMethod: (methodId: string) => void; onClose: () => void }) {
  const t = useTranslate()
  const phone = usePhoneLayout()
  const { key, name, launch, handshake, website } = agent
  const start = useStartAcpSignIn(key)
  const [values, setValues] = useState<Record<string, string>>({})
  const [storedArgs] = useState(() => fromValues(launch.signInArgs ?? []))
  // An empty row to begin with, which is no argument.
  const [args, setArgs] = useState(() => (launch.signInArgs ? storedArgs : fromValues([''])))
  const form = useRef<HTMLDivElement>(null)
  const method = signInMethod(agent, methodId)

  const submit = () => {
    if (method?.kind === 'env') return start.mutate({ methodId, values })
    const size = { columns: (phone ? columnsIn : columnsToCome)(form.current!) }
    if (method) return start.mutate({ methodId, ...size })
    const signInArgs = launch.signInArgs && args === storedArgs ? launch.signInArgs : toEditedValues(args, storedArgs)
    start.mutate({ methodId, ...size, ...(signInArgs === launch.signInArgs ? {} : { launch: { ...launch, signInArgs } }) })
  }

  const taken = start.error instanceof ApiRequestError && start.error.code === 'agent_secret_exists' ? start.error.params : null
  const replace = () => start.mutate({ ...start.variables!, replaceSecrets: String(taken!.names).split(', ') })
  // A phone lets the browser point at the field.
  const lacks = phone ? undefined : method?.variables.find(({ name, optional }) => !optional && !values[name])
  /** A refusal is about what the form said then. */
  const changed = <T,>(change: (next: T) => void) => (next: T) => {
    start.reset()
    change(next)
  }

  return (
    <FormDialog open wide={phone} onOpenChange={onClose} title={t('acp.signIn.dialog', { agent: name })} hint={t('acp.signIn.hint')} busy={start.isPending} onSubmit={submit}
      footer={
        <Sheet.Footer className={phone ? 'flex-wrap' : undefined} missing={lacks ? { text: t('acp.signIn.missing', { name: lacks.label ?? lacks.name }) } : null}>
          <Button type="button" size="sm" variant="ghost" disabled={start.isPending} onClick={onClose}>{t('common.cancel')}</Button>
          {taken
            ? <Button type="button" size="sm" onClick={replace}>{t('acp.form.replaceSecret')}</Button>
            : <Button type="submit" size="sm" busy={start.isPending} disabled={Boolean(lacks)}>{t(method?.kind === 'env' ? 'common.save' : 'acp.signIn.action')}</Button>}
        </Sheet.Footer>
      }>
      <div ref={form} className="flex flex-col gap-4">
        <ChoiceList label={t('acp.signIn.method')} value={methodId} onChange={changed(onMethod)} wrapHints
          options={[
            ...(handshake?.authMethods ?? []).map(({ id, name, description, kind }) => ({ value: id, label: name, hint: description ?? undefined, icon: ICONS[kind] })),
            { value: '', label: t('acp.signIn.command'), hint: t('acp.signIn.command.hint'), icon: ICONS.terminal },
          ]} />
        {method ? (
          <VariableFields method={method} saved={launch.env} values={values} onChange={changed(setValues)} />
        ) : (
          <RowList label={t('mcp.args.label')} addLabel={t('mcp.args.add')} valuePlaceholder={t('mcp.args.placeholder')} rows={args} onChange={changed(setArgs)} />
        )}
        {!phone && method && method.variables.length > 0 ? null : <PageLink href={method ? method.link : website}>{t(method ? 'acp.signIn.link' : 'acp.signIn.website')}</PageLink>}
        {!phone ? taken ? (
          <RowCause live>
            {t('acp.signIn.secretExists', { names: taken.names ?? '' })}
            {taken.usedBy ? <span className="block text-xs text-ink-faint">{t('secrets.usedBy', { servers: taken.usedBy })}</span> : null}
          </RowCause>
        ) : start.error ? <RowCause live tone="critical">{start.error.message}</RowCause> : null : taken ? (
          <Banner tone="caution">
            {t('acp.signIn.secretExists', { names: taken.names ?? '' })}
            {taken.usedBy ? <span className="mt-1 block text-xs">{t('secrets.usedBy', { servers: taken.usedBy })}</span> : null}
          </Banner>
        ) : start.error ? <Banner>{start.error.message}</Banner> : null}
      </div>
    </FormDialog>
  )
}

function PageLink({ href, children }: { href: string | null; children: ReactNode }) {
  const phone = usePhoneLayout()
  if (!href) return null
  if (!phone) return <a href={href} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 self-start text-13 text-(--sg-accent-text) hover:underline">{children}<ExternalLink size={12} aria-hidden /></a>
  return (
    <a href={href} target="_blank" rel="noreferrer" className="inline-flex min-h-6 items-center gap-1 self-start text-sm text-accent underline-offset-2 hover:underline phone:min-h-11">
      {children}
      <ExternalLink size={14} />
    </a>
  )
}

/** The variables a method asks for. The value of one already saved is never here: it is kept, or typed again. */
function VariableFields({ method, saved, values, onChange }: {
  method: AcpAuthMethod
  /** The variables of the agent's definition. */
  saved: Record<string, string>
  values: Record<string, string>
  onChange: (values: Record<string, string>) => void
}) {
  const t = useTranslate()
  const phone = usePhoneLayout()
  const id = useId()
  return method.variables.map(({ name, label, secret, optional }, index) => {
    const value = values[name] ?? ''
    if (!phone) return (
      <div key={name}>
        <FieldLabel htmlFor={`${id}-${name}`} action={index === 0 && method.link ? <a href={method.link} target="_blank" rel="noreferrer" className={buttonClass({ variant: 'ghost', size: 'low' })} data-ghost="low">{t('acp.signIn.link')}<ExternalLink size={14} aria-hidden /></a> : undefined}>
          {optional ? t('acp.signIn.optional', { name: label ?? name }) : label ?? name}
        </FieldLabel>
        <ValueInput id={`${id}-${name}`} value={value} onValue={(value) => onChange({ ...values, [name]: value })} className="w-full"
          hidden={secret || isSensitiveVariable(name, value)} required={!optional} autoFocus={index === 0}
          placeholder={optional && name in saved ? t('acp.signIn.keep') : undefined} />
      </div>
    )
    return (
      <div key={name} className="flex flex-col gap-1.5">
        <label htmlFor={`${id}-${name}`} className="text-sm font-medium break-words text-ink-soft">
          {optional ? t('acp.signIn.optional', { name: label ?? name }) : label ?? name}
        </label>
        <ValueInput id={`${id}-${name}`} value={value} onValue={(value) => onChange({ ...values, [name]: value })}
          hidden={secret || isSensitiveVariable(name, value)} required={!optional} autoFocus={index === 0}
          placeholder={optional && name in saved ? t('acp.signIn.keep') : undefined} />
      </div>
    )
  })
}

/** How the attempt stands: what it asks of the person while it goes on, then how it ended. */
function AttemptDialog({ agent, attempt, onClose }: { agent: AcpAgentDto; attempt: AcpSignInDto; onClose: () => void }) {
  const t = useTranslate()
  const end = useEndAcpSignIn(agent.key, attempt)
  const { phase, screen, url, code, callback, error, expiresAt } = attempt
  const standing = t(signInStanding(agent, attempt))
  // Once read, how it ended is no longer news for whoever opens this next.
  const close = () => {
    if (!isSignInOpen(attempt)) end.mutate()
    onClose()
  }
  return (
    <FormDialog open wide onOpenChange={close} title={t('acp.signIn.dialog', { agent: agent.name })} hint={phase === 'running' ? t('acp.signIn.leave') : undefined}
      footer={phase === 'checking' ? null : (
        <Sheet.Footer className="flex-wrap">
          {phase === 'running' ? <Button size="sm" variant="danger" busy={end.isPending} onClick={() => end.mutate()}>{t('acp.signIn.stop')}</Button>
            : <Button size="sm" variant={phase === 'failed' ? 'ghost' : 'primary'} onClick={close}>{t('common.close')}</Button>}
          {phase === 'failed' ? <Button size="sm" busy={end.isPending} onClick={() => end.mutate()}>{t('acp.signIn.retry')}</Button> : null}
        </Sheet.Footer>
      )}>
      {code ? <CodeToCopy code={code} /> : null}
      {url ? (
        <a href={url} target="_blank" rel="noreferrer" className={buttonClass({ className: 'w-full' })}>
          <ExternalLink size={16} />
          {t('acp.signIn.open')}
        </a>
      ) : null}
      {callback ? <ReturnAddress agent={agent.key} /> : null}
      {phase === 'running' && screen ? <SignInScreen agent={agent.key} screen={screen} /> : null}
      {isSignInOpen(attempt) ? (
        <p role="status" className="flex items-center gap-2 text-xs text-ink-faint">
          <LoaderCircle size={13} aria-hidden="true" className="shrink-0 motion-safe:animate-spin" />
          {phase === 'running' ? t('acp.signIn.waiting', { time: formatTime(expiresAt) }) : standing}
        </p>
      ) : (
        <Banner tone={phase === 'failed' ? 'critical' : 'positive'}>
          {standing}
          {error ? <span className="mt-1 block font-mono text-xs break-words whitespace-pre-wrap">{error}</span> : null}
        </Banner>
      )}
      {/* The last words of the program say more than its exit code. */}
      {phase === 'failed' && screen?.rows.some(Boolean) ? <ScreenView screen={screen} /> : null}
      {end.error ? <Banner>{end.error.message}</Banner> : null}
    </FormDialog>
  )
}

/**
 * The same on larger screens, one thing to do at a time, as in every window of sign-in: it ends with a
 * word at the corner of the page. A program that asks in its own words has the room of a terminal.
 */
function DeskAttempt({ agent, attempt, onClose }: { agent: AcpAgentDto; attempt: AcpSignInDto; onClose: () => void }) {
  const t = useTranslate()
  const end = useEndAcpSignIn(agent.key, attempt)
  const callback = useAcpSignInCallback(agent.key)
  const [address, setAddress] = useState('')
  const { phase, screen, url, code, error, expiresAt, methodId } = attempt
  const running = phase === 'running'
  const standing = t(signInStanding(agent, attempt))
  // Once read, how it ended is no longer news for whoever opens this next.
  const close = () => {
    if (!isSignInOpen(attempt)) end.mutate()
    onClose()
  }
  const done = phase === 'done'
  useEffect(() => {
    if (!done) return
    pushToast({ kind: 'said', about: 'sign-in', text: standing }, { ttlMs: 5000 })
    close()
    // Once, as it ends: the callbacks are new on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [done])
  if (done) return null

  const terminal = Boolean(screen) || signInMethod(agent, methodId)?.kind === 'terminal' || methodId === ''
  const returns = running && attempt.callback
  return (
    <FormDialog open width={terminal ? 'parts' : 'form'} dirty={false} onOpenChange={close} title={t('acp.signIn.dialog', { agent: agent.name })} hint={running ? t('acp.signIn.leave') : undefined}
      onSubmit={returns ? () => { if (address.trim()) callback.mutate(address) } : undefined}
      footer={
        <Sheet.Footer>
          {running ? <Button type="button" size="sm" variant="ghost" className="mr-auto -ml-3" busy={end.isPending} onClick={() => end.mutate()}>{t('acp.signIn.stop')}</Button> : null}
          <Button type="button" size="sm" variant="ghost" onClick={close}>{t('common.close')}</Button>
          {returns ? <Button type="submit" size="sm" busy={callback.isPending} disabled={!address.trim()}>{t('acp.signIn.callback.action')}</Button> : null}
          {phase === 'failed' ? <Button type="button" size="sm" busy={end.isPending} onClick={() => end.mutate()}>{t('acp.signIn.retry')}</Button> : null}
        </Sheet.Footer>
      }>
      {running && code ? <SignInCode text={t('acp.signIn.codeText')} code={code} url={url} open={t('acp.signIn.open')} />
        : running && url ? <SignInPage first href={url}>{t('acp.signIn.open')}</SignInPage> : null}
      {returns ? (
        <Field label={t('acp.signIn.callback')} type="url" explain={t('acp.signIn.callback.hint')} placeholder="http://localhost:…" value={address} error={callback.error?.message}
          onChange={(event) => { callback.reset(); setAddress(event.target.value) }} required />
      ) : null}
      {running && screen ? <SignInScreen agent={agent.key} screen={screen} /> : null}
      {running ? <SignInWaiting>{t('acp.signIn.waiting', { time: formatTime(expiresAt) })}</SignInWaiting>
        : phase === 'checking' ? <SignInBusy>{standing}</SignInBusy>
          // The last words of the program say more than its exit code.
          : <SignInFailure output={[error, screen?.rows.join('\n').trimEnd()].filter(Boolean).join('\n\n') || undefined}>{standing}</SignInFailure>}
      {end.error ? <RowCause live tone="critical">{end.error.message}</RowCause> : null}
    </FormDialog>
  )
}

const COPY_LABEL = { idle: 'acp.signIn.copyCode', copied: 'common.copied', failed: 'code.copy.failed' } as const

function CodeToCopy({ code }: { code: string }) {
  const t = useTranslate()
  const { state, copy } = useCopy()
  return (
    <div className="flex items-center gap-2">
      <code className="flex min-h-11 min-w-0 flex-1 items-center justify-center rounded-md bg-sunken px-3 py-1 font-mono text-lg tracking-widest break-all text-ink">{code}</code>
      <Button variant="secondary" icon={<Copy size={16} />} onClick={() => copy(code)}>{t(COPY_LABEL[state])}</Button>
    </div>
  )
}

/** The browser of another device cannot reach the machine of the server, where the sign-in ends. */
function ReturnAddress({ agent }: { agent: AcpAgentKey }) {
  const t = useTranslate()
  const id = useId()
  const callback = useAcpSignInCallback(agent)
  const [address, setAddress] = useState('')
  const submit = (event: FormEvent) => {
    event.preventDefault()
    callback.mutate(address)
  }
  return (
    <form onSubmit={submit} className="flex flex-col gap-1.5">
      <span className="flex items-center gap-1 text-sm font-medium text-ink-soft">
        <label htmlFor={id}>{t('acp.signIn.callback')}</label>
        <InfoHint label={t('acp.signIn.callback')} size={13}>{t('acp.signIn.callback.hint')}</InfoHint>
      </span>
      <div className="flex flex-col gap-2 sm:flex-row">
        <input {...fieldAttributes('url')} id={id} type="url" value={address} onChange={(event) => { callback.reset(); setAddress(event.target.value) }} placeholder="http://localhost:…"
          required className={cx(inputClass, 'sm:flex-1')} />
        <Button type="submit" variant="secondary" busy={callback.isPending}>{t('acp.signIn.callback.action')}</Button>
      </div>
      {callback.error ? <Banner>{callback.error.message}</Banner> : null}
    </form>
  )
}
