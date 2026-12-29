import { Check, ChevronLeft, Copy, ExternalLink, LoaderCircle, Search } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import type { OpencodeAttemptDto, OpencodeMethodDto, OpencodeProviderDto } from '@sillage/protocol'
import { refusalOf } from '../../lib/api'
import { useCopy } from '../../lib/clipboard'
import { useTranslate } from '../../lib/i18n'
import { usePhoneLayout } from '../../lib/viewport'
import {
  cancelOpencodeAttempt,
  codeIn,
  initialAnswer,
  submittedAnswer,
  useBeginOpencodeAttempt,
  useCompleteOpencodeAttempt,
  useConnectOpencodeProvider,
  useOpencodeAttempt,
  useRefreshOpencodeProviders,
  type OpencodeAnswer,
} from '../../lib/opencode-providers'
import { FormDialog } from '../settings/SettingsKit'
import { SignInCode, SignInFailure, SignInPage, SignInWaiting } from '../settings/SignInKit'
import { Badge, Banner, Button, ChoiceList, CodeBlock, Field, IconButton, PasswordField, PickerDialog, RowCause, buttonClass, cx } from '../ui'
import * as Sheet from '../ui/Sheet'
import { ProviderFields } from './ProviderFields'

/** A method's place in its provider's list: methods have no ID of their own when they take a key. */
const methodKey = (method: OpencodeMethodDto, index: number) => (method.type === 'key' ? `key:${index}` : `${method.type}:${method.id}`)

/**
 * Connects a provider by any method OpenCode offers for it. Three screens in one window: the
 * provider, then its method and what the method asks, then, for a sign-in finished elsewhere, the
 * page to open and the wait until OpenCode sees it end.
 */
export function ConnectProviderDialog({ open, onOpenChange, providers, again }: {
  open: boolean
  onOpenChange: (open: boolean) => void
  providers: OpencodeProviderDto[]
  /** A connection the provider no longer accepts: the window opens on the same way in. */
  again?: { provider: OpencodeProviderDto; method: OpencodeMethodDto['type']; label: string } | null
}) {
  const t = useTranslate()
  const phone = usePhoneLayout()
  const onClose = () => onOpenChange(false)
  const [first] = useState(() => {
    const at = again ? Math.max(0, again.provider.methods.findIndex(({ type }) => type === again.method)) : 0
    const method = again?.provider.methods[at]
    return method ? { method, key: methodKey(method, at) } : null
  })
  const connect = useConnectOpencodeProvider()
  const begin = useBeginOpencodeAttempt()
  const [query, setQuery] = useState('')
  const [chosen, setChosen] = useState<string | null>(again?.provider.id ?? null)
  const [methodId, setMethodId] = useState<string | null>(first?.key ?? null)
  const [answer, setAnswer] = useState<OpencodeAnswer>(first && first.method.type !== 'command' ? initialAnswer(first.method.fields) : {})
  const [key, setKey] = useState('')
  const [label, setLabel] = useState(again?.label ?? '')
  const [attempt, setAttempt] = useState<OpencodeAttemptDto | null>(null)

  const offered = useMemo(() => {
    const needle = query.trim().toLowerCase()
    return providers
      .filter((provider) => provider.methods.length > 0)
      .filter((provider) => !needle || provider.name.toLowerCase().includes(needle) || provider.id.includes(needle))
      .sort((a, b) => a.name.localeCompare(b.name))
  }, [providers, query])
  const provider = providers.find((entry) => entry.id === chosen) ?? null
  const methods = provider?.methods ?? []
  const method = methods.find((entry, index) => methodKey(entry, index) === methodId) ?? null
  const fields = method && method.type !== 'command' ? method.fields : []

  const pick = (next: OpencodeProviderDto) => {
    setChosen(next.id)
    choose(next.methods[0] ?? null, 0)
  }
  const choose = (next: OpencodeMethodDto | null, index: number) => {
    setMethodId(next ? methodKey(next, index) : null)
    setAnswer(next && next.type !== 'command' ? initialAnswer(next.fields) : {})
    connect.reset()
    begin.reset()
  }
  const reset = () => {
    connect.reset()
    begin.reset()
    setQuery('')
    setChosen(null)
    setMethodId(null)
    setAnswer({})
    setKey('')
    setLabel('')
    setAttempt(null)
  }
  const close = () => {
    reset()
    onClose()
  }

  const sent = submittedAnswer(fields, answer)
  const ready = method !== null && sent !== null && (method.type !== 'key' || key.trim() !== '')
  const busy = connect.isPending || begin.isPending
  const submit = () => {
    if (!provider || !method || !sent) return
    const shared = { ...(Object.keys(sent).length > 0 ? { answer: sent } : {}), ...(label.trim() ? { label: label.trim() } : {}) }
    if (method.type === 'key') {
      connect.mutate({ provider: provider.id, body: { method: 'key', key: key.trim(), ...shared } }, { onSuccess: close })
    } else if (method.type === 'external') {
      connect.mutate({ provider: provider.id, body: { method: 'external', methodId: method.id, ...shared } }, { onSuccess: close })
    } else {
      const body = method.type === 'oauth'
        ? { method: 'oauth' as const, methodId: method.id, ...shared }
        : { method: 'command' as const, methodId: method.id, ...(label.trim() ? { label: label.trim() } : {}) }
      begin.mutate({ provider: provider.id, body }, { onSuccess: setAttempt })
    }
  }

  if (provider && attempt) {
    return <AttemptDialog open={open} provider={provider} attempt={attempt} onDone={close}
      // Back to the method, its fields kept: a refused or expired sign-in is started again from there.
      onRetry={() => { begin.reset(); setAttempt(null) }} />
  }

  if (!phone && !provider) return (
    <PickerDialog open={open} onOpenChange={onOpenChange} title={t('opencodeProviders.connect.title')} search={t('opencodeProviders.provider.search')} value=""
      groups={[{ choices: offered.map((entry) => ({
        value: entry.id, label: entry.name, detail: entry.id === entry.name.toLowerCase() ? undefined : entry.id,
        aside: entry.connections.length > 0 ? t('opencodeProviders.provider.connected') : entry.custom ? t('opencodeProviders.provider.custom') : undefined,
      })) }]}
      // The list closes as it is answered: the same window then goes on with the provider.
      onPick={(id) => { const next = providers.find((entry) => entry.id === id); if (next) { pick(next); onOpenChange(true) } }} />
  )

  const failure = refusalOf(connect.error) ?? refusalOf(begin.error)
  return (
    <FormDialog
      open={open}
      onBack={phone || !provider || again ? undefined : reset}
      // Closing forgets what was typed, so the next opening starts clean.
      onOpenChange={(next) => { if (!next) close() }}
      title={provider ? t('opencodeProviders.connect.titleFor', { provider: provider.name }) : t('opencodeProviders.connect.title')}
      submitLabel={provider ? (busy ? t('opencodeProviders.connect.pending') : t(method?.type === 'oauth' || method?.type === 'command' ? 'opencodeProviders.connect.continue' : 'opencodeProviders.connect.action')) : undefined}
      busy={busy}
      submitDisabled={!ready}
      missing={method?.type === 'key' && !key.trim() ? { text: t('signIn.pasteKey'), field: 'provider-key' } : null}
      onSubmit={provider ? submit : undefined}
    >
      {!provider ? (
        <div className="flex flex-col gap-1.5">
          <Field
            label={t('opencodeProviders.provider.label')}
            kind="search"
            icon={<Search size={14} />}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={t('opencodeProviders.provider.search')}
            role="searchbox"
            autoFocus
          />
          <div role="listbox" aria-label={t('opencodeProviders.provider.label')} className="rounded-md border border-line p-1 pointer-fine:max-h-72 pointer-fine:overflow-y-auto">
            {offered.length === 0 ? (
              <p className="p-2 text-xs text-ink-faint">{t('opencodeProviders.provider.none')}</p>
            ) : offered.map((entry) => (
              <button
                key={entry.id}
                type="button"
                role="option"
                aria-selected={false}
                onClick={() => pick(entry)}
                className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-sm text-ink-soft hover:bg-surface-high pointer-coarse:min-h-11"
              >
                <span className="min-w-0 flex-1 truncate">{entry.name}</span>
                {entry.custom ? <Badge>{t('opencodeProviders.provider.custom')}</Badge> : null}
                {entry.connections.length > 0 ? <Badge tone="accent">{t('opencodeProviders.provider.connected')}</Badge> : null}
                <span className="font-mono text-[0.6875rem] text-ink-faint">{entry.id}</span>
              </button>
            ))}
          </div>
        </div>
      ) : (
        <>
          {phone ? <button type="button" onClick={reset} className="-mt-1 flex items-center gap-1 self-start text-sm text-ink-faint hover:text-ink">
            <ChevronLeft size={14} />
            {t('opencodeProviders.connect.otherProvider')}
          </button> : null}
          {methods.length > 1 ? (
            <ChoiceList
              label={t('opencodeProviders.method.label')}
              value={methodId ?? ''}
              onChange={(value) => {
                const index = methods.findIndex((entry, at) => methodKey(entry, at) === value)
                choose(methods[index] ?? null, index)
              }}
              options={methods.map((entry, index) => ({ value: methodKey(entry, index), label: entry.label ?? t('opencodeProviders.method.key'), hint: methodHint(entry, t) }))}
            />
          ) : method && method.type !== 'key' ? (
            <p className="text-sm text-ink-soft">{method.label}</p>
          ) : null}
          <ProviderFields fields={fields} answer={answer} onChange={setAnswer} />
          {method?.type === 'key' ? (
            <PasswordField
              label={t('opencodeProviders.key.labelFor', { provider: provider.name })}
              name="provider-key"
              explain={t('opencodeProviders.key.hint')}
              value={key}
              onChange={(event) => setKey(event.target.value)}
              // Nothing for the browser's password manager to keep.
              autoComplete="off"
              autoFocus
              required
            />
          ) : null}
          {method?.type === 'command' && !phone ? <CodeBlock wrap code={method.command.join(' ')} label={t('opencodeProviders.command.label')} />
            : method?.type === 'command' ? <code className="rounded-md bg-sunken px-3 py-2 font-mono text-xs break-all text-ink-soft">{method.command.join(' ')}</code> : null}
          <Field
            label={t('opencodeProviders.name.label')}
            explain={t('opencodeProviders.name.hint')}
            value={label}
            onChange={(event) => setLabel(event.target.value)}
            maxLength={60}
          />
          {failure ? phone ? <Banner>{failure}</Banner> : <SignInFailure>{failure}</SignInFailure> : null}
        </>
      )}
    </FormDialog>
  )
}

function methodHint(method: OpencodeMethodDto, t: ReturnType<typeof useTranslate>): string | undefined {
  if (method.type === 'key') return method.label ? t('opencodeProviders.method.key') : undefined
  if (method.type === 'command') return method.command.join(' ')
  return t(`opencodeProviders.method.${method.type}.hint`)
}

/**
 * A sign-in finished elsewhere: the page to open, the code to type there when OpenCode gives one,
 * and the wait. On a server reached from another machine, a browser sign-in ends on an address of
 * the server's own that the browser cannot open: that address is pasted back here instead.
 */
function AttemptDialog({ open, provider, attempt, onDone, onRetry }: {
  open: boolean
  provider: OpencodeProviderDto
  attempt: OpencodeAttemptDto
  onDone: () => void
  onRetry: () => void
}) {
  const t = useTranslate()
  const { data: status, error } = useOpencodeAttempt(attempt.id)
  const complete = useCompleteOpencodeAttempt()
  const refresh = useRefreshOpencodeProviders()
  const { state: copied, copy } = useCopy()
  const [pasted, setPasted] = useState('')
  const code = codeIn(attempt.instructions)
  const state = status?.status ?? 'pending'

  useEffect(() => {
    if (state !== 'complete') return
    refresh()
    onDone()
    // Once, when the sign-in ends: the callbacks are the parent's and change at every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state])

  const leave = () => {
    if (state === 'pending') cancelOpencodeAttempt(attempt.id)
    onDone()
  }
  const over = state === 'failed' || state === 'expired'
  const phone = usePhoneLayout()

  if (!phone) {
    const pastes = !over && attempt.input !== 'none'
    const refused = refusalOf(complete.error) ?? refusalOf(error)
    return (
      <FormDialog
        open={open}
        sticky={!over}
        dirty={false}
        onOpenChange={(next) => { if (!next) leave() }}
        title={t('opencodeProviders.connect.titleFor', { provider: provider.name })}
        onSubmit={pastes ? () => { if (pasted.trim()) complete.mutate({ attemptId: attempt.id, code: pasted.trim() }) } : undefined}
        footer={
          <Sheet.Footer missing={pastes && !pasted.trim() ? { text: t(attempt.input === 'code' ? 'signIn.pasteCode' : 'signIn.pasteAddress'), field: 'provider-paste' } : null}>
            <Button type="button" size="sm" variant="ghost" onClick={leave}>{t(over ? 'common.close' : 'common.cancel')}</Button>
            {over ? <Button type="button" size="sm" onClick={onRetry}>{t('opencodeProviders.attempt.retry')}</Button>
              : pastes ? <Button type="submit" size="sm" busy={complete.isPending} disabled={!pasted.trim()}>{t('opencodeProviders.attempt.submit')}</Button> : null}
          </Sheet.Footer>
        }
      >
        {over ? <SignInFailure>{state === 'failed' ? status?.message || t('opencodeProviders.attempt.failed') : t('opencodeProviders.attempt.expired')}</SignInFailure> : (
          <>
            {/* The provider's terms for this sign-in, in OpenCode's words: read before the page is opened. */}
            {attempt.notice ? <RowCause tone="info">{attempt.notice}</RowCause> : null}
            {code ? <SignInCode text={t('signIn.device.text')} code={code} url={attempt.url} open={t('opencodeProviders.attempt.open')} /> : (
              <>
                {/* OpenCode's own words when they carry no code: they say what the page will ask. */}
                <p>{attempt.instructions ?? t('opencodeProviders.attempt.command')}</p>
                {attempt.url ? <span className="flex"><SignInPage first href={attempt.url}>{t('opencodeProviders.attempt.open')}</SignInPage></span> : null}
              </>
            )}
            {pastes ? (
              <Field
                name="provider-paste"
                label={t(attempt.input === 'code' ? 'opencodeProviders.attempt.code' : 'opencodeProviders.attempt.redirect')}
                kind="token"
                explain={attempt.input === 'redirect' ? t('opencodeProviders.attempt.redirect.hint') : undefined}
                value={pasted}
                onChange={(event) => setPasted(event.target.value)}
                placeholder={attempt.input === 'redirect' ? 'http://localhost:…' : undefined}
              />
            ) : null}
            {/* What a running command prints, as it comes. */}
            {status?.message ? <CodeBlock wrap code={status.message} label={t('signIn.output')} className="max-h-32 overflow-y-auto" /> : null}
            <SignInWaiting>{t('opencodeProviders.attempt.waiting')}</SignInWaiting>
            {refused ? <SignInFailure>{refused}</SignInFailure> : null}
          </>
        )}
      </FormDialog>
    )
  }

  return (
    <FormDialog
      open={open}
      onOpenChange={(next) => { if (!next) leave() }}
      title={t('opencodeProviders.connect.titleFor', { provider: provider.name })}
      submitLabel={!over && attempt.input !== 'none' ? t('opencodeProviders.attempt.submit') : undefined}
      busy={complete.isPending}
      submitDisabled={!pasted.trim()}
      onSubmit={!over && attempt.input !== 'none' ? () => complete.mutate({ attemptId: attempt.id, code: pasted.trim() }) : undefined}
    >
      {over ? (
        <>
          <Banner tone={state === 'failed' ? 'critical' : 'caution'}>
            {state === 'failed' ? status?.message || t('opencodeProviders.attempt.failed') : t('opencodeProviders.attempt.expired')}
          </Banner>
          <div><Button type="button" size="sm" onClick={onRetry}>{t('opencodeProviders.attempt.retry')}</Button></div>
        </>
      ) : (
        <>
          {/* OpenCode's own words when they carry no code: they say what the page will ask. */}
          <p className="text-sm text-ink-soft">{code ? t('opencodeProviders.attempt.enterCode') : attempt.instructions ?? t('opencodeProviders.attempt.command')}</p>
          {/* The provider's terms for this sign-in, in OpenCode's words: read before the page is opened. */}
          {attempt.notice ? <p className="break-words text-sm text-ink-soft">{attempt.notice}</p> : null}
          {code || attempt.url ? (
            <div className="flex flex-wrap items-center gap-3">
              {code ? (
                <span className="flex items-center gap-1">
                  <code className="rounded-md bg-sunken px-3 py-2 font-mono text-lg tracking-widest text-ink">{code}</code>
                  <IconButton label={t(copied === 'copied' ? 'common.copied' : 'common.copy')} onClick={() => copy(code)}>
                    {copied === 'copied' ? <Check size={15} /> : <Copy size={15} />}
                  </IconButton>
                </span>
              ) : null}
              {attempt.url ? (
                <a href={attempt.url} target="_blank" rel="noreferrer" className={buttonClass({ variant: 'secondary', size: 'sm' })}>
                  <ExternalLink size={14} />
                  {t('opencodeProviders.attempt.open')}
                </a>
              ) : null}
            </div>
          ) : null}
          {attempt.input !== 'none' ? (
            <Field
              label={t(attempt.input === 'code' ? 'opencodeProviders.attempt.code' : 'opencodeProviders.attempt.redirect')}
              kind="token"
              hint={attempt.input === 'redirect' ? t('opencodeProviders.attempt.redirect.hint') : undefined}
              value={pasted}
              onChange={(event) => setPasted(event.target.value)}
              placeholder={attempt.input === 'redirect' ? 'http://localhost:…' : undefined}
            />
          ) : null}
          {/* What a running command prints, as it comes. */}
          {status?.message ? <pre className="max-h-32 overflow-auto rounded-md bg-sunken px-3 py-2 font-mono text-xs whitespace-pre-wrap text-ink-soft">{status.message}</pre> : null}
          <p role="status" className={cx('flex items-center gap-2 text-xs text-ink-faint')}>
            <LoaderCircle size={13} aria-hidden="true" className="shrink-0 motion-safe:animate-spin" />
            {t('opencodeProviders.attempt.waiting')}
          </p>
          {refusalOf(complete.error) ?? refusalOf(error) ? <Banner>{refusalOf(complete.error) ?? refusalOf(error)}</Banner> : null}
        </>
      )}
    </FormDialog>
  )
}
